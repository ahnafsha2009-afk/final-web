import { boolean, customType, date, index, integer, jsonb, pgTable, serial, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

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
  'indoor-outdoor',
  'tour',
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
export type ReferralPointMode = 'max' | 'stack' | 'category_only';
export type ReferralStatus = 'none' | 'pending' | 'awarded' | 'reversed';

export interface ClubMemberSegmentEntry {
  segmentTitle: string;
  count: number;
  points: number;
}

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
}, (table) => [
  index('idx_audit_logs_created_at').on(table.createdAt),
]);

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
  qrJti: text('qr_jti'),
  qrRevoked: boolean('qr_revoked').notNull().default(false),
  ticketEmailSentAt: timestamp('ticket_email_sent_at', { withTimezone: true }),
  scannedAt: timestamp('scanned_at'),
  scannedBy: text('scanned_by'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('uq_participants_qr_jti').on(table.qrJti),
  index('idx_participants_status_created').on(table.status, table.createdAt),
  index('idx_participants_owner_uid').on(table.ownerUid),
  index('idx_participants_email').on(table.email),
  index('idx_participants_created_at').on(table.createdAt),
]);

export const naf9Registrations = pgTable('naf9_registrations', {
  id: serial('id').primaryKey(),
  regId: text('reg_id').notNull().unique(),
  ownerUid: text('owner_uid').notNull(),
  ownerEmail: text('owner_email').notNull(),
  participantName: text('participant_name').notNull(),
  institutionName: text('institution_name').notNull(),
  classBatch: text('class_batch').notNull().default(''),
  division: text('division').notNull().default(''),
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
  caReferralCode: text('ca_referral_code').notNull().default(''),
  clubMemberRef: text('club_member_ref').notNull().default(''),
  referralStatus: text('referral_status').$type<ReferralStatus>().notNull().default('none'),
  awardedPoints: integer('awarded_points').notNull().default(0),
  pointsAwardedAt: timestamp('points_awarded_at', { withTimezone: true }),
  verifiedBy: text('verified_by'),
  verifiedAt: timestamp('verified_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_naf9_reg_status_created').on(table.status, table.createdAt),
  index('idx_naf9_reg_segment_status').on(table.segmentId, table.status),
  index('idx_naf9_reg_owner_uid_seg').on(table.ownerUid, table.segmentId),
  index('idx_naf9_reg_owner_email').on(table.ownerEmail),
  index('idx_naf9_reg_ca_code').on(table.caReferralCode),
  index('idx_naf9_reg_trx_id').on(table.trxId),
  index('idx_naf9_reg_ticket_id').on(table.ticketId),
  index('idx_naf9_reg_created_at').on(table.createdAt),
]);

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
  driveFileId: text('drive_file_id').notNull().default(''),
  directViewUrl: text('direct_view_url').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_naf9_sub_reg_id').on(table.registrationId),
  index('idx_naf9_sub_owner_uid').on(table.ownerUid),
]);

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
  branch: text('branch').notNull().default(''),
  educationalLevel: text('educational_level').notNull().default(''),
  className: text('class_name').notNull().default(''),
  rollNo: text('roll_no').notNull().default(''),
  phone: text('phone').notNull().default(''),
  whatsappNumber: text('whatsapp_number').notNull().default(''),
  facebookUrl: text('facebook_url').notNull().default(''),
  instagramUrl: text('instagram_url').notNull().default(''),
  socialFollowers: text('social_followers').notNull().default(''),
  previousExperience: text('previous_experience').notNull().default(''),
  caAchievement: text('ca_achievement').notNull().default(''),
  estimatedParticipants: text('estimated_participants').notNull().default(''),
  institutionalClubs: text('institutional_clubs').notNull().default(''),
  extraCurricularActivities: text('extra_curricular_activities').notNull().default(''),
  obacMemberRef: text('obac_member_ref').notNull().default(''),
  acknowledged: boolean('acknowledged').notNull().default(false),
  acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
  customAnswers: jsonb('custom_answers')
    .$type<Record<string, CaCustomAnswerEntry>>()
    .notNull()
    .default({}),
  photoData: bytea('photo_data'),
  photoMime: text('photo_mime').notNull().default(''),
  photoFileId: text('photo_file_id').notNull().default(''),
  photoUrl: text('photo_url').notNull().default(''),
  photoDirectUrl: text('photo_direct_url').notNull().default(''),
  photoFileName: text('photo_file_name').notNull().default(''),
  photoFileSize: integer('photo_file_size').notNull().default(0),
  caCode: text('ca_code').unique(),
  status: text('status').$type<CaStatus>().notNull().default('submitted'),
  rejectionReason: text('rejection_reason').notNull().default(''),
  referralCount: integer('referral_count').notNull().default(0),
  totalPoints: integer('total_points').notNull().default(0),
  emailSentAt: timestamp('email_sent_at', { withTimezone: true }),
  caSelectionEmailSentAt: timestamp('ca_selection_email_sent_at', { withTimezone: true }),
  selectedBy: text('selected_by'),
  selectedAt: timestamp('selected_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index('idx_ca_status_created').on(table.status, table.createdAt),
  index('idx_ca_institution_norm_status').on(table.institutionNorm, table.status),
  index('idx_ca_ca_code_status').on(table.caCode, table.status),
]);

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
}, (table) => [
  index('idx_gate_checkins_ticket_date').on(table.ticketId, table.entryDate),
]);

