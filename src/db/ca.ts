import crypto from 'node:crypto';
import { and, desc, eq, isNull, or } from 'drizzle-orm';
import { db, primaryPool } from './index.ts';
import { caRegistrations, siteSections, type CaCustomAnswerEntry, type CaStatus } from './schema.ts';
import { logAuditEvent } from './access.ts';
import { sendCaSelectionEmail } from '../lib/mailer.ts';
import { getCaReferralStatsMapAdmin, type CaReferralStats } from './referrals.ts';
import {
  buildStandardizedFileName,
  normalizeDriveUploadResult,
  sanitizeFileSize,
  sanitizeMimeType,
  sanitizeStoredFileName,
} from '../lib/drive-upload.ts';

const STOP_WORDS = new Set([
  'of',
  'the',
  'and',
  'for',
  'college',
  'university',
  'school',
  'institute',
]);

const MAX_CODE_RETRY_ATTEMPTS = 10;
export const MAX_CA_PHOTO_BYTES = 2 * 1024 * 1024; // 2 MB
const ALLOWED_PHOTO_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export const CA_SETTINGS_KEY = 'ca_settings';

export interface CaFormFieldConfig {
  label: string;
  placeholder: string;
  required: boolean;
  enabled?: boolean;
}

export interface CaCustomQuestion {
  id: string;
  label: string;
  placeholder: string;
  required: boolean;
  enabled: boolean;
  longText: boolean;
}

export interface CaSettingsConfig {
  emailSubject: string;
  emailBodyTemplate: string;
  fbGroupUrl: string;
  photoWarningText: string;
  formFieldsConfig: {
    fullName: CaFormFieldConfig;
    institutionName: CaFormFieldConfig;
    className: CaFormFieldConfig;
    rollNo: CaFormFieldConfig;
    phone: CaFormFieldConfig;
    photo: CaFormFieldConfig;
  };
  customQuestions: CaCustomQuestion[];
}

export const DEFAULT_CA_SETTINGS: CaSettingsConfig = {
  emailSubject: 'Congratulations! You are selected as a 9th NAF Campus Ambassador',
  emailBodyTemplate: [
    'Dear {{name}},',
    '',
    'Congratulations! You have been selected as an official Campus Ambassador for the 9th National Adventure Festival 2027 representing {{institution}}.',
    '',
    'Your permanent Campus Ambassador (CA) Code is: {{ca_code}}',
    '',
    'Please join our official Campus Ambassador Facebook group for instructions, outreach updates, and briefings:',
    '{{fb_group_url}}',
    '',
    'Best regards,',
    'Notre Dame Outward Bound Adventure Club (NDOBAC)',
  ].join('\n'),
  fbGroupUrl: 'https://www.facebook.com/groups/',
  photoWarningText:
    'Important Photo Requirement: Your face must be clearly visible. Please use a clean, clear background—photos where your face is hidden, blurred, or unrecognizable will not be accepted.',
  formFieldsConfig: {
    fullName: { label: 'Full Name', placeholder: 'Your full name', required: true, enabled: true },
    institutionName: {
      label: 'Institution Name',
      placeholder: 'e.g. Notre Dame College',
      required: true,
      enabled: true,
    },
    className: {
      label: 'Class',
      placeholder: 'e.g. Class 11 / Class 12',
      required: true,
      enabled: true,
    },
    rollNo: { label: 'Roll No', placeholder: 'e.g. 123456', required: false, enabled: true },
    phone: { label: 'Phone Number', placeholder: '01712345678', required: false, enabled: true },
    photo: {
      label: 'Applicant Photo (Original high-res JPG, PNG, WebP, or HEIC)',
      placeholder: '',
      required: true,
      enabled: true,
    },
  },
  customQuestions: [],
};

let schemaEnsurePromise: Promise<void> | null = null;

type SqlRunner = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows?: Array<Record<string, unknown>> }>;
};

const REQUIRED_CA_COLUMNS = [
  'class_name',
  'roll_no',
  'custom_answers',
  'photo_data',
  'photo_mime',
  'photo_file_id',
  'photo_url',
  'photo_direct_url',
  'photo_file_name',
  'photo_file_size',
  'ca_selection_email_sent_at',
  'email_sent_at',
  'selected_by',
  'selected_at',
] as const;

