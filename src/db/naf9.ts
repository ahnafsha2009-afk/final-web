import crypto from 'crypto';
import QRCode from 'qrcode';
import { and, asc, desc, eq, inArray, ne, or } from 'drizzle-orm';
import { db, ensureTicketSecurityColumns, primaryPool } from './index.ts';
import { naf9Registrations, naf9Submissions, participants, paymentMethods, referralPointLedger } from './schema.ts';
import { logAuditEvent } from './access.ts';
import { generateQrJti, signOpaqueQrJti } from '../lib/qr-sign.ts';
import { sendEventTicketEmail } from '../lib/mailer.ts';
import {
  buildStandardizedFileName,
  normalizeDriveUploadResult,
  sanitizeFileSize,
  sanitizeMimeType,
  sanitizeStoredFileName,
} from '../lib/drive-upload.ts';
import {
  awardReferralPointsTx,
  ensureReferralSchemaReady,
  recomputeCaTotalsTx,
  recomputeClubMemberTotalsTx,
  reverseReferralPointsTx,
  sanitizeClubMemberRef,
  validateOptionalCaReferralCode,
} from './referrals.ts';

export const MAX_SUBMISSION_BYTES = 5 * 1024 * 1024; // Legacy DB octet_length limit only

let submissionsSchemaEnsurePromise: Promise<void> | null = null;

export async function ensureSubmissionsDriveColumns(): Promise<void> {
  if (!submissionsSchemaEnsurePromise) {
    submissionsSchemaEnsurePromise = (async () => {
      try {
        const colRes = await primaryPool.query(
          `SELECT column_name
           FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'naf9_submissions'`,
        );
        const existing = new Set(
          (colRes.rows || []).map((r) => String((r as Record<string, unknown>)['column_name'] || '')),
        );
        if (!existing.has('drive_file_id') || !existing.has('direct_view_url')) {
          await primaryPool.query(`
            DO $$
            BEGIN
              ALTER TABLE "naf9_submissions" ADD COLUMN IF NOT EXISTS "drive_file_id" text NOT NULL DEFAULT '';
              ALTER TABLE "naf9_submissions" ADD COLUMN IF NOT EXISTS "direct_view_url" text NOT NULL DEFAULT '';
              ALTER TABLE "naf9_submissions" DROP CONSTRAINT IF EXISTS "chk_submission_payload";
              ALTER TABLE "naf9_submissions"
                ADD CONSTRAINT "chk_submission_payload"
                CHECK (
                  (btrim("drive_url") <> '')
                  OR ("kind" = 'file' AND "file_data" IS NOT NULL AND octet_length("file_data") <= 5242880)
                );
            END
            $$;
          `);
        }
      } catch {
        /* ignore if DDL is managed externally */
      }
    })().catch((err) => {
      submissionsSchemaEnsurePromise = null;
      throw err;
    });
  }
  await submissionsSchemaEnsurePromise;
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomToken(len: number): string {
  const bytes = crypto.randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) {
    out += ALPHABET[bytes[i]! % ALPHABET.length];
  }
  return out;
}

const TICKET_ALPHANUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

function randomAlphanum(len: number): string {
  let out = '';
  for (let i = 0; i < len; i++) {
    out += TICKET_ALPHANUM[crypto.randomInt(0, TICKET_ALPHANUM.length)]!;
  }
  return out;
}

export function generateRegId(): string {
  return `REG-${randomToken(6)}`;
}

export function generateUnifiedTicketId(segmentTitle = ''): string {
  const cleanFirst = segmentTitle.replace(/[^A-Za-z0-9]/g, '').charAt(0).toUpperCase() || 'N';
  return `NAF-2027-03-${cleanFirst}-${randomAlphanum(4)}`;
}

export function isLensationSegment(segmentTitle: string, segmentId = ''): boolean {
  const a = segmentTitle.trim().toLowerCase();
  const b = segmentId.trim().toLowerCase();
  return a.includes('lensation') || b.includes('lensation');
}

function validateDriveUrl(raw: string): string {
  const trimmed = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Please enter a valid https:// Google Drive or file link.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Only secure https:// links are allowed.');
  }
  return parsed.toString().slice(0, 500);
}

