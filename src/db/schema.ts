import { boolean, customType, date, integer, jsonb, pgTable, serial, text, timestamp, uuid } from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea';
  },
});

export const ALLOWED_SECTION_KEYS = [
  'home',
  'about',
  'administration',
  'partners',
  'alumni',
  'gallery',
  'naf-5',
  'naf-6',
  'naf-7',
  'naf-8',
  'naf-9',
] as const;

export type SectionKey = (typeof ALLOWED_SECTION_KEYS)[number];
export type UserRole = 'super_admin' | 'sub_admin' | 'viewer';
export type GateCodeStatus = 'active' | 'revoked';
export type GateSessionStatus = 'active' | 'closed' | 'revoked';
export type ParticipantStatus = 'pending' | 'verified' | 'checked_in' | 'cancelled';
export type RegistrationStatus = 'pending' | 'verified' | 'rejected';
export type CaStatus = 'submitted' | 'selected' | 'rejected';

export interface CaCustomAnswerEntry {
  label: string;
  answer: string;
}

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull().unique(),
  displayName: text('display_name').notNull().default(''),
  role: text('role').$type<UserRole>().notNull().default('viewer'),
  active: boolean('active').notNull().default(true),
  allowedPages: jsonb('allowed_pages').$type<string[]>().notNull().default([]),
  grantedBy: text('granted_by').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const siteSections = pgTable('site_sections', {
  key: text('key').primaryKey(),
  data: jsonb('data').$type<Record<string, unknown>>().notNull(),
  updatedBy: text('updated_by').notNull().default(''),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  actorEmail: text('actor_email').notNull(),
  actorUid: text('actor_uid').notNull().default(''),
  action: text('action').notNull(),
  target: text('target').notNull(),
  details: text('details').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const gateCodePairs = pgTable('gate_code_pairs', {
  id: serial('id').primaryKey(),
  label: text('label').notNull().default('Gate Desk'),
  salt: text('salt').notNull(),
  code1Hash: text('code1_hash').notNull(),
  code2Hash: text('code2_hash').notNull(),
  code1Hint: text('code1_hint').notNull(),
  code2Hint: text('code2_hint').notNull(),
  status: text('status').$type<GateCodeStatus>().notNull().default('active'),
  expiresAt: timestamp('expires_at'),
  createdBy: text('created_by').notNull().default(''),
  revokedBy: text('revoked_by'),
  revokedAt: timestamp('revoked_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const gateSessions = pgTable('gate_sessions', {
  id: serial('id').primaryKey(),
  sessionId: text('session_id').notNull().unique(),
  codePairId: integer('code_pair_id')
    .notNull()
    .references(() => gateCodePairs.id, { onDelete: 'cascade' }),
  volunteerName: text('volunteer_name').notNull(),
  status: text('status').$type<GateSessionStatus>().notNull().default('active'),
  expiresAt: timestamp('expires_at'),
  lastSeenAt: timestamp('last_seen_at').defaultNow().notNull(),
  closedAt: timestamp('closed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const participants = pgTable('participants', {
  id: serial('id').primaryKey(),
  ticketId: text('ticket_id').notNull().unique(),
  regId: text('reg_id').notNull().unique(),
  ownerUid: text('owner_uid').notNull().default(''),
  participantName: text('participant_name').notNull(),
  institutionName: text('institution_name').notNull(),
  classBatch: text('class_batch').notNull().default(''),
  email: text('email').notNull().default(''),
  phone: text('phone').notNull().default(''),
  segments: jsonb('segments').$type<string[]>().notNull().default([]),
  paymentMethod: text('payment_method').notNull().default(''),
  trxId: text('trx_id').notNull().default(''),
  teamMembers: text('team_members').notNull().default(''),
  status: text('status').$type<ParticipantStatus>().notNull().default('pending'),
  qrJti: text('qr_jti').unique(),
  qrRevoked: boolean('qr_revoked').notNull().default(false),
  ticketEmailSentAt: timestamp('ticket_email_sent_at', { withTimezone: true }),
  scannedAt: timestamp('scanned_at'),
  scannedBy: text('scanned_by'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const naf9Registrations = pgTable('naf9_registrations', {
  id: serial('id').primaryKey(),
  regId: text('reg_id').notNull().unique(),
  ownerUid: text('owner_uid').notNull(),
  ownerEmail: text('owner_email').notNull(),
  participantName: text('participant_name').notNull(),
  institutionName: text('institution_name').notNull(),
  classBatch: text('class_batch').notNull().default(''),
  phone: text('phone').notNull().default(''),
  segmentId: text('segment_id').notNull(),
  segmentTitle: text('segment_title').notNull(),
  segmentCategory: text('segment_category').notNull().default('INDOOR'),
  amount: integer('amount').notNull().default(0),
  paymentMethod: text('payment_method').notNull().default('bKash'),
  senderNumber: text('sender_number').notNull().default(''),
  trxId: text('trx_id').notNull().default(''),
  teamMembers: text('team_members').notNull().default(''),
  status: text('status').$type<RegistrationStatus>().notNull().default('pending'),
  rejectionReason: text('rejection_reason').notNull().default(''),
  ticketId: text('ticket_id'),
  ticketEmailSentAt: timestamp('ticket_email_sent_at', { withTimezone: true }),
  verifiedBy: text('verified_by'),
  verifiedAt: timestamp('verified_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const naf9Submissions = pgTable('naf9_submissions', {
  id: serial('id').primaryKey(),
  registrationId: integer('registration_id')
    .notNull()
    .references(() => naf9Registrations.id, { onDelete: 'cascade' }),
  ownerUid: text('owner_uid').notNull(),
  kind: text('kind').$type<'file' | 'drive_link'>().notNull(),
  fileName: text('file_name').notNull().default(''),
  mimeType: text('mime_type').notNull().default(''),
  fileSize: integer('file_size').notNull().default(0),
  fileData: bytea('file_data'),
  driveUrl: text('drive_url').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export type AccessRequestStatus = 'pending' | 'approved' | 'denied';

export const accessRequests = pgTable('access_requests', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull().default(''),
  note: text('note').notNull().default(''),
  status: text('status').$type<AccessRequestStatus>().notNull().default('pending'),
  reviewedBy: text('reviewed_by'),
  reviewedAt: timestamp('reviewed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const paymentMethods = pgTable('payment_methods', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  accountNumber: text('account_number').notNull().default(''),
  accountType: text('account_type').notNull().default('Send Money'),
  instructions: text('instructions').notNull().default(''),
  requireTrxId: boolean('require_trx_id').notNull().default(true),
  trxMinLen: integer('trx_min_len').notNull().default(10),
  trxMaxLen: integer('trx_max_len').notNull().default(10),
  trxRegex: text('trx_regex').notNull().default('^[A-Z0-9]{10}$'),
  trxPlaceholder: text('trx_placeholder').notNull().default('9B4K7L2M8P'),
  enabled: boolean('enabled').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const caRegistrations = pgTable('ca_registrations', {
  id: serial('id').primaryKey(),
  ownerUid: text('owner_uid').notNull().unique(),
  ownerEmail: text('owner_email').notNull().unique(),
  fullName: text('full_name').notNull(),
  institutionName: text('institution_name').notNull(),
  institutionCode: text('institution_code').notNull().default(''),
  institutionNorm: text('institution_norm').notNull().default(''),
  className: text('class_name').notNull().default(''),
  rollNo: text('roll_no').notNull().default(''),
  phone: text('phone').notNull().default(''),
  customAnswers: jsonb('custom_answers')
    .$type<Record<string, CaCustomAnswerEntry>>()
    .notNull()
    .default({}),
  photoData: bytea('photo_data'),
  photoMime: text('photo_mime').notNull().default(''),
  caCode: text('ca_code').unique(),
  status: text('status').$type<CaStatus>().notNull().default('submitted'),
  emailSentAt: timestamp('email_sent_at', { withTimezone: true }),
  caSelectionEmailSentAt: timestamp('ca_selection_email_sent_at', { withTimezone: true }),
  selectedBy: text('selected_by'),
  selectedAt: timestamp('selected_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export type ScannerOperatorStatus = 'active' | 'inactive' | 'revoked';
export type ScannerEntryScope = 'daily_entry' | 'single_festival_entry';

export const scannerOperators = pgTable('scanner_operators', {
  id: uuid('id').primaryKey().defaultRandom(),
  scannerId: text('scanner_id').notNull().unique(),
  operatorName: text('operator_name').notNull(),
  gateLocation: text('gate_location').notNull(),
  pinHash: text('pin_hash').notNull(),
  status: text('status').$type<ScannerOperatorStatus>().notNull().default('active'),
  failedAttempts: integer('failed_attempts').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  lastScanAt: timestamp('last_scan_at', { withTimezone: true }),
  createdBy: text('created_by').notNull().default(''),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  revokedReason: text('revoked_reason').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const scannerSessions = pgTable('scanner_sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  operatorId: uuid('operator_id')
    .notNull()
    .references(() => scannerOperators.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).defaultNow().notNull(),
  userAgent: text('user_agent').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const scannerVerifications = pgTable('scanner_verifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  tokenHash: text('token_hash').notNull().unique(),
  sessionId: uuid('session_id')
    .notNull()
    .references(() => scannerSessions.id, { onDelete: 'cascade' }),
  operatorId: uuid('operator_id')
    .notNull()
    .references(() => scannerOperators.id, { onDelete: 'cascade' }),
  ticketId: text('ticket_id').notNull(),
  entryScope: text('entry_scope').$type<ScannerEntryScope>().notNull(),
  entryDate: date('entry_date').notNull(),
  gateLocation: text('gate_location').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const gateCheckins = pgTable('gate_checkins', {
  id: uuid('id').primaryKey().defaultRandom(),
  ticketId: text('ticket_id').notNull(),
  entryScope: text('entry_scope').$type<ScannerEntryScope>().notNull().default('single_festival_entry'),
  entryDate: date('entry_date').notNull(),
  gateLocation: text('gate_location').notNull().default(''),
  scannerOperatorId: uuid('scanner_operator_id').references(() => scannerOperators.id, {
    onDelete: 'set null',
  }),
  operatorCode: text('operator_code').notNull().default(''),
  operatorName: text('operator_name').notNull().default(''),
  checkedInAt: timestamp('checked_in_at', { withTimezone: true }).defaultNow().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});