export async function ensureCaTableOnConnection(runner: SqlRunner): Promise<boolean> {
  const existsRes = await runner.query(
    `SELECT to_regclass('public.ca_registrations') AS tbl`,
  );
  let tableExists = Boolean(existsRes.rows?.[0]?.['tbl']);

  if (!tableExists) {
    try {
      await runner.query(`
        CREATE TABLE IF NOT EXISTS "ca_registrations" (
          "id" serial PRIMARY KEY,
          "owner_uid" text NOT NULL UNIQUE,
          "owner_email" text NOT NULL UNIQUE,
          "full_name" text NOT NULL,
          "institution_name" text NOT NULL,
          "institution_code" text NOT NULL DEFAULT '',
          "institution_norm" text NOT NULL DEFAULT '',
          "class_name" text NOT NULL DEFAULT '',
          "roll_no" text NOT NULL DEFAULT '',
          "phone" text NOT NULL DEFAULT '',
          "custom_answers" jsonb NOT NULL DEFAULT '{}'::jsonb,
          "photo_data" bytea,
          "photo_mime" text NOT NULL DEFAULT '',
          "photo_file_id" text NOT NULL DEFAULT '',
          "photo_url" text NOT NULL DEFAULT '',
          "photo_direct_url" text NOT NULL DEFAULT '',
          "photo_file_name" text NOT NULL DEFAULT '',
          "photo_file_size" integer NOT NULL DEFAULT 0,
          "ca_code" text UNIQUE,
          "status" text NOT NULL DEFAULT 'submitted' CHECK ("status" IN ('submitted', 'selected', 'rejected')),
          "email_sent_at" timestamptz,
          "ca_selection_email_sent_at" timestamptz,
          "selected_by" text,
          "selected_at" timestamptz,
          "created_at" timestamptz NOT NULL DEFAULT now(),
          "updated_at" timestamptz NOT NULL DEFAULT now()
        );
      `);
      tableExists = true;
    } catch {
      const recheck = await runner.query(
        `SELECT to_regclass('public.ca_registrations') AS tbl`,
      );
      tableExists = Boolean(recheck.rows?.[0]?.['tbl']);
      if (!tableExists) {
        return false;
      }
    }
  }

  try {
    const colRes = await runner.query(
      `SELECT column_name, is_nullable
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'ca_registrations'`,
    );
    const existingCols = new Map<string, string>();
    for (const r of colRes.rows || []) {
      existingCols.set(String(r['column_name'] || ''), String(r['is_nullable'] || 'YES'));
    }
    const missingCol = REQUIRED_CA_COLUMNS.some((c) => !existingCols.has(c));
    const caCodeNotNull = existingCols.get('ca_code') === 'NO';
    if (missingCol || caCodeNotNull) {
      await runner.query(`
        DO $$
        BEGIN
          ALTER TABLE "ca_registrations" ALTER COLUMN "ca_code" DROP NOT NULL;
          ALTER TABLE "ca_registrations" ALTER COLUMN "institution_code" SET DEFAULT '';
          ALTER TABLE "ca_registrations" ALTER COLUMN "institution_norm" SET DEFAULT '';
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "class_name" text NOT NULL DEFAULT '';
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "roll_no" text NOT NULL DEFAULT '';
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "custom_answers" jsonb NOT NULL DEFAULT '{}'::jsonb;
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "photo_data" bytea;
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "photo_mime" text NOT NULL DEFAULT '';
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "photo_file_id" text NOT NULL DEFAULT '';
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "photo_url" text NOT NULL DEFAULT '';
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "photo_direct_url" text NOT NULL DEFAULT '';
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "photo_file_name" text NOT NULL DEFAULT '';
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "photo_file_size" integer NOT NULL DEFAULT 0;
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "email_sent_at" timestamptz;
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "ca_selection_email_sent_at" timestamptz;
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "selected_by" text;
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "selected_at" timestamptz;

          UPDATE "ca_registrations"
            SET "ca_selection_email_sent_at" = "email_sent_at"
            WHERE "ca_selection_email_sent_at" IS NULL AND "email_sent_at" IS NOT NULL;

          ALTER TABLE "ca_registrations" DROP CONSTRAINT IF EXISTS "ca_registrations_status_check";
          UPDATE "ca_registrations" SET "status" = 'submitted' WHERE "status" = 'pending';
          UPDATE "ca_registrations" SET "status" = 'selected' WHERE "status" = 'approved';
          ALTER TABLE "ca_registrations" ALTER COLUMN "status" SET DEFAULT 'submitted';
          ALTER TABLE "ca_registrations"
            ADD CONSTRAINT "ca_registrations_status_check"
            CHECK ("status" IN ('submitted', 'selected', 'rejected'));
        END
        $$;
      `);
    }
  } catch {
    /* ignore if already migrated or managed externally */
  }

  try {
    const idxRes = await runner.query(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'ca_registrations'`,
    );
    const existingIdx = new Set((idxRes.rows || []).map((r) => String(r['indexname'] || '')));
    if (!existingIdx.has('idx_ca_institution_norm') || !existingIdx.has('idx_ca_status')) {
      await runner.query(`
        CREATE INDEX IF NOT EXISTS "idx_ca_institution_norm" ON "ca_registrations" ("institution_norm", "status");
        CREATE INDEX IF NOT EXISTS "idx_ca_status" ON "ca_registrations" ("status");
      `);
    }
  } catch {
    /* ignore if role lacks DDL privilege */
  }

  try {
    const rlsRes = await runner.query(
      `SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('public.ca_registrations')`,
    );
    const rlsOn = Boolean(rlsRes.rows?.[0]?.['relrowsecurity']);
    if (!rlsOn) {
      await runner.query(`ALTER TABLE "ca_registrations" ENABLE ROW LEVEL SECURITY;`);
    }
  } catch {
    /* ignore if role is not table owner */
  }

  try {
    await runner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'set_updated_at')
           AND NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_ca_registrations_updated_at') THEN
          CREATE TRIGGER "trg_ca_registrations_updated_at"
            BEFORE UPDATE ON "ca_registrations"
            FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
        END IF;
      END
      $$;
    `);
  } catch {
    /* ignore if trigger/function setup is managed externally */
  }

  return true;
}

async function ensureCaTableReady(): Promise<void> {
  if (!schemaEnsurePromise) {
    schemaEnsurePromise = ensureCaTableOnConnection(primaryPool)
      .then((ready) => {
        if (!ready) {
          throw new Error(
            'Table "ca_registrations" is missing and the database role lacks CREATE permission on schema public. Run supabase_schema.sql in the SQL Editor.',
          );
        }
      })
      .catch((err) => {
        schemaEnsurePromise = null;
        throw err;
      });
  }
  await schemaEnsurePromise;
}

export function normalizeInstitutionName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function deriveInstitutionCode(institutionName: string): string {
  const norm = normalizeInstitutionName(institutionName);
  const words = norm.split(' ').filter(Boolean);
  const meaningful = words.filter((w) => !STOP_WORDS.has(w));

  if (meaningful.length >= 2) {
    const initials = meaningful
      .map((w) => w[0] || '')
      .join('')
      .toUpperCase()
      .slice(0, 6);
    if (initials) return initials;
  }

  if (meaningful.length === 1) {
    const single = meaningful[0]!.toUpperCase().slice(0, 3);
    if (single) return single;
  }

  const fallback = words.join('').toUpperCase().slice(0, 3);
  return fallback || 'GEN';
}

export function generateCaCode(instCode: string): string {
  const cleanCode = (instCode || 'GEN').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'GEN';
  const random3 = String(crypto.randomInt(0, 1000)).padStart(3, '0');
  return `NAF9-CA-${cleanCode}-${random3}`;
}