function sanitizeFileName(raw: string): string {
  const base = raw.replace(/[\r\n"/\\<>:|?*]+/g, '_').trim();
  return (base || 'submission').slice(0, 140);
}

export interface SubmissionMeta {
  id: number;
  registrationId: number;
  kind: 'file' | 'drive_link';
  fileName: string;
  mimeType: string;
  fileSize: number;
  driveUrl: string;
  driveFileId: string;
  directViewUrl: string;
  createdAt: string;
}

function formatSubmissionMeta(row: {
  id: number;
  registrationId: number;
  kind: 'file' | 'drive_link';
  fileName: string;
  mimeType: string;
  fileSize: number;
  driveUrl: string;
  driveFileId?: string;
  directViewUrl?: string;
  createdAt: Date;
}): SubmissionMeta {
  return {
    id: row.id,
    registrationId: row.registrationId,
    kind: row.kind,
    fileName: row.fileName,
    mimeType: row.mimeType,
    fileSize: Number(row.fileSize) || 0,
    driveUrl: row.driveUrl,
    driveFileId: row.driveFileId || '',
    directViewUrl: row.directViewUrl || '',
    createdAt: row.createdAt.toISOString(),
  };
}

async function syncUnifiedParticipantPass(ownerUid: string) {
  await ensureTicketSecurityColumns();
  const userRegs = await db
    .select()
    .from(naf9Registrations)
    .where(eq(naf9Registrations.ownerUid, ownerUid))
    .orderBy(desc(naf9Registrations.createdAt));

  const verifiedRegs = userRegs.filter((r) => r.status === 'verified');
  if (verifiedRegs.length === 0) {
    // Cancel any existing un-scanned pass so rejected/deleted participants cannot enter at the gate
    await db
      .update(participants)
      .set({
        status: 'cancelled',
        segments: [],
        updatedAt: new Date(),
      })
      .where(and(eq(participants.ownerUid, ownerUid), ne(participants.status, 'checked_in')));
    return null;
  }

  const primary = verifiedRegs[0]!;
  const uniqueSegments = [...new Set(verifiedRegs.map((r) => r.segmentTitle))];

  // Reuse an existing unified ticket ID for this owner if one already exists
  let ticketId =
    verifiedRegs.find((r) => r.ticketId)?.ticketId ||
    userRegs.find((r) => r.ticketId)?.ticketId ||
    null;

  if (!ticketId) {
    const existingPass = await db
      .select({ ticketId: participants.ticketId })
      .from(participants)
      .where(eq(participants.ownerUid, ownerUid))
      .limit(1);
    ticketId = existingPass[0]?.ticketId || null;
  }

  if (ticketId) {
    const [existingPart] = await db
      .select()
      .from(participants)
      .where(eq(participants.ticketId, ticketId))
      .limit(1);

    if (existingPart) {
      await db
        .update(participants)
        .set({
          ownerUid,
          participantName: primary.participantName,
          institutionName: primary.institutionName,
          classBatch: primary.classBatch,
          email: primary.ownerEmail,
          phone: primary.phone,
          segments: uniqueSegments,
          paymentMethod: primary.paymentMethod,
          trxId: primary.trxId,
          teamMembers: primary.teamMembers,
          qrJti: existingPart.qrJti || generateQrJti(),
          qrRevoked: false,
          status: existingPart.status === 'checked_in' ? 'checked_in' : 'verified',
          updatedAt: new Date(),
        })
        .where(eq(participants.id, existingPart.id));
    } else {
      await db.insert(participants).values({
        ticketId,
        regId: primary.regId,
        ownerUid,
        participantName: primary.participantName,
        institutionName: primary.institutionName,
        classBatch: primary.classBatch,
        email: primary.ownerEmail,
        phone: primary.phone,
        segments: uniqueSegments,
        paymentMethod: primary.paymentMethod,
        trxId: primary.trxId,
        teamMembers: primary.teamMembers,
        qrJti: generateQrJti(),
        qrRevoked: false,
        status: 'verified',
      });
    }
  } else {
    let insertedTicket: string | null = null;
    for (let attempt = 0; attempt < 10; attempt++) {
      const candidateTicketId = generateUnifiedTicketId(primary.segmentTitle);
      try {
        await db.insert(participants).values({
          ticketId: candidateTicketId,
          regId: primary.regId,
          ownerUid,
          participantName: primary.participantName,
          institutionName: primary.institutionName,
          classBatch: primary.classBatch,
          email: primary.ownerEmail,
          phone: primary.phone,
          segments: uniqueSegments,
          paymentMethod: primary.paymentMethod,
          trxId: primary.trxId,
          teamMembers: primary.teamMembers,
          qrJti: generateQrJti(),
          qrRevoked: false,
          status: 'verified',
        });
        insertedTicket = candidateTicketId;
        break;
      } catch (err) {
        const pgCode =
          (err as { code?: string; cause?: { code?: string } })?.code ||
          (err as { cause?: { code?: string } })?.cause?.code;
        if (pgCode === '23505' && attempt < 9) {
          continue;
        }
        throw err;
      }
    }
    if (!insertedTicket) {
      throw new Error('Could not allocate a unique ticket ID.');
    }
    ticketId = insertedTicket;
  }

  // Attach the unified ticketId AFTER the participants row exists (satisfies strict FK constraint)
  const verifiedIds = verifiedRegs.map((r) => r.id);
  await db
    .update(naf9Registrations)
    .set({ ticketId, updatedAt: new Date() })
    .where(inArray(naf9Registrations.id, verifiedIds));

  return ticketId;
}

const inFlightTicketEmails = new Set<string>();

export async function dispatchEventTicketEmail(
  ticketId: string,
  options: { forceResend?: boolean } = {},
): Promise<{
  emailSent: boolean;
  alreadySent?: boolean;
  emailSkipped?: boolean;
  emailError?: string;
}> {
  await ensureTicketSecurityColumns();
  const cleanTicketId = ticketId.trim().toUpperCase();
  if (!cleanTicketId) {
    return { emailSent: false, emailError: 'Ticket ID missing.' };
  }

  if (inFlightTicketEmails.has(cleanTicketId)) {
    return { emailSent: false, alreadySent: true };
  }

  const [part] = await db
    .select()
    .from(participants)
    .where(eq(participants.ticketId, cleanTicketId))
    .limit(1);

  if (!part || part.status === 'cancelled' || part.qrRevoked) {
    return { emailSent: false, emailError: 'Active participant pass not found.' };
  }

  if (!options.forceResend && part.ticketEmailSentAt) {
    return { emailSent: false, alreadySent: true };
  }

  let qrJti = part.qrJti || '';
  if (!qrJti) {
    qrJti = generateQrJti();
    await db
      .update(participants)
      .set({ qrJti, updatedAt: new Date() })
      .where(eq(participants.id, part.id));
  }

  const verifiedRegs = part.ownerUid
    ? await db
        .select()
        .from(naf9Registrations)
        .where(and(eq(naf9Registrations.ownerUid, part.ownerUid), eq(naf9Registrations.status, 'verified')))
    : [];

  const toEmail = (part.email || verifiedRegs[0]?.ownerEmail || '').trim().toLowerCase();
  if (!toEmail) {
    return { emailSent: false, emailError: 'No participant email address on file.' };
  }

  const totalPaid = verifiedRegs.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
  const segments =
    Array.isArray(part.segments) && part.segments.length > 0
      ? part.segments
      : [...new Set(verifiedRegs.map((r) => r.segmentTitle).filter(Boolean))];

  inFlightTicketEmails.add(cleanTicketId);
  let mailResult: Awaited<ReturnType<typeof sendEventTicketEmail>>;
  try {
    const qrPayload = signOpaqueQrJti(qrJti);
    const qrPngBuffer = await QRCode.toBuffer(qrPayload, {
      type: 'png',
      width: 320,
      margin: 2,
      errorCorrectionLevel: 'M',
    });
    mailResult = await sendEventTicketEmail({
      toEmail,
      participantName: part.participantName,
      institutionName: part.institutionName,
      segments,
      ticketId: part.ticketId,
      totalPaid,
      qrPngBuffer,
    });
  } finally {
    inFlightTicketEmails.delete(cleanTicketId);
  }

  if (mailResult.sent) {
    const sentAt = new Date();
    await db
      .update(participants)
      .set({ ticketEmailSentAt: sentAt, updatedAt: sentAt })
      .where(eq(participants.id, part.id));

    await db
      .update(naf9Registrations)
      .set({ ticketEmailSentAt: sentAt, updatedAt: sentAt })
      .where(eq(naf9Registrations.ticketId, part.ticketId));
  }

  return {
    emailSent: mailResult.sent,
    emailSkipped: mailResult.skipped,
    emailError: mailResult.error,
  };
}

export interface PaymentMethodDTO {
  id: number;
  code: string;
  name: string;
  accountNumber: string;
  accountType: string;
  instructions: string;
  requireTrxId: boolean;
  trxMinLen: number;
  trxMaxLen: number;
  trxRegex: string;
  trxPlaceholder: string;
  enabled: boolean;
  sortOrder: number;
}

const DEFAULT_PAYMENT_METHODS: Array<Omit<PaymentMethodDTO, 'id'>> = [
  {
    code: 'bkash',
    name: 'bKash',
    accountNumber: '',
    accountType: 'Send Money',
    instructions: 'Send the exact fee to our bKash number and enter the 10-character TrxID.',
    requireTrxId: true,
    trxMinLen: 10,
    trxMaxLen: 10,
    trxRegex: '^[A-Z0-9]{10}$',
    trxPlaceholder: '9B4K7L2M8P',
    enabled: true,
    sortOrder: 1,
  },
  {
    code: 'nagad',
    name: 'Nagad',
    accountNumber: '',
    accountType: 'Send Money',
    instructions: 'Send the exact fee via Nagad and enter the Transaction ID.',
    requireTrxId: true,
    trxMinLen: 8,
    trxMaxLen: 16,
    trxRegex: '^[A-Z0-9]{8,16}$',
    trxPlaceholder: '71A2B3C4',
    enabled: true,
    sortOrder: 2,
  },
  {
    code: 'cash-desk',
    name: 'Campus Cash Desk',
    accountNumber: '',
    accountType: 'In Person',
    instructions: 'Pay in person at the NDOBAC campus booth. Receipt ID is optional.',
    requireTrxId: false,
    trxMinLen: 0,
    trxMaxLen: 40,
    trxRegex: '^[A-Z0-9]*$',
    trxPlaceholder: 'Optional receipt ID',
    enabled: true,
    sortOrder: 3,
  },
];

function slugifyMethodCode(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

function sanitizeTrxRegex(raw: string, fallback = '^[A-Z0-9]{10}$'): string {
  const candidate = (raw || '').trim();
  if (!candidate) return fallback;
  if (candidate.length > 80) {
    throw new Error('TrxID regex pattern is too long (max 80 characters).');
  }
  // Reject obvious nested quantifier ReDoS patterns
  if (/\([^)]*[+*][^)]*\)[+*]/.test(candidate)) {
    throw new Error('TrxID regex pattern is unsafe. Use simple patterns like ^[A-Z0-9]{10}$.');
  }
  try {
    new RegExp(candidate);
  } catch {
    throw new Error('TrxID regex pattern is invalid.');
  }
  return candidate;
}

export function normalizeTrxId(raw: string): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 40);
}