export const referralPointsSettings = pgTable('referral_points_settings', {
  id: integer('id').primaryKey(),
  soloPoints: integer('solo_points').notNull().default(3),
  paidEventPoints: integer('paid_event_points').notNull().default(10),
  freeEventPoints: integer('free_event_points').notNull().default(0),
  pointMode: text('point_mode').$type<ReferralPointMode>().notNull().default('max'),
  caRefPlaceholder: text('ca_ref_placeholder').notNull().default('e.g. NDC-2027-XXXX (optional)'),
  caRefComment: text('ca_ref_comment').notNull().default('Optional: Enter your Campus Ambassador referral code.'),
  clubMemberPlaceholder: text('club_member_placeholder').notNull().default('Club member full name (optional)'),
  clubMemberComment: text('club_member_comment')
    .notNull()
    .default('Optional: Referred by an NDOBAC club member? Write their full name.'),
  updatedBy: text('updated_by').notNull().default(''),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const clubMemberReferrals = pgTable('club_member_referrals', {
  id: serial('id').primaryKey(),
  normalizedName: text('normalized_name').notNull().unique(),
  memberName: text('member_name').notNull(),
  referralCount: integer('referral_count').notNull().default(0),
  totalPoints: integer('total_points').notNull().default(0),
  segments: jsonb('segments').$type<ClubMemberSegmentEntry[]>().notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const referralPointLedger = pgTable('referral_point_ledger', {
  id: serial('id').primaryKey(),
  registrationId: integer('registration_id')
    .notNull()
    .unique()
    .references(() => naf9Registrations.id, { onDelete: 'cascade' }),
  regId: text('reg_id').notNull(),
  caRegistrationId: integer('ca_registration_id').references(() => caRegistrations.id, {
    onDelete: 'set null',
  }),
  caReferralCode: text('ca_referral_code').notNull().default(''),
  clubMemberNorm: text('club_member_norm').notNull().default(''),
  clubMemberName: text('club_member_name').notNull().default(''),
  segmentTitle: text('segment_title').notNull().default(''),
  amount: integer('amount').notNull().default(0),
  isSolo: boolean('is_solo').notNull().default(false),
  pointsAwarded: integer('points_awarded').notNull().default(0),
  pointModeUsed: text('point_mode_used').$type<ReferralPointMode>().notNull().default('max'),
  awardedAt: timestamp('awarded_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index('idx_ref_ledger_ca_reg').on(table.caRegistrationId),
  index('idx_ref_ledger_club_norm').on(table.clubMemberNorm),
]);