function detectImageMagicMime(buf: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export function parseValidatedPhoto(
  rawBase64: string,
  rawMime?: string,
): { buffer: Buffer; mime: 'image/jpeg' | 'image/png' | 'image/webp' } {
  let cleanB64 = String(rawBase64 || '').trim();
  let declaredMime = String(rawMime || '')
    .split(';')[0]!
    .trim()
    .toLowerCase();

  const dataUrlMatch = cleanB64.match(/^data:([^;]+);base64,(.+)$/i);
  if (dataUrlMatch) {
    if (!declaredMime) declaredMime = dataUrlMatch[1]!.trim().toLowerCase();
    cleanB64 = dataUrlMatch[2]!.trim();
  }

  if (!cleanB64) {
    throw new Error('Applicant photo is required (JPG, PNG, or WebP).');
  }
  if (declaredMime === 'image/jpg') declaredMime = 'image/jpeg';
  if (declaredMime && !ALLOWED_PHOTO_MIMES.has(declaredMime)) {
    throw new Error('Unsupported photo format. Please upload a JPG, PNG, or WebP image.');
  }

  const normalizedB64 = cleanB64.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=]+$/.test(normalizedB64)) {
    throw new Error('Invalid image encoding.');
  }

  const buf = Buffer.from(normalizedB64, 'base64');
  if (buf.length < 32) {
    throw new Error('Uploaded photo appears empty or corrupted.');
  }
  if (buf.length > MAX_CA_PHOTO_BYTES) {
    throw new Error('Applicant photo must be 2 MB or smaller.');
  }

  const detected = detectImageMagicMime(buf);
  if (!detected) {
    throw new Error('Invalid image file. Only genuine JPG, PNG, or WebP photos are allowed.');
  }

  return { buffer: buf, mime: detected };
}

export interface CaRegistrationDTO {
  id: number;
  caCode: string | null;
  ownerEmail: string;
  fullName: string;
  institutionName: string;
  institutionCode: string;
  className: string;
  rollNo: string;
  phone: string;
  customAnswers: Record<string, CaCustomAnswerEntry>;
  hasPhoto: boolean;
  photoMime: string;
  photoFileId: string;
  photoUrl: string;
  photoDirectUrl: string;
  photoFileName: string;
  photoFileSize: number;
  status: CaStatus;
  emailSentAt: string | null;
  caSelectionEmailSentAt: string | null;
  selectedBy: string | null;
  selectedAt: string | null;
  createdAt: string;
  updatedAt: string;
  // Admin-only referral metrics — NEVER populated on applicant self-view routes.
  referralCount?: number;
  totalPoints?: number;
}

function normalizeStoredCustomAnswers(raw: unknown): Record<string, CaCustomAnswerEntry> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, CaCustomAnswerEntry> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = k.trim().slice(0, 64);
    if (!cleanKey) continue;
    if (typeof v === 'string') {
      const ans = v.trim();
      if (ans) out[cleanKey] = { label: cleanKey, answer: ans };
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      const obj = v as Record<string, unknown>;
      const label =
        typeof obj['label'] === 'string' && obj['label'].trim()
          ? obj['label'].trim().slice(0, 300)
          : cleanKey;
      const answer = typeof obj['answer'] === 'string' ? obj['answer'].trim() : '';
      if (answer) out[cleanKey] = { label, answer };
    }
  }
  return out;
}