function toPaymentMethodDTO(row: typeof paymentMethods.$inferSelect): PaymentMethodDTO {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    accountNumber: row.accountNumber,
    accountType: row.accountType,
    instructions: row.instructions,
    requireTrxId: row.requireTrxId,
    trxMinLen: row.trxMinLen,
    trxMaxLen: row.trxMaxLen,
    trxRegex: row.trxRegex,
    trxPlaceholder: row.trxPlaceholder,
    enabled: row.enabled,
    sortOrder: row.sortOrder,
  };
}

async function ensureDefaultPaymentMethods(): Promise<void> {
  const existing = await db.select({ id: paymentMethods.id }).from(paymentMethods).limit(1);
  if (existing.length > 0) return;
  for (const m of DEFAULT_PAYMENT_METHODS) {
    await db.insert(paymentMethods).values(m).onConflictDoNothing();
  }
}

export async function listPublicPaymentMethods(): Promise<PaymentMethodDTO[]> {
  await ensureDefaultPaymentMethods();
  const rows = await db
    .select()
    .from(paymentMethods)
    .where(eq(paymentMethods.enabled, true))
    .orderBy(asc(paymentMethods.sortOrder), asc(paymentMethods.id));
  return rows.map(toPaymentMethodDTO);
}

export async function listAllPaymentMethodsAdmin(): Promise<PaymentMethodDTO[]> {
  await ensureDefaultPaymentMethods();
  const rows = await db
    .select()
    .from(paymentMethods)
    .orderBy(asc(paymentMethods.sortOrder), asc(paymentMethods.id));
  return rows.map(toPaymentMethodDTO);
}

export async function createPaymentMethodAdmin(
  input: {
    name: string;
    accountNumber?: string;
    accountType?: string;
    instructions?: string;
    requireTrxId?: boolean;
    trxMinLen?: number;
    trxMaxLen?: number;
    trxRegex?: string;
    trxPlaceholder?: string;
    enabled?: boolean;
    sortOrder?: number;
  },
  actorEmail: string,
  actorUid: string,
): Promise<PaymentMethodDTO> {
  await ensureDefaultPaymentMethods();
  const name = String(input.name || '').trim().slice(0, 60);
  if (!name) throw new Error('Payment method name is required.');
  const code = slugifyMethodCode(name);
  if (!code) throw new Error('Payment method name must contain letters or numbers.');

  const requireTrxId = input.requireTrxId !== false;
  const trxMinLen = Math.max(0, Math.min(40, Math.round(Number(input.trxMinLen ?? (requireTrxId ? 10 : 0)) || 0)));
  const trxMaxLen = Math.max(trxMinLen, Math.min(40, Math.round(Number(input.trxMaxLen ?? (requireTrxId ? 10 : 40)) || 10)));
  const defaultRegex = requireTrxId
    ? (trxMinLen === trxMaxLen ? `^[A-Z0-9]{${trxMinLen}}$` : `^[A-Z0-9]{${trxMinLen},${trxMaxLen}}$`)
    : '^[A-Z0-9]*$';
  const trxRegex = sanitizeTrxRegex(String(input.trxRegex || ''), defaultRegex);

  const [created] = await db
    .insert(paymentMethods)
    .values({
      code,
      name,
      accountNumber: String(input.accountNumber || '').trim().slice(0, 60),
      accountType: String(input.accountType || 'Send Money').trim().slice(0, 40),
      instructions: String(input.instructions || '').trim().slice(0, 300),
      requireTrxId,
      trxMinLen,
      trxMaxLen,
      trxRegex,
      trxPlaceholder: String(input.trxPlaceholder || '9B4K7L2M8P').trim().slice(0, 40),
      enabled: input.enabled !== false,
      sortOrder: Math.max(0, Math.min(999, Math.round(Number(input.sortOrder ?? 10) || 10))),
    })
    .returning();

  await logAuditEvent(actorEmail, actorUid, 'create_payment_method', name, `Added method ${name} (${trxRegex})`);
  return toPaymentMethodDTO(created);
}

