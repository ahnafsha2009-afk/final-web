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
  validateInstagramUrlOrHandle,
  validateOptionalHttpsUrl,
  validateSafeHttpsUrl,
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

export interface CaFormFieldsConfig {
  timestampInfo: CaFormFieldConfig;
  email: CaFormFieldConfig;
  fullName: CaFormFieldConfig;
  institutionName: CaFormFieldConfig;
  branch: CaFormFieldConfig;
  educationalLevel: CaFormFieldConfig;
  className: CaFormFieldConfig;
  rollNo: CaFormFieldConfig;
  phone: CaFormFieldConfig;
  whatsappNumber: CaFormFieldConfig;
  facebookUrl: CaFormFieldConfig;
  instagramUrl: CaFormFieldConfig;
  socialFollowers: CaFormFieldConfig;
  previousExperience: CaFormFieldConfig;
  caAchievement: CaFormFieldConfig;
  estimatedParticipants: CaFormFieldConfig;
  institutionalClubs: CaFormFieldConfig;
  extraCurricularActivities: CaFormFieldConfig;
  photo: CaFormFieldConfig;
  obacMemberRef: CaFormFieldConfig;
  acknowledgement: CaFormFieldConfig;
}

export interface CaSettingsConfig {
  emailSubject: string;
  emailBodyTemplate: string;
  fbGroupUrl: string;
  formTitle: string;
  formSubtitle: string;
  submitButtonText: string;
  photoWarningText: string;
  photoConfirmText: string;
  acknowledgementText: string;
  formFieldsConfig: CaFormFieldsConfig;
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
  formTitle: 'Apply as Campus Ambassador',
  formSubtitle:
    'Complete all fields below (one application per verified Google account). Selected ambassadors receive their permanent CA code here and via email.',
  submitButtonText: 'Submit CA Application',
  photoWarningText:
    'Important Photo Requirement: Your face must be clearly visible. Please use a clean, clear background—photos where your face is hidden, blurred, or unrecognizable will not be accepted.',
  photoConfirmText: 'I confirm my face is clearly visible with a clean, clear background.',
  acknowledgementText:
    'I declare that all information provided above is true and accurate, and I agree to uphold all 9th NAF 2027 Campus Ambassador guidelines conducted by NDOBAC.',
  formFieldsConfig: {
    timestampInfo: {
      label: 'Timestamp (Auto-generated)',
      placeholder: 'Auto-recorded on submission',
      required: false,
      enabled: true,
    },
    email: {
      label: 'Email address (Verified Google Account)',
      placeholder: 'Verified automatically from your Google account',
      required: true,
      enabled: true,
    },
    fullName: { label: 'Name', placeholder: 'Your full name', required: true, enabled: true },
    institutionName: {
      label: 'Your Institution',
      placeholder: 'e.g. Notre Dame College, Dhaka',
      required: true,
      enabled: true,
    },
    branch: {
      label: 'Branch (If any)',
      placeholder: 'e.g. Main / English Version / Evening (optional)',
      required: false,
      enabled: true,
    },
    educationalLevel: {
      label: 'Educational Level',
      placeholder: 'e.g. Class 11–12 / HSC / Undergraduate',
      required: true,
      enabled: true,
    },
    className: {
      label: 'Educational Level',
      placeholder: 'e.g. Class 11–12 / HSC / Undergraduate',
      required: true,
      enabled: true,
    },
    rollNo: { label: 'Roll No', placeholder: 'e.g. 123456', required: false, enabled: false },
    phone: { label: 'Phone Number', placeholder: '017XXXXXXXX', required: true, enabled: true },
    whatsappNumber: {
      label: 'Whatsapp Number',
      placeholder: '017XXXXXXXX',
      required: true,
      enabled: true,
    },
    facebookUrl: {
      label: 'Facebook Profile URL',
      placeholder: 'https://www.facebook.com/your.profile',
      required: true,
      enabled: true,
    },
    instagramUrl: {
      label: 'Instagram Profile URL',
      placeholder: 'https://www.instagram.com/username or @username',
      required: false,
      enabled: true,
    },
    socialFollowers: {
      label: 'How many followers do you have on your social accounts',
      placeholder: 'e.g. FB 2.4k, IG 1.2k',
      required: false,
      enabled: true,
    },
    previousExperience: {
      label: 'Do you have any previous experience of being a Campus Ambassador?',
      placeholder: 'Share any previous Campus Ambassador roles or write N/A if none...',
      required: false,
      enabled: true,
    },
    caAchievement: {
      label: 'Do you have any achievement as a Campus Ambassador?',
      placeholder: 'Awards, Best CA titles, milestone achievements (optional)',
      required: false,
      enabled: true,
    },
    estimatedParticipants: {
      label: 'How many participants can you bring approximately?',
      placeholder: 'e.g. 25–40 participants',
      required: false,
      enabled: true,
    },
    institutionalClubs: {
      label: 'Are you connected with any Institutional clubs?',
      placeholder: 'Club names and your position/role (if any)',
      required: false,
      enabled: true,
    },
    extraCurricularActivities: {
      label: 'Are you connected with any kind of extra-curricular activities?',
      placeholder: 'Debate, science fairs, volunteering, sports, leadership, etc.',
      required: false,
      enabled: true,
    },
    photo: {
      label: 'Your picture (Original high-res JPG, PNG, WebP, or HEIC)',
      placeholder: '',
      required: true,
      enabled: true,
    },
    obacMemberRef: {
      label: 'OBAC Member Reference (If any)',
      placeholder: 'Optional — Name of referring OBAC member (visible to Admin only)',
      required: false,
      enabled: true,
    },
    acknowledgement: {
      label: 'Acknowledgement',
      placeholder:
        'I declare that all information provided above is true and accurate, and I agree to uphold all 9th NAF 2027 Campus Ambassador guidelines conducted by NDOBAC.',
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
  'branch',
  'educational_level',
  'class_name',
  'roll_no',
  'whatsapp_number',
  'facebook_url',
  'instagram_url',
  'social_followers',
  'previous_experience',
  'ca_achievement',
  'estimated_participants',
  'institutional_clubs',
  'extra_curricular_activities',
  'obac_member_ref',
  'acknowledged',
  'acknowledged_at',
  'custom_answers',
  'photo_data',
  'photo_mime',
  'photo_file_id',
  'photo_url',
  'photo_direct_url',
  'photo_file_name',
  'photo_file_size',
  'referral_count',
  'total_points',
  'ca_selection_email_sent_at',
  'email_sent_at',
  'selected_by',
  'selected_at',
  'rejection_reason',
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
          "branch" text NOT NULL DEFAULT '',
          "educational_level" text NOT NULL DEFAULT '',
          "class_name" text NOT NULL DEFAULT '',
          "roll_no" text NOT NULL DEFAULT '',
          "phone" text NOT NULL DEFAULT '',
          "whatsapp_number" text NOT NULL DEFAULT '',
          "facebook_url" text NOT NULL DEFAULT '',
          "instagram_url" text NOT NULL DEFAULT '',
          "social_followers" text NOT NULL DEFAULT '',
          "previous_experience" text NOT NULL DEFAULT '',
          "ca_achievement" text NOT NULL DEFAULT '',
          "estimated_participants" text NOT NULL DEFAULT '',
          "institutional_clubs" text NOT NULL DEFAULT '',
          "extra_curricular_activities" text NOT NULL DEFAULT '',
          "obac_member_ref" text NOT NULL DEFAULT '',
          "acknowledged" boolean NOT NULL DEFAULT false,
          "acknowledged_at" timestamptz,
          "custom_answers" jsonb NOT NULL DEFAULT '{}'::jsonb,
          "photo_data" bytea,
          "photo_mime" text NOT NULL DEFAULT '',
          "photo_file_id" text NOT NULL DEFAULT '',
          "photo_url" text NOT NULL DEFAULT '',
          "photo_direct_url" text NOT NULL DEFAULT '',
          "photo_file_name" text NOT NULL DEFAULT '',
          "photo_file_size" integer NOT NULL DEFAULT 0,
          "ca_code" text UNIQUE,
          "referral_count" integer NOT NULL DEFAULT 0,
          "total_points" integer NOT NULL DEFAULT 0,
          "status" text NOT NULL DEFAULT 'submitted' CHECK ("status" IN ('submitted', 'selected', 'rejected')),
          "rejection_reason" text NOT NULL DEFAULT '',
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
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "branch" text NOT NULL DEFAULT '';
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "educational_level" text NOT NULL DEFAULT '';
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "class_name" text NOT NULL DEFAULT '';
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "roll_no" text NOT NULL DEFAULT '';
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "whatsapp_number" text NOT NULL DEFAULT '';
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "facebook_url" text NOT NULL DEFAULT '';
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "instagram_url" text NOT NULL DEFAULT '';
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "social_followers" text NOT NULL DEFAULT '';
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "previous_experience" text NOT NULL DEFAULT '';
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "ca_achievement" text NOT NULL DEFAULT '';
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "estimated_participants" text NOT NULL DEFAULT '';
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "institutional_clubs" text NOT NULL DEFAULT '';
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "extra_curricular_activities" text NOT NULL DEFAULT '';
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "obac_member_ref" text NOT NULL DEFAULT '';
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "acknowledged" boolean NOT NULL DEFAULT false;
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "acknowledged_at" timestamptz;
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "custom_answers" jsonb NOT NULL DEFAULT '{}'::jsonb;
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "photo_data" bytea;
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "photo_mime" text NOT NULL DEFAULT '';
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "photo_file_id" text NOT NULL DEFAULT '';
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "photo_url" text NOT NULL DEFAULT '';
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "photo_direct_url" text NOT NULL DEFAULT '';
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "photo_file_name" text NOT NULL DEFAULT '';
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "photo_file_size" integer NOT NULL DEFAULT 0;
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "referral_count" integer NOT NULL DEFAULT 0;
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "total_points" integer NOT NULL DEFAULT 0;
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "email_sent_at" timestamptz;
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "ca_selection_email_sent_at" timestamptz;
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "selected_by" text;
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "selected_at" timestamptz;
          ALTER TABLE "ca_registrations" ADD COLUMN IF NOT EXISTS "rejection_reason" text NOT NULL DEFAULT '';

          UPDATE "ca_registrations"
            SET "educational_level" = "class_name"
            WHERE "educational_level" = '' AND "class_name" <> '';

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
  branch: string;
  educationalLevel: string;
  className: string;
  rollNo: string;
  phone: string;
  whatsappNumber: string;
  facebookUrl: string;
  instagramUrl: string;
  socialFollowers: string;
  previousExperience: string;
  caAchievement: string;
  estimatedParticipants: string;
  institutionalClubs: string;
  extraCurricularActivities: string;
  hasObacMemberRef: boolean;
  acknowledged: boolean;
  acknowledgedAt: string | null;
  customAnswers: Record<string, CaCustomAnswerEntry>;
  hasPhoto: boolean;
  photoMime: string;
  photoFileId: string;
  photoUrl: string;
  photoDirectUrl: string;
  photoFileName: string;
  photoFileSize: number;
  status: CaStatus;
  rejectionReason: string;
  emailSentAt: string | null;
  caSelectionEmailSentAt: string | null;
  selectedBy: string | null;
  selectedAt: string | null;
  createdAt: string;
  updatedAt: string;
  // Admin-only referral fields & metrics — NEVER populated on applicant self-view routes.
  obacMemberRef?: string;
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

interface CaRowShape {
  id: number;
  caCode: string | null;
  ownerEmail: string;
  fullName: string;
  institutionName: string;
  institutionCode: string;
  branch?: string;
  educationalLevel?: string;
  className: string;
  rollNo: string;
  phone: string;
  whatsappNumber?: string;
  facebookUrl?: string;
  instagramUrl?: string;
  socialFollowers?: string;
  previousExperience?: string;
  caAchievement?: string;
  estimatedParticipants?: string;
  institutionalClubs?: string;
  extraCurricularActivities?: string;
  obacMemberRef?: string;
  acknowledged?: boolean;
  acknowledgedAt?: Date | null;
  customAnswers?: unknown;
  photoMime: string;
  photoFileId?: string;
  photoUrl?: string;
  photoDirectUrl?: string;
  photoFileName?: string;
  photoFileSize?: number;
  status: CaStatus;
  rejectionReason?: string;
  emailSentAt: Date | null;
  caSelectionEmailSentAt?: Date | null;
  selectedBy: string | null;
  selectedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  hasPhoto?: boolean;
  photoData?: Buffer | null;
}

function formatCa(row: CaRowShape): CaRegistrationDTO {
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
  const level = (row.educationalLevel || row.className || '').trim();
  return {
    id: row.id,
    caCode: row.status === 'selected' ? row.caCode : null,
    ownerEmail: row.ownerEmail,
    fullName: row.fullName,
    institutionName: row.institutionName,
    institutionCode: row.institutionCode,
    branch: row.branch || '',
    educationalLevel: level,
    className: level,
    rollNo: row.rollNo,
    phone: row.phone,
    whatsappNumber: row.whatsappNumber || '',
    facebookUrl: row.facebookUrl || '',
    instagramUrl: row.instagramUrl || '',
    socialFollowers: row.socialFollowers || '',
    previousExperience: row.previousExperience || '',
    caAchievement: row.caAchievement || '',
    estimatedParticipants: row.estimatedParticipants || '',
    institutionalClubs: row.institutionalClubs || '',
    extraCurricularActivities: row.extraCurricularActivities || '',
    hasObacMemberRef: Boolean(row.obacMemberRef && row.obacMemberRef.trim()),
    acknowledged: Boolean(row.acknowledged),
    acknowledgedAt: row.acknowledgedAt ? row.acknowledgedAt.toISOString() : null,
    customAnswers: normalizeStoredCustomAnswers(row.customAnswers),
    hasPhoto,
    photoMime: row.photoMime || '',
    photoFileId: row.photoFileId || '',
    photoUrl: row.photoUrl || '',
    photoDirectUrl: row.photoDirectUrl || '',
    photoFileName: row.photoFileName || '',
    photoFileSize: Number(row.photoFileSize) || 0,
    status: row.status,
    rejectionReason: row.rejectionReason || '',
    emailSentAt: sentTs ? sentTs.toISOString() : null,
    caSelectionEmailSentAt: sentTs ? sentTs.toISOString() : null,
    selectedBy: row.selectedBy ?? null,
    selectedAt: row.selectedAt ? row.selectedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function formatCaForAdmin(row: CaRowShape, stats?: CaReferralStats): CaRegistrationDTO {
  return {
    ...formatCa(row),
    caCode: row.caCode ?? null,
    obacMemberRef: row.obacMemberRef || '',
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
    key: keyof CaFormFieldsConfig,
    opts?: { forceRequired?: boolean; forceEnabled?: boolean },
  ): CaFormFieldConfig => {
    const def = DEFAULT_CA_SETTINGS.formFieldsConfig[key];
    const fallbackKey = key === 'educationalLevel' ? 'className' : undefined;
    const rawCandidate =
      rawFields[key] && typeof rawFields[key] === 'object'
        ? rawFields[key]
        : fallbackKey && rawFields[fallbackKey] && typeof rawFields[fallbackKey] === 'object'
          ? rawFields[fallbackKey]
          : {};
    const f = rawCandidate as Record<string, unknown>;
    return {
      label:
        typeof f['label'] === 'string' && f['label'].trim()
          ? f['label'].trim().slice(0, 240)
          : def.label,
      placeholder:
        typeof f['placeholder'] === 'string'
          ? f['placeholder'].trim().slice(0, 300)
          : def.placeholder,
      required:
        opts?.forceRequired === true
          ? true
          : typeof f['required'] === 'boolean'
            ? f['required']
            : def.required,
      enabled:
        opts?.forceEnabled === true
          ? true
          : typeof f['enabled'] === 'boolean'
            ? f['enabled']
            : def.enabled !== false,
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

  const educationalLevelCfg = mergeField('educationalLevel');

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
    formTitle:
      typeof src['formTitle'] === 'string' && src['formTitle'].trim()
        ? src['formTitle'].trim().slice(0, 120)
        : DEFAULT_CA_SETTINGS.formTitle,
    formSubtitle:
      typeof src['formSubtitle'] === 'string' && src['formSubtitle'].trim()
        ? src['formSubtitle'].trim().slice(0, 500)
        : DEFAULT_CA_SETTINGS.formSubtitle,
    submitButtonText:
      typeof src['submitButtonText'] === 'string' && src['submitButtonText'].trim()
        ? src['submitButtonText'].trim().slice(0, 80)
        : DEFAULT_CA_SETTINGS.submitButtonText,
    photoWarningText:
      typeof src['photoWarningText'] === 'string' && src['photoWarningText'].trim()
        ? src['photoWarningText'].trim().slice(0, 600)
        : DEFAULT_CA_SETTINGS.photoWarningText,
    photoConfirmText:
      typeof src['photoConfirmText'] === 'string' && src['photoConfirmText'].trim()
        ? src['photoConfirmText'].trim().slice(0, 300)
        : DEFAULT_CA_SETTINGS.photoConfirmText,
    acknowledgementText:
      typeof src['acknowledgementText'] === 'string' && src['acknowledgementText'].trim()
        ? src['acknowledgementText'].trim().slice(0, 600)
        : DEFAULT_CA_SETTINGS.acknowledgementText,
    formFieldsConfig: {
      timestampInfo: mergeField('timestampInfo', { forceEnabled: true }),
      email: mergeField('email', { forceRequired: true, forceEnabled: true }),
      fullName: mergeField('fullName', { forceRequired: true, forceEnabled: true }),
      institutionName: mergeField('institutionName', { forceRequired: true, forceEnabled: true }),
      branch: mergeField('branch'),
      educationalLevel: educationalLevelCfg,
      className: educationalLevelCfg,
      rollNo: mergeField('rollNo'),
      phone: mergeField('phone'),
      whatsappNumber: mergeField('whatsappNumber'),
      facebookUrl: mergeField('facebookUrl'),
      instagramUrl: mergeField('instagramUrl'),
      socialFollowers: mergeField('socialFollowers'),
      previousExperience: mergeField('previousExperience'),
      caAchievement: mergeField('caAchievement'),
      estimatedParticipants: mergeField('estimatedParticipants'),
      institutionalClubs: mergeField('institutionalClubs'),
      extraCurricularActivities: mergeField('extraCurricularActivities'),
      photo: mergeField('photo', { forceRequired: true, forceEnabled: true }),
      obacMemberRef: mergeField('obacMemberRef'),
      acknowledgement: mergeField('acknowledgement', { forceRequired: true, forceEnabled: true }),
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
  const existing = await getCaSettings();
  const patch = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const mergedInput: Record<string, unknown> = {
    ...existing,
    ...patch,
    formFieldsConfig: {
      ...existing.formFieldsConfig,
      ...(patch['formFieldsConfig'] && typeof patch['formFieldsConfig'] === 'object'
        ? (patch['formFieldsConfig'] as Record<string, unknown>)
        : {}),
    },
  };
  const merged = mergeCaSettings(mergedInput);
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
  branch: caRegistrations.branch,
  educationalLevel: caRegistrations.educationalLevel,
  className: caRegistrations.className,
  rollNo: caRegistrations.rollNo,
  phone: caRegistrations.phone,
  whatsappNumber: caRegistrations.whatsappNumber,
  facebookUrl: caRegistrations.facebookUrl,
  instagramUrl: caRegistrations.instagramUrl,
  socialFollowers: caRegistrations.socialFollowers,
  previousExperience: caRegistrations.previousExperience,
  caAchievement: caRegistrations.caAchievement,
  estimatedParticipants: caRegistrations.estimatedParticipants,
  institutionalClubs: caRegistrations.institutionalClubs,
  extraCurricularActivities: caRegistrations.extraCurricularActivities,
  obacMemberRef: caRegistrations.obacMemberRef,
  acknowledged: caRegistrations.acknowledged,
  acknowledgedAt: caRegistrations.acknowledgedAt,
  customAnswers: caRegistrations.customAnswers,
  photoMime: caRegistrations.photoMime,
  photoFileId: caRegistrations.photoFileId,
  photoUrl: caRegistrations.photoUrl,
  photoDirectUrl: caRegistrations.photoDirectUrl,
  photoFileName: caRegistrations.photoFileName,
  photoFileSize: caRegistrations.photoFileSize,
  status: caRegistrations.status,
  rejectionReason: caRegistrations.rejectionReason,
  emailSentAt: caRegistrations.emailSentAt,
  caSelectionEmailSentAt: caRegistrations.caSelectionEmailSentAt,
  selectedBy: caRegistrations.selectedBy,
  selectedAt: caRegistrations.selectedAt,
  createdAt: caRegistrations.createdAt,
  updatedAt: caRegistrations.updatedAt,
};

function cleanPhoneField(raw: unknown, fieldLabel: string, required: boolean): string {
  const val = String(raw || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  if (!val) {
    if (required) throw new Error(`${fieldLabel} is required.`);
    return '';
  }
  const digits = val.replace(/\D/g, '');
  if (digits.length < 6 || !/^[+\d()\s-]{6,40}$/.test(val)) {
    throw new Error(`Please enter a valid ${fieldLabel}.`);
  }
  return val;
}

function cleanShortText(raw: unknown, maxLen: number): string {
  return String(raw || '').trim().replace(/\s+/g, ' ').slice(0, maxLen);
}

function cleanLongText(raw: unknown, maxLen = 4000): string {
  return String(raw || '').trim().slice(0, maxLen);
}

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
    branch?: string;
    educationalLevel?: string;
    className?: string;
    rollNo?: string;
    phone?: string;
    whatsappNumber?: string;
    facebookUrl?: string;
    instagramUrl?: string;
    socialFollowers?: string;
    previousExperience?: string;
    caAchievement?: string;
    estimatedParticipants?: string;
    institutionalClubs?: string;
    extraCurricularActivities?: string;
    obacMemberRef?: string;
    acknowledged?: boolean;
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
  const fullName = cleanShortText(input.fullName, 120);
  const institutionName = cleanShortText(input.institutionName, 160);
  const branch = cleanShortText(input.branch, 120);
  const educationalLevel = cleanShortText(input.educationalLevel || input.className, 80);
  const rollNo = cleanShortText(input.rollNo, 40);

  const fcfg = settings.formFieldsConfig;
  const isFieldRequired = (key: keyof CaFormFieldsConfig): boolean =>
    fcfg[key].enabled !== false && Boolean(fcfg[key].required);

  if (!cleanUid || !cleanEmail) {
    throw new Error('Verified Google account identity is required.');
  }
  if (!fullName || fullName.length < 2) {
    throw new Error(`${fcfg.fullName.label || 'Name'} is required.`);
  }
  if (!institutionName || institutionName.length < 2) {
    throw new Error(`${fcfg.institutionName.label || 'Your Institution'} is required.`);
  }
  if (isFieldRequired('branch') && !branch) {
    throw new Error(`${fcfg.branch.label || 'Branch'} is required.`);
  }
  if (isFieldRequired('educationalLevel') && !educationalLevel) {
    throw new Error(`${fcfg.educationalLevel.label || 'Educational Level'} is required.`);
  }
  if (isFieldRequired('rollNo') && !rollNo) {
    throw new Error(`${fcfg.rollNo.label || 'Roll No'} is required.`);
  }

  const phone = cleanPhoneField(
    input.phone,
    fcfg.phone.label || 'Phone Number',
    isFieldRequired('phone'),
  );
  const whatsappNumber = cleanPhoneField(
    input.whatsappNumber,
    fcfg.whatsappNumber.label || 'Whatsapp Number',
    isFieldRequired('whatsappNumber'),
  );
  const facebookUrl = isFieldRequired('facebookUrl')
    ? validateSafeHttpsUrl(input.facebookUrl, fcfg.facebookUrl.label || 'Facebook Profile URL')
    : validateOptionalHttpsUrl(input.facebookUrl, fcfg.facebookUrl.label || 'Facebook Profile URL');
  const instagramUrl = validateInstagramUrlOrHandle(input.instagramUrl);
  if (isFieldRequired('instagramUrl') && !instagramUrl) {
    throw new Error(`${fcfg.instagramUrl.label || 'Instagram Profile URL'} is required.`);
  }
  const socialFollowers = cleanShortText(input.socialFollowers, 160);
  if (isFieldRequired('socialFollowers') && !socialFollowers) {
    throw new Error(`${fcfg.socialFollowers.label || 'Social Followers'} is required.`);
  }
  const previousExperience = cleanLongText(input.previousExperience, 2500);
  if (isFieldRequired('previousExperience') && !previousExperience) {
    throw new Error(`${fcfg.previousExperience.label || 'Previous CA experience'} is required.`);
  }
  const caAchievement = cleanLongText(input.caAchievement, 2500);
  if (isFieldRequired('caAchievement') && !caAchievement) {
    throw new Error(`${fcfg.caAchievement.label || 'CA achievement'} is required.`);
  }
  const estimatedParticipants = cleanShortText(input.estimatedParticipants, 80);
  if (isFieldRequired('estimatedParticipants') && !estimatedParticipants) {
    throw new Error(`${fcfg.estimatedParticipants.label || 'Estimated participants'} is required.`);
  }
  const institutionalClubs = cleanLongText(input.institutionalClubs, 1500);
  if (isFieldRequired('institutionalClubs') && !institutionalClubs) {
    throw new Error(`${fcfg.institutionalClubs.label || 'Institutional clubs'} is required.`);
  }
  const extraCurricularActivities = cleanLongText(input.extraCurricularActivities, 2500);
  if (isFieldRequired('extraCurricularActivities') && !extraCurricularActivities) {
    throw new Error(`${fcfg.extraCurricularActivities.label || 'Extra-curricular activities'} is required.`);
  }
  const obacMemberRef = cleanShortText(input.obacMemberRef, 120);
  if (isFieldRequired('obacMemberRef') && !obacMemberRef) {
    throw new Error(`${fcfg.obacMemberRef.label || 'OBAC Member Reference'} is required.`);
  }

  if (input.acknowledged !== true) {
    throw new Error('You must confirm the Acknowledgement checkbox before submitting.');
  }
  const acknowledgedAt = new Date();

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
    throw new Error('Your picture is required.');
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
          branch,
          educationalLevel,
          className: educationalLevel,
          rollNo,
          phone,
          whatsappNumber,
          facebookUrl,
          instagramUrl,
          socialFollowers,
          previousExperience,
          caAchievement,
          estimatedParticipants,
          institutionalClubs,
          extraCurricularActivities,
          obacMemberRef,
          acknowledged: true,
          acknowledgedAt,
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
    'acknowledged_at',
    'acknowledgedAt',
    'referral_count',
    'referralCount',
    'total_points',
    'totalPoints',
    'rejection_reason',
    'rejectionReason',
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
  const wasRejected = existing.status === 'rejected';

  const fullName =
    typeof rawBody['fullName'] === 'string'
      ? cleanShortText(rawBody['fullName'], 120)
      : existing.fullName;
  const branch =
    typeof rawBody['branch'] === 'string' ? cleanShortText(rawBody['branch'], 120) : existing.branch;
  const rawLevel =
    typeof rawBody['educationalLevel'] === 'string'
      ? rawBody['educationalLevel']
      : typeof rawBody['className'] === 'string'
        ? rawBody['className']
        : undefined;
  const educationalLevel =
    rawLevel !== undefined
      ? cleanShortText(rawLevel, 80)
      : existing.educationalLevel || existing.className;
  const rollNo =
    typeof rawBody['rollNo'] === 'string' ? cleanShortText(rawBody['rollNo'], 40) : existing.rollNo;
  const settings = await getCaSettings();
  const fcfg = settings.formFieldsConfig;
  const reqPhone = fcfg.phone.enabled !== false && Boolean(fcfg.phone.required);
  const reqWa = fcfg.whatsappNumber.enabled !== false && Boolean(fcfg.whatsappNumber.required);
  const reqEdu = fcfg.educationalLevel.enabled !== false && Boolean(fcfg.educationalLevel.required);

  const phone =
    typeof rawBody['phone'] === 'string'
      ? cleanPhoneField(rawBody['phone'], fcfg.phone.label || 'Phone Number', reqPhone)
      : existing.phone;
  const whatsappNumber =
    typeof rawBody['whatsappNumber'] === 'string'
      ? cleanPhoneField(rawBody['whatsappNumber'], fcfg.whatsappNumber.label || 'Whatsapp Number', reqWa)
      : existing.whatsappNumber;
  const facebookUrl =
    typeof rawBody['facebookUrl'] === 'string'
      ? (fcfg.facebookUrl.enabled !== false && Boolean(fcfg.facebookUrl.required)
          ? validateSafeHttpsUrl(rawBody['facebookUrl'], fcfg.facebookUrl.label || 'Facebook Profile URL')
          : validateOptionalHttpsUrl(rawBody['facebookUrl'], fcfg.facebookUrl.label || 'Facebook Profile URL'))
      : existing.facebookUrl;
  const instagramUrl =
    typeof rawBody['instagramUrl'] === 'string'
      ? validateInstagramUrlOrHandle(rawBody['instagramUrl'])
      : existing.instagramUrl;
  const socialFollowers =
    typeof rawBody['socialFollowers'] === 'string'
      ? cleanShortText(rawBody['socialFollowers'], 160)
      : existing.socialFollowers;
  const previousExperience =
    typeof rawBody['previousExperience'] === 'string'
      ? cleanLongText(rawBody['previousExperience'], 2500)
      : existing.previousExperience;
  const caAchievement =
    typeof rawBody['caAchievement'] === 'string'
      ? cleanLongText(rawBody['caAchievement'], 2500)
      : existing.caAchievement;
  const estimatedParticipants =
    typeof rawBody['estimatedParticipants'] === 'string'
      ? cleanShortText(rawBody['estimatedParticipants'], 80)
      : existing.estimatedParticipants;
  const institutionalClubs =
    typeof rawBody['institutionalClubs'] === 'string'
      ? cleanLongText(rawBody['institutionalClubs'], 1500)
      : existing.institutionalClubs;
  const extraCurricularActivities =
    typeof rawBody['extraCurricularActivities'] === 'string'
      ? cleanLongText(rawBody['extraCurricularActivities'], 2500)
      : existing.extraCurricularActivities;

  if (!fullName || fullName.length < 2) {
    throw new Error(`${fcfg.fullName.label || 'Name'} is required.`);
  }
  if (reqEdu && !educationalLevel) {
    throw new Error(`${fcfg.educationalLevel.label || 'Educational Level'} is required.`);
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
    throw new Error('Applicant picture is required.');
  }

  let nextCustomAnswers = normalizeStoredCustomAnswers(existing.customAnswers);
  if (
    rawBody['customAnswers'] &&
    typeof rawBody['customAnswers'] === 'object' &&
    !Array.isArray(rawBody['customAnswers'])
  ) {
    const incoming = rawBody['customAnswers'] as Record<string, unknown>;
    const merged: Record<string, CaCustomAnswerEntry> = { ...nextCustomAnswers };
    for (const q of settings.customQuestions) {
      if (!q.enabled) continue;
      if (Object.prototype.hasOwnProperty.call(incoming, q.id)) {
        const rawVal = incoming[q.id];
        const ans = typeof rawVal === 'string' ? rawVal.trim().slice(0, 50_000) : '';
        if (q.required && !ans) {
          throw new Error(`${q.label} is required.`);
        }
        if (ans) {
          merged[q.id] = { label: q.label, answer: ans };
        } else {
          delete merged[q.id];
        }
      }
    }
    nextCustomAnswers = merged;
  }

  const [updated] = await db
    .update(caRegistrations)
    .set({
      fullName,
      branch,
      educationalLevel,
      className: educationalLevel,
      rollNo,
      phone,
      whatsappNumber,
      facebookUrl,
      instagramUrl,
      socialFollowers,
      previousExperience,
      caAchievement,
      estimatedParticipants,
      institutionalClubs,
      extraCurricularActivities,
      customAnswers: nextCustomAnswers,
      photoData: nextPhotoData,
      photoMime: nextPhotoMime,
      photoFileId: nextPhotoFileId,
      photoUrl: nextPhotoUrl,
      photoDirectUrl: nextPhotoDirectUrl,
      photoFileName: nextPhotoFileName,
      photoFileSize: nextPhotoFileSize,
      ...(wasRejected ? { status: 'submitted' as CaStatus, rejectionReason: '' } : {}),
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
      .limit(1000),
    getCaReferralStatsMapAdmin(),
  ]);
  return rows.map((row) => formatCaForAdmin(row, statsMap.get(row.id)));
}

export async function updateCaFieldsAdmin(
  caId: number,
  patch: {
    fullName?: string;
    institutionName?: string;
    branch?: string;
    educationalLevel?: string;
    className?: string;
    rollNo?: string;
    phone?: string;
    whatsappNumber?: string;
    facebookUrl?: string;
    instagramUrl?: string;
    socialFollowers?: string;
    previousExperience?: string;
    caAchievement?: string;
    estimatedParticipants?: string;
    institutionalClubs?: string;
    extraCurricularActivities?: string;
    obacMemberRef?: string;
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
      ? cleanShortText(patch.fullName, 120)
      : existing.fullName;
  const institutionName =
    typeof patch.institutionName === 'string' && patch.institutionName.trim()
      ? cleanShortText(patch.institutionName, 160)
      : existing.institutionName;
  const institutionNorm = normalizeInstitutionName(institutionName) || existing.institutionNorm;
  // Never overwrite ca_code or institutionCode if caCode is already locked
  const institutionCode = existing.caCode
    ? existing.institutionCode
    : deriveInstitutionCode(institutionName);
  const branch =
    typeof patch.branch === 'string' ? cleanShortText(patch.branch, 120) : existing.branch;
  const levelInput =
    typeof patch.educationalLevel === 'string'
      ? patch.educationalLevel
      : typeof patch.className === 'string'
        ? patch.className
        : undefined;
  const educationalLevel =
    levelInput !== undefined
      ? cleanShortText(levelInput, 80)
      : existing.educationalLevel || existing.className;
  const rollNo =
    typeof patch.rollNo === 'string' ? cleanShortText(patch.rollNo, 40) : existing.rollNo;
  const phone =
    typeof patch.phone === 'string'
      ? cleanPhoneField(patch.phone, 'Phone Number', false)
      : existing.phone;
  const whatsappNumber =
    typeof patch.whatsappNumber === 'string'
      ? cleanPhoneField(patch.whatsappNumber, 'Whatsapp Number', false)
      : existing.whatsappNumber;
  const facebookUrl =
    typeof patch.facebookUrl === 'string'
      ? validateOptionalHttpsUrl(patch.facebookUrl, 'Facebook Profile URL')
      : existing.facebookUrl;
  const instagramUrl =
    typeof patch.instagramUrl === 'string'
      ? validateInstagramUrlOrHandle(patch.instagramUrl)
      : existing.instagramUrl;
  const socialFollowers =
    typeof patch.socialFollowers === 'string'
      ? cleanShortText(patch.socialFollowers, 160)
      : existing.socialFollowers;
  const previousExperience =
    typeof patch.previousExperience === 'string'
      ? cleanLongText(patch.previousExperience, 2500)
      : existing.previousExperience;
  const caAchievement =
    typeof patch.caAchievement === 'string'
      ? cleanLongText(patch.caAchievement, 2500)
      : existing.caAchievement;
  const estimatedParticipants =
    typeof patch.estimatedParticipants === 'string'
      ? cleanShortText(patch.estimatedParticipants, 80)
      : existing.estimatedParticipants;
  const institutionalClubs =
    typeof patch.institutionalClubs === 'string'
      ? cleanLongText(patch.institutionalClubs, 1500)
      : existing.institutionalClubs;
  const extraCurricularActivities =
    typeof patch.extraCurricularActivities === 'string'
      ? cleanLongText(patch.extraCurricularActivities, 2500)
      : existing.extraCurricularActivities;
  const obacMemberRef =
    typeof patch.obacMemberRef === 'string'
      ? cleanShortText(patch.obacMemberRef, 120)
      : existing.obacMemberRef;

  const [updated] = await db
    .update(caRegistrations)
    .set({
      fullName,
      institutionName,
      institutionCode,
      institutionNorm,
      branch,
      educationalLevel,
      className: educationalLevel,
      rollNo,
      phone,
      whatsappNumber,
      facebookUrl,
      instagramUrl,
      socialFollowers,
      previousExperience,
      caAchievement,
      estimatedParticipants,
      institutionalClubs,
      extraCurricularActivities,
      obacMemberRef,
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

export const CA_BACKUP_HEADERS = [
  'Timestamp',
  'Email address',
  'Name',
  'Your Institution',
  'Branch (If any)',
  'Educational Level',
  'Phone Number',
  'Whatsapp Number',
  'Facebook Profile URL',
  'Instagram Profile URL',
  'Social Followers',
  'Previous CA Experience',
  'CA Achievement',
  'Estimated Participants',
  'Institutional Clubs',
  'Extra-Curricular Activities',
  'Picture File Name',
  'Picture Drive Link',
  'OBAC Member Reference',
  'Acknowledgement',
  'Acknowledged At',
  'Status',
  'CA Code',
  'Selection Email Sent At',
  'Referrals Count',
  'Referral Points',
] as const;

export function caDtoToBackupRow(ca: CaRegistrationDTO): string[] {
  const emailSent = ca.caSelectionEmailSentAt || ca.emailSentAt || '';
  return [
    ca.createdAt,
    ca.ownerEmail,
    ca.fullName,
    ca.institutionName,
    ca.branch || '',
    ca.educationalLevel || ca.className || '',
    ca.phone || '',
    ca.whatsappNumber || '',
    ca.facebookUrl || '',
    ca.instagramUrl || '',
    ca.socialFollowers || '',
    ca.previousExperience || '',
    ca.caAchievement || '',
    ca.estimatedParticipants || '',
    ca.institutionalClubs || '',
    ca.extraCurricularActivities || '',
    ca.photoFileName || '',
    ca.photoUrl || ca.photoDirectUrl || '',
    ca.obacMemberRef || '',
    ca.acknowledged ? 'Acknowledged' : 'No',
    ca.acknowledgedAt || '',
    ca.status,
    ca.caCode || '',
    emailSent,
    String(ca.referralCount ?? 0),
    String(ca.totalPoints ?? 0),
  ];
}

export async function buildCaExportSnapshotAdmin(): Promise<{
  headers: readonly string[];
  rows: string[][];
  total: number;
}> {
  const list = await listCaRegistrationsAdmin();
  return {
    headers: CA_BACKUP_HEADERS,
    rows: list.map(caDtoToBackupRow),
    total: list.length,
  };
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
          rejectionReason: '',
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
              rejectionReason: '',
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
  reason?: string,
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

  const cleanReason = typeof reason === 'string' ? reason.trim().slice(0, 600) : '';

  const [updated] = await db
    .update(caRegistrations)
    .set({
      status: 'rejected',
      rejectionReason: cleanReason,
      updatedAt: new Date(),
    })
    .where(eq(caRegistrations.id, caId))
    .returning(caSummarySelection);

  await logAuditEvent(
    actorEmail,
    actorUid,
    'reject_ca',
    updated!.caCode || updated!.ownerEmail,
    `Rejected CA application for ${updated!.fullName} (${updated!.institutionName})${cleanReason ? ` — Reason: ${cleanReason}` : ''}`,
  );

  return formatCaForAdmin(updated!);
}