function formatCa(row: {
  id: number;
  caCode: string | null;
  ownerEmail: string;
  fullName: string;
  institutionName: string;
  institutionCode: string;
  className: string;
  rollNo: string;
  phone: string;
  customAnswers?: unknown;
  photoMime: string;
  photoFileId?: string;
  photoUrl?: string;
  photoDirectUrl?: string;
  photoFileName?: string;
  photoFileSize?: number;
  status: CaStatus;
  emailSentAt: Date | null;
  caSelectionEmailSentAt?: Date | null;
  selectedBy: string | null;
  selectedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  hasPhoto?: boolean;
  photoData?: Buffer | null;
}): CaRegistrationDTO {
  const hasPhoto =
    typeof row.hasPhoto === 'boolean'
      ? row.hasPhoto
      : Boolean(
          row.photoUrl ||
            row.photoDirectUrl ||
            row.photoMime ||
            (row.photoData && row.photoData.length > 0),
        );
  const sentTs = row.caSelectionEmailSentAt || row.emailSentAt || null;
  return {
    id: row.id,
    caCode: row.status === 'selected' ? row.caCode : null,
    ownerEmail: row.ownerEmail,
    fullName: row.fullName,
    institutionName: row.institutionName,
    institutionCode: row.institutionCode,
    className: row.className,
    rollNo: row.rollNo,
    phone: row.phone,
    customAnswers: normalizeStoredCustomAnswers(row.customAnswers),
    hasPhoto,
    photoMime: row.photoMime || '',
    photoFileId: row.photoFileId || '',
    photoUrl: row.photoUrl || '',
    photoDirectUrl: row.photoDirectUrl || '',
    photoFileName: row.photoFileName || '',
    photoFileSize: Number(row.photoFileSize) || 0,
    status: row.status,
    emailSentAt: sentTs ? sentTs.toISOString() : null,
    caSelectionEmailSentAt: sentTs ? sentTs.toISOString() : null,
    selectedBy: row.selectedBy ?? null,
    selectedAt: row.selectedAt ? row.selectedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function formatCaForAdmin(row: {
  id: number;
  caCode: string | null;
  ownerEmail: string;
  fullName: string;
  institutionName: string;
  institutionCode: string;
  className: string;
  rollNo: string;
  phone: string;
  customAnswers?: unknown;
  photoMime: string;
  photoFileId?: string;
  photoUrl?: string;
  photoDirectUrl?: string;
  photoFileName?: string;
  photoFileSize?: number;
  status: CaStatus;
  emailSentAt: Date | null;
  caSelectionEmailSentAt?: Date | null;
  selectedBy: string | null;
  selectedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  photoData?: Buffer | null;
}, stats?: CaReferralStats): CaRegistrationDTO {
  return {
    ...formatCa(row),
    caCode: row.caCode ?? null,
    referralCount: stats?.referralCount ?? 0,
    totalPoints: stats?.totalPoints ?? 0,
  };
}

export class CaConflictError extends Error {
  statusCode = 409 as const;
  code: 'ALREADY_REGISTERED' | 'CA_CODE_COLLISION';
  ca?: CaRegistrationDTO;

  constructor(
    code: 'ALREADY_REGISTERED' | 'CA_CODE_COLLISION',
    message: string,
    ca?: CaRegistrationDTO,
  ) {
    super(message);
    this.code = code;
    this.ca = ca;
  }
}

function extractPgError(err: unknown): { code?: string; constraint?: string } {
  let cur: unknown = err;
  for (let i = 0; i < 4 && cur && typeof cur === 'object'; i++) {
    const obj = cur as { code?: unknown; constraint?: unknown; cause?: unknown };
    if (typeof obj.code === 'string') {
      return {
        code: obj.code,
        constraint: typeof obj.constraint === 'string' ? obj.constraint : undefined,
      };
    }
    cur = obj.cause;
  }
  return {};
}

function mergeCaSettings(raw: unknown): CaSettingsConfig {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawFields =
    src['formFieldsConfig'] && typeof src['formFieldsConfig'] === 'object'
      ? (src['formFieldsConfig'] as Record<string, unknown>)
      : {};

  const mergeField = (
    key: keyof CaSettingsConfig['formFieldsConfig'],
    forceRequired?: boolean,
  ): CaFormFieldConfig => {
    const def = DEFAULT_CA_SETTINGS.formFieldsConfig[key];
    const f =
      rawFields[key] && typeof rawFields[key] === 'object'
        ? (rawFields[key] as Record<string, unknown>)
        : {};
    return {
      label:
        typeof f['label'] === 'string' && f['label'].trim()
          ? f['label'].trim().slice(0, 80)
          : def.label,
      placeholder:
        typeof f['placeholder'] === 'string'
          ? f['placeholder'].trim().slice(0, 120)
          : def.placeholder,
      required:
        forceRequired === true
          ? true
          : typeof f['required'] === 'boolean'
            ? f['required']
            : def.required,
      enabled: typeof f['enabled'] === 'boolean' ? f['enabled'] : def.enabled !== false,
    };
  };

  const fbRaw = typeof src['fbGroupUrl'] === 'string' ? src['fbGroupUrl'].trim() : '';
  const fbSafe =
    !fbRaw || /^https:\/\//i.test(fbRaw)
      ? fbRaw || DEFAULT_CA_SETTINGS.fbGroupUrl
      : DEFAULT_CA_SETTINGS.fbGroupUrl;

  const rawQuestions = Array.isArray(src['customQuestions']) ? src['customQuestions'] : [];
  const customQuestions: CaCustomQuestion[] = [];
  const seenIds = new Set<string>();
  for (const item of rawQuestions) {
    if (customQuestions.length >= 30) break;
    if (!item || typeof item !== 'object') continue;
    const q = item as Record<string, unknown>;
    const label = typeof q['label'] === 'string' ? q['label'].trim().slice(0, 300) : '';
    if (!label) continue;
    let id =
      typeof q['id'] === 'string'
        ? q['id']
            .trim()
            .replace(/[^a-zA-Z0-9_-]/g, '')
            .slice(0, 48)
        : '';
    if (!id || seenIds.has(id)) {
      id = `q_${crypto.randomBytes(4).toString('hex')}`;
    }
    seenIds.add(id);
    const placeholder =
      typeof q['placeholder'] === 'string' ? q['placeholder'].trim().slice(0, 240) : '';
    customQuestions.push({
      id,
      label,
      placeholder,
      required: Boolean(q['required']),
      enabled: q['enabled'] !== false,
      longText: q['longText'] !== false,
    });
  }

  return {
    emailSubject:
      typeof src['emailSubject'] === 'string' && src['emailSubject'].trim()
        ? src['emailSubject'].trim().slice(0, 200)
        : DEFAULT_CA_SETTINGS.emailSubject,
    emailBodyTemplate:
      typeof src['emailBodyTemplate'] === 'string' && src['emailBodyTemplate'].trim()
        ? src['emailBodyTemplate'].trim().slice(0, 4000)
        : DEFAULT_CA_SETTINGS.emailBodyTemplate,
    fbGroupUrl: fbSafe.slice(0, 400),
    photoWarningText:
      typeof src['photoWarningText'] === 'string' && src['photoWarningText'].trim()
        ? src['photoWarningText'].trim().slice(0, 600)
        : DEFAULT_CA_SETTINGS.photoWarningText,
    formFieldsConfig: {
      fullName: mergeField('fullName', true),
      institutionName: mergeField('institutionName', true),
      className: mergeField('className', true),
      rollNo: mergeField('rollNo'),
      phone: mergeField('phone'),
      photo: mergeField('photo', true),
    },
    customQuestions,
  };
}

export async function getCaSettings(): Promise<CaSettingsConfig> {
  const [row] = await db
    .select({ data: siteSections.data })
    .from(siteSections)
    .where(eq(siteSections.key, CA_SETTINGS_KEY))
    .limit(1);
  return mergeCaSettings(row?.data);
}

export async function saveCaSettings(
  input: unknown,
  actorEmail: string,
  actorUid: string,
): Promise<CaSettingsConfig> {
  const merged = mergeCaSettings(input);
  await db
    .insert(siteSections)
    .values({
      key: CA_SETTINGS_KEY,
      data: merged as unknown as Record<string, unknown>,
      updatedBy: actorEmail,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: siteSections.key,
      set: {
        data: merged as unknown as Record<string, unknown>,
        updatedBy: actorEmail,
        updatedAt: new Date(),
      },
    });

  await logAuditEvent(
    actorEmail,
    actorUid,
    'update_ca_settings',
    CA_SETTINGS_KEY,
    'Updated CA email template, Facebook group URL, or form field config',
  );
  return merged;
}

const caSummarySelection = {
  id: caRegistrations.id,
  caCode: caRegistrations.caCode,
  ownerEmail: caRegistrations.ownerEmail,
  fullName: caRegistrations.fullName,
  institutionName: caRegistrations.institutionName,
  institutionCode: caRegistrations.institutionCode,
  className: caRegistrations.className,
  rollNo: caRegistrations.rollNo,
  phone: caRegistrations.phone,
  customAnswers: caRegistrations.customAnswers,
  photoMime: caRegistrations.photoMime,
  photoFileId: caRegistrations.photoFileId,
  photoUrl: caRegistrations.photoUrl,
  photoDirectUrl: caRegistrations.photoDirectUrl,
  photoFileName: caRegistrations.photoFileName,
  photoFileSize: caRegistrations.photoFileSize,
  status: caRegistrations.status,
  emailSentAt: caRegistrations.emailSentAt,
  caSelectionEmailSentAt: caRegistrations.caSelectionEmailSentAt,
  selectedBy: caRegistrations.selectedBy,
  selectedAt: caRegistrations.selectedAt,
  createdAt: caRegistrations.createdAt,
  updatedAt: caRegistrations.updatedAt,
};

export async function getMyCaRegistration(
  ownerUid: string,
  ownerEmail: string,
): Promise<CaRegistrationDTO | null> {
  await ensureCaTableReady();
  const cleanEmail = ownerEmail.trim().toLowerCase();
  const [row] = await db
    .select(caSummarySelection)
    .from(caRegistrations)
    .where(or(eq(caRegistrations.ownerUid, ownerUid), eq(caRegistrations.ownerEmail, cleanEmail)))
    .limit(1);

  return row ? formatCa(row) : null;
}

export async function getMyCaPhoto(
  ownerUid: string,
  ownerEmail: string,
): Promise<{ data: Buffer; mime: string } | null> {
  await ensureCaTableReady();
  const cleanEmail = ownerEmail.trim().toLowerCase();
  const [row] = await db
    .select({
      photoData: caRegistrations.photoData,
      photoMime: caRegistrations.photoMime,
    })
    .from(caRegistrations)
    .where(or(eq(caRegistrations.ownerUid, ownerUid), eq(caRegistrations.ownerEmail, cleanEmail)))
    .limit(1);

  if (!row || !row.photoData || row.photoData.length === 0) return null;
  return {
    data: row.photoData,
    mime: row.photoMime || 'image/jpeg',
  };
}

export async function getCaPhotoByIdAdmin(
  caId: number,
): Promise<{ data: Buffer; mime: string } | null> {
  await ensureCaTableReady();
  const [row] = await db
    .select({
      photoData: caRegistrations.photoData,
      photoMime: caRegistrations.photoMime,
    })
    .from(caRegistrations)
    .where(eq(caRegistrations.id, caId))
    .limit(1);

  if (!row || !row.photoData || row.photoData.length === 0) return null;
  return {
    data: row.photoData,
    mime: row.photoMime || 'image/jpeg',
  };
}

export async function registerCampusAmbassador(
  ownerUid: string,
  ownerEmail: string,
  input: {
    fullName: string;
    institutionName: string;
    className: string;
    rollNo?: string;
    phone?: string;
    customAnswers?: Record<string, unknown>;
    photoBase64?: string;
    photoMime?: string;
    photoFileId?: string;
    photoUrl?: string;
    photoDirectUrl?: string;
    photoFileName?: string;
    photoFileSize?: number;
  },
): Promise<CaRegistrationDTO> {
  await ensureCaTableReady();
  const settings = await getCaSettings();

  const cleanUid = ownerUid.trim();
  const cleanEmail = ownerEmail.trim().toLowerCase();
  const fullName = input.fullName.trim().slice(0, 120);
  const institutionName = input.institutionName.trim().slice(0, 160);
  const className = input.className.trim().slice(0, 60);
  const rollNo = (input.rollNo || '').trim().slice(0, 40);
  const phone = (input.phone || '').trim().slice(0, 40);

  if (!cleanUid || !cleanEmail) {
    throw new Error('Verified Google account identity is required.');
  }
  if (!fullName || fullName.length < 2) {
    throw new Error(`${settings.formFieldsConfig.fullName.label} is required.`);
  }
  if (!institutionName || institutionName.length < 2) {
    throw new Error(`${settings.formFieldsConfig.institutionName.label} is required.`);
  }
  if (!className) {
    throw new Error(`${settings.formFieldsConfig.className.label} is required.`);
  }
  if (settings.formFieldsConfig.rollNo.enabled !== false && settings.formFieldsConfig.rollNo.required && !rollNo) {
    throw new Error(`${settings.formFieldsConfig.rollNo.label} is required.`);
  }
  if (settings.formFieldsConfig.phone.enabled !== false && settings.formFieldsConfig.phone.required && !phone) {
    throw new Error(`${settings.formFieldsConfig.phone.label} is required.`);
  }

  const rawCustomAnswers =
    input.customAnswers && typeof input.customAnswers === 'object' && !Array.isArray(input.customAnswers)
      ? (input.customAnswers as Record<string, unknown>)
      : {};
  const customAnswers: Record<string, CaCustomAnswerEntry> = {};
  for (const q of settings.customQuestions) {
    if (!q.enabled) continue;
    const rawVal = rawCustomAnswers[q.id];
    const ans = typeof rawVal === 'string' ? rawVal.trim().slice(0, 50_000) : '';
    if (q.required && !ans) {
      throw new Error(`${q.label} is required.`);
    }
    if (ans) {
      customAnswers[q.id] = { label: q.label, answer: ans };
    }
  }

  const institutionNorm = normalizeInstitutionName(institutionName);
  if (!institutionNorm) {
    throw new Error('Please enter a valid institution name.');
  }
  const institutionCode = deriveInstitutionCode(institutionName);
  const hasDrivePhoto = Boolean(input.photoUrl || input.photoFileId || input.photoDirectUrl);

  let photoData: Buffer | null = null;
  let photoMime = '';
  let photoFileId = '';
  let photoUrl = '';
  let photoDirectUrl = '';
  let photoFileName = '';
  let photoFileSize = 0;

  if (hasDrivePhoto) {
    const normalized = normalizeDriveUploadResult({
      fileId: input.photoFileId,
      fileUrl: input.photoUrl,
      directViewUrl: input.photoDirectUrl,
    });
    photoFileId = normalized.fileId;
    photoUrl = normalized.fileUrl;
    photoDirectUrl = normalized.directViewUrl;
    photoMime = sanitizeMimeType(input.photoMime, 'image/jpeg');
    photoFileSize = sanitizeFileSize(input.photoFileSize);
    photoFileName = input.photoFileName
      ? sanitizeStoredFileName(input.photoFileName, 'CA Photo')
      : buildStandardizedFileName({
          name: fullName,
          institution: institutionName,
          label: 'CA',
          mimeType: photoMime,
        });
  } else if (input.photoBase64 && input.photoBase64.trim()) {
    const photo = parseValidatedPhoto(input.photoBase64, input.photoMime);
    photoData = photo.buffer;
    photoMime = photo.mime;
    photoFileSize = photo.buffer.length;
    photoFileName = buildStandardizedFileName({
      name: fullName,
      institution: institutionName,
      label: 'CA',
      mimeType: photo.mime,
    });
  } else {
    throw new Error('Applicant photo is required.');
  }

  try {
    return await db.transaction(async (tx) => {
      const [existingUser] = await tx
        .select(caSummarySelection)
        .from(caRegistrations)
        .where(or(eq(caRegistrations.ownerUid, cleanUid), eq(caRegistrations.ownerEmail, cleanEmail)))
        .limit(1);

      if (existingUser) {
        throw new CaConflictError(
          'ALREADY_REGISTERED',
          'You have already submitted a Campus Ambassador application with this Google account.',
          formatCa(existingUser),
        );
      }

      // ca_code MUST remain NULL on submit; generated only when Admin selects the applicant.
      const [created] = await tx
        .insert(caRegistrations)
        .values({
          ownerUid: cleanUid,
          ownerEmail: cleanEmail,
          fullName,
          institutionName,
          institutionCode,
          institutionNorm,
          className,
          rollNo,
          phone,
          customAnswers,
          photoData,
          photoMime,
          photoFileId,
          photoUrl,
          photoDirectUrl,
          photoFileName,
          photoFileSize,
          caCode: null,
          status: 'submitted',
        })
        .returning(caSummarySelection);

      return formatCa(created!);
    });
  } catch (err) {
    if (err instanceof CaConflictError) throw err;
    const pgErr = extractPgError(err);
    if (pgErr.code === '23505') {
      const existing = await getMyCaRegistration(cleanUid, cleanEmail);
      if (existing) {
        throw new CaConflictError(
          'ALREADY_REGISTERED',
          'You have already submitted a Campus Ambassador application with this Google account.',
          existing,
        );
      }
    }
    throw err;
  }
}

export async function updateMyCaRegistration(
  ownerUid: string,
  ownerEmail: string,
  rawBody: Record<string, unknown>,
): Promise<CaRegistrationDTO> {
  await ensureCaTableReady();
  const cleanUid = ownerUid.trim();
  const cleanEmail = ownerEmail.trim().toLowerCase();

  const forbiddenKeys = [
    'ca_code',
    'caCode',
    'status',
    'owner_email',
    'ownerEmail',
    'owner_uid',
    'ownerUid',
    'institution_name',
    'institutionName',
    'institution_code',
    'institutionCode',
    'selected_by',
    'selectedBy',
    'selected_at',
    'selectedAt',
    'email_sent_at',
    'emailSentAt',
    'ca_selection_email_sent_at',
    'caSelectionEmailSentAt',
    'custom_answers',
    'customAnswers',
  ];
  for (const k of forbiddenKeys) {
    if (Object.prototype.hasOwnProperty.call(rawBody, k) && rawBody[k] !== undefined) {
      throw new Error(`Editing "${k}" is not permitted.`);
    }
  }

  const [existing] = await db
    .select()
    .from(caRegistrations)
    .where(or(eq(caRegistrations.ownerUid, cleanUid), eq(caRegistrations.ownerEmail, cleanEmail)))
    .limit(1);

  if (!existing) {
    throw new Error('No Campus Ambassador application found for your account.');
  }
  if (existing.status === 'rejected') {
    throw new Error('Rejected applications cannot be edited.');
  }

  const fullName =
    typeof rawBody['fullName'] === 'string'
      ? rawBody['fullName'].trim().slice(0, 120)
      : existing.fullName;
  const className =
    typeof rawBody['className'] === 'string'
      ? rawBody['className'].trim().slice(0, 60)
      : existing.className;
  const rollNo =
    typeof rawBody['rollNo'] === 'string'
      ? rawBody['rollNo'].trim().slice(0, 40)
      : existing.rollNo;

  if (!fullName || fullName.length < 2) {
    throw new Error('Full name is required.');
  }
  if (!className) {
    throw new Error('Class is required.');
  }

  let nextPhotoData = existing.photoData;
  let nextPhotoMime = existing.photoMime;
  let nextPhotoFileId = existing.photoFileId || '';
  let nextPhotoUrl = existing.photoUrl || '';
  let nextPhotoDirectUrl = existing.photoDirectUrl || '';
  let nextPhotoFileName = existing.photoFileName || '';
  let nextPhotoFileSize = Number(existing.photoFileSize) || 0;

  const rawPhoto = typeof rawBody['photoBase64'] === 'string' ? rawBody['photoBase64'].trim() : '';
  const rawPhotoMime = typeof rawBody['photoMime'] === 'string' ? rawBody['photoMime'] : '';
  const rawPhotoUrl = typeof rawBody['photoUrl'] === 'string' ? rawBody['photoUrl'].trim() : '';
  const rawPhotoFileId = typeof rawBody['photoFileId'] === 'string' ? rawBody['photoFileId'].trim() : '';
  const rawPhotoDirectUrl =
    typeof rawBody['photoDirectUrl'] === 'string' ? rawBody['photoDirectUrl'].trim() : '';
  const rawPhotoFileName =
    typeof rawBody['photoFileName'] === 'string' ? rawBody['photoFileName'].trim() : '';
  const rawPhotoFileSize = rawBody['photoFileSize'];

  if (rawPhotoUrl || rawPhotoFileId || rawPhotoDirectUrl) {
    const normalized = normalizeDriveUploadResult({
      fileId: rawPhotoFileId,
      fileUrl: rawPhotoUrl,
      directViewUrl: rawPhotoDirectUrl,
    });
    nextPhotoData = null;
    nextPhotoFileId = normalized.fileId;
    nextPhotoUrl = normalized.fileUrl;
    nextPhotoDirectUrl = normalized.directViewUrl;
    nextPhotoMime = sanitizeMimeType(rawPhotoMime, 'image/jpeg');
    nextPhotoFileSize = sanitizeFileSize(rawPhotoFileSize);
    nextPhotoFileName = rawPhotoFileName
      ? sanitizeStoredFileName(rawPhotoFileName, 'CA Photo')
      : buildStandardizedFileName({
          name: fullName,
          institution: existing.institutionName,
          label: 'CA',
          mimeType: nextPhotoMime,
        });
  } else if (rawPhoto) {
    const parsed = parseValidatedPhoto(rawPhoto, rawPhotoMime);
    nextPhotoData = parsed.buffer;
    nextPhotoMime = parsed.mime;
    nextPhotoFileId = '';
    nextPhotoUrl = '';
    nextPhotoDirectUrl = '';
    nextPhotoFileSize = parsed.buffer.length;
    nextPhotoFileName = buildStandardizedFileName({
      name: fullName,
      institution: existing.institutionName,
      label: 'CA',
      mimeType: parsed.mime,
    });
  } else if (!nextPhotoUrl && !nextPhotoDirectUrl && (!nextPhotoData || nextPhotoData.length === 0)) {
    throw new Error('Applicant photo is required.');
  }

  const [updated] = await db
    .update(caRegistrations)
    .set({
      fullName,
      className,
      rollNo,
      photoData: nextPhotoData,
      photoMime: nextPhotoMime,
      photoFileId: nextPhotoFileId,
      photoUrl: nextPhotoUrl,
      photoDirectUrl: nextPhotoDirectUrl,
      photoFileName: nextPhotoFileName,
      photoFileSize: nextPhotoFileSize,
      updatedAt: new Date(),
    })
    .where(eq(caRegistrations.id, existing.id))
    .returning(caSummarySelection);

  return formatCa(updated!);
}

export async function listCaRegistrationsAdmin(): Promise<CaRegistrationDTO[]> {
  await ensureCaTableReady();
  const [rows, statsMap] = await Promise.all([
    db
      .select(caSummarySelection)
      .from(caRegistrations)
      .orderBy(desc(caRegistrations.createdAt))
      .limit(500),
    getCaReferralStatsMapAdmin(),
  ]);
  return rows.map((row) => formatCaForAdmin(row, statsMap.get(row.id)));
}

export async function updateCaFieldsAdmin(
  caId: number,
  patch: {
    fullName?: string;
    institutionName?: string;
    className?: string;
    rollNo?: string;
    phone?: string;
  },
  actorEmail: string,
  actorUid: string,
): Promise<CaRegistrationDTO> {
  await ensureCaTableReady();
  const [existing] = await db
    .select()
    .from(caRegistrations)
    .where(eq(caRegistrations.id, caId))
    .limit(1);

  if (!existing) {
    throw new Error('Campus Ambassador application not found.');
  }

  const fullName =
    typeof patch.fullName === 'string' && patch.fullName.trim()
      ? patch.fullName.trim().slice(0, 120)
      : existing.fullName;
  const institutionName =
    typeof patch.institutionName === 'string' && patch.institutionName.trim()
      ? patch.institutionName.trim().slice(0, 160)
      : existing.institutionName;
  const institutionNorm = normalizeInstitutionName(institutionName) || existing.institutionNorm;
  // Never overwrite ca_code or institutionCode if caCode is already locked
  const institutionCode = existing.caCode
    ? existing.institutionCode
    : deriveInstitutionCode(institutionName);
  const className =
    typeof patch.className === 'string'
      ? patch.className.trim().slice(0, 60)
      : existing.className;
  const rollNo =
    typeof patch.rollNo === 'string' ? patch.rollNo.trim().slice(0, 40) : existing.rollNo;
  const phone =
    typeof patch.phone === 'string' ? patch.phone.trim().slice(0, 40) : existing.phone;

  const [updated] = await db
    .update(caRegistrations)
    .set({
      fullName,
      institutionName,
      institutionCode,
      institutionNorm,
      className,
      rollNo,
      phone,
      updatedAt: new Date(),
    })
    .where(eq(caRegistrations.id, caId))
    .returning(caSummarySelection);

  await logAuditEvent(
    actorEmail,
    actorUid,
    'edit_ca_application',
    updated!.caCode || updated!.ownerEmail,
    `Edited CA fields for ${updated!.fullName} (${updated!.institutionName})`,
  );

  return formatCaForAdmin(updated!);
}

const inFlightCaEmailIds = new Set<number>();

export async function selectCaRegistrationAdmin(
  caId: number,
  actorEmail: string,
  actorUid: string,
): Promise<{
  ca: CaRegistrationDTO;
  emailSent: boolean;
  alreadySent?: boolean;
  emailSkipped?: boolean;
  emailError?: string;
}> {
  await ensureCaTableReady();

  const selected = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select(caSummarySelection)
      .from(caRegistrations)
      .where(eq(caRegistrations.id, caId))
      .limit(1);

    if (!existing) {
      throw new Error('Campus Ambassador application not found.');
    }

    const now = new Date();
    const instCode = existing.institutionCode || deriveInstitutionCode(existing.institutionName);

    // If permanent ca_code already exists, keep it immutable!
    if (existing.caCode) {
      const [row] = await tx
        .update(caRegistrations)
        .set({
          status: 'selected',
          selectedBy: existing.selectedBy || actorEmail,
          selectedAt: existing.selectedAt || now,
          updatedAt: now,
        })
        .where(eq(caRegistrations.id, caId))
        .returning(caSummarySelection);
      return row!;
    }

    for (let attempt = 0; attempt < MAX_CODE_RETRY_ATTEMPTS; attempt++) {
      const candidateCode = generateCaCode(instCode);
      try {
        const [row] = await tx.transaction(async (sp) =>
          sp
            .update(caRegistrations)
            .set({
              caCode: candidateCode,
              institutionCode: instCode,
              status: 'selected',
              selectedBy: actorEmail,
              selectedAt: now,
              updatedAt: now,
            })
            .where(and(eq(caRegistrations.id, caId), isNull(caRegistrations.caCode)))
            .returning(caSummarySelection),
        );
        if (row) return row;

        // Concurrent request already assigned a permanent ca_code; re-read and preserve it.
        const [reread] = await tx
          .select(caSummarySelection)
          .from(caRegistrations)
          .where(eq(caRegistrations.id, caId))
          .limit(1);
        if (!reread) {
          throw new Error('Campus Ambassador application not found.');
        }
        return reread;
      } catch (err) {
        const pgErr = extractPgError(err);
        if (pgErr.code === '23505') {
          continue;
        }
        throw err;
      }
    }

    throw new CaConflictError(
      'CA_CODE_COLLISION',
      'Could not allocate a unique Campus Ambassador code right now. Please try again.',
    );
  });

  // Idempotency guard: if selection email was already sent once, do NOT auto-resend on Select!
  if (selected.caSelectionEmailSentAt || selected.emailSentAt) {
    await logAuditEvent(
      actorEmail,
      actorUid,
      'select_ca',
      selected.caCode || selected.ownerEmail,
      `Confirmed ${selected.fullName} (${selected.institutionName}); selection email already sent earlier`,
    );
    return {
      ca: formatCaForAdmin(selected),
      emailSent: false,
      alreadySent: true,
    };
  }

  if (inFlightCaEmailIds.has(selected.id)) {
    return {
      ca: formatCaForAdmin(selected),
      emailSent: false,
      alreadySent: true,
    };
  }

  inFlightCaEmailIds.add(selected.id);
  let mailResult: Awaited<ReturnType<typeof sendCaSelectionEmail>>;
  try {
    const settings = await getCaSettings();
    mailResult = await sendCaSelectionEmail({
      toEmail: selected.ownerEmail,
      recipientName: selected.fullName,
      institutionName: selected.institutionName,
      caCode: selected.caCode || '',
      fbGroupUrl: settings.fbGroupUrl,
      subjectTemplate: settings.emailSubject,
      bodyTemplate: settings.emailBodyTemplate,
    });
  } finally {
    inFlightCaEmailIds.delete(selected.id);
  }

  let finalRow = selected;
  if (mailResult.sent) {
    const sentAt = new Date();
    const [stamped] = await db
      .update(caRegistrations)
      .set({
        emailSentAt: sentAt,
        caSelectionEmailSentAt: sentAt,
        updatedAt: sentAt,
      })
      .where(eq(caRegistrations.id, selected.id))
      .returning(caSummarySelection);
    if (stamped) finalRow = stamped;
  }

  await logAuditEvent(
    actorEmail,
    actorUid,
    'select_ca',
    finalRow.caCode || finalRow.ownerEmail,
    `Selected ${finalRow.fullName} (${finalRow.institutionName}); email ${mailResult.sent ? 'sent' : (mailResult.skipped ? 'skipped (' + (mailResult.error || 'unconfigured') + ')' : 'pending (' + (mailResult.error || 'error') + ')')}`,
  );

  return {
    ca: formatCaForAdmin(finalRow),
    emailSent: mailResult.sent,
    emailSkipped: mailResult.skipped,
    emailError: mailResult.error,
  };
}