export async function updatePaymentMethodAdmin(
  id: number,
  patch: {
    name?: string;
    accountNumber?: string;
    accountType?: string;
    instructions?: string;
    requireTrxId?: boolean;
    trxMinLen?: number;
    trxMaxLen?: number;
    trxRegex?: string;
    trxPlaceholder?: string;
    enabled?: boolean;
    sortOrder?: number;
  },
  actorEmail: string,
  actorUid: string,
): Promise<PaymentMethodDTO> {
  const [existing] = await db.select().from(paymentMethods).where(eq(paymentMethods.id, id)).limit(1);
  if (!existing) throw new Error('Payment method not found.');

  const name = typeof patch.name === 'string' && patch.name.trim() ? patch.name.trim().slice(0, 60) : existing.name;
  const requireTrxId = typeof patch.requireTrxId === 'boolean' ? patch.requireTrxId : existing.requireTrxId;
  const trxMinLen =
    patch.trxMinLen !== undefined
      ? Math.max(0, Math.min(40, Math.round(Number(patch.trxMinLen) || 0)))
      : existing.trxMinLen;
  const trxMaxLen =
    patch.trxMaxLen !== undefined
      ? Math.max(trxMinLen, Math.min(40, Math.round(Number(patch.trxMaxLen) || 10)))
      : Math.max(trxMinLen, existing.trxMaxLen);
  const trxRegex =
    typeof patch.trxRegex === 'string' ? sanitizeTrxRegex(patch.trxRegex, existing.trxRegex) : existing.trxRegex;

  const [updated] = await db
    .update(paymentMethods)
    .set({
      name,
      accountNumber: typeof patch.accountNumber === 'string' ? patch.accountNumber.trim().slice(0, 60) : existing.accountNumber,
      accountType: typeof patch.accountType === 'string' ? patch.accountType.trim().slice(0, 40) : existing.accountType,
      instructions: typeof patch.instructions === 'string' ? patch.instructions.trim().slice(0, 300) : existing.instructions,
      requireTrxId,
      trxMinLen,
      trxMaxLen,
      trxRegex,
      trxPlaceholder: typeof patch.trxPlaceholder === 'string' ? patch.trxPlaceholder.trim().slice(0, 40) : existing.trxPlaceholder,
      enabled: typeof patch.enabled === 'boolean' ? patch.enabled : existing.enabled,
      sortOrder:
        patch.sortOrder !== undefined
          ? Math.max(0, Math.min(999, Math.round(Number(patch.sortOrder) || 0)))
          : existing.sortOrder,
      updatedAt: new Date(),
    })
    .where(eq(paymentMethods.id, id))
    .returning();

  await logAuditEvent(
    actorEmail,
    actorUid,
    'update_payment_method',
    name,
    `enabled=${updated.enabled}, requireTrxId=${updated.requireTrxId}, regex=${updated.trxRegex}`,
  );
  return toPaymentMethodDTO(updated);
}

export async function deletePaymentMethodAdmin(id: number, actorEmail: string, actorUid: string) {
  const [existing] = await db.select().from(paymentMethods).where(eq(paymentMethods.id, id)).limit(1);
  if (!existing) throw new Error('Payment method not found.');
  await db.delete(paymentMethods).where(eq(paymentMethods.id, id));
  await logAuditEvent(actorEmail, actorUid, 'delete_payment_method', existing.name, 'Removed payment method');
}

async function validatePaymentInput(
  rawMethod: string,
  rawSender: string,
  rawTrxId: string,
  amount: number,
): Promise<{ methodName: string; senderNumber: string; trxId: string }> {
  const methods = await listAllPaymentMethodsAdmin();
  const wanted = rawMethod.trim().toLowerCase();
  const method = methods.find(
    (m) => m.name.toLowerCase() === wanted || m.code.toLowerCase() === wanted,
  );

  if (!method || !method.enabled) {
    throw new Error('Selected payment method is not currently available.');
  }

  const senderNumber = rawSender.trim().slice(0, 40);
  const trxId = normalizeTrxId(rawTrxId);

  if (amount > 0 && method.requireTrxId) {
    if (!senderNumber) {
      throw new Error(`Please enter your ${method.name} sender number.`);
    }
    if (!trxId) {
      throw new Error(`Transaction ID (TrxID) is required for ${method.name}.`);
    }
    if (trxId.length < method.trxMinLen || trxId.length > method.trxMaxLen) {
      const lenDesc =
        method.trxMinLen === method.trxMaxLen
          ? `exact ${method.trxMinLen} characters`
          : `${method.trxMinLen}–${method.trxMaxLen} characters`;
      throw new Error(`${method.name} TrxID must be ${lenDesc} (uppercase A-Z, 0-9 only).`);
    }
    const rx = new RegExp(method.trxRegex);
    if (!rx.test(trxId)) {
      throw new Error(`${method.name} TrxID format is invalid. Use uppercase letters and numbers only (e.g., ${method.trxPlaceholder}).`);
    }
  } else if (trxId && method.trxMaxLen > 0 && trxId.length > method.trxMaxLen) {
    throw new Error(`TrxID must be at most ${method.trxMaxLen} characters.`);
  }

  return { methodName: method.name, senderNumber, trxId };
}

async function assertUniqueActiveTrx(
  paymentMethod: string,
  trxId: string,
  excludeRegId?: number,
): Promise<void> {
  const clean = trxId.trim().toUpperCase();
  if (!clean) return;
  const conditions = [
    eq(naf9Registrations.paymentMethod, paymentMethod),
    eq(naf9Registrations.trxId, clean),
    inArray(naf9Registrations.status, ['pending', 'verified']),
  ];
  if (excludeRegId !== undefined) {
    conditions.push(ne(naf9Registrations.id, excludeRegId));
  }
  const [dup] = await db
    .select({ id: naf9Registrations.id })
    .from(naf9Registrations)
    .where(and(...conditions))
    .limit(1);
  if (dup) {
    throw new Error(`This ${paymentMethod} Transaction ID (${clean}) has already been used for an active registration.`);
  }
}

function mapPgUniqueError(err: unknown): never {
  const code = (err as { code?: string; cause?: { code?: string } })?.code ||
    (err as { cause?: { code?: string } })?.cause?.code;
  if (code === '23505') {
    throw new Error('This Transaction ID has already been used for an active registration.');
  }
  throw err;
}

export async function createNaf9Registration(
  ownerUid: string,
  ownerEmail: string,
  input: {
    participantName: string;
    institutionName: string;
    classBatch?: string;
    phone?: string;
    segmentId: string;
    segmentTitle: string;
    segmentCategory?: string;
    amount: number;
    paymentMethod?: string;
    senderNumber?: string;
    trxId?: string;
    teamMembers?: string;
    caReferralCode?: string;
    clubMemberRef?: string;
  },
) {
  await ensureReferralSchemaReady();

  const participantName = input.participantName.trim().slice(0, 120);
  const institutionName = input.institutionName.trim().slice(0, 160);
  const segmentTitle = input.segmentTitle.trim().slice(0, 80);
  const segmentId = input.segmentId.trim().slice(0, 60) || segmentTitle.toLowerCase().replace(/\s+/g, '-');
  const amount = Math.max(0, Math.min(50000, Math.round(Number(input.amount) || 0)));

  if (!participantName || !institutionName || !segmentTitle) {
    throw new Error('Participant name, institution, and segment are required.');
  }

  const verifiedPay = await validatePaymentInput(
    input.paymentMethod || 'bKash',
    input.senderNumber || '',
    input.trxId || '',
    amount,
  );

  await assertUniqueActiveTrx(verifiedPay.methodName, verifiedPay.trxId);

  const caReferralCode = await validateOptionalCaReferralCode(input.caReferralCode);
  const clubMemberRef = sanitizeClubMemberRef(input.clubMemberRef);
  const hasRef = Boolean(caReferralCode || clubMemberRef);

  let created;
  try {
    const [row] = await db
      .insert(naf9Registrations)
      .values({
        regId: generateRegId(),
        ownerUid,
        ownerEmail: ownerEmail.trim().toLowerCase().slice(0, 160),
        participantName,
        institutionName,
        classBatch: (input.classBatch || '').trim().slice(0, 40),
        phone: (input.phone || '').trim().slice(0, 40),
        segmentId,
        segmentTitle,
        segmentCategory: (input.segmentCategory || 'INDOOR').trim().toUpperCase().slice(0, 20),
        amount,
        paymentMethod: verifiedPay.methodName,
        senderNumber: verifiedPay.senderNumber,
        trxId: verifiedPay.trxId,
        teamMembers: (input.teamMembers || '').trim().slice(0, 240),
        caReferralCode,
        clubMemberRef,
        referralStatus: hasRef ? 'pending' : 'none',
        awardedPoints: 0,
        pointsAwardedAt: null,
        status: 'pending',
      })
      .returning();
    created = row;
  } catch (err) {
    mapPgUniqueError(err);
  }

  return created;
}

export async function getMyNaf9PortalData(ownerUid: string) {
  await Promise.all([ensureTicketSecurityColumns(), ensureSubmissionsDriveColumns()]);
  const regs = await db
    .select()
    .from(naf9Registrations)
    .where(eq(naf9Registrations.ownerUid, ownerUid))
    .orderBy(desc(naf9Registrations.createdAt));

  const regIds = regs.map((r) => r.id);
  const subs =
    regIds.length > 0
      ? await db
          .select({
            id: naf9Submissions.id,
            registrationId: naf9Submissions.registrationId,
            kind: naf9Submissions.kind,
            fileName: naf9Submissions.fileName,
            mimeType: naf9Submissions.mimeType,
            fileSize: naf9Submissions.fileSize,
            driveUrl: naf9Submissions.driveUrl,
            driveFileId: naf9Submissions.driveFileId,
            directViewUrl: naf9Submissions.directViewUrl,
            createdAt: naf9Submissions.createdAt,
          })
          .from(naf9Submissions)
          .where(inArray(naf9Submissions.registrationId, regIds))
          .orderBy(desc(naf9Submissions.createdAt))
      : [];

  const subsByReg = new Map<number, SubmissionMeta[]>();
  for (const s of subs) {
    const arr = subsByReg.get(s.registrationId) || [];
    arr.push(formatSubmissionMeta(s));
    subsByReg.set(s.registrationId, arr);
  }

  const verifiedRegs = regs.filter((r) => r.status === 'verified');
  let ticket: {
    ticketId: string;
    participantName: string;
    institutionName: string;
    classBatch: string;
    totalPaid: number;
    verifiedSegments: { title: string; category: string; amount: number }[];
    checkedIn: boolean;
    scannedAt: string | null;
    scannedBy: string | null;
  } | null = null;

  if (verifiedRegs.length > 0) {
    let ticketId = verifiedRegs.find((r) => r.ticketId)?.ticketId || null;
    if (!ticketId) {
      ticketId = await syncUnifiedParticipantPass(ownerUid);
    }
    if (ticketId) {
      const [part] = await db
        .select()
        .from(participants)
        .where(eq(participants.ticketId, ticketId))
        .limit(1);

      const primary = verifiedRegs[0]!;
      ticket = {
        ticketId,
        participantName: primary.participantName,
        institutionName: primary.institutionName,
        classBatch: primary.classBatch,
        totalPaid: verifiedRegs.reduce((sum, r) => sum + (Number(r.amount) || 0), 0),
        verifiedSegments: verifiedRegs.map((r) => ({
          title: r.segmentTitle,
          category: r.segmentCategory,
          amount: r.amount,
        })),
        checkedIn: part?.status === 'checked_in',
        scannedAt: part?.scannedAt ? part.scannedAt.toISOString() : null,
        scannedBy: part?.scannedBy ?? null,
      };
    }
  }

  return {
    ticket,
    registrations: regs.map((r) => ({
      id: r.id,
      regId: r.regId,
      participantName: r.participantName,
      institutionName: r.institutionName,
      classBatch: r.classBatch,
      phone: r.phone,
      segmentId: r.segmentId,
      segmentTitle: r.segmentTitle,
      segmentCategory: r.segmentCategory,
      amount: r.amount,
      paymentMethod: r.paymentMethod,
      senderNumber: r.senderNumber,
      trxId: r.trxId,
      teamMembers: r.teamMembers,
      status: r.status,
      rejectionReason: r.rejectionReason,
      ticketId: r.ticketId,
      isLensation: isLensationSegment(r.segmentTitle, r.segmentId),
      submissions: subsByReg.get(r.id) || [],
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    })),
  };
}

export async function resubmitNaf9Payment(
  ownerUid: string,
  regDbId: number,
  paymentMethod: string,
  senderNumber: string,
  trxId: string,
) {
  const [existing] = await db
    .select()
    .from(naf9Registrations)
    .where(and(eq(naf9Registrations.id, regDbId), eq(naf9Registrations.ownerUid, ownerUid)))
    .limit(1);

  if (!existing) {
    throw new Error('Registration not found.');
  }
  if (existing.status !== 'rejected') {
    throw new Error('Only rejected registrations can be resubmitted.');
  }
  const verifiedPay = await validatePaymentInput(
    paymentMethod || 'bKash',
    senderNumber || '',
    trxId || '',
    existing.amount,
  );

  await assertUniqueActiveTrx(verifiedPay.methodName, verifiedPay.trxId, regDbId);

  let updated;
  try {
    const [row] = await db
      .update(naf9Registrations)
      .set({
        paymentMethod: verifiedPay.methodName,
        senderNumber: verifiedPay.senderNumber,
        trxId: verifiedPay.trxId,
        status: 'pending',
        rejectionReason: '',
        updatedAt: new Date(),
      })
      .where(eq(naf9Registrations.id, regDbId))
      .returning();
    updated = row;
  } catch (err) {
    mapPgUniqueError(err);
  }

  return updated;
}