export async function resendCaSelectionEmailAdmin(
  caId: number,
  actorEmail: string,
  actorUid: string,
): Promise<{ ca: CaRegistrationDTO; emailSent: boolean; emailSkipped?: boolean; emailError?: string }> {
  await ensureCaTableReady();
  const [existing] = await db
    .select(caSummarySelection)
    .from(caRegistrations)
    .where(eq(caRegistrations.id, caId))
    .limit(1);

  if (!existing) {
    throw new Error('Campus Ambassador application not found.');
  }
  if (existing.status !== 'selected' || !existing.caCode) {
    throw new Error('Applicant must be selected with a permanent CA code before sending a selection email.');
  }

  const settings = await getCaSettings();
  const mailResult = await sendCaSelectionEmail({
    toEmail: existing.ownerEmail,
    recipientName: existing.fullName,
    institutionName: existing.institutionName,
    caCode: existing.caCode,
    fbGroupUrl: settings.fbGroupUrl,
    subjectTemplate: settings.emailSubject,
    bodyTemplate: settings.emailBodyTemplate,
  });

  let finalRow = existing;
  if (mailResult.sent) {
    const sentAt = new Date();
    const [stamped] = await db
      .update(caRegistrations)
      .set({
        emailSentAt: sentAt,
        caSelectionEmailSentAt: sentAt,
        updatedAt: sentAt,
      })
      .where(eq(caRegistrations.id, existing.id))
      .returning(caSummarySelection);
    if (stamped) finalRow = stamped;
  }

  await logAuditEvent(
    actorEmail,
    actorUid,
    'resend_ca_email',
    finalRow.caCode || finalRow.ownerEmail,
    `Manual resend CA email to ${finalRow.fullName}: ${mailResult.sent ? 'sent' : (mailResult.error || 'failed')}`,
  );

  return {
    ca: formatCaForAdmin(finalRow),
    emailSent: mailResult.sent,
    emailSkipped: mailResult.skipped,
    emailError: mailResult.error,
  };
}

export async function rejectCaRegistrationAdmin(
  caId: number,
  actorEmail: string,
  actorUid: string,
): Promise<CaRegistrationDTO> {
  await ensureCaTableReady();
  const [existing] = await db
    .select(caSummarySelection)
    .from(caRegistrations)
    .where(eq(caRegistrations.id, caId))
    .limit(1);

  if (!existing) {
    throw new Error('Campus Ambassador application not found.');
  }

  const [updated] = await db
    .update(caRegistrations)
    .set({
      status: 'rejected',
      updatedAt: new Date(),
    })
    .where(eq(caRegistrations.id, caId))
    .returning(caSummarySelection);

  await logAuditEvent(
    actorEmail,
    actorUid,
    'reject_ca',
    updated!.caCode || updated!.ownerEmail,
    `Rejected CA application for ${updated!.fullName} (${updated!.institutionName})`,
  );

  return formatCaForAdmin(updated!);
}