export async function getVerifiedLensationRegistrationForUpload(
  ownerUid: string,
  regDbId: number,
) {
  const [reg] = await db
    .select({
      id: naf9Registrations.id,
      participantName: naf9Registrations.participantName,
      institutionName: naf9Registrations.institutionName,
      segmentId: naf9Registrations.segmentId,
      segmentTitle: naf9Registrations.segmentTitle,
      status: naf9Registrations.status,
    })
    .from(naf9Registrations)
    .where(and(eq(naf9Registrations.id, regDbId), eq(naf9Registrations.ownerUid, ownerUid)))
    .limit(1);

  if (!reg) throw new Error('Registration not found.');
  if (!isLensationSegment(reg.segmentTitle, reg.segmentId)) {
    throw new Error('File uploads are only allowed for verified Lensation entries.');
  }
  if (reg.status !== 'verified') {
    throw new Error('Your Lensation payment must be verified before uploading entries.');
  }
  return reg;
}

export async function addNaf9FileSubmission(
  ownerUid: string,
  regDbId: number,
  rawFileName: string,
  rawMimeType: string,
  fileBuffer: Buffer,
) {
  const [reg] = await db
    .select()
    .from(naf9Registrations)
    .where(and(eq(naf9Registrations.id, regDbId), eq(naf9Registrations.ownerUid, ownerUid)))
    .limit(1);

  if (!reg) throw new Error('Registration not found.');
  if (!isLensationSegment(reg.segmentTitle, reg.segmentId)) {
    throw new Error('File uploads are only allowed for verified Lensation entries.');
  }
  if (reg.status !== 'verified') {
    throw new Error('Your Lensation payment must be verified before uploading entries.');
  }
  if (!fileBuffer || fileBuffer.length === 0) {
    throw new Error('Empty file cannot be uploaded.');
  }
  if (fileBuffer.length > MAX_SUBMISSION_BYTES) {
    throw new Error('File exceeds the 5 MB upload limit.');
  }

  const safeName = sanitizeFileName(rawFileName);
  const safeMime = (rawMimeType || 'application/octet-stream').split(';')[0]!.trim().slice(0, 100);

  const [saved] = await db
    .insert(naf9Submissions)
    .values({
      registrationId: reg.id,
      ownerUid,
      kind: 'file',
      fileName: safeName,
      mimeType: safeMime,
      fileSize: fileBuffer.length,
      fileData: fileBuffer,
      driveUrl: '',
    })
    .returning({
      id: naf9Submissions.id,
      registrationId: naf9Submissions.registrationId,
      kind: naf9Submissions.kind,
      fileName: naf9Submissions.fileName,
      mimeType: naf9Submissions.mimeType,
      fileSize: naf9Submissions.fileSize,
      driveUrl: naf9Submissions.driveUrl,
      createdAt: naf9Submissions.createdAt,
    });

  return formatSubmissionMeta(saved);
}

export async function addNaf9DriveSubmission(
  ownerUid: string,
  regDbId: number,
  input:
    | string
    | {
        driveUrl?: string;
        fileUrl?: string;
        fileId?: string;
        directViewUrl?: string;
        fileName?: string;
        mimeType?: string;
        fileSize?: number;
      },
) {
  await ensureSubmissionsDriveColumns();
  const [reg] = await db
    .select()
    .from(naf9Registrations)
    .where(and(eq(naf9Registrations.id, regDbId), eq(naf9Registrations.ownerUid, ownerUid)))
    .limit(1);

  if (!reg) throw new Error('Registration not found.');
  if (!isLensationSegment(reg.segmentTitle, reg.segmentId)) {
    throw new Error('Entry submissions are only allowed for verified Lensation entries.');
  }
  if (reg.status !== 'verified') {
    throw new Error('Your Lensation payment must be verified before submitting.');
  }

  const payload = typeof input === 'string' ? { driveUrl: input } : input || {};
  const hasRichMeta = Boolean(
    payload.fileId || payload.fileUrl || payload.directViewUrl || payload.fileName,
  );
  const normalized = hasRichMeta
    ? normalizeDriveUploadResult({
        fileId: payload.fileId,
        fileUrl: payload.fileUrl,
        directViewUrl: payload.directViewUrl,
        driveUrl: payload.driveUrl,
      })
    : {
        fileId: '',
        fileUrl: validateDriveUrl(String(payload.driveUrl || '')),
        directViewUrl: validateDriveUrl(String(payload.driveUrl || '')),
      };

  const fileMime = payload.mimeType
    ? sanitizeMimeType(payload.mimeType, 'application/octet-stream')
    : 'text/uri-list';
  const fileSize = sanitizeFileSize(payload.fileSize);
  const rawName = String(payload.fileName || '').trim();
  const fileName = rawName
    ? sanitizeStoredFileName(rawName, 'Lensation Entry')
    : hasRichMeta
      ? buildStandardizedFileName({
          name: reg.participantName,
          institution: reg.institutionName,
          label: reg.segmentTitle || 'Lensation',
          mimeType: fileMime,
        })
      : `${reg.participantName} - ${reg.institutionName} - Drive Link`.slice(0, 160);

  const matchCond = normalized.fileId
    ? or(
        eq(naf9Submissions.driveFileId, normalized.fileId),
        eq(naf9Submissions.driveUrl, normalized.fileUrl),
      )
    : eq(naf9Submissions.driveUrl, normalized.fileUrl);

  const [existingSub] = await db
    .select({
      id: naf9Submissions.id,
      registrationId: naf9Submissions.registrationId,
      kind: naf9Submissions.kind,
      fileName: naf9Submissions.fileName,
      mimeType: naf9Submissions.mimeType,
      fileSize: naf9Submissions.fileSize,
      driveUrl: naf9Submissions.driveUrl,
      driveFileId: naf9Submissions.driveFileId,
      directViewUrl: naf9Submissions.directViewUrl,
      createdAt: naf9Submissions.createdAt,
    })
    .from(naf9Submissions)
    .where(and(eq(naf9Submissions.registrationId, reg.id), matchCond))
    .orderBy(desc(naf9Submissions.createdAt))
    .limit(1);

  if (existingSub) {
    return formatSubmissionMeta(existingSub);
  }

  const [saved] = await db
    .insert(naf9Submissions)
    .values({
      registrationId: reg.id,
      ownerUid,
      kind: 'drive_link',
      fileName,
      mimeType: fileMime,
      fileSize,
      fileData: null,
      driveUrl: normalized.fileUrl,
      driveFileId: normalized.fileId,
      directViewUrl: normalized.directViewUrl,
    })
    .returning({
      id: naf9Submissions.id,
      registrationId: naf9Submissions.registrationId,
      kind: naf9Submissions.kind,
      fileName: naf9Submissions.fileName,
      mimeType: naf9Submissions.mimeType,
      fileSize: naf9Submissions.fileSize,
      driveUrl: naf9Submissions.driveUrl,
      driveFileId: naf9Submissions.driveFileId,
      directViewUrl: naf9Submissions.directViewUrl,
      createdAt: naf9Submissions.createdAt,
    });

  return formatSubmissionMeta(saved);
}

export async function getSubmissionFileForDownload(
  submissionId: number,
  requesterUid: string,
  isSuperAdmin: boolean,
) {
  const [row] = await db
    .select()
    .from(naf9Submissions)
    .where(eq(naf9Submissions.id, submissionId))
    .limit(1);

  if (!row) return null;
  if (!isSuperAdmin && row.ownerUid !== requesterUid) {
    throw new Error('FORBIDDEN');
  }
  if (row.kind !== 'file' || !row.fileData) {
    return null;
  }
  return {
    fileName: sanitizeFileName(row.fileName),
    mimeType: row.mimeType || 'application/octet-stream',
    fileData: row.fileData,
  };
}

export async function deleteNaf9Submission(
  submissionId: number,
  requesterUid: string,
  isSuperAdmin: boolean,
) {
  const [row] = await db
    .select({ id: naf9Submissions.id, ownerUid: naf9Submissions.ownerUid })
    .from(naf9Submissions)
    .where(eq(naf9Submissions.id, submissionId))
    .limit(1);

  if (!row) throw new Error('Submission not found.');
  if (!isSuperAdmin && row.ownerUid !== requesterUid) {
    throw new Error('FORBIDDEN');
  }
  await db.delete(naf9Submissions).where(eq(naf9Submissions.id, submissionId));
}

export async function listAdminPayments() {
  await Promise.all([
    ensureTicketSecurityColumns(),
    ensureReferralSchemaReady(),
    ensureSubmissionsDriveColumns(),
  ]);
  const [regs, subs] = await Promise.all([
    db.select().from(naf9Registrations).orderBy(desc(naf9Registrations.createdAt)).limit(500),
    db
      .select({
        id: naf9Submissions.id,
        registrationId: naf9Submissions.registrationId,
        kind: naf9Submissions.kind,
        fileName: naf9Submissions.fileName,
        mimeType: naf9Submissions.mimeType,
        fileSize: naf9Submissions.fileSize,
        driveUrl: naf9Submissions.driveUrl,
        driveFileId: naf9Submissions.driveFileId,
        directViewUrl: naf9Submissions.directViewUrl,
        createdAt: naf9Submissions.createdAt,
      })
      .from(naf9Submissions)
      .orderBy(desc(naf9Submissions.createdAt))
      .limit(1000),
  ]);

  const subsByReg = new Map<number, SubmissionMeta[]>();
  for (const s of subs) {
    const arr = subsByReg.get(s.registrationId) || [];
    arr.push(formatSubmissionMeta(s));
    subsByReg.set(s.registrationId, arr);
  }

  let grandTotal = 0;
  let verifiedCount = 0;
  let pendingCount = 0;
  let rejectedCount = 0;
  const segmentTotals = new Map<string, { title: string; total: number; paid: number }>();

  for (const r of regs) {
    if (r.status === 'verified') {
      grandTotal += Number(r.amount) || 0;
      verifiedCount++;
      const cur = segmentTotals.get(r.segmentTitle) || { title: r.segmentTitle, total: 0, paid: 0 };
      cur.total += Number(r.amount) || 0;
      cur.paid += 1;
      segmentTotals.set(r.segmentTitle, cur);
    } else if (r.status === 'pending') {
      pendingCount++;
    } else if (r.status === 'rejected') {
      rejectedCount++;
    }
  }

  return {
    summary: {
      grandTotal,
      verifiedCount,
      pendingCount,
      rejectedCount,
      totalRegistrations: regs.length,
    },
    segmentBreakdown: [...segmentTotals.values()],
    registrations: regs.map((r) => ({
      id: r.id,
      regId: r.regId,
      ownerEmail: r.ownerEmail,
      participantName: r.participantName,
      institutionName: r.institutionName,
      classBatch: r.classBatch,
      phone: r.phone,
      segmentId: r.segmentId,
      segmentTitle: r.segmentTitle,
      segmentCategory: r.segmentCategory,
      amount: r.amount,
      paymentMethod: r.paymentMethod,
      senderNumber: r.senderNumber,
      trxId: r.trxId,
      teamMembers: r.teamMembers,
      status: r.status,
      rejectionReason: r.rejectionReason,
      ticketId: r.ticketId,
      ticketEmailSentAt: r.ticketEmailSentAt ? r.ticketEmailSentAt.toISOString() : null,
      caReferralCode: r.caReferralCode || '',
      clubMemberRef: r.clubMemberRef || '',
      referralStatus: r.referralStatus || 'none',
      awardedPoints: Number(r.awardedPoints) || 0,
      pointsAwardedAt: r.pointsAwardedAt ? r.pointsAwardedAt.toISOString() : null,
      isLensation: isLensationSegment(r.segmentTitle, r.segmentId),
      submissions: subsByReg.get(r.id) || [],
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

export async function verifyRegistrationPayment(
  regDbId: number,
  actorEmail: string,
  actorUid: string,
) {
  await ensureReferralSchemaReady();

  const txResult = await db.transaction(async (tx) => {
    const [reg] = await tx
      .select()
      .from(naf9Registrations)
      .where(eq(naf9Registrations.id, regDbId))
      .limit(1);

    if (!reg) throw new Error('Registration not found.');

    await tx
      .update(naf9Registrations)
      .set({
        status: 'verified',
        rejectionReason: '',
        verifiedBy: actorEmail,
        verifiedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(naf9Registrations.id, regDbId));

    const refAward = await awardReferralPointsTx(tx, {
      id: reg.id,
      regId: reg.regId,
      segmentTitle: reg.segmentTitle,
      amount: reg.amount,
      teamMembers: reg.teamMembers,
      caReferralCode: reg.caReferralCode || '',
      clubMemberRef: reg.clubMemberRef || '',
    });

    return { reg, refAward };
  });

  const { reg, refAward } = txResult;
  const ticketId = await syncUnifiedParticipantPass(reg.ownerUid);

  let emailResult: {
    emailSent: boolean;
    alreadySent?: boolean;
    emailSkipped?: boolean;
    emailError?: string;
  } = { emailSent: false };

  if (ticketId) {
    emailResult = await dispatchEventTicketEmail(ticketId, { forceResend: false });
  }

  await logAuditEvent(
    actorEmail,
    actorUid,
    'verify_payment',
    reg.regId,
    `Verified ${reg.participantName} — ${reg.segmentTitle} (TK ${reg.amount}) → Ticket ${ticketId}${refAward.awarded ? ` (+${refAward.points} ref pts)` : ''}${emailResult.emailSent ? ' (ticket email sent)' : emailResult.alreadySent ? ' (ticket email already sent)' : ''}`,
  );

  return {
    ok: true,
    ticketId,
    referralAwarded: refAward.awarded,
    referralPoints: refAward.points,
    ...emailResult,
  };
}

export async function resendRegistrationTicketEmailAdmin(
  regDbId: number,
  actorEmail: string,
  actorUid: string,
) {
  const [reg] = await db
    .select()
    .from(naf9Registrations)
    .where(eq(naf9Registrations.id, regDbId))
    .limit(1);

  if (!reg) throw new Error('Registration not found.');
  if (reg.status !== 'verified') {
    throw new Error('Payment must be verified before sending the ticket pass email.');
  }

  const ticketId = reg.ticketId || (await syncUnifiedParticipantPass(reg.ownerUid));
  if (!ticketId) {
    throw new Error('Ticket pass is not ready for this registration.');
  }

  const result = await dispatchEventTicketEmail(ticketId, { forceResend: true });
  await logAuditEvent(
    actorEmail,
    actorUid,
    'resend_ticket_email',
    ticketId,
    `Manual resend ticket email to ${reg.ownerEmail}: ${result.emailSent ? 'sent' : result.emailError || 'failed'}`,
  );

  return { ok: true, ticketId, ...result };
}

export async function rejectRegistrationPayment(
  regDbId: number,
  reason: string,
  actorEmail: string,
  actorUid: string,
) {
  await ensureReferralSchemaReady();

  const cleanReason =
    reason.trim().slice(0, 300) ||
    'Transaction ID did not match our payment statement. Please double-check and resubmit.';

  const { reg, refRev } = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(naf9Registrations)
      .where(eq(naf9Registrations.id, regDbId))
      .limit(1);

    if (!existing) throw new Error('Registration not found.');

    await tx
      .update(naf9Registrations)
      .set({
        status: 'rejected',
        rejectionReason: cleanReason,
        updatedAt: new Date(),
      })
      .where(eq(naf9Registrations.id, regDbId));

    const reversed = await reverseReferralPointsTx(tx, regDbId, 'reversed');
    return { reg: existing, refRev: reversed };
  });

  // Re-sync unified pass segments (keeps remaining verified segments if any)
  await syncUnifiedParticipantPass(reg.ownerUid);

  await logAuditEvent(
    actorEmail,
    actorUid,
    'reject_payment',
    reg.regId,
    `Rejected ${reg.participantName} (${reg.segmentTitle}): ${cleanReason}${refRev.reversed ? ` (reversed ${refRev.pointsRemoved} ref pts)` : ''}`,
  );

  return { ok: true, referralReversed: refRev.reversed };
}

export async function updateRegistrationAdmin(
  regDbId: number,
  patch: {
    participantName?: string;
    institutionName?: string;
    classBatch?: string;
    amount?: number;
    paymentMethod?: string;
    senderNumber?: string;
    trxId?: string;
  },
  actorEmail: string,
  actorUid: string,
) {
  const [reg] = await db
    .select()
    .from(naf9Registrations)
    .where(eq(naf9Registrations.id, regDbId))
    .limit(1);

  if (!reg) throw new Error('Registration not found.');

  await db
    .update(naf9Registrations)
    .set({
      participantName:
        typeof patch.participantName === 'string' && patch.participantName.trim()
          ? patch.participantName.trim().slice(0, 120)
          : reg.participantName,
      institutionName:
        typeof patch.institutionName === 'string' && patch.institutionName.trim()
          ? patch.institutionName.trim().slice(0, 160)
          : reg.institutionName,
      classBatch:
        typeof patch.classBatch === 'string'
          ? patch.classBatch.trim().slice(0, 40)
          : reg.classBatch,
      amount:
        typeof patch.amount === 'number' && Number.isFinite(patch.amount) && patch.amount >= 0
          ? Math.min(50000, Math.round(patch.amount))
          : reg.amount,
      paymentMethod:
        typeof patch.paymentMethod === 'string' && patch.paymentMethod.trim()
          ? patch.paymentMethod.trim().slice(0, 40)
          : reg.paymentMethod,
      senderNumber:
        typeof patch.senderNumber === 'string'
          ? patch.senderNumber.trim().slice(0, 40)
          : reg.senderNumber,
      trxId:
        typeof patch.trxId === 'string'
          ? patch.trxId.trim().toUpperCase().slice(0, 80)
          : reg.trxId,
      updatedAt: new Date(),
    })
    .where(eq(naf9Registrations.id, regDbId));

  if (reg.status === 'verified') {
    await syncUnifiedParticipantPass(reg.ownerUid);
  }

  await logAuditEvent(actorEmail, actorUid, 'edit_registration', reg.regId, 'Updated registration details');
}

export async function deleteRegistrationAdmin(
  regDbId: number,
  actorEmail: string,
  actorUid: string,
) {
  await ensureReferralSchemaReady();

  const { reg, ledgerRemoved } = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(naf9Registrations)
      .where(eq(naf9Registrations.id, regDbId))
      .limit(1);

    if (!existing) throw new Error('Registration not found.');

    const [ledgerRow] = await tx
      .select({
        caRegistrationId: referralPointLedger.caRegistrationId,
        clubMemberNorm: referralPointLedger.clubMemberNorm,
        pointsAwarded: referralPointLedger.pointsAwarded,
      })
      .from(referralPointLedger)
      .where(eq(referralPointLedger.registrationId, regDbId))
      .limit(1);

    // Deleting naf9_registrations cascades referral_point_ledger row
    await tx.delete(naf9Registrations).where(eq(naf9Registrations.id, regDbId));

    if (ledgerRow?.caRegistrationId !== null && ledgerRow?.caRegistrationId !== undefined) {
      await recomputeCaTotalsTx(tx, ledgerRow.caRegistrationId);
    }
    if (ledgerRow?.clubMemberNorm) {
      await recomputeClubMemberTotalsTx(tx, ledgerRow.clubMemberNorm);
    }

    return { reg: existing, ledgerRemoved: ledgerRow ?? null };
  });

  await syncUnifiedParticipantPass(reg.ownerUid);

  await logAuditEvent(
    actorEmail,
    actorUid,
    'delete_registration',
    reg.regId,
    `Deleted ${reg.participantName} — ${reg.segmentTitle}${ledgerRemoved ? ` (reversed ${ledgerRemoved.pointsAwarded} ref pts)` : ''}`,
  );
}
