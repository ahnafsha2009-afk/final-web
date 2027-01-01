var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// server.ts
import "dotenv/config";
import crypto9 from "node:crypto";
import fs from "node:fs";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import QRCode3 from "qrcode";

// src/db/schema.ts
var schema_exports = {};
__export(schema_exports, {
  ALLOWED_SECTION_KEYS: () => ALLOWED_SECTION_KEYS,
  accessRequests: () => accessRequests,
  auditLogs: () => auditLogs,
  caRegistrations: () => caRegistrations,
  clubMemberReferrals: () => clubMemberReferrals,
  gateCheckins: () => gateCheckins,
  gateCodePairs: () => gateCodePairs,
  gateSessions: () => gateSessions,
  naf9Registrations: () => naf9Registrations,
  naf9Submissions: () => naf9Submissions,
  participants: () => participants,
  paymentMethods: () => paymentMethods,
  referralPointLedger: () => referralPointLedger,
  referralPointsSettings: () => referralPointsSettings,
  scannerOperators: () => scannerOperators,
  scannerSessions: () => scannerSessions,
  scannerVerifications: () => scannerVerifications,
  siteSections: () => siteSections,
  users: () => users
});
import { boolean, customType, date, index, integer, jsonb, pgTable, serial, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
var bytea = customType({
  dataType() {
    return "bytea";
  }
});
var ALLOWED_SECTION_KEYS = [
  "home",
  "about",
  "administration",
  "partners",
  "alumni",
  "gallery",
  "indoor-outdoor",
  "tour",
  "naf-5",
  "naf-6",
  "naf-7",
  "naf-8",
  "naf-9"
];
var users = pgTable("users", {
  id: serial("id").primaryKey(),
  uid: text("uid").notNull().unique(),
  email: text("email").notNull().unique(),
  displayName: text("display_name").notNull().default(""),
  role: text("role").$type().notNull().default("viewer"),
  active: boolean("active").notNull().default(true),
  allowedPages: jsonb("allowed_pages").$type().notNull().default([]),
  grantedBy: text("granted_by").notNull().default(""),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull()
});
var siteSections = pgTable("site_sections", {
  key: text("key").primaryKey(),
  data: jsonb("data").$type().notNull(),
  updatedBy: text("updated_by").notNull().default(""),
  updatedAt: timestamp("updated_at").defaultNow().notNull()
});
var auditLogs = pgTable("audit_logs", {
  id: serial("id").primaryKey(),
  actorEmail: text("actor_email").notNull(),
  actorUid: text("actor_uid").notNull().default(""),
  action: text("action").notNull(),
  target: text("target").notNull(),
  details: text("details").notNull().default(""),
  createdAt: timestamp("created_at").defaultNow().notNull()
}, (table) => [
  index("idx_audit_logs_created_at").on(table.createdAt)
]);
var gateCodePairs = pgTable("gate_code_pairs", {
  id: serial("id").primaryKey(),
  label: text("label").notNull().default("Gate Desk"),
  salt: text("salt").notNull(),
  code1Hash: text("code1_hash").notNull(),
  code2Hash: text("code2_hash").notNull(),
  code1Hint: text("code1_hint").notNull(),
  code2Hint: text("code2_hint").notNull(),
  status: text("status").$type().notNull().default("active"),
  expiresAt: timestamp("expires_at"),
  createdBy: text("created_by").notNull().default(""),
  revokedBy: text("revoked_by"),
  revokedAt: timestamp("revoked_at"),
  createdAt: timestamp("created_at").defaultNow().notNull()
});
var gateSessions = pgTable("gate_sessions", {
  id: serial("id").primaryKey(),
  sessionId: text("session_id").notNull().unique(),
  codePairId: integer("code_pair_id").notNull().references(() => gateCodePairs.id, { onDelete: "cascade" }),
  volunteerName: text("volunteer_name").notNull(),
  status: text("status").$type().notNull().default("active"),
  expiresAt: timestamp("expires_at"),
  lastSeenAt: timestamp("last_seen_at").defaultNow().notNull(),
  closedAt: timestamp("closed_at"),
  createdAt: timestamp("created_at").defaultNow().notNull()
});
var participants = pgTable("participants", {
  id: serial("id").primaryKey(),
  ticketId: text("ticket_id").notNull().unique(),
  regId: text("reg_id").notNull().unique(),
  ownerUid: text("owner_uid").notNull().default(""),
  participantName: text("participant_name").notNull(),
  institutionName: text("institution_name").notNull(),
  classBatch: text("class_batch").notNull().default(""),
  email: text("email").notNull().default(""),
  phone: text("phone").notNull().default(""),
  segments: jsonb("segments").$type().notNull().default([]),
  paymentMethod: text("payment_method").notNull().default(""),
  trxId: text("trx_id").notNull().default(""),
  teamMembers: text("team_members").notNull().default(""),
  status: text("status").$type().notNull().default("pending"),
  qrJti: text("qr_jti"),
  qrRevoked: boolean("qr_revoked").notNull().default(false),
  ticketEmailSentAt: timestamp("ticket_email_sent_at", { withTimezone: true }),
  scannedAt: timestamp("scanned_at"),
  scannedBy: text("scanned_by"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull()
}, (table) => [
  uniqueIndex("uq_participants_qr_jti").on(table.qrJti),
  index("idx_participants_status_created").on(table.status, table.createdAt),
  index("idx_participants_owner_uid").on(table.ownerUid),
  index("idx_participants_email").on(table.email),
  index("idx_participants_created_at").on(table.createdAt)
]);
var naf9Registrations = pgTable("naf9_registrations", {
  id: serial("id").primaryKey(),
  regId: text("reg_id").notNull().unique(),
  ownerUid: text("owner_uid").notNull(),
  ownerEmail: text("owner_email").notNull(),
  participantName: text("participant_name").notNull(),
  institutionName: text("institution_name").notNull(),
  classBatch: text("class_batch").notNull().default(""),
  division: text("division").notNull().default(""),
  phone: text("phone").notNull().default(""),
  segmentId: text("segment_id").notNull(),
  segmentTitle: text("segment_title").notNull(),
  segmentCategory: text("segment_category").notNull().default("INDOOR"),
  amount: integer("amount").notNull().default(0),
  paymentMethod: text("payment_method").notNull().default("bKash"),
  senderNumber: text("sender_number").notNull().default(""),
  trxId: text("trx_id").notNull().default(""),
  teamMembers: text("team_members").notNull().default(""),
  status: text("status").$type().notNull().default("pending"),
  rejectionReason: text("rejection_reason").notNull().default(""),
  ticketId: text("ticket_id"),
  ticketEmailSentAt: timestamp("ticket_email_sent_at", { withTimezone: true }),
  caReferralCode: text("ca_referral_code").notNull().default(""),
  clubMemberRef: text("club_member_ref").notNull().default(""),
  referralStatus: text("referral_status").$type().notNull().default("none"),
  awardedPoints: integer("awarded_points").notNull().default(0),
  pointsAwardedAt: timestamp("points_awarded_at", { withTimezone: true }),
  verifiedBy: text("verified_by"),
  verifiedAt: timestamp("verified_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull()
}, (table) => [
  index("idx_naf9_reg_status_created").on(table.status, table.createdAt),
  index("idx_naf9_reg_segment_status").on(table.segmentId, table.status),
  index("idx_naf9_reg_owner_uid_seg").on(table.ownerUid, table.segmentId),
  index("idx_naf9_reg_owner_email").on(table.ownerEmail),
  index("idx_naf9_reg_ca_code").on(table.caReferralCode),
  index("idx_naf9_reg_trx_id").on(table.trxId),
  index("idx_naf9_reg_ticket_id").on(table.ticketId),
  index("idx_naf9_reg_created_at").on(table.createdAt)
]);
var naf9Submissions = pgTable("naf9_submissions", {
  id: serial("id").primaryKey(),
  registrationId: integer("registration_id").notNull().references(() => naf9Registrations.id, { onDelete: "cascade" }),
  ownerUid: text("owner_uid").notNull(),
  kind: text("kind").$type().notNull(),
  fileName: text("file_name").notNull().default(""),
  mimeType: text("mime_type").notNull().default(""),
  fileSize: integer("file_size").notNull().default(0),
  fileData: bytea("file_data"),
  driveUrl: text("drive_url").notNull().default(""),
  driveFileId: text("drive_file_id").notNull().default(""),
  directViewUrl: text("direct_view_url").notNull().default(""),
  createdAt: timestamp("created_at").defaultNow().notNull()
}, (table) => [
  index("idx_naf9_sub_reg_id").on(table.registrationId),
  index("idx_naf9_sub_owner_uid").on(table.ownerUid)
]);
var accessRequests = pgTable("access_requests", {
  id: serial("id").primaryKey(),
  uid: text("uid").notNull().unique(),
  email: text("email").notNull(),
  displayName: text("display_name").notNull().default(""),
  note: text("note").notNull().default(""),
  status: text("status").$type().notNull().default("pending"),
  reviewedBy: text("reviewed_by"),
  reviewedAt: timestamp("reviewed_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull()
});
var paymentMethods = pgTable("payment_methods", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  accountNumber: text("account_number").notNull().default(""),
  accountType: text("account_type").notNull().default("Send Money"),
  instructions: text("instructions").notNull().default(""),
  requireTrxId: boolean("require_trx_id").notNull().default(true),
  trxMinLen: integer("trx_min_len").notNull().default(10),
  trxMaxLen: integer("trx_max_len").notNull().default(10),
  trxRegex: text("trx_regex").notNull().default("^[A-Z0-9]{10}$"),
  trxPlaceholder: text("trx_placeholder").notNull().default("9B4K7L2M8P"),
  enabled: boolean("enabled").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull()
});
var caRegistrations = pgTable("ca_registrations", {
  id: serial("id").primaryKey(),
  ownerUid: text("owner_uid").notNull().unique(),
  ownerEmail: text("owner_email").notNull().unique(),
  fullName: text("full_name").notNull(),
  institutionName: text("institution_name").notNull(),
  institutionCode: text("institution_code").notNull().default(""),
  institutionNorm: text("institution_norm").notNull().default(""),
  branch: text("branch").notNull().default(""),
  educationalLevel: text("educational_level").notNull().default(""),
  className: text("class_name").notNull().default(""),
  rollNo: text("roll_no").notNull().default(""),
  phone: text("phone").notNull().default(""),
  whatsappNumber: text("whatsapp_number").notNull().default(""),
  facebookUrl: text("facebook_url").notNull().default(""),
  instagramUrl: text("instagram_url").notNull().default(""),
  socialFollowers: text("social_followers").notNull().default(""),
  previousExperience: text("previous_experience").notNull().default(""),
  caAchievement: text("ca_achievement").notNull().default(""),
  estimatedParticipants: text("estimated_participants").notNull().default(""),
  institutionalClubs: text("institutional_clubs").notNull().default(""),
  extraCurricularActivities: text("extra_curricular_activities").notNull().default(""),
  obacMemberRef: text("obac_member_ref").notNull().default(""),
  acknowledged: boolean("acknowledged").notNull().default(false),
  acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
  customAnswers: jsonb("custom_answers").$type().notNull().default({}),
  photoData: bytea("photo_data"),
  photoMime: text("photo_mime").notNull().default(""),
  photoFileId: text("photo_file_id").notNull().default(""),
  photoUrl: text("photo_url").notNull().default(""),
  photoDirectUrl: text("photo_direct_url").notNull().default(""),
  photoFileName: text("photo_file_name").notNull().default(""),
  photoFileSize: integer("photo_file_size").notNull().default(0),
  caCode: text("ca_code").unique(),
  status: text("status").$type().notNull().default("submitted"),
  rejectionReason: text("rejection_reason").notNull().default(""),
  referralCount: integer("referral_count").notNull().default(0),
  totalPoints: integer("total_points").notNull().default(0),
  emailSentAt: timestamp("email_sent_at", { withTimezone: true }),
  caSelectionEmailSentAt: timestamp("ca_selection_email_sent_at", { withTimezone: true }),
  selectedBy: text("selected_by"),
  selectedAt: timestamp("selected_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
}, (table) => [
  index("idx_ca_status_created").on(table.status, table.createdAt),
  index("idx_ca_institution_norm_status").on(table.institutionNorm, table.status),
  index("idx_ca_ca_code_status").on(table.caCode, table.status)
]);
var scannerOperators = pgTable("scanner_operators", {
  id: uuid("id").primaryKey().defaultRandom(),
  scannerId: text("scanner_id").notNull().unique(),
  operatorName: text("operator_name").notNull(),
  gateLocation: text("gate_location").notNull(),
  pinHash: text("pin_hash").notNull(),
  status: text("status").$type().notNull().default("active"),
  failedAttempts: integer("failed_attempts").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  lastScanAt: timestamp("last_scan_at", { withTimezone: true }),
  createdBy: text("created_by").notNull().default(""),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  revokedReason: text("revoked_reason").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
});
var scannerSessions = pgTable("scanner_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  operatorId: uuid("operator_id").notNull().references(() => scannerOperators.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).defaultNow().notNull(),
  userAgent: text("user_agent").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull()
});
var scannerVerifications = pgTable("scanner_verifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  tokenHash: text("token_hash").notNull().unique(),
  sessionId: uuid("session_id").notNull().references(() => scannerSessions.id, { onDelete: "cascade" }),
  operatorId: uuid("operator_id").notNull().references(() => scannerOperators.id, { onDelete: "cascade" }),
  ticketId: text("ticket_id").notNull(),
  entryScope: text("entry_scope").$type().notNull(),
  entryDate: date("entry_date").notNull(),
  gateLocation: text("gate_location").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull()
});
var gateCheckins = pgTable("gate_checkins", {
  id: uuid("id").primaryKey().defaultRandom(),
  ticketId: text("ticket_id").notNull(),
  entryScope: text("entry_scope").$type().notNull().default("single_festival_entry"),
  entryDate: date("entry_date").notNull(),
  gateLocation: text("gate_location").notNull().default(""),
  scannerOperatorId: uuid("scanner_operator_id").references(() => scannerOperators.id, {
    onDelete: "set null"
  }),
  operatorCode: text("operator_code").notNull().default(""),
  operatorName: text("operator_name").notNull().default(""),
  checkedInAt: timestamp("checked_in_at", { withTimezone: true }).defaultNow().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull()
}, (table) => [
  index("idx_gate_checkins_ticket_date").on(table.ticketId, table.entryDate)
]);
var referralPointsSettings = pgTable("referral_points_settings", {
  id: integer("id").primaryKey(),
  soloPoints: integer("solo_points").notNull().default(3),
  paidEventPoints: integer("paid_event_points").notNull().default(10),
  freeEventPoints: integer("free_event_points").notNull().default(0),
  pointMode: text("point_mode").$type().notNull().default("max"),
  caRefPlaceholder: text("ca_ref_placeholder").notNull().default("e.g. NDC-2027-XXXX (optional)"),
  caRefComment: text("ca_ref_comment").notNull().default("Optional: Enter your Campus Ambassador referral code."),
  clubMemberPlaceholder: text("club_member_placeholder").notNull().default("Club member full name (optional)"),
  clubMemberComment: text("club_member_comment").notNull().default("Optional: Referred by an NDOBAC club member? Write their full name."),
  updatedBy: text("updated_by").notNull().default(""),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
});
var clubMemberReferrals = pgTable("club_member_referrals", {
  id: serial("id").primaryKey(),
  normalizedName: text("normalized_name").notNull().unique(),
  memberName: text("member_name").notNull(),
  referralCount: integer("referral_count").notNull().default(0),
  totalPoints: integer("total_points").notNull().default(0),
  segments: jsonb("segments").$type().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
});
var referralPointLedger = pgTable("referral_point_ledger", {
  id: serial("id").primaryKey(),
  registrationId: integer("registration_id").notNull().unique().references(() => naf9Registrations.id, { onDelete: "cascade" }),
  regId: text("reg_id").notNull(),
  caRegistrationId: integer("ca_registration_id").references(() => caRegistrations.id, {
    onDelete: "set null"
  }),
  caReferralCode: text("ca_referral_code").notNull().default(""),
  clubMemberNorm: text("club_member_norm").notNull().default(""),
  clubMemberName: text("club_member_name").notNull().default(""),
  segmentTitle: text("segment_title").notNull().default(""),
  amount: integer("amount").notNull().default(0),
  isSolo: boolean("is_solo").notNull().default(false),
  pointsAwarded: integer("points_awarded").notNull().default(0),
  pointModeUsed: text("point_mode_used").$type().notNull().default("max"),
  awardedAt: timestamp("awarded_at", { withTimezone: true }).defaultNow().notNull()
}, (table) => [
  index("idx_ref_ledger_ca_reg").on(table.caRegistrationId),
  index("idx_ref_ledger_club_norm").on(table.clubMemberNorm)
]);

// src/db/access.ts
import { desc, eq } from "drizzle-orm";

// src/db/index.ts
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
var createPool = () => {
  if (!global._postgresPrimaryPool) {
    const rawMax = Number(process.env["SQL_POOL_MAX"]);
    const defaultMax = process.env["VERCEL"] ? 10 : 20;
    const poolMax = Number.isFinite(rawMax) ? Math.max(5, Math.min(30, Math.round(rawMax))) : defaultMax;
    global._postgresPrimaryPool = new Pool({
      host: process.env["SQL_HOST"],
      user: process.env["SQL_USER"],
      password: process.env["SQL_PASSWORD"],
      database: process.env["SQL_DB_NAME"],
      max: poolMax,
      idleTimeoutMillis: 3e4,
      connectionTimeoutMillis: 15e3,
      statement_timeout: 15e3,
      query_timeout: 15e3,
      application_name: "naf9_app"
    });
    global._postgresPrimaryPool.on("error", (err) => {
      console.error("Unexpected error on idle SQL pool client:", err);
    });
  }
  return global._postgresPrimaryPool;
};
var primaryPool = createPool();
var db = drizzle(primaryPool, { schema: schema_exports });
function isPgAuthError(err) {
  const candidates = [err];
  if (err && typeof err === "object" && "cause" in err) {
    candidates.push(err.cause);
  }
  for (const item of candidates) {
    const code = item && typeof item === "object" && "code" in item ? String(item.code || "") : "";
    const msg = item instanceof Error ? item.message : String(item ?? "");
    if (code === "28P01" || code === "28000" || /password authentication failed/i.test(msg)) {
      return true;
    }
  }
  return false;
}
function getSafeDbTargetLabel() {
  return `cloudsql:${process.env["SQL_USER"] || "user"}@${process.env["SQL_HOST"] || "host"}/${process.env["SQL_DB_NAME"] || "db"}`;
}
var ensureTicketColsPromise = null;
async function ensureTicketSecurityColumns() {
  if (ensureTicketColsPromise) return ensureTicketColsPromise;
  ensureTicketColsPromise = (async () => {
    try {
      await primaryPool.query(`
        DO $$
        BEGIN
          IF to_regclass('public.participants') IS NOT NULL THEN
            ALTER TABLE "participants" ADD COLUMN IF NOT EXISTS "qr_jti" text;
            ALTER TABLE "participants" ADD COLUMN IF NOT EXISTS "qr_revoked" boolean NOT NULL DEFAULT false;
            ALTER TABLE "participants" ADD COLUMN IF NOT EXISTS "ticket_email_sent_at" timestamptz;
            CREATE UNIQUE INDEX IF NOT EXISTS "uq_participants_qr_jti" ON "participants" ("qr_jti");
          END IF;
          IF to_regclass('public.naf9_registrations') IS NOT NULL THEN
            ALTER TABLE "naf9_registrations" ADD COLUMN IF NOT EXISTS "ticket_email_sent_at" timestamptz;
          END IF;
        EXCEPTION WHEN OTHERS THEN
          NULL;
        END
        $$;
      `);
    } catch {
    }
  })();
  return ensureTicketColsPromise;
}

// src/db/access.ts
function getSuperAdminEmail() {
  return (process.env["SUPER_ADMIN_EMAIL"] || "").trim().toLowerCase();
}
var CUSTOM_PAGES_REGISTRY_KEY = "__site_pages__";
function slugifyCustomPageKey(raw) {
  const cleaned = String(raw || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 36);
  if (!cleaned) return "";
  return cleaned.startsWith("custom-") ? cleaned : `custom-${cleaned}`;
}
async function getCustomPagesRegistry() {
  try {
    const [row] = await db.select({ data: siteSections.data }).from(siteSections).where(eq(siteSections.key, CUSTOM_PAGES_REGISTRY_KEY)).limit(1);
    const list = row?.data && Array.isArray(row.data["pages"]) ? row.data["pages"] : [];
    const out = [];
    const seen = /* @__PURE__ */ new Set();
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const obj = item;
      const key = typeof obj["key"] === "string" ? slugifyCustomPageKey(obj["key"]) : "";
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push({
        key,
        label: typeof obj["label"] === "string" && obj["label"].trim() ? obj["label"].trim().slice(0, 40) : key,
        title: typeof obj["title"] === "string" && obj["title"].trim() ? obj["title"].trim().slice(0, 120) : typeof obj["label"] === "string" ? obj["label"].trim() : key,
        subtitle: typeof obj["subtitle"] === "string" ? obj["subtitle"].trim().slice(0, 300) : "",
        showInNav: obj["showInNav"] !== false,
        showInFooter: obj["showInFooter"] !== false,
        createdAt: typeof obj["createdAt"] === "string" ? obj["createdAt"] : (/* @__PURE__ */ new Date()).toISOString()
      });
    }
    return out;
  } catch (error) {
    console.error("Failed to load custom pages registry:", error);
    return [];
  }
}
async function getValidSectionKeys() {
  const custom = await getCustomPagesRegistry();
  return [...ALLOWED_SECTION_KEYS, ...custom.map((p) => p.key)];
}
function sanitizeAllowedPages(input, validKeys) {
  if (!Array.isArray(input)) return [];
  const validSet = new Set(validKeys || ALLOWED_SECTION_KEYS);
  const out = /* @__PURE__ */ new Set();
  for (const item of input) {
    if (typeof item === "string" && validSet.has(item)) {
      out.add(item);
    }
  }
  return [...out];
}
function canUserAccessSection(user, key) {
  if (!user || !user.active) return false;
  if (user.role === "super_admin") return true;
  if (user.role !== "sub_admin") return false;
  return Array.isArray(user.allowedPages) && user.allowedPages.includes(key);
}
async function logAuditEvent(actorEmail, actorUid, action, target, details = "") {
  try {
    await db.insert(auditLogs).values({
      actorEmail: actorEmail.slice(0, 200),
      actorUid: actorUid.slice(0, 128),
      action: action.slice(0, 64),
      target: target.slice(0, 200),
      details: details.slice(0, 500)
    });
  } catch (error) {
    console.error("Audit log write failed:", error);
  }
}
async function syncAuthenticatedUser(uid, rawEmail, displayName, emailVerified) {
  const email = rawEmail.trim().toLowerCase();
  const isSuper = emailVerified && Boolean(email) && email === getSuperAdminEmail();
  try {
    if (email) {
      const existingByEmail = await db.select().from(users).where(eq(users.email, email)).limit(1);
      if (existingByEmail.length > 0) {
        const existing = existingByEmail[0];
        const shouldBindUid = existing.uid === uid || emailVerified && existing.uid.startsWith("pending:");
        if (!shouldBindUid && existing.uid !== uid) {
          throw new Error("Account email is already bound to another identity.");
        }
        const nextRole = isSuper ? "super_admin" : existing.role;
        const nextActive = isSuper ? true : existing.active;
        const nextPages = isSuper ? [...ALLOWED_SECTION_KEYS] : existing.allowedPages;
        const [updated] = await db.update(users).set({
          uid: shouldBindUid ? uid : existing.uid,
          displayName: displayName || existing.displayName,
          role: nextRole,
          active: nextActive,
          allowedPages: nextPages,
          updatedAt: /* @__PURE__ */ new Date()
        }).where(eq(users.id, existing.id)).returning();
        return updated;
      }
    }
    const result = await db.insert(users).values({
      uid,
      email: email || `${uid}@no-email.local`,
      displayName: displayName || "",
      role: isSuper ? "super_admin" : "viewer",
      active: true,
      allowedPages: isSuper ? [...ALLOWED_SECTION_KEYS] : [],
      grantedBy: isSuper ? "system_owner" : ""
    }).onConflictDoUpdate({
      target: users.uid,
      set: {
        displayName: displayName || "",
        ...isSuper ? {
          role: "super_admin",
          active: true,
          allowedPages: [...ALLOWED_SECTION_KEYS]
        } : {},
        updatedAt: /* @__PURE__ */ new Date()
      }
    }).returning();
    return result[0];
  } catch (error) {
    if (isPgAuthError(error)) {
      console.error(
        `Database authentication failed during user sync (${getSafeDbTargetLabel()}). Check Cloud SQL credentials and restart.`
      );
      throw new Error(
        "Database password authentication failed. Check Cloud SQL credentials and restart.",
        { cause: error }
      );
    }
    console.error("Database user sync failed:", error);
    throw new Error("Failed to verify account access. Please try again.", { cause: error });
  }
}
async function listAccessUsers() {
  try {
    return await db.select({
      id: users.id,
      email: users.email,
      displayName: users.displayName,
      role: users.role,
      active: users.active,
      allowedPages: users.allowedPages,
      grantedBy: users.grantedBy,
      pending: users.uid,
      updatedAt: users.updatedAt
    }).from(users).orderBy(desc(users.updatedAt)).limit(100);
  } catch (error) {
    console.error("Failed to list access users:", error);
    throw new Error("Database query failed. Please try again later.", { cause: error });
  }
}
async function upsertSubAdmin(targetEmail, allowedPagesInput, active, actorEmail, actorUid) {
  const email = targetEmail.trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("Please enter a valid email address.");
  }
  if (email === getSuperAdminEmail()) {
    throw new Error("Main Admin access cannot be modified or restricted.");
  }
  const validKeys = active ? await getValidSectionKeys() : [];
  const allowedPages = active ? sanitizeAllowedPages(allowedPagesInput, validKeys) : [];
  const nextRole = active && allowedPages.length > 0 ? "sub_admin" : "viewer";
  try {
    const existing = await db.select().from(users).where(eq(users.email, email)).limit(1);
    let saved;
    if (existing.length > 0) {
      const [updated] = await db.update(users).set({
        role: nextRole,
        active,
        allowedPages,
        grantedBy: actorEmail,
        updatedAt: /* @__PURE__ */ new Date()
      }).where(eq(users.id, existing[0].id)).returning();
      saved = updated;
    } else {
      const [inserted] = await db.insert(users).values({
        uid: `pending:${email}`,
        email,
        displayName: "",
        role: nextRole,
        active,
        allowedPages,
        grantedBy: actorEmail
      }).returning();
      saved = inserted;
    }
    await logAuditEvent(
      actorEmail,
      actorUid,
      existing.length > 0 ? "update_permissions" : "grant_access",
      email,
      active ? `Pages: ${allowedPages.join(", ") || "none"}` : "Disabled / restricted"
    );
    return saved;
  } catch (error) {
    console.error("Failed to upsert sub-admin:", error);
    throw new Error("Failed to save user permissions.", { cause: error });
  }
}
async function revokeSubAdmin(targetId, actorEmail, actorUid) {
  try {
    const [existing] = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
    if (!existing) {
      throw new Error("User not found.");
    }
    if (existing.email === getSuperAdminEmail() || existing.role === "super_admin") {
      throw new Error("Main Admin access cannot be revoked.");
    }
    const [updated] = await db.update(users).set({
      role: "viewer",
      active: false,
      allowedPages: [],
      grantedBy: actorEmail,
      updatedAt: /* @__PURE__ */ new Date()
    }).where(eq(users.id, targetId)).returning();
    await logAuditEvent(actorEmail, actorUid, "revoke_access", existing.email, "Access revoked immediately");
    return updated;
  } catch (error) {
    console.error("Failed to revoke sub-admin:", error);
    if (error instanceof Error && (error.message === "User not found." || error.message.includes("Main Admin"))) {
      throw error;
    }
    throw new Error("Failed to revoke user access.", { cause: error });
  }
}
async function listAuditLogs() {
  try {
    return await db.select({
      id: auditLogs.id,
      actorEmail: auditLogs.actorEmail,
      action: auditLogs.action,
      target: auditLogs.target,
      details: auditLogs.details,
      createdAt: auditLogs.createdAt
    }).from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(50);
  } catch (error) {
    console.error("Failed to list audit logs:", error);
    throw new Error("Failed to load audit log.", { cause: error });
  }
}
async function getAllSiteSections() {
  try {
    return await db.select().from(siteSections).limit(100);
  } catch (error) {
    if (isPgAuthError(error)) {
      console.error(
        `Database authentication failed while loading site sections (${getSafeDbTargetLabel()}). Check Cloud SQL credentials and restart.`
      );
      throw new Error(
        "Database password authentication failed. Check Cloud SQL credentials and restart.",
        { cause: error }
      );
    }
    console.error("Failed to fetch site sections:", error);
    throw new Error("Failed to load site content.", { cause: error });
  }
}
async function saveSiteSection(key, data, actorEmail, actorUid) {
  try {
    const [saved] = await db.insert(siteSections).values({
      key,
      data,
      updatedBy: actorEmail,
      updatedAt: /* @__PURE__ */ new Date()
    }).onConflictDoUpdate({
      target: siteSections.key,
      set: {
        data,
        updatedBy: actorEmail,
        updatedAt: /* @__PURE__ */ new Date()
      }
    }).returning();
    await logAuditEvent(actorEmail, actorUid, "update_section", key, "Saved content update");
    return saved;
  } catch (error) {
    console.error("Failed to save site section:", error);
    throw new Error("Failed to save section content.", { cause: error });
  }
}
async function createCustomPageAdmin(input, actorEmail, actorUid) {
  const label = String(input.label || "").trim().slice(0, 40);
  if (!label || label.length < 2) {
    throw new Error("Please enter a page name (at least 2 characters).");
  }
  const key = slugifyCustomPageKey(input.slug || label);
  if (!key || key === "custom-" || key.length < 9) {
    throw new Error("Please enter a valid page name or URL slug (letters/numbers).");
  }
  if (ALLOWED_SECTION_KEYS.includes(key)) {
    throw new Error("That page key is reserved by a built-in page.");
  }
  const pages = await getCustomPagesRegistry();
  if (pages.some((p) => p.key === key)) {
    throw new Error(`A page with link "#${key}" already exists.`);
  }
  if (pages.length >= 25) {
    throw new Error("Maximum of 25 custom pages reached.");
  }
  const newPage = {
    key,
    label,
    title: String(input.title || label).trim().slice(0, 120) || label,
    subtitle: String(input.subtitle || "").trim().slice(0, 300),
    showInNav: input.showInNav !== false,
    showInFooter: input.showInFooter !== false,
    createdAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  const nextPages = [...pages, newPage];
  await db.insert(siteSections).values({
    key: CUSTOM_PAGES_REGISTRY_KEY,
    data: { pages: nextPages },
    updatedBy: actorEmail,
    updatedAt: /* @__PURE__ */ new Date()
  }).onConflictDoUpdate({
    target: siteSections.key,
    set: {
      data: { pages: nextPages },
      updatedBy: actorEmail,
      updatedAt: /* @__PURE__ */ new Date()
    }
  });
  await db.insert(siteSections).values({
    key,
    data: {
      kicker: "NDOBAC Information",
      heading: newPage.title,
      subtitle: newPage.subtitle || "Edit every heading, paragraph, photo, and button on this page from the Admin Panel.",
      banner: "",
      ctaLabel: "",
      ctaHref: "",
      sections: [
        {
          title: "Section Heading",
          body: "Add your content here from the Admin Panel. You can add as many sections, images, and action buttons as you need.",
          image: "",
          buttonLabel: "",
          buttonHref: ""
        }
      ]
    },
    updatedBy: actorEmail,
    updatedAt: /* @__PURE__ */ new Date()
  }).onConflictDoNothing();
  await logAuditEvent(actorEmail, actorUid, "create_custom_page", key, `Created page "${label}"`);
  return { page: newPage, pages: nextPages };
}
async function updateCustomPageMetaAdmin(keyInput, patch, actorEmail, actorUid) {
  const key = slugifyCustomPageKey(keyInput);
  const pages = await getCustomPagesRegistry();
  const idx = pages.findIndex((p) => p.key === key);
  if (idx === -1) {
    throw new Error("Custom page not found.");
  }
  const cur = pages[idx];
  const updated = {
    ...cur,
    label: typeof patch.label === "string" && patch.label.trim() ? patch.label.trim().slice(0, 40) : cur.label,
    title: typeof patch.title === "string" && patch.title.trim() ? patch.title.trim().slice(0, 120) : cur.title,
    subtitle: typeof patch.subtitle === "string" ? patch.subtitle.trim().slice(0, 300) : cur.subtitle,
    showInNav: typeof patch.showInNav === "boolean" ? patch.showInNav : cur.showInNav,
    showInFooter: typeof patch.showInFooter === "boolean" ? patch.showInFooter : cur.showInFooter
  };
  const nextPages = [...pages];
  nextPages[idx] = updated;
  await db.insert(siteSections).values({
    key: CUSTOM_PAGES_REGISTRY_KEY,
    data: { pages: nextPages },
    updatedBy: actorEmail,
    updatedAt: /* @__PURE__ */ new Date()
  }).onConflictDoUpdate({
    target: siteSections.key,
    set: {
      data: { pages: nextPages },
      updatedBy: actorEmail,
      updatedAt: /* @__PURE__ */ new Date()
    }
  });
  await logAuditEvent(actorEmail, actorUid, "update_custom_page", key, `Updated meta for "${updated.label}"`);
  return { page: updated, pages: nextPages };
}
async function deleteCustomPageAdmin(keyInput, actorEmail, actorUid) {
  const key = slugifyCustomPageKey(keyInput);
  const pages = await getCustomPagesRegistry();
  const nextPages = pages.filter((p) => p.key !== key);
  if (nextPages.length === pages.length) {
    throw new Error("Custom page not found.");
  }
  await db.insert(siteSections).values({
    key: CUSTOM_PAGES_REGISTRY_KEY,
    data: { pages: nextPages },
    updatedBy: actorEmail,
    updatedAt: /* @__PURE__ */ new Date()
  }).onConflictDoUpdate({
    target: siteSections.key,
    set: {
      data: { pages: nextPages },
      updatedBy: actorEmail,
      updatedAt: /* @__PURE__ */ new Date()
    }
  });
  await db.delete(siteSections).where(eq(siteSections.key, key));
  const allUsers = await db.select().from(users);
  for (const u of allUsers) {
    if (u.role === "super_admin") continue;
    if (Array.isArray(u.allowedPages) && u.allowedPages.includes(key)) {
      const cleaned = u.allowedPages.filter((pk) => pk !== key);
      await db.update(users).set({ allowedPages: cleaned, updatedAt: /* @__PURE__ */ new Date() }).where(eq(users.id, u.id));
    }
  }
  await logAuditEvent(actorEmail, actorUid, "delete_custom_page", key, "Deleted custom page");
  return nextPages;
}
async function getMyAccessRequest(uid) {
  const rows = await db.select({
    id: accessRequests.id,
    status: accessRequests.status,
    note: accessRequests.note,
    updatedAt: accessRequests.updatedAt
  }).from(accessRequests).where(eq(accessRequests.uid, uid)).limit(1);
  return rows[0] ?? null;
}
async function submitAccessRequest(uid, rawEmail, displayName, rawNote) {
  const email = rawEmail.trim().toLowerCase();
  if (!email) throw new Error("Account email is required.");
  if (email === getSuperAdminEmail()) {
    throw new Error("Main Admin already holds full access.");
  }
  const note = rawNote.trim().slice(0, 240);
  const now = /* @__PURE__ */ new Date();
  const [saved] = await db.insert(accessRequests).values({
    uid,
    email,
    displayName: displayName.trim().slice(0, 80),
    note,
    status: "pending",
    reviewedBy: null,
    reviewedAt: null,
    updatedAt: now
  }).onConflictDoUpdate({
    target: accessRequests.uid,
    set: {
      email,
      displayName: displayName.trim().slice(0, 80),
      note,
      status: "pending",
      reviewedBy: null,
      reviewedAt: null,
      updatedAt: now
    }
  }).returning({
    id: accessRequests.id,
    status: accessRequests.status,
    note: accessRequests.note,
    updatedAt: accessRequests.updatedAt
  });
  await logAuditEvent(
    email,
    uid,
    "request_admin_access",
    email,
    note ? `Requested access: ${note}` : "Requested Admin Studio access"
  );
  return saved;
}
async function listAccessRequests() {
  return db.select({
    id: accessRequests.id,
    uid: accessRequests.uid,
    email: accessRequests.email,
    displayName: accessRequests.displayName,
    note: accessRequests.note,
    status: accessRequests.status,
    reviewedBy: accessRequests.reviewedBy,
    reviewedAt: accessRequests.reviewedAt,
    createdAt: accessRequests.createdAt,
    updatedAt: accessRequests.updatedAt
  }).from(accessRequests).orderBy(desc(accessRequests.updatedAt)).limit(100);
}
async function approveAccessRequest(requestId, allowedPagesInput, actorEmail, actorUid) {
  const validKeys = await getValidSectionKeys();
  const allowedPages = sanitizeAllowedPages(allowedPagesInput, validKeys);
  if (allowedPages.length === 0) {
    throw new Error("Select at least one page before approving access.");
  }
  const [reqRow] = await db.select().from(accessRequests).where(eq(accessRequests.id, requestId)).limit(1);
  if (!reqRow) throw new Error("Access request not found.");
  if (reqRow.email === getSuperAdminEmail()) {
    throw new Error("Main Admin already holds full access.");
  }
  const now = /* @__PURE__ */ new Date();
  await db.transaction(async (tx) => {
    await tx.update(accessRequests).set({
      status: "approved",
      reviewedBy: actorEmail,
      reviewedAt: now,
      updatedAt: now
    }).where(eq(accessRequests.id, requestId));
    const existing = await tx.select().from(users).where(eq(users.email, reqRow.email)).limit(1);
    if (existing.length > 0) {
      await tx.update(users).set({
        uid: reqRow.uid,
        displayName: reqRow.displayName || existing[0].displayName,
        role: "sub_admin",
        active: true,
        allowedPages,
        grantedBy: actorEmail,
        updatedAt: now
      }).where(eq(users.id, existing[0].id));
    } else {
      await tx.insert(users).values({
        uid: reqRow.uid,
        email: reqRow.email,
        displayName: reqRow.displayName,
        role: "sub_admin",
        active: true,
        allowedPages,
        grantedBy: actorEmail
      });
    }
  });
  await logAuditEvent(
    actorEmail,
    actorUid,
    "approve_access_request",
    reqRow.email,
    `Approved pages: ${allowedPages.join(", ")}`
  );
}
async function denyAccessRequest(requestId, actorEmail, actorUid) {
  const [reqRow] = await db.select().from(accessRequests).where(eq(accessRequests.id, requestId)).limit(1);
  if (!reqRow) throw new Error("Access request not found.");
  if (reqRow.email === getSuperAdminEmail()) {
    throw new Error("Main Admin access cannot be denied.");
  }
  const now = /* @__PURE__ */ new Date();
  await db.transaction(async (tx) => {
    await tx.update(accessRequests).set({
      status: "denied",
      reviewedBy: actorEmail,
      reviewedAt: now,
      updatedAt: now
    }).where(eq(accessRequests.id, requestId));
    await tx.update(users).set({
      role: "viewer",
      active: false,
      allowedPages: [],
      grantedBy: actorEmail,
      updatedAt: now
    }).where(eq(users.uid, reqRow.uid));
  });
  await logAuditEvent(actorEmail, actorUid, "deny_access_request", reqRow.email, "Access request denied");
}

// src/db/gate.ts
import crypto4 from "crypto";
import QRCode2 from "qrcode";
import { and as and3, desc as desc4, eq as eq4, gt, ilike as ilike2, isNull, or as or2, sql as sql3 } from "drizzle-orm";

// src/lib/qr-sign.ts
import crypto from "node:crypto";
var QR_V1_PREFIX = "N9P1";
var QR_V2_PREFIX = "N9P2";
var QrSigningConfigError = class extends Error {
  constructor(message = "QR signing secret is not configured. Set QR_HMAC_SECRET in server environment variables.") {
    super(message);
    this.code = "QR_SECRET_MISSING";
    this.name = "QrSigningConfigError";
  }
};
function getQrSigningSecret() {
  const configured = (process.env["QR_HMAC_SECRET"] || "").trim() || (process.env["QR_SIGNING_SECRET"] || "").trim();
  if (!configured) {
    throw new QrSigningConfigError();
  }
  return crypto.createHash("sha256").update(configured, "utf8").digest();
}
function computeHmac(input, secret) {
  return crypto.createHmac("sha256", secret).update(input, "utf8").digest();
}
function generateQrJti() {
  return crypto.randomBytes(16).toString("base64url");
}
function signOpaqueQrJti(qrJti) {
  const cleanJti = qrJti.trim();
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(cleanJti)) {
    throw new Error("Cannot sign an invalid opaque QR token ID.");
  }
  const sigB64 = computeHmac(`${QR_V2_PREFIX}.${cleanJti}`, getQrSigningSecret()).toString("base64url");
  return `${QR_V2_PREFIX}.${cleanJti}.${sigB64}`;
}
function isSignedQrPayload(rawInput) {
  const trimmed = rawInput.trim();
  return trimmed.startsWith(`${QR_V2_PREFIX}.`) || trimmed.startsWith(`${QR_V1_PREFIX}.`);
}
function verifyQrPayload(rawToken) {
  const clean = rawToken.trim();
  const parts = clean.split(".");
  if (parts.length !== 3 || !parts[1] || !parts[2]) {
    return { valid: false, reason: "malformed" };
  }
  const [prefix, middle, sigB64] = parts;
  let providedSig;
  try {
    providedSig = Buffer.from(sigB64, "base64url");
  } catch {
    return { valid: false, reason: "malformed" };
  }
  if (prefix === QR_V2_PREFIX) {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(middle)) {
      return { valid: false, reason: "malformed" };
    }
    const expectedSig = computeHmac(`${QR_V2_PREFIX}.${middle}`, getQrSigningSecret());
    if (providedSig.length !== expectedSig.length || providedSig.toString("base64url") !== sigB64 || !crypto.timingSafeEqual(providedSig, expectedSig)) {
      return { valid: false, reason: "invalid_signature" };
    }
    return { valid: true, version: 2, jti: middle };
  }
  if (prefix === QR_V1_PREFIX) {
    const expectedSig = computeHmac(middle, getQrSigningSecret());
    if (providedSig.length !== expectedSig.length || providedSig.toString("base64url") !== sigB64 || !crypto.timingSafeEqual(providedSig, expectedSig)) {
      return { valid: false, reason: "invalid_signature" };
    }
    try {
      const decoded = JSON.parse(Buffer.from(middle, "base64url").toString("utf8"));
      if (decoded?.v !== 1 || typeof decoded.t !== "string" || !decoded.t.trim()) {
        return { valid: false, reason: "unsupported_version" };
      }
      return { valid: true, version: 1, ticketId: decoded.t.trim().toUpperCase() };
    } catch {
      return { valid: false, reason: "malformed" };
    }
  }
  return { valid: false, reason: "unsupported_version" };
}

// src/lib/mailer.ts
import nodemailer from "nodemailer";
function escapeHtml(raw) {
  return raw.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function renderTemplate(template, vars) {
  return template.replace(/\{\{\s*(name|ca_code|institution|fb_group_url)\s*\}\}/gi, (_m, key) => {
    const k = key.toLowerCase();
    return vars[k] ?? "";
  });
}
function sharedEmailShell(kicker, title, innerHtml) {
  return `
    <div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:620px;margin:0 auto;padding:24px;background:#14090e;color:#f8f3ea;border-radius:14px;border:1px solid #581227">
      <div style="padding-bottom:14px;margin-bottom:16px;border-bottom:1px solid rgba(244,199,106,0.22)">
        <div style="font-size:11px;letter-spacing:0.16em;text-transform:uppercase;color:#f4c76a;font-weight:700">
          Notre Dame Outward Bound Adventure Club &bull; 9th NAF 2027
        </div>
        <div style="font-size:10px;letter-spacing:0.12em;text-transform:uppercase;color:#cbb6bc;margin-top:3px">
          ${escapeHtml(kicker)}
        </div>
        <h2 style="margin:8px 0 0;font-size:20px;line-height:1.3;color:#ffffff">${escapeHtml(title)}</h2>
      </div>
      ${innerHtml}
      <div style="margin-top:22px;padding-top:12px;border-top:1px solid rgba(255,255,255,0.1);font-size:11px;color:#cbb6bc;line-height:1.5">
        Notre Dame Outward Bound Adventure Club (NDOBAC) &bull; Notre Dame College, Dhaka &bull; 26&ndash;27 March 2027
      </div>
    </div>
  `;
}
async function deliverEmail(params) {
  const to = params.toEmail.trim();
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    return { sent: false, error: "Recipient email address is invalid." };
  }
  const cleanSubject = params.subject.replace(/[\r\n]+/g, " ").trim().slice(0, 200);
  const resendKey = (process.env["RESEND_API_KEY"] || "").trim();
  const fromAddress = (process.env["SMTP_FROM"] || "").trim() || (process.env["SMTP_USER"] || "").trim() || "NDOBAC 9th NAF <noreply@ndobac.org>";
  if (resendKey) {
    try {
      const resendBody = {
        from: fromAddress,
        to: [to],
        subject: cleanSubject,
        text: params.text,
        html: params.html
      };
      if (params.attachments && params.attachments.length > 0) {
        resendBody["attachments"] = params.attachments.map((att) => ({
          filename: att.filename,
          content: att.content.toString("base64"),
          ...att.cid ? { content_id: att.cid } : {}
        }));
      }
      const resp = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(resendBody)
      });
      if (!resp.ok) {
        const errBody = await resp.text().catch(() => "");
        return {
          sent: false,
          provider: "resend",
          error: `Resend API error (${resp.status})${errBody ? ": " + errBody.slice(0, 140) : ""}`
        };
      }
      return { sent: true, provider: "resend" };
    } catch (err) {
      return {
        sent: false,
        provider: "resend",
        error: err instanceof Error ? err.message : "Failed to reach Resend API."
      };
    }
  }
  const smtpHost = (process.env["SMTP_HOST"] || "").trim();
  const smtpUser = (process.env["SMTP_USER"] || "").trim();
  const smtpPass = (process.env["SMTP_PASS"] || "").trim();
  if (!smtpHost || !smtpUser || !smtpPass) {
    return {
      sent: false,
      skipped: true,
      error: "Email delivery skipped (RESEND_API_KEY not configured on server)."
    };
  }
  const port = Number(process.env["SMTP_PORT"] || 587);
  const secure = (process.env["SMTP_SECURE"] || "").trim().toLowerCase() === "true" || port === 465;
  try {
    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: Number.isFinite(port) && port > 0 ? port : 587,
      secure,
      auth: {
        user: smtpUser,
        pass: smtpPass
      },
      connectionTimeout: 1e4
    });
    await transporter.sendMail({
      from: fromAddress,
      to,
      subject: cleanSubject,
      text: params.text,
      html: params.html,
      attachments: params.attachments?.map((att) => ({
        filename: att.filename,
        content: att.content,
        contentType: att.contentType,
        ...att.cid ? { cid: att.cid } : {}
      }))
    });
    return { sent: true, provider: "smtp" };
  } catch (err) {
    return {
      sent: false,
      provider: "smtp",
      error: err instanceof Error ? err.message : "SMTP delivery failed."
    };
  }
}
async function sendCaSelectionEmail(params) {
  const vars = {
    name: params.recipientName.trim(),
    ca_code: params.caCode.trim(),
    institution: params.institutionName.trim(),
    fb_group_url: params.fbGroupUrl.trim()
  };
  const subject = renderTemplate(params.subjectTemplate, vars).replace(/[\r\n]+/g, " ").trim().slice(0, 200);
  const renderedBody = renderTemplate(params.bodyTemplate, vars).trim();
  const textBody = [
    renderedBody,
    "",
    `Ambassador Name: ${vars["name"]}`,
    `Institution: ${vars["institution"]}`,
    `Permanent CA Code: ${vars["ca_code"]}`,
    vars["fb_group_url"] ? `Official CA Community Group: ${vars["fb_group_url"]}` : ""
  ].filter(Boolean).join("\n");
  const htmlBody = sharedEmailShell(
    "Campus Ambassador Selection Confirmation",
    `Congratulations, ${vars["name"]}!`,
    `
      <div style="font-size:15px;line-height:1.65;color:#f3ebdf;white-space:pre-line">${escapeHtml(renderedBody)}</div>
      <div style="margin-top:18px;padding:14px 16px;background:rgba(244,199,106,0.1);border:1px solid rgba(244,199,106,0.35);border-radius:10px">
        <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.12em;color:#f4c76a;font-weight:700">Assigned Campus Ambassador Details</div>
        <div style="margin-top:8px;font-size:13px;color:#f3ebdf;line-height:1.6">
          <div><strong style="color:#ffffff">Full Name:</strong> ${escapeHtml(vars["name"])}</div>
          <div><strong style="color:#ffffff">Institution:</strong> ${escapeHtml(vars["institution"])}</div>
          <div style="margin-top:6px"><strong style="color:#f4c76a">Permanent CA Code:</strong>
            <span style="font-family:ui-monospace,monospace;font-size:18px;font-weight:800;color:#ffffff;margin-left:6px">${escapeHtml(vars["ca_code"])}</span>
          </div>
        </div>
      </div>
      ${vars["fb_group_url"] && /^https:\/\//i.test(vars["fb_group_url"]) ? `<div style="margin-top:16px"><a href="${escapeHtml(vars["fb_group_url"])}" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#f4c76a;color:#2b0913;font-weight:700;text-decoration:none">Join Official CA Facebook Group</a></div>` : ""}
    `
  );
  return deliverEmail({
    toEmail: params.toEmail,
    subject,
    text: textBody,
    html: htmlBody
  });
}
async function sendEventTicketEmail(params) {
  const name = params.participantName.trim();
  const institution = params.institutionName.trim();
  const ticketId = params.ticketId.trim().toUpperCase();
  const passLabel = (params.passLabel || "OFFICIAL ENTRY PASS").trim();
  const teamMembers = (params.teamMembers || "").trim();
  const segmentsText = params.segments.length > 0 ? params.segments.join(", ") : "9th NAF General Pass";
  const paidStr = typeof params.totalPaid === "number" && params.totalPaid > 0 ? `TK ${params.totalPaid}` : "Verified";
  const subject = `Your 9th NAF 2027 ${passLabel} (${ticketId})`;
  const textBody = [
    `Dear ${name},`,
    "",
    `Your 9th National Adventure Festival 2027 ${passLabel} has been confirmed.`,
    "",
    `Participant Name: ${name}`,
    `Institution: ${institution}`,
    `Pass Type: ${passLabel}`,
    ...teamMembers ? [`Team Roster: ${teamMembers}`] : [],
    `Confirmed Segment(s): ${segmentsText}`,
    `Ticket Reference: ${ticketId}`,
    `Payment Status: ${paidStr}`,
    "",
    'Your high-security entry QR pass is attached to this email as "naf2027-gate-pass.png". Present the QR pass and your valid institutional ID card at the event gate on 26-27 March 2027.',
    "Do not share your QR pass publicly; each pass is valid for single check-in.",
    "",
    "Notre Dame Outward Bound Adventure Club (NDOBAC)"
  ].join("\n");
  const htmlBody = sharedEmailShell(
    passLabel,
    `Registration Confirmed: ${name}`,
    `
      <p style="margin:0 0 14px;font-size:14.5px;line-height:1.6;color:#f3ebdf">
        Your registration for the <strong>9th National Adventure Festival 2027</strong> is verified and your <strong>${escapeHtml(passLabel)}</strong> is ready.
      </p>
      <div style="padding:14px 16px;background:rgba(255,255,255,0.04);border:1px solid rgba(244,199,106,0.3);border-radius:10px;font-size:13px;line-height:1.7">
        <div><strong style="color:#f4c76a">Pass Type:</strong> ${escapeHtml(passLabel)}</div>
        <div><strong style="color:#f4c76a">Participant:</strong> ${escapeHtml(name)}</div>
        <div><strong style="color:#f4c76a">Institution:</strong> ${escapeHtml(institution)}</div>
        ${teamMembers ? `<div><strong style="color:#f4c76a">Team Roster:</strong> ${escapeHtml(teamMembers)}</div>` : ""}
        <div><strong style="color:#f4c76a">Segment(s):</strong> ${escapeHtml(segmentsText)}</div>
        <div><strong style="color:#f4c76a">Ticket Reference:</strong> <span style="font-family:ui-monospace,monospace;font-weight:700;color:#ffffff">${escapeHtml(ticketId)}</span></div>
        <div><strong style="color:#f4c76a">Status:</strong> ${escapeHtml(paidStr)}</div>
      </div>
      <div style="margin-top:18px;padding:16px;text-align:center;background:#ffffff;border-radius:12px;color:#2b0913">
        <img src="cid:naf2027qr" alt="Official Gate QR Pass" width="210" height="210" style="display:block;margin:0 auto;border-radius:6px" />
        <div style="margin-top:8px;font-family:ui-monospace,monospace;font-size:13px;font-weight:800;color:#3d091a">${escapeHtml(ticketId)}</div>
        <div style="font-size:11px;color:#6b4c54;margin-top:2px">Scan this official QR code at the NAF 2027 gate &bull; Single-entry verified</div>
      </div>
      <p style="margin:14px 0 0;font-size:12px;color:#cbb6bc;line-height:1.55">
        Bring this pass (on your phone or printed, PNG also attached) together with your valid school/college ID card. Keep your QR code private.
      </p>
    `
  );
  return deliverEmail({
    toEmail: params.toEmail,
    subject,
    text: textBody,
    html: htmlBody,
    attachments: [
      {
        filename: "naf2027-gate-pass.png",
        content: params.qrPngBuffer,
        contentType: "image/png",
        cid: "naf2027qr"
      }
    ]
  });
}

// src/db/naf9.ts
import crypto3 from "crypto";
import QRCode from "qrcode";
import { and as and2, asc, desc as desc3, eq as eq3, ilike, inArray, ne, or, sql as sql2 } from "drizzle-orm";

// src/lib/naf9-division.ts
var STD_DIVISION_IDS = /* @__PURE__ */ new Set([
  "pin-point-on-map",
  "survival-saga",
  "glyph-matrix",
  "obstacle-ground",
  "tetris",
  "pacman"
]);
var STD_DIVISION_TITLES = /* @__PURE__ */ new Set([
  "pin point on map",
  "pinpoint on map",
  "survival saga",
  "glyph matrix",
  "obstacle ground",
  "tetris",
  "pacman"
]);
function getSegmentDivisionRule(segmentId, segmentTitle = "") {
  const id = (segmentId || "").trim().toLowerCase();
  const title = (segmentTitle || "").trim().toLowerCase();
  if (id === "lensation" || title === "lensation") return "lensation_6_10_11_12";
  if (id === "bingo" || title === "bingo") return "combined";
  if (id === "tic-tac-toe" || title === "tic tac toe" || title === "tic-tac-toe") return "gender";
  if (STD_DIVISION_IDS.has(id) || STD_DIVISION_TITLES.has(title)) return "std_6_8_9_12";
  return "none";
}
function parseClassGrade(raw) {
  const s = (raw || "").trim().toLowerCase();
  if (!s) return null;
  if (/\bhsc\b/.test(s)) return 12;
  if (/\bssc\b/.test(s)) return 10;
  const numMatch = s.match(/\b(1[0-2]|[6-9])\b/);
  if (numMatch && numMatch[1]) {
    return Number(numMatch[1]);
  }
  if (/\b(?:class\s*)?xii\b/.test(s) || /\btwelve\b|\btwelfth\b/.test(s)) return 12;
  if (/\b(?:class\s*)?xi\b/.test(s) || /\beleven\b|\beleventh\b/.test(s)) return 11;
  if (/\b(?:class\s*)?x\b/.test(s) || /\bten\b|\btenth\b/.test(s)) return 10;
  if (/\b(?:class\s*)?ix\b/.test(s) || /\bnine\b|\bninth\b/.test(s)) return 9;
  if (/\b(?:class\s*)?viii\b/.test(s) || /\beight\b|\beighth\b/.test(s)) return 8;
  if (/\b(?:class\s*)?vii\b/.test(s) || /\bseven\b|\bseventh\b/.test(s)) return 7;
  if (/\b(?:class\s*)?vi\b/.test(s) || /\bsix\b|\bsixth\b/.test(s)) return 6;
  return null;
}
function resolveAuthoritativeDivision(input) {
  const rule = getSegmentDivisionRule(input.segmentId, input.segmentTitle);
  if (rule === "none") return "";
  if (rule === "combined") return "Combined (Junior + Senior)";
  if (rule === "gender") {
    const g = (input.gender || "").trim().toLowerCase();
    if (g.startsWith("boy") || g === "male") return "Boys (Classes 6\u201312)";
    if (g.startsWith("girl") || g === "female") return "Girls (Classes 6\u201312)";
    throw new Error("Please select Boys or Girls category for Tic Tac Toe.");
  }
  const grade = parseClassGrade(input.classBatch);
  if (rule === "std_6_8_9_12") {
    if (grade === null) {
      throw new Error("Please select a valid Class (6\u201312) or HSC/SSC batch so your division can be assigned automatically.");
    }
    return grade <= 8 ? "Junior Division (Class 6\u20138)" : "Senior Division (Class 9\u201312)";
  }
  if (rule === "lensation_6_10_11_12") {
    if (grade === null) {
      throw new Error("Please select a valid Class (6\u201312) or HSC-25+ batch for Lensation.");
    }
    const base = grade <= 10 ? "Junior Division (Class 6\u201310)" : "Senior Division (Class 11\u201312)";
    const sub = (input.subCategory || "").trim().toLowerCase();
    let subLabel = "";
    if (sub === "a" || sub.includes("camera") || sub.includes("dslr") || sub.includes("digital")) {
      subLabel = "A. Digital Camera Photography";
    } else if (sub === "b" || sub.includes("mobile") || sub.includes("phone")) {
      subLabel = "B. Mobile Photography";
    } else {
      throw new Error("Please choose Digital Camera (A) or Mobile Photography (B) for Lensation.");
    }
    return `${base} \u2014 ${subLabel}`;
  }
  return "";
}

// src/lib/drive-upload.ts
import crypto2 from "node:crypto";
var MIME_EXT_MAP = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "image/tiff": "tiff",
  "image/gif": "gif",
  "image/bmp": "bmp",
  "image/avif": "avif",
  "image/x-canon-cr2": "cr2",
  "image/x-nikon-nef": "nef",
  "image/x-adobe-dng": "dng",
  "image/x-sony-arw": "arw",
  "application/pdf": "pdf",
  "application/zip": "zip",
  "video/mp4": "mp4",
  "video/quicktime": "mov"
};
var GAS_SINGLE_MAX_BYTES = 4 * 1024 * 1024;
var GAS_CHUNK_RAW_BYTES = 3 * 1024 * 1024;
var DRIVE_FILE_ID_REGEX = /^[A-Za-z0-9_-]{8,160}$/;
function getGasUploadConfig() {
  const rawUrl = (process.env["GAS_UPLOAD_URL"] || "").trim();
  const secret = (process.env["GAS_UPLOAD_SECRET"] || "").trim();
  if (!rawUrl || !secret) {
    return {
      enabled: false,
      uploadUrl: "",
      secret: "",
      chunkRawBytes: GAS_CHUNK_RAW_BYTES,
      singleMaxBytes: GAS_SINGLE_MAX_BYTES
    };
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
      return {
        enabled: false,
        uploadUrl: "",
        secret: "",
        chunkRawBytes: GAS_CHUNK_RAW_BYTES,
        singleMaxBytes: GAS_SINGLE_MAX_BYTES
      };
    }
    return {
      enabled: true,
      uploadUrl: parsed.toString(),
      secret,
      chunkRawBytes: GAS_CHUNK_RAW_BYTES,
      singleMaxBytes: GAS_SINGLE_MAX_BYTES
    };
  } catch {
    return {
      enabled: false,
      uploadUrl: "",
      secret: "",
      chunkRawBytes: GAS_CHUNK_RAW_BYTES,
      singleMaxBytes: GAS_SINGLE_MAX_BYTES
    };
  }
}
function sanitizeFilePart(raw, fallback, maxLen = 56) {
  const cleaned = String(raw || "").normalize("NFKC").replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, " ").replace(/\s+/g, " ").replace(/^\.+|\.+$/g, "").trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, maxLen).trim() || fallback;
}
function extractSafeExtension(originalFileName, mimeType = "") {
  const cleanName = String(originalFileName || "").trim();
  const lastDot = cleanName.lastIndexOf(".");
  if (lastDot > 0 && lastDot < cleanName.length - 1) {
    const ext = cleanName.slice(lastDot + 1).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 10);
    if (ext) return ext;
  }
  const cleanMime = String(mimeType || "").split(";")[0].trim().toLowerCase();
  if (cleanMime && MIME_EXT_MAP[cleanMime]) {
    return MIME_EXT_MAP[cleanMime];
  }
  return "jpg";
}
function buildStandardizedFileName(params) {
  const safeName = sanitizeFilePart(params.name, "Participant", 48);
  const safeInst = sanitizeFilePart(params.institution, "Institution", 56);
  const safeLabel = sanitizeFilePart(params.label, "Entry", 40);
  const ext = extractSafeExtension(params.originalFileName || "", params.mimeType || "");
  const base = `${safeName} - ${safeInst} - ${safeLabel}`.slice(0, 150).trim();
  return `${base}.${ext}`;
}
function sanitizeStoredFileName(raw, fallback = "submission") {
  const cleaned = String(raw || "").normalize("NFKC").replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, "_").replace(/\s+/g, " ").trim();
  return (cleaned || fallback).slice(0, 180);
}
function sanitizeDriveFileId(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  return DRIVE_FILE_ID_REGEX.test(trimmed) ? trimmed : "";
}
var BLOCKED_URL_HOSTS = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[::1\]|::1$|metadata\.google\.internal$)/i;
function validateSafeHttpsUrl(raw, fieldName = "URL") {
  const trimmed = String(raw || "").trim();
  if (!trimmed) {
    throw new Error(`Please provide a valid https:// ${fieldName}.`);
  }
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new Error(`Invalid characters in ${fieldName}.`);
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Please enter a valid https:// ${fieldName}.`);
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || !parsed.hostname || BLOCKED_URL_HOSTS.test(parsed.hostname.toLowerCase()) || parsed.hostname.toLowerCase().endsWith(".local") || parsed.hostname.toLowerCase().endsWith(".internal")) {
    throw new Error(`Only secure public https:// links are allowed for ${fieldName}.`);
  }
  return parsed.toString().slice(0, 1e3);
}
function validateOptionalHttpsUrl(raw, fieldName = "URL") {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  return validateSafeHttpsUrl(trimmed, fieldName);
}
function validateInstagramUrlOrHandle(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new Error("Invalid characters in Instagram Profile URL.");
  }
  if (/^https:\/\//i.test(trimmed)) {
    return validateSafeHttpsUrl(trimmed, "Instagram Profile URL");
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    throw new Error("Instagram Profile URL must use https:// or be an @username handle.");
  }
  const handleCandidate = trimmed.replace(/^@+/, "").replace(/\/+$/, "");
  if (/^[A-Za-z0-9._]{1,30}$/.test(handleCandidate)) {
    return `https://www.instagram.com/${handleCandidate}`;
  }
  throw new Error("Please enter a valid https:// Instagram Profile URL or @username handle.");
}
function extractDriveIdFromUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (!/(^|\.)drive\.google\.com$/i.test(u.hostname) && !/(^|\.)docs\.google\.com$/i.test(u.hostname)) {
      return "";
    }
    const fileMatch = u.pathname.match(/\/file\/d\/([A-Za-z0-9_-]{8,160})/);
    if (fileMatch?.[1]) return fileMatch[1];
    const docMatch = u.pathname.match(/\/d\/([A-Za-z0-9_-]{8,160})/);
    if (docMatch?.[1]) return docMatch[1];
    const idParam = u.searchParams.get("id") || "";
    return DRIVE_FILE_ID_REGEX.test(idParam) ? idParam : "";
  } catch {
    return "";
  }
}
function normalizeDriveUploadResult(input) {
  const rawFileUrl = String(input.fileUrl || input.driveUrl || "").trim();
  const rawDirectUrl = String(input.directViewUrl || "").trim();
  let fileId = sanitizeDriveFileId(input.fileId);
  if (!fileId && rawFileUrl) {
    fileId = extractDriveIdFromUrl(rawFileUrl);
  }
  if (!fileId && rawDirectUrl) {
    fileId = extractDriveIdFromUrl(rawDirectUrl);
  }
  let fileUrl = "";
  if (rawFileUrl) {
    fileUrl = validateSafeHttpsUrl(rawFileUrl, "Google Drive link");
  } else if (fileId) {
    fileUrl = `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`;
  } else {
    throw new Error("Missing fileUrl from upload response.");
  }
  let directViewUrl = "";
  if (rawDirectUrl) {
    directViewUrl = validateSafeHttpsUrl(rawDirectUrl, "direct view URL");
  } else if (fileId) {
    directViewUrl = `https://drive.google.com/uc?export=view&id=${encodeURIComponent(fileId)}`;
  } else {
    directViewUrl = fileUrl;
  }
  return { fileId, fileUrl, directViewUrl };
}
function sanitizeMimeType(raw, fallback = "application/octet-stream") {
  const clean = String(raw || "").split(";")[0].trim().toLowerCase();
  if (!clean || !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(clean)) {
    return fallback;
  }
  return clean.slice(0, 120);
}
var DISALLOWED_UPLOAD_MIMES = /* @__PURE__ */ new Set([
  "image/svg+xml",
  "text/html",
  "application/xhtml+xml",
  "application/javascript",
  "text/javascript",
  "application/x-javascript",
  "application/x-msdownload",
  "application/x-msdos-program",
  "application/x-executable",
  "application/x-sh",
  "application/x-csh",
  "application/x-httpd-php",
  "application/x-php",
  "text/x-shellscript",
  "text/xml",
  "application/xml"
]);
var DISALLOWED_EXTENSIONS = /* @__PURE__ */ new Set([
  "svg",
  "svgz",
  "html",
  "htm",
  "xhtml",
  "xml",
  "xsl",
  "js",
  "mjs",
  "cjs",
  "ts",
  "jsx",
  "tsx",
  "php",
  "phtml",
  "php5",
  "phar",
  "sh",
  "bash",
  "zsh",
  "csh",
  "ksh",
  "exe",
  "dll",
  "so",
  "dylib",
  "bin",
  "msi",
  "com",
  "bat",
  "cmd",
  "ps1",
  "vbs",
  "wsf",
  "scr",
  "jar",
  "jsp",
  "jspx",
  "asp",
  "aspx",
  "py",
  "rb",
  "pl",
  "cgi",
  "hta"
]);
var MAX_SERVER_IMAGE_BYTES = 5 * 1024 * 1024;
var HEIF_BRANDS = /* @__PURE__ */ new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"]);
var AVIF_BRANDS = /* @__PURE__ */ new Set(["avif", "avis"]);
function detectSafeImageMimeFromMagicBytes(buf) {
  if (!buf || buf.length < 4) return null;
  if (buf.length >= 3 && buf[0] === 255 && buf[1] === 216 && buf[2] === 255) {
    return "image/jpeg";
  }
  if (buf.length >= 8 && buf[0] === 137 && buf[1] === 80 && buf[2] === 78 && buf[3] === 71 && buf[4] === 13 && buf[5] === 10 && buf[6] === 26 && buf[7] === 10) {
    return "image/png";
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") {
    return "image/webp";
  }
  if (buf.length >= 6) {
    const sig6 = buf.subarray(0, 6).toString("ascii");
    if (sig6 === "GIF87a" || sig6 === "GIF89a") return "image/gif";
  }
  if (buf.length >= 2 && buf[0] === 66 && buf[1] === 77) {
    return "image/bmp";
  }
  if (buf[0] === 73 && buf[1] === 73 && buf[2] === 42 && buf[3] === 0 || buf[0] === 77 && buf[1] === 77 && buf[2] === 0 && buf[3] === 42) {
    return "image/tiff";
  }
  if (buf.length >= 12 && buf.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = buf.subarray(8, 12).toString("ascii").toLowerCase();
    if (AVIF_BRANDS.has(brand)) return "image/avif";
    if (HEIF_BRANDS.has(brand)) return brand === "mif1" || brand === "msf1" ? "image/heif" : "image/heic";
  }
  return null;
}
function generateUuidStorageName(mimeType, fallbackExt = "bin") {
  const cleanMime = sanitizeMimeType(mimeType, "application/octet-stream");
  const ext = (MIME_EXT_MAP[cleanMime] || fallbackExt).replace(/[^a-z0-9]/gi, "").toLowerCase() || "bin";
  return `${crypto2.randomUUID()}.${ext}`;
}
function assertSafeFileExtension(originalFileName) {
  if (!originalFileName) return;
  const cleanName = String(originalFileName).trim();
  const base = cleanName.split(/[\\/]/).pop() || cleanName;
  const parts = base.split(".");
  if (parts.length < 2) return;
  const lastExt = parts[parts.length - 1].toLowerCase().trim();
  if (DISALLOWED_EXTENSIONS.has(lastExt)) {
    throw new Error("Unsupported or unsafe file extension.");
  }
  for (let i = 1; i < parts.length - 1; i++) {
    const inner = parts[i].toLowerCase().trim();
    if (DISALLOWED_EXTENSIONS.has(inner)) {
      throw new Error("Unsafe double file extension detected.");
    }
  }
}
function assertSafeUploadMimeType(uploadType, mimeType, originalFileName) {
  assertSafeFileExtension(originalFileName);
  const clean = sanitizeMimeType(mimeType, "application/octet-stream");
  if (DISALLOWED_UPLOAD_MIMES.has(clean) || clean.startsWith("text/")) {
    throw new Error("Unsupported or unsafe file type.");
  }
  if (uploadType === "ca") {
    if (!clean.startsWith("image/")) {
      throw new Error("CA profile photo must be an image file (JPG, PNG, WEBP, HEIC).");
    }
    return clean;
  }
  const allowedLensation = clean.startsWith("image/") || clean === "application/pdf" || clean === "application/zip" || clean === "application/x-zip-compressed" || clean === "video/mp4" || clean === "video/quicktime" || clean === "application/octet-stream";
  if (!allowedLensation) {
    throw new Error("Lensation uploads only allow image, RAW, PDF, ZIP, or MP4/MOV files.");
  }
  return clean;
}
function sanitizeFileSize(raw) {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(2e9, Math.round(num));
}

// src/db/referrals.ts
import { and, desc as desc2, eq as eq2, sql } from "drizzle-orm";
var DEFAULT_REFERRAL_SETTINGS = {
  soloPoints: 3,
  paidEventPoints: 10,
  freeEventPoints: 0,
  pointMode: "max",
  caRefPlaceholder: "e.g. NDC-2027-XXXX (optional)",
  caRefComment: "Optional: Enter your Campus Ambassador referral code.",
  clubMemberPlaceholder: "Club member full name (optional)",
  clubMemberComment: "Optional: Referred by an NDOBAC club member? Write their full name."
};
var VALID_POINT_MODES = /* @__PURE__ */ new Set(["max", "stack", "category_only"]);
var ensurePromise = null;
async function ensureReferralSchemaReady() {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      try {
        await db.insert(referralPointsSettings).values({ id: 1 }).onConflictDoNothing();
      } catch (err) {
        const code = err && typeof err === "object" && "code" in err ? String(err.code || "") : "";
        if (code === "42P01") {
          throw err;
        }
      }
    })().catch((err) => {
      ensurePromise = null;
      throw err;
    });
  }
  return ensurePromise;
}
function sanitizeCaReferralCode(raw) {
  if (typeof raw !== "string") return "";
  return raw.trim().toUpperCase().replace(/\s+/g, "").slice(0, 48);
}
function sanitizeClubMemberRef(raw) {
  if (typeof raw !== "string") return "";
  return raw.trim().replace(/\s+/g, " ").slice(0, 120);
}
function normalizeClubMemberName(raw) {
  return raw.trim().toLowerCase().replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ").trim().slice(0, 120);
}
function clampPoints(val, fallback) {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(1e3, Math.round(num)));
}
function sanitizeHintText(val, fallback, maxLen) {
  if (typeof val !== "string") return fallback;
  const trimmed = val.trim().slice(0, maxLen);
  return trimmed;
}
function formatSettingsRow(row) {
  if (!row) {
    return {
      ...DEFAULT_REFERRAL_SETTINGS,
      updatedBy: "",
      updatedAt: null
    };
  }
  const mode = VALID_POINT_MODES.has(row.pointMode) ? row.pointMode : DEFAULT_REFERRAL_SETTINGS.pointMode;
  return {
    soloPoints: row.soloPoints,
    paidEventPoints: row.paidEventPoints,
    freeEventPoints: row.freeEventPoints,
    pointMode: mode,
    caRefPlaceholder: row.caRefPlaceholder ?? DEFAULT_REFERRAL_SETTINGS.caRefPlaceholder,
    caRefComment: row.caRefComment ?? DEFAULT_REFERRAL_SETTINGS.caRefComment,
    clubMemberPlaceholder: row.clubMemberPlaceholder ?? DEFAULT_REFERRAL_SETTINGS.clubMemberPlaceholder,
    clubMemberComment: row.clubMemberComment ?? DEFAULT_REFERRAL_SETTINGS.clubMemberComment,
    updatedBy: row.updatedBy || "",
    updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null
  };
}
async function getReferralSettingsTx(runner = db) {
  const [row] = await runner.select().from(referralPointsSettings).where(eq2(referralPointsSettings.id, 1)).limit(1);
  return formatSettingsRow(row);
}
async function getReferralSettingsAdmin() {
  await ensureReferralSchemaReady();
  return getReferralSettingsTx(db);
}
async function getPublicReferralFieldHints() {
  await ensureReferralSchemaReady();
  const s = await getReferralSettingsTx(db);
  return {
    caRefPlaceholder: s.caRefPlaceholder,
    caRefComment: s.caRefComment,
    clubMemberPlaceholder: s.clubMemberPlaceholder,
    clubMemberComment: s.clubMemberComment
  };
}
async function saveReferralSettingsAdmin(payload, actorEmail, actorUid) {
  await ensureReferralSchemaReady();
  const current = await getReferralSettingsTx(db);
  const soloPoints = clampPoints(payload["soloPoints"] ?? payload["solo_points"], current.soloPoints);
  const paidEventPoints = clampPoints(
    payload["paidEventPoints"] ?? payload["paid_event_points"],
    current.paidEventPoints
  );
  const freeEventPoints = clampPoints(
    payload["freeEventPoints"] ?? payload["free_event_points"],
    current.freeEventPoints
  );
  const rawMode = String(payload["pointMode"] ?? payload["point_mode"] ?? current.pointMode).trim();
  if (!VALID_POINT_MODES.has(rawMode)) {
    throw new Error("Invalid point mode. Must be 'max', 'stack', or 'category_only'.");
  }
  const pointMode = rawMode;
  const caRefPlaceholder = sanitizeHintText(
    payload["caRefPlaceholder"] ?? payload["ca_ref_placeholder"],
    current.caRefPlaceholder,
    120
  );
  const caRefComment = sanitizeHintText(
    payload["caRefComment"] ?? payload["ca_ref_comment"],
    current.caRefComment,
    240
  );
  const clubMemberPlaceholder = sanitizeHintText(
    payload["clubMemberPlaceholder"] ?? payload["club_member_placeholder"],
    current.clubMemberPlaceholder,
    120
  );
  const clubMemberComment = sanitizeHintText(
    payload["clubMemberComment"] ?? payload["club_member_comment"],
    current.clubMemberComment,
    240
  );
  const [saved] = await db.insert(referralPointsSettings).values({
    id: 1,
    soloPoints,
    paidEventPoints,
    freeEventPoints,
    pointMode,
    caRefPlaceholder,
    caRefComment,
    clubMemberPlaceholder,
    clubMemberComment,
    updatedBy: actorEmail,
    updatedAt: /* @__PURE__ */ new Date()
  }).onConflictDoUpdate({
    target: referralPointsSettings.id,
    set: {
      soloPoints,
      paidEventPoints,
      freeEventPoints,
      pointMode,
      caRefPlaceholder,
      caRefComment,
      clubMemberPlaceholder,
      clubMemberComment,
      updatedBy: actorEmail,
      updatedAt: /* @__PURE__ */ new Date()
    }
  }).returning();
  await logAuditEvent(
    actorEmail,
    actorUid,
    "update_referral_settings",
    "referral_points_settings",
    `solo=${soloPoints}, paid=${paidEventPoints}, free=${freeEventPoints}, mode=${pointMode}`
  );
  return formatSettingsRow(saved);
}
async function validateOptionalCaReferralCode(raw) {
  const code = sanitizeCaReferralCode(raw);
  if (!code) return "";
  if (!/^[A-Z0-9-]{3,48}$/.test(code)) {
    throw new Error("Invalid Campus Ambassador referral code format.");
  }
  const [match] = await db.select({ id: caRegistrations.id, caCode: caRegistrations.caCode, status: caRegistrations.status }).from(caRegistrations).where(and(eq2(caRegistrations.caCode, code), eq2(caRegistrations.status, "selected"))).limit(1);
  if (!match || !match.caCode) {
    throw new Error("Invalid or inactive Campus Ambassador referral code. Leave it blank if you do not have one.");
  }
  return match.caCode;
}
async function verifyCaReferralCodePublic(raw) {
  const code = sanitizeCaReferralCode(raw);
  if (!code) {
    return { valid: false, code: "", message: "Please enter a CA code to verify, or leave it blank." };
  }
  if (!/^[A-Z0-9-]{3,48}$/.test(code)) {
    return { valid: false, code, message: "Invalid CA code" };
  }
  const [match] = await db.select({
    caCode: caRegistrations.caCode,
    fullName: caRegistrations.fullName,
    institutionName: caRegistrations.institutionName
  }).from(caRegistrations).where(and(eq2(caRegistrations.caCode, code), eq2(caRegistrations.status, "selected"))).limit(1);
  if (!match || !match.caCode) {
    return { valid: false, code, message: "Invalid CA code" };
  }
  return {
    valid: true,
    code: match.caCode,
    caName: match.fullName,
    institution: match.institutionName
  };
}
function computeReferralPoints(settings, reg) {
  const isSolo = (reg.teamMembers || "").trim().length === 0;
  const isPaid = Number(reg.amount) > 0;
  const soloVal = isSolo ? settings.soloPoints : 0;
  const eventVal = isPaid ? settings.paidEventPoints : settings.freeEventPoints;
  let points = 0;
  switch (settings.pointMode) {
    case "stack":
      points = soloVal + eventVal;
      break;
    case "category_only":
      points = isSolo ? settings.soloPoints : eventVal;
      break;
    case "max":
    default:
      points = Math.max(soloVal, eventVal);
      break;
  }
  return { points: Math.max(0, Math.round(points)), isSolo };
}
async function recomputeCaTotalsTx(tx, caRegistrationId) {
  const [agg] = await tx.select({
    cnt: sql`count(*)::int`,
    pts: sql`coalesce(sum(${referralPointLedger.pointsAwarded}), 0)::int`
  }).from(referralPointLedger).where(eq2(referralPointLedger.caRegistrationId, caRegistrationId));
  await tx.update(caRegistrations).set({
    referralCount: agg?.cnt ?? 0,
    totalPoints: agg?.pts ?? 0,
    updatedAt: /* @__PURE__ */ new Date()
  }).where(eq2(caRegistrations.id, caRegistrationId));
}
async function recomputeClubMemberTotalsTx(tx, clubMemberNorm) {
  if (!clubMemberNorm) return;
  const rows = await tx.select({
    memberName: referralPointLedger.clubMemberName,
    segmentTitle: referralPointLedger.segmentTitle,
    pointsAwarded: referralPointLedger.pointsAwarded
  }).from(referralPointLedger).where(eq2(referralPointLedger.clubMemberNorm, clubMemberNorm));
  if (rows.length === 0) {
    await tx.delete(clubMemberReferrals).where(eq2(clubMemberReferrals.normalizedName, clubMemberNorm));
    return;
  }
  const displayName = rows.find((r) => r.memberName.trim())?.memberName.trim() || clubMemberNorm;
  const segMap = /* @__PURE__ */ new Map();
  let totalPoints = 0;
  for (const r of rows) {
    const title = (r.segmentTitle || "Event Segment").trim();
    const entry = segMap.get(title) || { segmentTitle: title, count: 0, points: 0 };
    entry.count += 1;
    entry.points += r.pointsAwarded;
    segMap.set(title, entry);
    totalPoints += r.pointsAwarded;
  }
  const segments = [...segMap.values()].sort(
    (a, b) => b.count - a.count || a.segmentTitle.localeCompare(b.segmentTitle)
  );
  await tx.insert(clubMemberReferrals).values({
    normalizedName: clubMemberNorm,
    memberName: displayName,
    referralCount: rows.length,
    totalPoints,
    segments,
    updatedAt: /* @__PURE__ */ new Date()
  }).onConflictDoUpdate({
    target: clubMemberReferrals.normalizedName,
    set: {
      memberName: displayName,
      referralCount: rows.length,
      totalPoints,
      segments,
      updatedAt: /* @__PURE__ */ new Date()
    }
  });
}
async function awardReferralPointsTx(tx, reg) {
  const caCode = sanitizeCaReferralCode(reg.caReferralCode);
  const clubName = sanitizeClubMemberRef(reg.clubMemberRef);
  const clubNorm = clubName ? normalizeClubMemberName(clubName) : "";
  if (!caCode && !clubNorm) {
    await tx.update(naf9Registrations).set({
      referralStatus: "none",
      awardedPoints: 0,
      pointsAwardedAt: null
    }).where(eq2(naf9Registrations.id, reg.id));
    return { awarded: false, points: 0 };
  }
  const [existingLedger] = await tx.select({
    id: referralPointLedger.id,
    pointsAwarded: referralPointLedger.pointsAwarded
  }).from(referralPointLedger).where(eq2(referralPointLedger.registrationId, reg.id)).limit(1);
  if (existingLedger) {
    return { awarded: false, points: existingLedger.pointsAwarded };
  }
  let caRegistrationId = null;
  if (caCode) {
    const [ca] = await tx.select({ id: caRegistrations.id }).from(caRegistrations).where(and(eq2(caRegistrations.caCode, caCode), eq2(caRegistrations.status, "selected"))).limit(1);
    caRegistrationId = ca?.id ?? null;
  }
  if (!caRegistrationId && !clubNorm) {
    await tx.update(naf9Registrations).set({
      referralStatus: "none",
      awardedPoints: 0,
      pointsAwardedAt: null
    }).where(eq2(naf9Registrations.id, reg.id));
    return { awarded: false, points: 0 };
  }
  const settings = await getReferralSettingsTx(tx);
  const { points, isSolo } = computeReferralPoints(settings, {
    amount: reg.amount,
    teamMembers: reg.teamMembers
  });
  const now = /* @__PURE__ */ new Date();
  const [inserted] = await tx.insert(referralPointLedger).values({
    registrationId: reg.id,
    regId: reg.regId,
    caRegistrationId,
    caReferralCode: caRegistrationId ? caCode : "",
    clubMemberNorm: clubNorm,
    clubMemberName: clubNorm ? clubName : "",
    segmentTitle: reg.segmentTitle,
    amount: reg.amount,
    isSolo,
    pointsAwarded: points,
    pointModeUsed: settings.pointMode,
    awardedAt: now
  }).onConflictDoNothing({ target: referralPointLedger.registrationId }).returning();
  if (!inserted) {
    return { awarded: false, points: 0 };
  }
  await tx.update(naf9Registrations).set({
    referralStatus: "awarded",
    awardedPoints: points,
    pointsAwardedAt: now
  }).where(eq2(naf9Registrations.id, reg.id));
  if (caRegistrationId !== null) {
    await recomputeCaTotalsTx(tx, caRegistrationId);
  }
  if (clubNorm) {
    await recomputeClubMemberTotalsTx(tx, clubNorm);
  }
  return { awarded: true, points };
}
async function reverseReferralPointsTx(tx, regDbId, nextStatusWhenRefPresent = "reversed") {
  const [deleted] = await tx.delete(referralPointLedger).where(eq2(referralPointLedger.registrationId, regDbId)).returning();
  const [reg] = await tx.select({
    caReferralCode: naf9Registrations.caReferralCode,
    clubMemberRef: naf9Registrations.clubMemberRef
  }).from(naf9Registrations).where(eq2(naf9Registrations.id, regDbId)).limit(1);
  const hasRef = Boolean(
    reg?.caReferralCode && reg.caReferralCode.trim() || reg?.clubMemberRef && reg.clubMemberRef.trim()
  );
  await tx.update(naf9Registrations).set({
    referralStatus: hasRef ? nextStatusWhenRefPresent : "none",
    awardedPoints: 0,
    pointsAwardedAt: null
  }).where(eq2(naf9Registrations.id, regDbId));
  if (!deleted) {
    return { reversed: false, pointsRemoved: 0 };
  }
  if (deleted.caRegistrationId !== null) {
    await recomputeCaTotalsTx(tx, deleted.caRegistrationId);
  }
  if (deleted.clubMemberNorm) {
    await recomputeClubMemberTotalsTx(tx, deleted.clubMemberNorm);
  }
  return { reversed: true, pointsRemoved: deleted.pointsAwarded };
}
async function recalculateAllReferralPointsAdmin(actorEmail, actorUid) {
  await ensureReferralSchemaReady();
  const result = await db.transaction(async (tx) => {
    const settings = await getReferralSettingsTx(tx);
    await tx.delete(referralPointLedger);
    await tx.delete(clubMemberReferrals);
    await tx.update(caRegistrations).set({ referralCount: 0, totalPoints: 0 });
    await tx.update(naf9Registrations).set({
      awardedPoints: 0,
      pointsAwardedAt: null,
      referralStatus: sql`CASE WHEN btrim(coalesce(${naf9Registrations.caReferralCode}, '')) <> '' OR btrim(coalesce(${naf9Registrations.clubMemberRef}, '')) <> '' THEN 'pending' ELSE 'none' END`
    });
    const selectedCas = await tx.select({ id: caRegistrations.id, caCode: caRegistrations.caCode }).from(caRegistrations).where(eq2(caRegistrations.status, "selected"));
    const caIdByCode = /* @__PURE__ */ new Map();
    for (const c of selectedCas) {
      if (c.caCode) caIdByCode.set(c.caCode.toUpperCase(), c.id);
    }
    const verifiedRegs = await tx.select({
      id: naf9Registrations.id,
      regId: naf9Registrations.regId,
      segmentTitle: naf9Registrations.segmentTitle,
      amount: naf9Registrations.amount,
      teamMembers: naf9Registrations.teamMembers,
      caReferralCode: naf9Registrations.caReferralCode,
      clubMemberRef: naf9Registrations.clubMemberRef
    }).from(naf9Registrations).where(eq2(naf9Registrations.status, "verified"));
    const caAgg = /* @__PURE__ */ new Map();
    const clubAgg = /* @__PURE__ */ new Map();
    const now = /* @__PURE__ */ new Date();
    let awardedRows = 0;
    let totalPointsAwarded = 0;
    for (const r of verifiedRegs) {
      const caCode = sanitizeCaReferralCode(r.caReferralCode);
      const caId = caCode ? caIdByCode.get(caCode) ?? null : null;
      const clubName = sanitizeClubMemberRef(r.clubMemberRef);
      const clubNorm = clubName ? normalizeClubMemberName(clubName) : "";
      if (!caId && !clubNorm) continue;
      const { points, isSolo } = computeReferralPoints(settings, {
        amount: r.amount,
        teamMembers: r.teamMembers
      });
      await tx.insert(referralPointLedger).values({
        registrationId: r.id,
        regId: r.regId,
        caRegistrationId: caId,
        caReferralCode: caId ? caCode : "",
        clubMemberNorm: clubNorm,
        clubMemberName: clubNorm ? clubName : "",
        segmentTitle: r.segmentTitle,
        amount: r.amount,
        isSolo,
        pointsAwarded: points,
        pointModeUsed: settings.pointMode,
        awardedAt: now
      });
      await tx.update(naf9Registrations).set({
        referralStatus: "awarded",
        awardedPoints: points,
        pointsAwardedAt: now
      }).where(eq2(naf9Registrations.id, r.id));
      if (caId !== null) {
        const cur = caAgg.get(caId) || { count: 0, points: 0 };
        cur.count += 1;
        cur.points += points;
        caAgg.set(caId, cur);
      }
      if (clubNorm) {
        let cur = clubAgg.get(clubNorm);
        if (!cur) {
          cur = { memberName: clubName, count: 0, points: 0, segMap: /* @__PURE__ */ new Map() };
          clubAgg.set(clubNorm, cur);
        }
        cur.count += 1;
        cur.points += points;
        const segTitle = (r.segmentTitle || "Event Segment").trim();
        const seg = cur.segMap.get(segTitle) || { segmentTitle: segTitle, count: 0, points: 0 };
        seg.count += 1;
        seg.points += points;
        cur.segMap.set(segTitle, seg);
      }
      awardedRows += 1;
      totalPointsAwarded += points;
    }
    for (const [caId, stats] of caAgg.entries()) {
      await tx.update(caRegistrations).set({
        referralCount: stats.count,
        totalPoints: stats.points,
        updatedAt: now
      }).where(eq2(caRegistrations.id, caId));
    }
    for (const [normName, stats] of clubAgg.entries()) {
      const segments = [...stats.segMap.values()].sort(
        (a, b) => b.count - a.count || a.segmentTitle.localeCompare(b.segmentTitle)
      );
      await tx.insert(clubMemberReferrals).values({
        normalizedName: normName,
        memberName: stats.memberName,
        referralCount: stats.count,
        totalPoints: stats.points,
        segments,
        updatedAt: now
      });
    }
    return {
      awardedRegistrations: awardedRows,
      totalPointsAwarded,
      casWithReferrals: caAgg.size,
      clubMembersCount: clubAgg.size,
      pointMode: settings.pointMode
    };
  });
  await logAuditEvent(
    actorEmail,
    actorUid,
    "recalculate_referral_points",
    "referral_point_ledger",
    `Rebuilt ${result.awardedRegistrations} referrals (${result.totalPointsAwarded} pts, ${result.casWithReferrals} CAs, ${result.clubMembersCount} club members)`
  );
  return result;
}
async function listClubMemberReferralsAdmin() {
  await ensureReferralSchemaReady();
  const rows = await db.select().from(clubMemberReferrals).orderBy(desc2(clubMemberReferrals.totalPoints), desc2(clubMemberReferrals.referralCount)).limit(500);
  return rows.map((r) => ({
    id: r.id,
    normalizedName: r.normalizedName,
    memberName: r.memberName,
    referralCount: r.referralCount,
    totalPoints: r.totalPoints,
    segments: Array.isArray(r.segments) ? r.segments : [],
    updatedAt: r.updatedAt ? r.updatedAt.toISOString() : (/* @__PURE__ */ new Date()).toISOString()
  }));
}
async function getCaReferralStatsMapAdmin() {
  await ensureReferralSchemaReady();
  const rows = await db.select({
    caId: referralPointLedger.caRegistrationId,
    cnt: sql`count(*)::int`,
    pts: sql`coalesce(sum(${referralPointLedger.pointsAwarded}), 0)::int`
  }).from(referralPointLedger).where(sql`${referralPointLedger.caRegistrationId} IS NOT NULL`).groupBy(referralPointLedger.caRegistrationId);
  const map = /* @__PURE__ */ new Map();
  for (const row of rows) {
    if (row.caId !== null) {
      map.set(row.caId, {
        referralCount: Number(row.cnt) || 0,
        totalPoints: Number(row.pts) || 0
      });
    }
  }
  return map;
}

// src/db/naf9.ts
var MAX_SUBMISSION_BYTES = 5 * 1024 * 1024;
var submissionsSchemaEnsurePromise = null;
async function ensureSubmissionsDriveColumns() {
  if (!submissionsSchemaEnsurePromise) {
    submissionsSchemaEnsurePromise = (async () => {
      try {
        const colRes = await primaryPool.query(
          `SELECT column_name
           FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'naf9_submissions'`
        );
        const existing = new Set(
          (colRes.rows || []).map((r) => String(r["column_name"] || ""))
        );
        if (!existing.has("drive_file_id") || !existing.has("direct_view_url")) {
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
      }
    })().catch((err) => {
      submissionsSchemaEnsurePromise = null;
      throw err;
    });
  }
  await submissionsSchemaEnsurePromise;
}
var ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function randomToken(len) {
  const bytes = crypto3.randomBytes(len);
  let out = "";
  for (let i = 0; i < len; i++) {
    out += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return out;
}
var TICKET_ALPHANUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
function randomAlphanum(len) {
  let out = "";
  for (let i = 0; i < len; i++) {
    out += TICKET_ALPHANUM[crypto3.randomInt(0, TICKET_ALPHANUM.length)];
  }
  return out;
}
function generateRegId() {
  return `REG-${randomToken(6)}`;
}
function generateUnifiedTicketId(segmentTitle = "") {
  const cleanFirst = segmentTitle.replace(/[^A-Za-z0-9]/g, "").charAt(0).toUpperCase() || "N";
  return `NAF-2027-03-${cleanFirst}-${randomAlphanum(4)}`;
}
function isLensationSegment(segmentTitle, segmentId = "") {
  const a = segmentTitle.trim().toLowerCase();
  const b = segmentId.trim().toLowerCase();
  return a.includes("lensation") || b.includes("lensation");
}
var KNOWN_TEAM_SEGMENT_RE = /\b(futsal|blitzball|bingo|tic[\s-]?tac[\s-]?toe)\b/i;
function classifyRegistrationPassGroup(reg) {
  const cat = (reg.segmentCategory || "").trim().toUpperCase();
  const title = (reg.segmentTitle || "").trim();
  const id = (reg.segmentId || "").trim();
  const combined = `${id} ${title}`;
  if (cat === "SIGNATURE" || /la[\s-]?signora|signature/i.test(combined)) {
    return {
      passType: "signature",
      groupKey: `signature:${reg.regId}`,
      passLabel: "SIGNATURE PASS"
    };
  }
  const hasTeamMembers = (reg.teamMembers || "").trim().length > 0;
  if (cat === "TEAM" || hasTeamMembers || KNOWN_TEAM_SEGMENT_RE.test(combined)) {
    return {
      passType: "team",
      groupKey: `team:${reg.regId}`,
      passLabel: "TEAM PASS"
    };
  }
  return {
    passType: "solo",
    groupKey: "solo",
    passLabel: "SOLO UNIFIED PASS"
  };
}
function maskEmailAddress(email) {
  const trimmed = (email || "").trim().toLowerCase();
  const at = trimmed.indexOf("@");
  if (at <= 0) return "verified-pass@ndobac.org";
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${"*".repeat(Math.max(3, local.length - visible.length))}@${domain}`;
}
function formatIssuedDate(date2) {
  const d = date2 instanceof Date && !Number.isNaN(date2.getTime()) ? date2 : /* @__PURE__ */ new Date();
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}
function validateDriveUrl(raw) {
  return validateSafeHttpsUrl(raw, "Google Drive or file link").slice(0, 500);
}
function sanitizeFileName(raw) {
  const base = raw.replace(/[\r\n"/\\<>:|?*]+/g, "_").trim();
  return (base || "submission").slice(0, 140);
}
function formatSubmissionMeta(row) {
  return {
    id: row.id,
    registrationId: row.registrationId,
    kind: row.kind,
    fileName: row.fileName,
    mimeType: row.mimeType,
    fileSize: Number(row.fileSize) || 0,
    driveUrl: row.driveUrl,
    driveFileId: row.driveFileId || "",
    directViewUrl: row.directViewUrl || "",
    createdAt: row.createdAt.toISOString()
  };
}
async function allocateUniqueTicketId(values, segmentTitle) {
  for (let attempt = 0; attempt < 12; attempt++) {
    const candidateTicketId = generateUnifiedTicketId(segmentTitle);
    try {
      await db.insert(participants).values({
        ...values,
        ticketId: candidateTicketId
      });
      return candidateTicketId;
    } catch (err) {
      const pgCode = err?.code || err?.cause?.code;
      if (pgCode === "23505" && attempt < 11) {
        continue;
      }
      throw err;
    }
  }
  throw new Error("Could not allocate a unique ticket ID.");
}
async function syncUnifiedParticipantPass(ownerUid) {
  const map = await syncParticipantPasses(ownerUid);
  return map.primaryTicketId;
}
async function syncParticipantPasses(ownerUid) {
  await ensureTicketSecurityColumns();
  const userRegs = await db.select().from(naf9Registrations).where(eq3(naf9Registrations.ownerUid, ownerUid)).orderBy(desc3(naf9Registrations.createdAt));
  const regTicketMap = /* @__PURE__ */ new Map();
  const verifiedRegs = userRegs.filter((r) => r.status === "verified");
  if (verifiedRegs.length === 0) {
    await db.update(participants).set({
      status: "cancelled",
      segments: [],
      updatedAt: /* @__PURE__ */ new Date()
    }).where(and2(eq3(participants.ownerUid, ownerUid), ne(participants.status, "checked_in")));
    return { primaryTicketId: null, regTicketMap };
  }
  const groupOrder = [];
  const groupByKey = /* @__PURE__ */ new Map();
  for (const r of verifiedRegs) {
    const spec = classifyRegistrationPassGroup(r);
    let bucket = groupByKey.get(spec.groupKey);
    if (!bucket) {
      bucket = { spec, regs: [] };
      groupByKey.set(spec.groupKey, bucket);
      groupOrder.push(bucket);
    }
    bucket.regs.push(r);
  }
  const rank = { solo: 0, signature: 1, team: 2 };
  groupOrder.sort((a, b) => rank[a.spec.passType] - rank[b.spec.passType]);
  const existingPasses = await db.select().from(participants).where(eq3(participants.ownerUid, ownerUid));
  const passByTicketId = new Map(existingPasses.map((p) => [p.ticketId, p]));
  const claimedTicketIds = /* @__PURE__ */ new Set();
  const activeGroupTicketIds = [];
  const assignedTickets = /* @__PURE__ */ new Map();
  for (const g of groupOrder) {
    let chosenTicketId = null;
    for (const r of g.regs) {
      if (r.ticketId && !claimedTicketIds.has(r.ticketId)) {
        chosenTicketId = r.ticketId;
        claimedTicketIds.add(r.ticketId);
        break;
      }
    }
    if (!chosenTicketId && g.spec.passType === "solo") {
      const unclaimed = existingPasses.find((p) => !claimedTicketIds.has(p.ticketId));
      if (unclaimed) {
        chosenTicketId = unclaimed.ticketId;
        claimedTicketIds.add(unclaimed.ticketId);
      }
    }
    assignedTickets.set(g.spec.groupKey, chosenTicketId);
  }
  for (const g of groupOrder) {
    const tId = assignedTickets.get(g.spec.groupKey);
    if (!tId) continue;
    const existingPart = passByTicketId.get(tId);
    if (!existingPart) continue;
    const primary = g.regs[0];
    const uniqueSegments = [...new Set(g.regs.map((r) => r.segmentTitle))];
    const ownsRegId = g.regs.some((r) => r.regId === existingPart.regId);
    const nextRegId = ownsRegId ? existingPart.regId : primary.regId;
    await db.update(participants).set({
      ownerUid,
      regId: nextRegId,
      participantName: primary.participantName,
      institutionName: primary.institutionName,
      classBatch: primary.classBatch,
      email: primary.ownerEmail,
      phone: primary.phone,
      segments: uniqueSegments,
      paymentMethod: primary.paymentMethod,
      trxId: primary.trxId,
      teamMembers: g.spec.passType === "solo" ? "" : primary.teamMembers,
      qrJti: existingPart.qrJti || generateQrJti(),
      qrRevoked: false,
      status: existingPart.status === "checked_in" ? "checked_in" : "verified",
      updatedAt: /* @__PURE__ */ new Date()
    }).where(eq3(participants.id, existingPart.id));
  }
  for (const g of groupOrder) {
    const primary = g.regs[0];
    const uniqueSegments = [...new Set(g.regs.map((r) => r.segmentTitle))];
    let tId = assignedTickets.get(g.spec.groupKey) || null;
    if (!tId || !passByTicketId.has(tId)) {
      const insertVals = {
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
        teamMembers: g.spec.passType === "solo" ? "" : primary.teamMembers,
        qrJti: generateQrJti(),
        qrRevoked: false,
        status: "verified"
      };
      if (tId && !passByTicketId.has(tId)) {
        await db.insert(participants).values({ ...insertVals, ticketId: tId });
      } else {
        tId = await allocateUniqueTicketId(insertVals, primary.segmentTitle);
      }
      assignedTickets.set(g.spec.groupKey, tId);
    }
    activeGroupTicketIds.push(tId);
    const groupRegIds = g.regs.map((r) => r.id);
    for (const id of groupRegIds) {
      regTicketMap.set(id, tId);
    }
    await db.update(naf9Registrations).set({ ticketId: tId, updatedAt: /* @__PURE__ */ new Date() }).where(inArray(naf9Registrations.id, groupRegIds));
  }
  for (const oldPass of existingPasses) {
    if (!activeGroupTicketIds.includes(oldPass.ticketId) && oldPass.status !== "checked_in") {
      await db.update(participants).set({ status: "cancelled", segments: [], updatedAt: /* @__PURE__ */ new Date() }).where(eq3(participants.id, oldPass.id));
    }
  }
  return {
    primaryTicketId: activeGroupTicketIds[0] ?? null,
    regTicketMap
  };
}
var inFlightTicketEmails = /* @__PURE__ */ new Set();
async function dispatchEventTicketEmail(ticketId, options = {}) {
  await ensureTicketSecurityColumns();
  const cleanTicketId = ticketId.trim().toUpperCase();
  if (!cleanTicketId) {
    return { emailSent: false, emailError: "Ticket ID missing." };
  }
  if (inFlightTicketEmails.has(cleanTicketId)) {
    return { emailSent: false, alreadySent: true };
  }
  const [part] = await db.select().from(participants).where(eq3(participants.ticketId, cleanTicketId)).limit(1);
  if (!part || part.status === "cancelled" || part.qrRevoked) {
    return { emailSent: false, emailError: "Active participant pass not found." };
  }
  if (!options.forceResend && part.ticketEmailSentAt) {
    return { emailSent: false, alreadySent: true };
  }
  let qrJti = part.qrJti || "";
  if (!qrJti) {
    qrJti = generateQrJti();
    await db.update(participants).set({ qrJti, updatedAt: /* @__PURE__ */ new Date() }).where(eq3(participants.id, part.id));
  }
  const ticketRegs = await db.select().from(naf9Registrations).where(and2(eq3(naf9Registrations.ticketId, part.ticketId), eq3(naf9Registrations.status, "verified")));
  const toEmail = (part.email || ticketRegs[0]?.ownerEmail || "").trim().toLowerCase();
  if (!toEmail) {
    return { emailSent: false, emailError: "No participant email address on file." };
  }
  const totalPaid = ticketRegs.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
  const segments = ticketRegs.length > 0 ? [...new Set(ticketRegs.map((r) => r.segmentTitle).filter(Boolean))] : Array.isArray(part.segments) ? part.segments : [];
  const passSpec = ticketRegs[0] ? classifyRegistrationPassGroup(ticketRegs[0]) : null;
  const passLabel = passSpec?.passLabel || "OFFICIAL ENTRY PASS";
  const teamMembers = passSpec?.passType === "solo" ? "" : (part.teamMembers || ticketRegs[0]?.teamMembers || "").trim();
  inFlightTicketEmails.add(cleanTicketId);
  let mailResult;
  try {
    const qrPayload = signOpaqueQrJti(qrJti);
    const qrPngBuffer = await QRCode.toBuffer(qrPayload, {
      type: "png",
      width: 320,
      margin: 2,
      errorCorrectionLevel: "M"
    });
    mailResult = await sendEventTicketEmail({
      toEmail,
      participantName: part.participantName,
      institutionName: part.institutionName,
      segments,
      ticketId: part.ticketId,
      passLabel,
      teamMembers,
      totalPaid,
      qrPngBuffer
    });
  } finally {
    inFlightTicketEmails.delete(cleanTicketId);
  }
  if (mailResult.sent) {
    const sentAt = /* @__PURE__ */ new Date();
    await db.update(participants).set({ ticketEmailSentAt: sentAt, updatedAt: sentAt }).where(eq3(participants.id, part.id));
    await db.update(naf9Registrations).set({ ticketEmailSentAt: sentAt, updatedAt: sentAt }).where(eq3(naf9Registrations.ticketId, part.ticketId));
  }
  return {
    emailSent: mailResult.sent,
    emailSkipped: mailResult.skipped,
    emailError: mailResult.error
  };
}
var DEFAULT_PAYMENT_METHODS = [
  {
    code: "bkash",
    name: "bKash",
    accountNumber: "",
    accountType: "Send Money",
    instructions: "Send the exact fee to our bKash number and enter the 10-character TrxID.",
    requireTrxId: true,
    trxMinLen: 10,
    trxMaxLen: 10,
    trxRegex: "^[A-Z0-9]{10}$",
    trxPlaceholder: "9B4K7L2M8P",
    enabled: true,
    sortOrder: 1
  },
  {
    code: "nagad",
    name: "Nagad",
    accountNumber: "",
    accountType: "Send Money",
    instructions: "Send the exact fee via Nagad and enter the Transaction ID.",
    requireTrxId: true,
    trxMinLen: 8,
    trxMaxLen: 16,
    trxRegex: "^[A-Z0-9]{8,16}$",
    trxPlaceholder: "71A2B3C4",
    enabled: true,
    sortOrder: 2
  },
  {
    code: "cash-desk",
    name: "Campus Cash Desk",
    accountNumber: "",
    accountType: "In Person",
    instructions: "Pay in person at the NDOBAC campus booth. Receipt ID is optional.",
    requireTrxId: false,
    trxMinLen: 0,
    trxMaxLen: 40,
    trxRegex: "^[A-Z0-9]*$",
    trxPlaceholder: "Optional receipt ID",
    enabled: true,
    sortOrder: 3
  }
];
function slugifyMethodCode(raw) {
  return raw.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}
function sanitizeTrxRegex(raw, fallback = "^[A-Z0-9]{10}$") {
  const candidate = (raw || "").trim();
  if (!candidate) return fallback;
  if (candidate.length > 80) {
    throw new Error("TrxID regex pattern is too long (max 80 characters).");
  }
  if (/\([^)]*[+*][^)]*\)[+*]/.test(candidate)) {
    throw new Error("TrxID regex pattern is unsafe. Use simple patterns like ^[A-Z0-9]{10}$.");
  }
  try {
    new RegExp(candidate);
  } catch {
    throw new Error("TrxID regex pattern is invalid.");
  }
  return candidate;
}
function normalizeTrxId(raw) {
  return String(raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 40);
}
function toPaymentMethodDTO(row) {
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
    sortOrder: row.sortOrder
  };
}
async function ensureDefaultPaymentMethods() {
  const existing = await db.select({ id: paymentMethods.id }).from(paymentMethods).limit(1);
  if (existing.length > 0) return;
  for (const m of DEFAULT_PAYMENT_METHODS) {
    await db.insert(paymentMethods).values(m).onConflictDoNothing();
  }
}
async function listPublicPaymentMethods() {
  await ensureDefaultPaymentMethods();
  const rows = await db.select().from(paymentMethods).where(eq3(paymentMethods.enabled, true)).orderBy(asc(paymentMethods.sortOrder), asc(paymentMethods.id));
  return rows.map(toPaymentMethodDTO);
}
async function listAllPaymentMethodsAdmin() {
  await ensureDefaultPaymentMethods();
  const rows = await db.select().from(paymentMethods).orderBy(asc(paymentMethods.sortOrder), asc(paymentMethods.id));
  return rows.map(toPaymentMethodDTO);
}
async function createPaymentMethodAdmin(input, actorEmail, actorUid) {
  await ensureDefaultPaymentMethods();
  const name = String(input.name || "").trim().slice(0, 60);
  if (!name) throw new Error("Payment method name is required.");
  const code = slugifyMethodCode(name);
  if (!code) throw new Error("Payment method name must contain letters or numbers.");
  const requireTrxId = input.requireTrxId !== false;
  const trxMinLen = Math.max(0, Math.min(40, Math.round(Number(input.trxMinLen ?? (requireTrxId ? 10 : 0)) || 0)));
  const trxMaxLen = Math.max(trxMinLen, Math.min(40, Math.round(Number(input.trxMaxLen ?? (requireTrxId ? 10 : 40)) || 10)));
  const defaultRegex = requireTrxId ? trxMinLen === trxMaxLen ? `^[A-Z0-9]{${trxMinLen}}$` : `^[A-Z0-9]{${trxMinLen},${trxMaxLen}}$` : "^[A-Z0-9]*$";
  const trxRegex = sanitizeTrxRegex(String(input.trxRegex || ""), defaultRegex);
  const [created] = await db.insert(paymentMethods).values({
    code,
    name,
    accountNumber: String(input.accountNumber || "").trim().slice(0, 60),
    accountType: String(input.accountType || "Send Money").trim().slice(0, 40),
    instructions: String(input.instructions || "").trim().slice(0, 300),
    requireTrxId,
    trxMinLen,
    trxMaxLen,
    trxRegex,
    trxPlaceholder: String(input.trxPlaceholder || "9B4K7L2M8P").trim().slice(0, 40),
    enabled: input.enabled !== false,
    sortOrder: Math.max(0, Math.min(999, Math.round(Number(input.sortOrder ?? 10) || 10)))
  }).returning();
  await logAuditEvent(actorEmail, actorUid, "create_payment_method", name, `Added method ${name} (${trxRegex})`);
  return toPaymentMethodDTO(created);
}
async function updatePaymentMethodAdmin(id, patch, actorEmail, actorUid) {
  const [existing] = await db.select().from(paymentMethods).where(eq3(paymentMethods.id, id)).limit(1);
  if (!existing) throw new Error("Payment method not found.");
  const name = typeof patch.name === "string" && patch.name.trim() ? patch.name.trim().slice(0, 60) : existing.name;
  const requireTrxId = typeof patch.requireTrxId === "boolean" ? patch.requireTrxId : existing.requireTrxId;
  const trxMinLen = patch.trxMinLen !== void 0 ? Math.max(0, Math.min(40, Math.round(Number(patch.trxMinLen) || 0))) : existing.trxMinLen;
  const trxMaxLen = patch.trxMaxLen !== void 0 ? Math.max(trxMinLen, Math.min(40, Math.round(Number(patch.trxMaxLen) || 10))) : Math.max(trxMinLen, existing.trxMaxLen);
  const trxRegex = typeof patch.trxRegex === "string" ? sanitizeTrxRegex(patch.trxRegex, existing.trxRegex) : existing.trxRegex;
  const [updated] = await db.update(paymentMethods).set({
    name,
    accountNumber: typeof patch.accountNumber === "string" ? patch.accountNumber.trim().slice(0, 60) : existing.accountNumber,
    accountType: typeof patch.accountType === "string" ? patch.accountType.trim().slice(0, 40) : existing.accountType,
    instructions: typeof patch.instructions === "string" ? patch.instructions.trim().slice(0, 300) : existing.instructions,
    requireTrxId,
    trxMinLen,
    trxMaxLen,
    trxRegex,
    trxPlaceholder: typeof patch.trxPlaceholder === "string" ? patch.trxPlaceholder.trim().slice(0, 40) : existing.trxPlaceholder,
    enabled: typeof patch.enabled === "boolean" ? patch.enabled : existing.enabled,
    sortOrder: patch.sortOrder !== void 0 ? Math.max(0, Math.min(999, Math.round(Number(patch.sortOrder) || 0))) : existing.sortOrder,
    updatedAt: /* @__PURE__ */ new Date()
  }).where(eq3(paymentMethods.id, id)).returning();
  await logAuditEvent(
    actorEmail,
    actorUid,
    "update_payment_method",
    name,
    `enabled=${updated.enabled}, requireTrxId=${updated.requireTrxId}, regex=${updated.trxRegex}`
  );
  return toPaymentMethodDTO(updated);
}
async function deletePaymentMethodAdmin(id, actorEmail, actorUid) {
  const [existing] = await db.select().from(paymentMethods).where(eq3(paymentMethods.id, id)).limit(1);
  if (!existing) throw new Error("Payment method not found.");
  await db.delete(paymentMethods).where(eq3(paymentMethods.id, id));
  await logAuditEvent(actorEmail, actorUid, "delete_payment_method", existing.name, "Removed payment method");
}
async function validatePaymentInput(rawMethod, rawSender, rawTrxId, amount) {
  const methods = await listAllPaymentMethodsAdmin();
  const wanted = rawMethod.trim().toLowerCase();
  const method = methods.find(
    (m) => m.name.toLowerCase() === wanted || m.code.toLowerCase() === wanted
  );
  if (!method || !method.enabled) {
    throw new Error("Selected payment method is not currently available.");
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
      const lenDesc = method.trxMinLen === method.trxMaxLen ? `exact ${method.trxMinLen} characters` : `${method.trxMinLen}\u2013${method.trxMaxLen} characters`;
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
async function assertUniqueActiveTrx(paymentMethod, trxId, excludeRegId) {
  const clean = trxId.trim().toUpperCase();
  if (!clean) return;
  const conditions = [
    eq3(naf9Registrations.paymentMethod, paymentMethod),
    eq3(naf9Registrations.trxId, clean),
    inArray(naf9Registrations.status, ["pending", "verified"])
  ];
  if (excludeRegId !== void 0) {
    conditions.push(ne(naf9Registrations.id, excludeRegId));
  }
  const [dup] = await db.select({ id: naf9Registrations.id }).from(naf9Registrations).where(and2(...conditions)).limit(1);
  if (dup) {
    throw new Error(`This ${paymentMethod} Transaction ID (${clean}) has already been used for an active registration.`);
  }
}
function mapPgUniqueError(err) {
  const code = err?.code || err?.cause?.code;
  if (code === "23505") {
    throw new Error("This Transaction ID has already been used for an active registration.");
  }
  throw err;
}
var SegmentUnavailableError = class extends Error {
  constructor(message) {
    super(message);
    this.statusCode = 403;
    this.code = "SEGMENT_UNAVAILABLE";
  }
};
var DEFAULT_NAF9_SEGMENT_CATALOG = [
  { id: "pin-point-on-map", title: "Pin Point on Map", category: "SOLO", fee: 200 },
  { id: "survival-saga", title: "Survival Saga", category: "SOLO", fee: 200 },
  { id: "glyph-matrix", title: "Glyph Matrix", category: "SOLO", fee: 200 },
  { id: "obstacle-ground", title: "Obstacle Ground", category: "SOLO", fee: 300 },
  { id: "tetris", title: "Tetris", category: "SOLO", fee: 150 },
  { id: "lensation", title: "Lensation", category: "SOLO", fee: 200 },
  { id: "operation-la-signora", title: "Operation: La Signora", category: "SIGNATURE", fee: 300, revealSoon: true },
  { id: "bingo", title: "Bingo", category: "TEAM", fee: 300 },
  { id: "tic-tac-toe", title: "Tic Tac Toe", category: "TEAM", fee: 300 },
  { id: "futsal", title: "Futsal", category: "SLOT LIMITED", fee: 1e3 },
  { id: "blitzball", title: "Blitzball", category: "SLOT LIMITED", fee: 400 },
  { id: "pacman", title: "Pacman", category: "SLOT LIMITED", fee: 150 }
];
function isSegmentRevealSoonOrClosed(seg) {
  const st = String(seg.status || "").trim().toLowerCase();
  return seg.revealSoon === true || seg.registrationClosed === true || st === "closed" || st === "reveal_soon" || st === "reveal soon";
}
async function resolveAuthoritativeSegment(rawSegmentId, rawSegmentTitle) {
  const idClean = rawSegmentId.trim().toLowerCase();
  const titleClean = rawSegmentTitle.trim().toLowerCase();
  let catalog = [...DEFAULT_NAF9_SEGMENT_CATALOG];
  try {
    const [row] = await db.select({ data: siteSections.data }).from(siteSections).where(eq3(siteSections.key, "naf-9")).limit(1);
    const rawSegs = row?.data && typeof row.data === "object" && Array.isArray(row.data["segments"]) ? row.data["segments"] : [];
    const parsed = [];
    for (const item of rawSegs) {
      if (!item || typeof item !== "object") continue;
      const rec = item;
      const id = typeof rec["id"] === "string" ? rec["id"].trim() : "";
      const title = typeof rec["title"] === "string" ? rec["title"].trim() : "";
      const category = typeof rec["category"] === "string" ? rec["category"].trim().toUpperCase() : "INDOOR";
      const feeNum = Number(rec["fee"]);
      if (id && title && Number.isFinite(feeNum) && feeNum >= 0) {
        parsed.push({
          id: id.slice(0, 60),
          title: title.slice(0, 80),
          category: (category || "INDOOR").slice(0, 20),
          fee: Math.max(0, Math.min(5e4, Math.round(feeNum))),
          revealSoon: rec["revealSoon"] === true,
          registrationClosed: rec["registrationClosed"] === true || rec["closed"] === true,
          status: typeof rec["status"] === "string" ? rec["status"].trim().toLowerCase() : ""
        });
      }
    }
    if (parsed.length > 0) {
      catalog = parsed;
    }
  } catch {
  }
  const matched = catalog.find(
    (s) => idClean && s.id.toLowerCase() === idClean || titleClean && s.title.toLowerCase() === titleClean
  );
  if (!matched) {
    throw new SegmentUnavailableError("Selected segment is not available for registration.");
  }
  return matched;
}
async function createNaf9Registration(ownerUid, ownerEmail, input) {
  await ensureReferralSchemaReady();
  const participantName = input.participantName.trim().slice(0, 120);
  const institutionName = input.institutionName.trim().slice(0, 160);
  const classBatch = (input.classBatch || "").trim().slice(0, 40);
  const phone = (input.phone || "").trim().slice(0, 40);
  if (!participantName || !institutionName) {
    throw new Error("Participant name and institution are required.");
  }
  if (!phone || phone.replace(/\D/g, "").length < 6) {
    throw new Error("Please enter a valid contact phone number.");
  }
  const authSeg = await resolveAuthoritativeSegment(input.segmentId || "", input.segmentTitle || "");
  if (isSegmentRevealSoonOrClosed(authSeg)) {
    throw new SegmentUnavailableError(
      `"${authSeg.title}" is currently marked as Reveal Soon / closed and is not accepting registrations.`
    );
  }
  const segmentId = authSeg.id;
  const segmentTitle = authSeg.title;
  const segmentCategory = authSeg.category;
  const amount = authSeg.fee;
  const division = resolveAuthoritativeDivision({
    segmentId,
    segmentTitle,
    classBatch,
    subCategory: input.subCategory,
    gender: input.gender
  });
  const existingActiveForUser = await db.select({
    id: naf9Registrations.id,
    status: naf9Registrations.status,
    participantName: naf9Registrations.participantName
  }).from(naf9Registrations).where(
    and2(
      eq3(naf9Registrations.ownerUid, ownerUid),
      eq3(naf9Registrations.segmentId, segmentId),
      inArray(naf9Registrations.status, ["pending", "verified"])
    )
  ).limit(10);
  if (amount === 0 && existingActiveForUser.length > 0) {
    throw new Error(`You already have an active registration for ${segmentTitle}.`);
  }
  const normalizedApplicant = participantName.toLowerCase();
  if (existingActiveForUser.some(
    (row) => row.status === "pending" && row.participantName.trim().toLowerCase() === normalizedApplicant
  )) {
    throw new Error(`A pending registration for ${segmentTitle} under ${participantName} already exists.`);
  }
  const verifiedPay = await validatePaymentInput(
    input.paymentMethod || "bKash",
    input.senderNumber || "",
    input.trxId || "",
    amount
  );
  await assertUniqueActiveTrx(verifiedPay.methodName, verifiedPay.trxId);
  const caReferralCode = await validateOptionalCaReferralCode(input.caReferralCode);
  const clubMemberRef = sanitizeClubMemberRef(input.clubMemberRef);
  const hasRef = Boolean(caReferralCode || clubMemberRef);
  let created;
  try {
    const [row] = await db.insert(naf9Registrations).values({
      regId: generateRegId(),
      ownerUid,
      ownerEmail: ownerEmail.trim().toLowerCase().slice(0, 160),
      participantName,
      institutionName,
      classBatch,
      division,
      phone,
      segmentId,
      segmentTitle,
      segmentCategory,
      amount,
      paymentMethod: verifiedPay.methodName,
      senderNumber: verifiedPay.senderNumber,
      trxId: verifiedPay.trxId,
      teamMembers: (input.teamMembers || "").trim().slice(0, 240),
      caReferralCode,
      clubMemberRef,
      referralStatus: hasRef ? "pending" : "none",
      awardedPoints: 0,
      pointsAwardedAt: null,
      status: "pending"
    }).returning();
    created = row;
  } catch (err) {
    mapPgUniqueError(err);
  }
  return created;
}
async function getMyNaf9PortalData(ownerUid) {
  await Promise.all([ensureTicketSecurityColumns(), ensureSubmissionsDriveColumns()]);
  const regs = await db.select().from(naf9Registrations).where(eq3(naf9Registrations.ownerUid, ownerUid)).orderBy(desc3(naf9Registrations.createdAt));
  const regIds = regs.map((r) => r.id);
  const subs = regIds.length > 0 ? await db.select({
    id: naf9Submissions.id,
    registrationId: naf9Submissions.registrationId,
    kind: naf9Submissions.kind,
    fileName: naf9Submissions.fileName,
    mimeType: naf9Submissions.mimeType,
    fileSize: naf9Submissions.fileSize,
    driveUrl: naf9Submissions.driveUrl,
    driveFileId: naf9Submissions.driveFileId,
    directViewUrl: naf9Submissions.directViewUrl,
    createdAt: naf9Submissions.createdAt
  }).from(naf9Submissions).where(inArray(naf9Submissions.registrationId, regIds)).orderBy(desc3(naf9Submissions.createdAt)) : [];
  const subsByReg = /* @__PURE__ */ new Map();
  for (const s of subs) {
    const arr = subsByReg.get(s.registrationId) || [];
    arr.push(formatSubmissionMeta(s));
    subsByReg.set(s.registrationId, arr);
  }
  const verifiedRegs = regs.filter((r) => r.status === "verified");
  let activeRegs = regs;
  const tickets = [];
  if (verifiedRegs.length > 0) {
    const seenTicketGroups = /* @__PURE__ */ new Map();
    let needsResync = false;
    for (const r of verifiedRegs) {
      if (!r.ticketId) {
        needsResync = true;
        break;
      }
      const g = classifyRegistrationPassGroup(r);
      const prevGroup = seenTicketGroups.get(r.ticketId);
      if (prevGroup && prevGroup !== g.groupKey) {
        needsResync = true;
        break;
      }
      seenTicketGroups.set(r.ticketId, g.groupKey);
    }
    if (needsResync) {
      await syncParticipantPasses(ownerUid);
      activeRegs = await db.select().from(naf9Registrations).where(eq3(naf9Registrations.ownerUid, ownerUid)).orderBy(desc3(naf9Registrations.createdAt));
    }
    const activeVerified = activeRegs.filter((r) => r.status === "verified" && r.ticketId);
    const byGroup = /* @__PURE__ */ new Map();
    for (const r of activeVerified) {
      const spec = classifyRegistrationPassGroup(r);
      const existing = byGroup.get(spec.groupKey);
      if (existing) {
        existing.regs.push(r);
      } else {
        byGroup.set(spec.groupKey, { spec, regs: [r] });
      }
    }
    const allTicketIds = [...new Set(activeVerified.map((r) => r.ticketId).filter(Boolean))];
    const partRows = allTicketIds.length > 0 ? await db.select().from(participants).where(inArray(participants.ticketId, allTicketIds)) : [];
    const partMap = new Map(partRows.map((p) => [p.ticketId, p]));
    const rank = { solo: 0, signature: 1, team: 2 };
    const orderedGroups = [...byGroup.values()].sort(
      (a, b) => rank[a.spec.passType] - rank[b.spec.passType]
    );
    for (const g of orderedGroups) {
      const primary = g.regs[0];
      const ticketId = primary.ticketId;
      const part = partMap.get(ticketId);
      const accessTier = g.spec.passType === "signature" ? "Signature Flagship \xB7 VIP" : g.spec.passType === "team" ? `Team Pass \xB7 ${primary.segmentTitle}`.slice(0, 28) : "Day 1 & 2 \xB7 All Solo";
      tickets.push({
        ticketId,
        passType: g.spec.passType,
        passLabel: g.spec.passLabel,
        accessTier,
        participantName: primary.participantName,
        institutionName: primary.institutionName,
        classBatch: primary.classBatch,
        maskedEmail: maskEmailAddress(primary.ownerEmail),
        teamMembers: g.spec.passType === "solo" ? "" : (primary.teamMembers || "").trim(),
        issuedDate: formatIssuedDate(part?.createdAt || primary.verifiedAt || primary.createdAt),
        totalPaid: g.regs.reduce((sum, r) => sum + (Number(r.amount) || 0), 0),
        verifiedSegments: g.regs.map((r) => ({
          title: r.segmentTitle,
          category: r.segmentCategory,
          amount: r.amount,
          regId: r.regId,
          segmentId: r.segmentId
        })),
        checkedIn: part?.status === "checked_in",
        scannedAt: part?.scannedAt ? part.scannedAt.toISOString() : null,
        scannedBy: part?.scannedBy ?? null
      });
    }
  }
  return {
    ticket: tickets[0] ?? null,
    tickets,
    registrations: activeRegs.map((r) => {
      const passSpec = classifyRegistrationPassGroup(r);
      return {
        id: r.id,
        regId: r.regId,
        participantName: r.participantName,
        institutionName: r.institutionName,
        classBatch: r.classBatch,
        division: r.division || "",
        phone: r.phone,
        segmentId: r.segmentId,
        segmentTitle: r.segmentTitle,
        segmentCategory: r.segmentCategory,
        passType: passSpec.passType,
        passLabel: passSpec.passLabel,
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
        updatedAt: r.updatedAt.toISOString()
      };
    })
  };
}
async function resubmitNaf9Payment(ownerUid, regDbId, paymentMethod, senderNumber, trxId) {
  const [existing] = await db.select().from(naf9Registrations).where(and2(eq3(naf9Registrations.id, regDbId), eq3(naf9Registrations.ownerUid, ownerUid))).limit(1);
  if (!existing) {
    throw new Error("Registration not found.");
  }
  if (existing.status !== "rejected") {
    throw new Error("Only rejected registrations can be resubmitted.");
  }
  const verifiedPay = await validatePaymentInput(
    paymentMethod || "bKash",
    senderNumber || "",
    trxId || "",
    existing.amount
  );
  await assertUniqueActiveTrx(verifiedPay.methodName, verifiedPay.trxId, regDbId);
  let updated;
  try {
    const [row] = await db.update(naf9Registrations).set({
      paymentMethod: verifiedPay.methodName,
      senderNumber: verifiedPay.senderNumber,
      trxId: verifiedPay.trxId,
      status: "pending",
      rejectionReason: "",
      updatedAt: /* @__PURE__ */ new Date()
    }).where(eq3(naf9Registrations.id, regDbId)).returning();
    updated = row;
  } catch (err) {
    mapPgUniqueError(err);
  }
  return updated;
}
async function getVerifiedLensationRegistrationForUpload(ownerUid, regDbId) {
  const [reg] = await db.select({
    id: naf9Registrations.id,
    participantName: naf9Registrations.participantName,
    institutionName: naf9Registrations.institutionName,
    segmentId: naf9Registrations.segmentId,
    segmentTitle: naf9Registrations.segmentTitle,
    status: naf9Registrations.status
  }).from(naf9Registrations).where(and2(eq3(naf9Registrations.id, regDbId), eq3(naf9Registrations.ownerUid, ownerUid))).limit(1);
  if (!reg) throw new Error("Registration not found.");
  if (!isLensationSegment(reg.segmentTitle, reg.segmentId)) {
    throw new Error("File uploads are only allowed for verified Lensation entries.");
  }
  if (reg.status !== "verified") {
    throw new Error("Your Lensation payment must be verified before uploading entries.");
  }
  const liveSeg = await resolveAuthoritativeSegment(reg.segmentId, reg.segmentTitle).catch(() => null);
  if (liveSeg && isSegmentRevealSoonOrClosed(liveSeg)) {
    throw new SegmentUnavailableError(
      `"${reg.segmentTitle}" is currently closed / Reveal Soon and is not accepting uploads.`
    );
  }
  return reg;
}
async function addNaf9DriveSubmission(ownerUid, regDbId, input) {
  await ensureSubmissionsDriveColumns();
  const [reg] = await db.select().from(naf9Registrations).where(and2(eq3(naf9Registrations.id, regDbId), eq3(naf9Registrations.ownerUid, ownerUid))).limit(1);
  if (!reg) throw new Error("Registration not found.");
  if (!isLensationSegment(reg.segmentTitle, reg.segmentId)) {
    throw new Error("Entry submissions are only allowed for verified Lensation entries.");
  }
  if (reg.status !== "verified") {
    throw new Error("Your Lensation payment must be verified before submitting.");
  }
  const liveSeg = await resolveAuthoritativeSegment(reg.segmentId, reg.segmentTitle).catch(() => null);
  if (liveSeg && isSegmentRevealSoonOrClosed(liveSeg)) {
    throw new SegmentUnavailableError(
      `"${reg.segmentTitle}" is currently closed / Reveal Soon and is not accepting submissions.`
    );
  }
  const payload = typeof input === "string" ? { driveUrl: input } : input || {};
  const hasRichMeta = Boolean(
    payload.fileId || payload.fileUrl || payload.directViewUrl || payload.fileName
  );
  const normalized = hasRichMeta ? normalizeDriveUploadResult({
    fileId: payload.fileId,
    fileUrl: payload.fileUrl,
    directViewUrl: payload.directViewUrl,
    driveUrl: payload.driveUrl
  }) : {
    fileId: "",
    fileUrl: validateDriveUrl(String(payload.driveUrl || "")),
    directViewUrl: validateDriveUrl(String(payload.driveUrl || ""))
  };
  const rawName = String(payload.fileName || "").trim();
  const fileMime = payload.mimeType ? assertSafeUploadMimeType("lensation", sanitizeMimeType(payload.mimeType, "application/octet-stream"), rawName) : "text/uri-list";
  const fileSize = sanitizeFileSize(payload.fileSize);
  const fileName = rawName ? sanitizeStoredFileName(rawName, "Lensation Entry") : hasRichMeta ? buildStandardizedFileName({
    name: reg.participantName,
    institution: reg.institutionName,
    label: reg.segmentTitle || "Lensation",
    mimeType: fileMime
  }) : `${reg.participantName} - ${reg.institutionName} - Drive Link`.slice(0, 160);
  const matchCond = normalized.fileId ? or(
    eq3(naf9Submissions.driveFileId, normalized.fileId),
    eq3(naf9Submissions.driveUrl, normalized.fileUrl)
  ) : eq3(naf9Submissions.driveUrl, normalized.fileUrl);
  const [existingSub] = await db.select({
    id: naf9Submissions.id,
    registrationId: naf9Submissions.registrationId,
    kind: naf9Submissions.kind,
    fileName: naf9Submissions.fileName,
    mimeType: naf9Submissions.mimeType,
    fileSize: naf9Submissions.fileSize,
    driveUrl: naf9Submissions.driveUrl,
    driveFileId: naf9Submissions.driveFileId,
    directViewUrl: naf9Submissions.directViewUrl,
    createdAt: naf9Submissions.createdAt
  }).from(naf9Submissions).where(and2(eq3(naf9Submissions.registrationId, reg.id), matchCond)).orderBy(desc3(naf9Submissions.createdAt)).limit(1);
  if (existingSub) {
    return formatSubmissionMeta(existingSub);
  }
  const [saved] = await db.insert(naf9Submissions).values({
    registrationId: reg.id,
    ownerUid,
    kind: "drive_link",
    fileName,
    mimeType: fileMime,
    fileSize,
    fileData: null,
    driveUrl: normalized.fileUrl,
    driveFileId: normalized.fileId,
    directViewUrl: normalized.directViewUrl
  }).returning({
    id: naf9Submissions.id,
    registrationId: naf9Submissions.registrationId,
    kind: naf9Submissions.kind,
    fileName: naf9Submissions.fileName,
    mimeType: naf9Submissions.mimeType,
    fileSize: naf9Submissions.fileSize,
    driveUrl: naf9Submissions.driveUrl,
    driveFileId: naf9Submissions.driveFileId,
    directViewUrl: naf9Submissions.directViewUrl,
    createdAt: naf9Submissions.createdAt
  });
  return formatSubmissionMeta(saved);
}
async function getSubmissionFileForDownload(submissionId, requesterUid, isSuperAdmin) {
  const [row] = await db.select().from(naf9Submissions).where(eq3(naf9Submissions.id, submissionId)).limit(1);
  if (!row) return null;
  if (!isSuperAdmin && row.ownerUid !== requesterUid) {
    throw new Error("FORBIDDEN");
  }
  if (row.kind !== "file" || !row.fileData) {
    return null;
  }
  return {
    fileName: sanitizeFileName(row.fileName),
    mimeType: row.mimeType || "application/octet-stream",
    fileData: row.fileData
  };
}
async function deleteNaf9Submission(submissionId, requesterUid, isSuperAdmin) {
  const [row] = await db.select({ id: naf9Submissions.id, ownerUid: naf9Submissions.ownerUid }).from(naf9Submissions).where(eq3(naf9Submissions.id, submissionId)).limit(1);
  if (!row) throw new Error("Submission not found.");
  if (!isSuperAdmin && row.ownerUid !== requesterUid) {
    throw new Error("FORBIDDEN");
  }
  await db.delete(naf9Submissions).where(eq3(naf9Submissions.id, submissionId));
}
function escapeLikePattern(raw) {
  return raw.replace(/[\\%_]/g, "\\$&");
}
function buildAdminPaymentConditions(q) {
  const conditions = [];
  const status = (q.status || "").trim().toLowerCase();
  if (status === "pending" || status === "verified" || status === "rejected") {
    conditions.push(eq3(naf9Registrations.status, status));
  }
  const seg = (q.segment || "").trim();
  if (seg && seg.toUpperCase() !== "ALL") {
    conditions.push(or(eq3(naf9Registrations.segmentTitle, seg), eq3(naf9Registrations.segmentId, seg)));
  }
  const caFilter = (q.caCode || "").trim().toUpperCase();
  if (caFilter && caFilter !== "ALL") {
    if (caFilter === "HAS_CA") {
      conditions.push(sql2`btrim(coalesce(${naf9Registrations.caReferralCode}, '')) <> ''`);
    } else if (caFilter === "NO_CA") {
      conditions.push(sql2`btrim(coalesce(${naf9Registrations.caReferralCode}, '')) = ''`);
    } else {
      conditions.push(ilike(naf9Registrations.caReferralCode, `%${escapeLikePattern(caFilter)}%`));
    }
  }
  const search = (q.search || "").trim();
  if (search) {
    const pattern = `%${escapeLikePattern(search)}%`;
    conditions.push(
      or(
        ilike(naf9Registrations.participantName, pattern),
        ilike(naf9Registrations.ownerEmail, pattern),
        ilike(naf9Registrations.phone, pattern),
        ilike(naf9Registrations.trxId, pattern),
        ilike(naf9Registrations.senderNumber, pattern),
        ilike(naf9Registrations.regId, pattern),
        ilike(naf9Registrations.ticketId, pattern),
        ilike(naf9Registrations.institutionName, pattern),
        ilike(naf9Registrations.caReferralCode, pattern),
        ilike(naf9Registrations.segmentTitle, pattern)
      )
    );
  }
  return conditions;
}
async function listAdminPayments(query = {}) {
  await Promise.all([
    ensureTicketSecurityColumns(),
    ensureReferralSchemaReady(),
    ensureSubmissionsDriveColumns()
  ]);
  const rawPage = Number(query.page);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const rawSize = Number(query.pageSize);
  const allowedSizes = [25, 50, 100];
  const pageSize = allowedSizes.includes(rawSize) ? rawSize : 50;
  const offset = (page - 1) * pageSize;
  const conditions = buildAdminPaymentConditions(query);
  const whereClause = conditions.length ? and2(...conditions) : void 0;
  const [summaryRows, segRows, totalMatchRows, regs] = await Promise.all([
    db.select({
      totalRegistrations: sql2`count(*)::int`,
      verifiedCount: sql2`count(*) filter (where ${naf9Registrations.status} = 'verified')::int`,
      pendingCount: sql2`count(*) filter (where ${naf9Registrations.status} = 'pending')::int`,
      rejectedCount: sql2`count(*) filter (where ${naf9Registrations.status} = 'rejected')::int`,
      grandTotal: sql2`coalesce(sum(case when ${naf9Registrations.status} = 'verified' then ${naf9Registrations.amount} else 0 end), 0)::int`
    }).from(naf9Registrations),
    db.select({
      title: naf9Registrations.segmentTitle,
      total: sql2`coalesce(sum(case when ${naf9Registrations.status} = 'verified' then ${naf9Registrations.amount} else 0 end), 0)::int`,
      paid: sql2`count(*) filter (where ${naf9Registrations.status} = 'verified')::int`,
      count: sql2`count(*)::int`
    }).from(naf9Registrations).groupBy(naf9Registrations.segmentTitle).orderBy(asc(naf9Registrations.segmentTitle)),
    db.select({ total: sql2`count(*)::int` }).from(naf9Registrations).where(whereClause),
    db.select().from(naf9Registrations).where(whereClause).orderBy(desc3(naf9Registrations.createdAt), desc3(naf9Registrations.id)).limit(pageSize).offset(offset)
  ]);
  const regIds = regs.map((r) => r.id);
  const subs = regIds.length > 0 ? await db.select({
    id: naf9Submissions.id,
    registrationId: naf9Submissions.registrationId,
    kind: naf9Submissions.kind,
    fileName: naf9Submissions.fileName,
    mimeType: naf9Submissions.mimeType,
    fileSize: naf9Submissions.fileSize,
    driveUrl: naf9Submissions.driveUrl,
    driveFileId: naf9Submissions.driveFileId,
    directViewUrl: naf9Submissions.directViewUrl,
    createdAt: naf9Submissions.createdAt
  }).from(naf9Submissions).where(inArray(naf9Submissions.registrationId, regIds)).orderBy(desc3(naf9Submissions.createdAt)) : [];
  const subsByReg = /* @__PURE__ */ new Map();
  for (const s of subs) {
    const arr = subsByReg.get(s.registrationId) || [];
    arr.push(formatSubmissionMeta(s));
    subsByReg.set(s.registrationId, arr);
  }
  const sRow = summaryRows[0];
  const filteredTotal = Number(totalMatchRows[0]?.total) || 0;
  const totalPages = Math.max(1, Math.ceil(filteredTotal / pageSize));
  return {
    summary: {
      grandTotal: Number(sRow?.grandTotal) || 0,
      verifiedCount: Number(sRow?.verifiedCount) || 0,
      pendingCount: Number(sRow?.pendingCount) || 0,
      rejectedCount: Number(sRow?.rejectedCount) || 0,
      totalRegistrations: Number(sRow?.totalRegistrations) || 0
    },
    pagination: {
      page: Math.min(page, totalPages),
      pageSize,
      total: filteredTotal,
      totalPages
    },
    segmentBreakdown: segRows.map((x) => ({
      title: x.title,
      total: Number(x.total) || 0,
      paid: Number(x.paid) || 0,
      count: Number(x.count) || 0
    })),
    registrations: regs.map((r) => ({
      id: r.id,
      regId: r.regId,
      ownerEmail: r.ownerEmail,
      participantName: r.participantName,
      institutionName: r.institutionName,
      classBatch: r.classBatch,
      division: r.division || "",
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
      caReferralCode: r.caReferralCode || "",
      clubMemberRef: r.clubMemberRef || "",
      referralStatus: r.referralStatus || "none",
      awardedPoints: Number(r.awardedPoints) || 0,
      pointsAwardedAt: r.pointsAwardedAt ? r.pointsAwardedAt.toISOString() : null,
      isLensation: isLensationSegment(r.segmentTitle, r.segmentId),
      submissions: subsByReg.get(r.id) || [],
      createdAt: r.createdAt.toISOString()
    }))
  };
}
async function* iterateAdminPaymentsForExport(query = {}, batchSize = 500) {
  await Promise.all([
    ensureTicketSecurityColumns(),
    ensureReferralSchemaReady(),
    ensureSubmissionsDriveColumns()
  ]);
  const safeBatch = Math.max(50, Math.min(1e3, Math.round(batchSize)));
  const conditions = buildAdminPaymentConditions(query);
  const whereClause = conditions.length ? and2(...conditions) : void 0;
  let offset = 0;
  const maxRows = 5e4;
  while (offset < maxRows) {
    const batch = await db.select({
      id: naf9Registrations.id,
      regId: naf9Registrations.regId,
      ticketId: naf9Registrations.ticketId,
      participantName: naf9Registrations.participantName,
      institutionName: naf9Registrations.institutionName,
      classBatch: naf9Registrations.classBatch,
      division: naf9Registrations.division,
      ownerEmail: naf9Registrations.ownerEmail,
      phone: naf9Registrations.phone,
      segmentTitle: naf9Registrations.segmentTitle,
      segmentCategory: naf9Registrations.segmentCategory,
      amount: naf9Registrations.amount,
      paymentMethod: naf9Registrations.paymentMethod,
      senderNumber: naf9Registrations.senderNumber,
      trxId: naf9Registrations.trxId,
      teamMembers: naf9Registrations.teamMembers,
      caReferralCode: naf9Registrations.caReferralCode,
      clubMemberRef: naf9Registrations.clubMemberRef,
      referralStatus: naf9Registrations.referralStatus,
      awardedPoints: naf9Registrations.awardedPoints,
      status: naf9Registrations.status,
      rejectionReason: naf9Registrations.rejectionReason,
      verifiedBy: naf9Registrations.verifiedBy,
      createdAt: naf9Registrations.createdAt
    }).from(naf9Registrations).where(whereClause).orderBy(desc3(naf9Registrations.createdAt), desc3(naf9Registrations.id)).limit(safeBatch).offset(offset);
    if (!batch.length) break;
    const ids = batch.map((r) => r.id);
    const subs = await db.select({
      registrationId: naf9Submissions.registrationId,
      driveUrl: naf9Submissions.driveUrl
    }).from(naf9Submissions).where(inArray(naf9Submissions.registrationId, ids));
    const urlsByReg = /* @__PURE__ */ new Map();
    for (const s of subs) {
      if (!s.driveUrl) continue;
      const arr = urlsByReg.get(s.registrationId) || [];
      arr.push(s.driveUrl);
      urlsByReg.set(s.registrationId, arr);
    }
    yield batch.map((r) => ({
      regId: r.regId,
      ticketId: r.ticketId || "",
      participantName: r.participantName,
      institutionName: r.institutionName,
      classBatch: r.classBatch,
      division: r.division || "",
      ownerEmail: r.ownerEmail,
      phone: r.phone,
      segmentTitle: r.segmentTitle,
      segmentCategory: r.segmentCategory,
      amount: r.amount,
      paymentMethod: r.paymentMethod,
      senderNumber: r.senderNumber,
      trxId: r.trxId,
      teamMembers: r.teamMembers,
      caReferralCode: r.caReferralCode || "",
      clubMemberRef: r.clubMemberRef || "",
      referralStatus: r.referralStatus || "none",
      awardedPoints: Number(r.awardedPoints) || 0,
      status: r.status,
      rejectionReason: r.rejectionReason || "",
      verifiedBy: r.verifiedBy || "",
      driveUrls: (urlsByReg.get(r.id) || []).join(" | "),
      createdAt: r.createdAt.toISOString()
    }));
    if (batch.length < safeBatch) break;
    offset += batch.length;
  }
}
async function verifyRegistrationPayment(regDbId, actorEmail, actorUid) {
  await ensureReferralSchemaReady();
  const txResult = await db.transaction(async (tx) => {
    const [reg2] = await tx.select().from(naf9Registrations).where(eq3(naf9Registrations.id, regDbId)).limit(1);
    if (!reg2) throw new Error("Registration not found.");
    await tx.update(naf9Registrations).set({
      status: "verified",
      rejectionReason: "",
      verifiedBy: actorEmail,
      verifiedAt: /* @__PURE__ */ new Date(),
      updatedAt: /* @__PURE__ */ new Date()
    }).where(eq3(naf9Registrations.id, regDbId));
    const refAward2 = await awardReferralPointsTx(tx, {
      id: reg2.id,
      regId: reg2.regId,
      segmentTitle: reg2.segmentTitle,
      amount: reg2.amount,
      teamMembers: reg2.teamMembers,
      caReferralCode: reg2.caReferralCode || "",
      clubMemberRef: reg2.clubMemberRef || ""
    });
    return { reg: reg2, refAward: refAward2 };
  });
  const { reg, refAward } = txResult;
  const passSync = await syncParticipantPasses(reg.ownerUid);
  const ticketId = passSync.regTicketMap.get(reg.id) || passSync.primaryTicketId;
  let emailResult = { emailSent: false };
  if (ticketId) {
    emailResult = await dispatchEventTicketEmail(ticketId, { forceResend: false });
  }
  await logAuditEvent(
    actorEmail,
    actorUid,
    "verify_payment",
    reg.regId,
    `Verified ${reg.participantName} \u2014 ${reg.segmentTitle} (TK ${reg.amount}) \u2192 Ticket ${ticketId}${refAward.awarded ? ` (+${refAward.points} ref pts)` : ""}${emailResult.emailSent ? " (ticket email sent)" : emailResult.alreadySent ? " (ticket email already sent)" : ""}`
  );
  return {
    ok: true,
    ticketId,
    referralAwarded: refAward.awarded,
    referralPoints: refAward.points,
    ...emailResult
  };
}
async function resendRegistrationTicketEmailAdmin(regDbId, actorEmail, actorUid) {
  const [reg] = await db.select().from(naf9Registrations).where(eq3(naf9Registrations.id, regDbId)).limit(1);
  if (!reg) throw new Error("Registration not found.");
  if (reg.status !== "verified") {
    throw new Error("Payment must be verified before sending the ticket pass email.");
  }
  const passSync = await syncParticipantPasses(reg.ownerUid);
  const ticketId = passSync.regTicketMap.get(reg.id) || reg.ticketId || passSync.primaryTicketId;
  if (!ticketId) {
    throw new Error("Ticket pass is not ready for this registration.");
  }
  const result = await dispatchEventTicketEmail(ticketId, { forceResend: true });
  await logAuditEvent(
    actorEmail,
    actorUid,
    "resend_ticket_email",
    ticketId,
    `Manual resend ticket email to ${reg.ownerEmail}: ${result.emailSent ? "sent" : result.emailError || "failed"}`
  );
  return { ok: true, ticketId, ...result };
}
async function rejectRegistrationPayment(regDbId, reason, actorEmail, actorUid) {
  await ensureReferralSchemaReady();
  const cleanReason = reason.trim().slice(0, 300) || "Transaction ID did not match our payment statement. Please double-check and resubmit.";
  const { reg, refRev } = await db.transaction(async (tx) => {
    const [existing] = await tx.select().from(naf9Registrations).where(eq3(naf9Registrations.id, regDbId)).limit(1);
    if (!existing) throw new Error("Registration not found.");
    await tx.update(naf9Registrations).set({
      status: "rejected",
      rejectionReason: cleanReason,
      updatedAt: /* @__PURE__ */ new Date()
    }).where(eq3(naf9Registrations.id, regDbId));
    const reversed = await reverseReferralPointsTx(tx, regDbId, "reversed");
    return { reg: existing, refRev: reversed };
  });
  await syncUnifiedParticipantPass(reg.ownerUid);
  await logAuditEvent(
    actorEmail,
    actorUid,
    "reject_payment",
    reg.regId,
    `Rejected ${reg.participantName} (${reg.segmentTitle}): ${cleanReason}${refRev.reversed ? ` (reversed ${refRev.pointsRemoved} ref pts)` : ""}`
  );
  return { ok: true, referralReversed: refRev.reversed };
}
async function updateRegistrationAdmin(regDbId, patch, actorEmail, actorUid) {
  const [reg] = await db.select().from(naf9Registrations).where(eq3(naf9Registrations.id, regDbId)).limit(1);
  if (!reg) throw new Error("Registration not found.");
  await db.update(naf9Registrations).set({
    participantName: typeof patch.participantName === "string" && patch.participantName.trim() ? patch.participantName.trim().slice(0, 120) : reg.participantName,
    institutionName: typeof patch.institutionName === "string" && patch.institutionName.trim() ? patch.institutionName.trim().slice(0, 160) : reg.institutionName,
    classBatch: typeof patch.classBatch === "string" ? patch.classBatch.trim().slice(0, 40) : reg.classBatch,
    amount: typeof patch.amount === "number" && Number.isFinite(patch.amount) && patch.amount >= 0 ? Math.min(5e4, Math.round(patch.amount)) : reg.amount,
    paymentMethod: typeof patch.paymentMethod === "string" && patch.paymentMethod.trim() ? patch.paymentMethod.trim().slice(0, 40) : reg.paymentMethod,
    senderNumber: typeof patch.senderNumber === "string" ? patch.senderNumber.trim().slice(0, 40) : reg.senderNumber,
    trxId: typeof patch.trxId === "string" ? patch.trxId.trim().toUpperCase().slice(0, 80) : reg.trxId,
    updatedAt: /* @__PURE__ */ new Date()
  }).where(eq3(naf9Registrations.id, regDbId));
  if (reg.status === "verified") {
    await syncUnifiedParticipantPass(reg.ownerUid);
  }
  await logAuditEvent(actorEmail, actorUid, "edit_registration", reg.regId, "Updated registration details");
}
async function deleteRegistrationAdmin(regDbId, actorEmail, actorUid) {
  await ensureReferralSchemaReady();
  const { reg, ledgerRemoved } = await db.transaction(async (tx) => {
    const [existing] = await tx.select().from(naf9Registrations).where(eq3(naf9Registrations.id, regDbId)).limit(1);
    if (!existing) throw new Error("Registration not found.");
    const [ledgerRow] = await tx.select({
      caRegistrationId: referralPointLedger.caRegistrationId,
      clubMemberNorm: referralPointLedger.clubMemberNorm,
      pointsAwarded: referralPointLedger.pointsAwarded
    }).from(referralPointLedger).where(eq3(referralPointLedger.registrationId, regDbId)).limit(1);
    await tx.delete(naf9Registrations).where(eq3(naf9Registrations.id, regDbId));
    if (ledgerRow?.caRegistrationId !== null && ledgerRow?.caRegistrationId !== void 0) {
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
    "delete_registration",
    reg.regId,
    `Deleted ${reg.participantName} \u2014 ${reg.segmentTitle}${ledgerRemoved ? ` (reversed ${ledgerRemoved.pointsAwarded} ref pts)` : ""}`
  );
}

// src/db/gate.ts
var CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function generateReadableCode() {
  const bytes = crypto4.randomBytes(8);
  let raw = "";
  for (let i = 0; i < 8; i++) {
    raw += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}
function normalizeCode(raw) {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}
function maskCode(formatted) {
  const clean = normalizeCode(formatted);
  return `\u2022\u2022\u2022\u2022-${clean.slice(-4)}`;
}
function hashGateCode(normalizedCode, salt) {
  return crypto4.createHmac("sha256", salt).update(normalizedCode, "utf8").digest("hex");
}
function safeHexEqual(aHex, bHex) {
  if (aHex.length !== bHex.length) return false;
  return crypto4.timingSafeEqual(Buffer.from(aHex, "hex"), Buffer.from(bHex, "hex"));
}
function escapeLikePattern2(input) {
  return input.replace(/[\\%_]/g, "\\$&");
}
function generateOpaqueTicketId(segmentTitle = "") {
  return generateUnifiedTicketId(segmentTitle);
}
function generateOpaqueRegId() {
  return `N9R-${crypto4.randomBytes(4).toString("hex").toUpperCase()}`;
}
function formatPass(row) {
  return {
    id: row.id,
    ticket_id: row.ticketId,
    reg_id: row.regId,
    participant_name: row.participantName,
    institution_name: row.institutionName,
    class_batch: row.classBatch || "",
    segments: Array.isArray(row.segments) ? row.segments : [],
    status: row.status === "checked_in" ? "checked_in" : row.status === "verified" ? "verified" : row.status === "cancelled" ? "cancelled" : "pending",
    scanned_at: row.scannedAt ? row.scannedAt.toISOString() : null,
    scanned_by: row.scannedBy ?? null
  };
}
async function generateGateCodePair(rawLabel, expiresInHours, actorEmail, actorUid) {
  const label = rawLabel.trim().slice(0, 80) || "Gate Desk";
  let expiresAt = null;
  if (typeof expiresInHours === "number" && Number.isFinite(expiresInHours) && expiresInHours > 0) {
    const capped = Math.min(expiresInHours, 720);
    expiresAt = new Date(Date.now() + capped * 60 * 60 * 1e3);
  }
  const code1 = generateReadableCode();
  const code2 = generateReadableCode();
  const salt = crypto4.randomBytes(16).toString("hex");
  const code1Hash = hashGateCode(normalizeCode(code1), salt);
  const code2Hash = hashGateCode(normalizeCode(code2), salt);
  const [created] = await db.insert(gateCodePairs).values({
    label,
    salt,
    code1Hash,
    code2Hash,
    code1Hint: maskCode(code1),
    code2Hint: maskCode(code2),
    status: "active",
    expiresAt,
    createdBy: actorEmail
  }).returning();
  await logAuditEvent(
    actorEmail,
    actorUid,
    "create_gate_codes",
    label,
    expiresAt ? `Expires ${expiresAt.toISOString()}` : "No expiry set"
  );
  return {
    id: created.id,
    label: created.label,
    code1,
    code2,
    code1Hint: created.code1Hint,
    code2Hint: created.code2Hint,
    status: created.status,
    expiresAt: created.expiresAt ? created.expiresAt.toISOString() : null,
    createdAt: created.createdAt.toISOString()
  };
}
async function listGateOverview() {
  const [pairs, sessions] = await Promise.all([
    db.select({
      id: gateCodePairs.id,
      label: gateCodePairs.label,
      code1Hint: gateCodePairs.code1Hint,
      code2Hint: gateCodePairs.code2Hint,
      status: gateCodePairs.status,
      expiresAt: gateCodePairs.expiresAt,
      createdBy: gateCodePairs.createdBy,
      revokedBy: gateCodePairs.revokedBy,
      revokedAt: gateCodePairs.revokedAt,
      createdAt: gateCodePairs.createdAt
    }).from(gateCodePairs).orderBy(desc4(gateCodePairs.createdAt)).limit(50),
    db.select({
      id: gateSessions.id,
      sessionId: gateSessions.sessionId,
      codePairId: gateSessions.codePairId,
      volunteerName: gateSessions.volunteerName,
      status: gateSessions.status,
      expiresAt: gateSessions.expiresAt,
      lastSeenAt: gateSessions.lastSeenAt,
      closedAt: gateSessions.closedAt,
      createdAt: gateSessions.createdAt
    }).from(gateSessions).orderBy(desc4(gateSessions.createdAt)).limit(60)
  ]);
  const now = Date.now();
  const activeCountByPair = /* @__PURE__ */ new Map();
  for (const s of sessions) {
    const isExp = s.expiresAt ? s.expiresAt.getTime() <= now : false;
    if (s.status === "active" && !isExp) {
      activeCountByPair.set(s.codePairId, (activeCountByPair.get(s.codePairId) || 0) + 1);
    }
  }
  const pairLabelMap = /* @__PURE__ */ new Map();
  const pairStatusMap = /* @__PURE__ */ new Map();
  const formattedPairs = pairs.map((p) => {
    const isExpired = p.status === "active" && p.expiresAt && p.expiresAt.getTime() <= now;
    const effectiveStatus = p.status === "revoked" ? "revoked" : isExpired ? "expired" : "active";
    pairLabelMap.set(p.id, p.label);
    pairStatusMap.set(p.id, effectiveStatus);
    return {
      id: p.id,
      label: p.label,
      code1Hint: p.code1Hint,
      code2Hint: p.code2Hint,
      status: effectiveStatus,
      activeSessions: effectiveStatus === "active" ? activeCountByPair.get(p.id) || 0 : 0,
      expiresAt: p.expiresAt ? p.expiresAt.toISOString() : null,
      createdBy: p.createdBy,
      revokedAt: p.revokedAt ? p.revokedAt.toISOString() : null,
      createdAt: p.createdAt.toISOString()
    };
  });
  const formattedSessions = sessions.map((s) => {
    const pairStatus = pairStatusMap.get(s.codePairId) || "revoked";
    const isExpired = s.expiresAt ? s.expiresAt.getTime() <= now : false;
    const effectiveStatus = s.status === "revoked" || pairStatus === "revoked" ? "revoked" : s.status === "closed" ? "closed" : isExpired || pairStatus === "expired" ? "expired" : "active";
    return {
      id: s.id,
      sessionIdPreview: `${s.sessionId.slice(0, 10)}\u2026`,
      codePairId: s.codePairId,
      pairLabel: pairLabelMap.get(s.codePairId) || "Gate Desk",
      volunteerName: s.volunteerName,
      status: effectiveStatus,
      lastSeenAt: s.lastSeenAt.toISOString(),
      expiresAt: s.expiresAt ? s.expiresAt.toISOString() : null,
      createdAt: s.createdAt.toISOString()
    };
  });
  return { pairs: formattedPairs, sessions: formattedSessions };
}
async function revokeGateCodePair(pairId, actorEmail, actorUid) {
  const now = /* @__PURE__ */ new Date();
  const [existing] = await db.select({ id: gateCodePairs.id, label: gateCodePairs.label }).from(gateCodePairs).where(eq4(gateCodePairs.id, pairId)).limit(1);
  if (!existing) {
    throw new Error("Access code pair not found.");
  }
  await db.transaction(async (tx) => {
    await tx.update(gateCodePairs).set({
      status: "revoked",
      revokedBy: actorEmail,
      revokedAt: now
    }).where(eq4(gateCodePairs.id, pairId));
    await tx.update(gateSessions).set({
      status: "revoked",
      closedAt: now
    }).where(and3(eq4(gateSessions.codePairId, pairId), eq4(gateSessions.status, "active")));
  });
  await logAuditEvent(
    actorEmail,
    actorUid,
    "revoke_gate_codes",
    existing.label,
    "Code pair and active volunteer sessions revoked immediately"
  );
}
async function unlockGateSession(rawCode1, rawCode2, rawVolunteer) {
  const norm1 = normalizeCode(rawCode1);
  const norm2 = normalizeCode(rawCode2);
  const volunteerName = rawVolunteer.trim().slice(0, 80) || "Volunteer";
  if (norm1.length < 4 || norm2.length < 4) {
    return null;
  }
  const nowDate = /* @__PURE__ */ new Date();
  const activePairs = await db.select().from(gateCodePairs).where(
    and3(
      eq4(gateCodePairs.status, "active"),
      or2(isNull(gateCodePairs.expiresAt), gt(gateCodePairs.expiresAt, nowDate))
    )
  ).limit(100);
  const now = nowDate.getTime();
  let matchedPair = null;
  for (const pair of activePairs) {
    if (pair.expiresAt && pair.expiresAt.getTime() <= now) continue;
    const h1 = hashGateCode(norm1, pair.salt);
    const h2 = hashGateCode(norm2, pair.salt);
    const ok1 = safeHexEqual(h1, pair.code1Hash);
    const ok2 = safeHexEqual(h2, pair.code2Hash);
    if (ok1 && ok2 && !matchedPair) {
      matchedPair = pair;
    }
  }
  if (!matchedPair) {
    return null;
  }
  const sessionId = `gs_${crypto4.randomBytes(24).toString("base64url")}`;
  const defaultSessionExpiry = new Date(now + 24 * 60 * 60 * 1e3);
  const expiresAt = matchedPair.expiresAt && matchedPair.expiresAt.getTime() < defaultSessionExpiry.getTime() ? matchedPair.expiresAt : defaultSessionExpiry;
  await db.insert(gateSessions).values({
    sessionId,
    codePairId: matchedPair.id,
    volunteerName,
    status: "active",
    expiresAt
  });
  return {
    valid: true,
    session_id: sessionId,
    volunteer_name: volunteerName,
    expires_at: expiresAt.toISOString()
  };
}
async function verifyActiveGateSession(sessionId) {
  const clean = sessionId.trim();
  if (!clean || clean.length > 160) return null;
  const nowDate = /* @__PURE__ */ new Date();
  const rows = await db.select({
    sessionDbId: gateSessions.id,
    sessionId: gateSessions.sessionId,
    sessionStatus: gateSessions.status,
    sessionExpiresAt: gateSessions.expiresAt,
    volunteerName: gateSessions.volunteerName,
    pairStatus: gateCodePairs.status,
    pairExpiresAt: gateCodePairs.expiresAt
  }).from(gateSessions).innerJoin(gateCodePairs, eq4(gateSessions.codePairId, gateCodePairs.id)).where(
    and3(
      eq4(gateSessions.sessionId, clean),
      eq4(gateSessions.status, "active"),
      eq4(gateCodePairs.status, "active"),
      or2(isNull(gateSessions.expiresAt), gt(gateSessions.expiresAt, nowDate)),
      or2(isNull(gateCodePairs.expiresAt), gt(gateCodePairs.expiresAt, nowDate))
    )
  ).limit(1);
  if (rows.length === 0) return null;
  const row = rows[0];
  await db.update(gateSessions).set({ lastSeenAt: /* @__PURE__ */ new Date() }).where(eq4(gateSessions.id, row.sessionDbId));
  return row;
}
async function lockGateSession(sessionId) {
  const clean = sessionId.trim();
  if (!clean || clean.length > 160) return false;
  const [updated] = await db.update(gateSessions).set({
    status: "closed",
    closedAt: /* @__PURE__ */ new Date()
  }).where(and3(eq4(gateSessions.sessionId, clean), eq4(gateSessions.status, "active"))).returning({ id: gateSessions.id });
  return Boolean(updated);
}
async function verifyAndCheckInPass(rawQrOrTicketId, rawScannedBy, _rawScannedAt, sessionId, options = {}) {
  const activeSession = await verifyActiveGateSession(sessionId);
  if (!activeSession) {
    return { status: 401, body: { revoked: true } };
  }
  await ensureTicketSecurityColumns();
  const scannedBy = rawScannedBy.trim().slice(0, 80) || activeSession.volunteerName;
  const trimmedInput = rawQrOrTicketId.trim();
  if (!trimmedInput || trimmedInput.length > 512) {
    await logAuditEvent(
      scannedBy,
      sessionId,
      "gate_scan_invalid_qr",
      "empty_or_oversized",
      "Rejected empty or oversized QR/ticket payload"
    );
    return {
      status: 400,
      body: { outcome: "invalid", code: "INVALID_QR", error: "Invalid or tampered QR pass." }
    };
  }
  let matchField = "either";
  let lookup = "";
  if (isSignedQrPayload(trimmedInput) || options.requireSignedQr) {
    const verified = verifyQrPayload(trimmedInput);
    if (!verified.valid) {
      await logAuditEvent(
        scannedBy,
        sessionId,
        "gate_scan_invalid_qr",
        trimmedInput.slice(0, 64),
        `Rejected tampered/invalid QR (${verified.reason})`
      );
      return {
        status: 400,
        body: {
          outcome: "invalid",
          code: "INVALID_QR",
          error: "Invalid or tampered QR pass signature."
        }
      };
    }
    if (verified.version === 2) {
      matchField = "qrJti";
      lookup = verified.jti;
    } else {
      matchField = "ticketId";
      lookup = verified.ticketId;
    }
  } else {
    matchField = "either";
    lookup = trimmedInput.toUpperCase();
  }
  if (!lookup || lookup.length > 120) {
    await logAuditEvent(
      scannedBy,
      sessionId,
      "gate_scan_invalid_qr",
      lookup.slice(0, 64),
      "Rejected invalid ticket identifier format"
    );
    return {
      status: 400,
      body: { outcome: "invalid", code: "INVALID_QR", error: "Invalid QR pass payload." }
    };
  }
  const lookupCond = matchField === "qrJti" ? eq4(participants.qrJti, lookup) : matchField === "ticketId" ? eq4(participants.ticketId, lookup) : or2(eq4(participants.ticketId, lookup), eq4(participants.regId, lookup));
  const [checkedIn] = await db.update(participants).set({
    status: "checked_in",
    scannedAt: sql3`now()`,
    scannedBy,
    updatedAt: sql3`now()`
  }).where(and3(lookupCond, eq4(participants.status, "verified"), eq4(participants.qrRevoked, false))).returning();
  if (checkedIn) {
    await logAuditEvent(
      scannedBy,
      sessionId,
      "gate_check_in",
      checkedIn.ticketId,
      `ENTRY_ALLOWED for ${checkedIn.participantName} (${checkedIn.institutionName})`
    );
    return {
      status: 200,
      body: {
        outcome: "valid",
        code: "ENTRY_ALLOWED",
        already_used: false,
        pass: formatPass(checkedIn)
      }
    };
  }
  const [found] = await db.select().from(participants).where(lookupCond).limit(1);
  if (!found || found.status === "cancelled" || found.qrRevoked) {
    await logAuditEvent(
      scannedBy,
      sessionId,
      "gate_scan_not_found",
      found?.ticketId || lookup,
      found?.qrRevoked ? "QR pass was revoked" : found ? "Ticket was cancelled" : "Ticket not found"
    );
    return {
      status: 404,
      body: { outcome: "invalid", code: "NOT_FOUND", error: "Ticket not found, revoked, or cancelled." }
    };
  }
  if (found.status === "checked_in") {
    const formatted = formatPass(found);
    await logAuditEvent(
      scannedBy,
      sessionId,
      "gate_scan_duplicate",
      found.ticketId,
      `ALREADY_ENTERED (originally scanned at ${formatted.scanned_at || "unknown"} by ${formatted.scanned_by || "unknown"})`
    );
    return {
      status: 409,
      body: {
        outcome: "duplicate",
        code: "ALREADY_ENTERED",
        already_used: true,
        scanned_at: formatted.scanned_at,
        scanned_by: formatted.scanned_by,
        pass: formatted
      }
    };
  }
  await logAuditEvent(
    scannedBy,
    sessionId,
    "gate_scan_unverified",
    found.ticketId,
    "Rejected pending/unverified pass at gate"
  );
  return {
    status: 400,
    body: {
      outcome: "invalid",
      code: "NOT_VERIFIED",
      error: "Participant payment has not been verified yet."
    }
  };
}
async function lookupGatePassByTicketId(rawTicketId, sessionId) {
  const activeSession = await verifyActiveGateSession(sessionId);
  if (!activeSession) {
    return { status: 401, body: { revoked: true } };
  }
  const clean = rawTicketId.trim().toUpperCase().slice(0, 120);
  if (!clean) {
    return { status: 404, body: { found: false, error: "Ticket ID is required." } };
  }
  const [found] = await db.select().from(participants).where(or2(eq4(participants.ticketId, clean), eq4(participants.regId, clean))).limit(1);
  if (!found) {
    return { status: 404, body: { found: false, error: "Participant ticket not found." } };
  }
  return { status: 200, body: { found: true, pass: formatPass(found) } };
}
async function searchGatePasses(rawQuery, sessionId) {
  const activeSession = await verifyActiveGateSession(sessionId);
  if (!activeSession) {
    return { status: 401, body: { revoked: true } };
  }
  const q = rawQuery.trim().slice(0, 80);
  if (!q) {
    return { status: 200, body: { results: [] } };
  }
  const pattern = `%${escapeLikePattern2(q)}%`;
  const rows = await db.select().from(participants).where(
    or2(
      ilike2(participants.ticketId, pattern),
      ilike2(participants.regId, pattern),
      ilike2(participants.participantName, pattern)
    )
  ).orderBy(desc4(participants.updatedAt)).limit(8);
  return {
    status: 200,
    body: {
      results: rows.map(formatPass)
    }
  };
}
async function ensureParticipantQrJti(ticketId) {
  await ensureTicketSecurityColumns();
  const cleanId = ticketId.trim().toUpperCase();
  const [existing] = await db.select().from(participants).where(eq4(participants.ticketId, cleanId)).limit(1);
  if (!existing) {
    throw new Error("Participant ticket not found.");
  }
  if (existing.qrJti) {
    return {
      qrJti: existing.qrJti,
      qrRevoked: Boolean(existing.qrRevoked),
      pass: formatPass(existing)
    };
  }
  const candidateJti = generateQrJti();
  const [updated] = await db.update(participants).set({ qrJti: candidateJti, updatedAt: /* @__PURE__ */ new Date() }).where(and3(eq4(participants.id, existing.id), isNull(participants.qrJti))).returning();
  if (updated?.qrJti) {
    return {
      qrJti: updated.qrJti,
      qrRevoked: Boolean(updated.qrRevoked),
      pass: formatPass(updated)
    };
  }
  const [reloaded] = await db.select().from(participants).where(eq4(participants.id, existing.id)).limit(1);
  if (!reloaded?.qrJti) {
    throw new Error("Could not initialize opaque QR token for ticket.");
  }
  return {
    qrJti: reloaded.qrJti,
    qrRevoked: Boolean(reloaded.qrRevoked),
    pass: formatPass(reloaded)
  };
}
async function revokeParticipantQrAdmin(ticketId, actorEmail, actorUid) {
  await ensureTicketSecurityColumns();
  const cleanId = ticketId.trim().toUpperCase();
  const [existing] = await db.select().from(participants).where(eq4(participants.ticketId, cleanId)).limit(1);
  if (!existing) {
    throw new Error("Participant ticket not found.");
  }
  const [updated] = await db.update(participants).set({
    qrRevoked: true,
    status: existing.status === "checked_in" ? "checked_in" : "cancelled",
    updatedAt: /* @__PURE__ */ new Date()
  }).where(eq4(participants.id, existing.id)).returning();
  await logAuditEvent(
    actorEmail,
    actorUid,
    "revoke_participant_qr",
    cleanId,
    `Revoked QR pass for ${existing.participantName} (${existing.institutionName})`
  );
  return formatPass(updated || existing);
}
async function createParticipantPass(input) {
  await ensureTicketSecurityColumns();
  const participantName = input.participantName.trim().slice(0, 120);
  const institutionName = input.institutionName.trim().slice(0, 160);
  if (!participantName || !institutionName) {
    throw new Error("Participant name and institution are required.");
  }
  const segments = Array.isArray(input.segments) ? input.segments.map((s) => String(s).trim().slice(0, 80)).filter(Boolean).slice(0, 12) : [];
  for (let attempt = 0; attempt < 10; attempt++) {
    const ticketId = generateOpaqueTicketId(segments[0] || "");
    const regId = generateOpaqueRegId();
    const qrJti = generateQrJti();
    try {
      const [created] = await db.insert(participants).values({
        ticketId,
        regId,
        participantName,
        institutionName,
        classBatch: (input.classBatch || "").trim().slice(0, 40),
        email: (input.email || "").trim().slice(0, 160),
        phone: (input.phone || "").trim().slice(0, 40),
        segments,
        paymentMethod: (input.paymentMethod || "").trim().slice(0, 40),
        trxId: (input.trxId || "").trim().slice(0, 80),
        teamMembers: (input.teamMembers || "").trim().slice(0, 240),
        status: "verified",
        qrJti,
        qrRevoked: false
      }).returning();
      let emailSent = false;
      if (created.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(created.email) && !created.ticketEmailSentAt) {
        const qrPayload = signOpaqueQrJti(qrJti);
        const qrPngBuffer = await QRCode2.toBuffer(qrPayload, {
          type: "png",
          width: 320,
          margin: 2,
          errorCorrectionLevel: "M"
        });
        const mailRes = await sendEventTicketEmail({
          toEmail: created.email,
          participantName: created.participantName,
          institutionName: created.institutionName,
          segments: Array.isArray(created.segments) ? created.segments : [],
          ticketId: created.ticketId,
          qrPngBuffer
        });
        if (mailRes.sent) {
          emailSent = true;
          await db.update(participants).set({ ticketEmailSentAt: /* @__PURE__ */ new Date(), updatedAt: /* @__PURE__ */ new Date() }).where(eq4(participants.id, created.id));
        }
      }
      return { ...formatPass(created), qrJti, emailSent };
    } catch (error) {
      if (attempt === 9) throw error;
    }
  }
  throw new Error("Failed to generate unique ticket ID.");
}
async function listParticipantsForAdmin(query = {}) {
  await ensureTicketSecurityColumns();
  const rawPage = Number(query.page);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const rawSize = Number(query.pageSize);
  const allowedSizes = [25, 50, 100];
  const pageSize = allowedSizes.includes(rawSize) ? rawSize : 50;
  const offset = (page - 1) * pageSize;
  const conditions = [];
  const status = (query.status || "").trim().toLowerCase();
  if (status === "pending" || status === "verified" || status === "checked_in" || status === "cancelled") {
    conditions.push(eq4(participants.status, status));
  }
  const search = (query.search || "").trim();
  if (search) {
    const pattern = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
    conditions.push(
      or2(
        ilike2(participants.ticketId, pattern),
        ilike2(participants.regId, pattern),
        ilike2(participants.participantName, pattern),
        ilike2(participants.institutionName, pattern),
        ilike2(participants.email, pattern),
        ilike2(participants.phone, pattern)
      )
    );
  }
  const whereClause = conditions.length ? and3(...conditions) : void 0;
  const [statRows, totalMatchRows, rows] = await Promise.all([
    db.select({
      total: sql3`count(*)::int`,
      checkedIn: sql3`count(*) filter (where ${participants.status} = 'checked_in')::int`,
      pending: sql3`count(*) filter (where ${participants.status} not in ('checked_in', 'cancelled'))::int`
    }).from(participants),
    db.select({ total: sql3`count(*)::int` }).from(participants).where(whereClause),
    db.select().from(participants).where(whereClause).orderBy(desc4(participants.createdAt), desc4(participants.id)).limit(pageSize).offset(offset)
  ]);
  const st = statRows[0];
  const filteredTotal = Number(totalMatchRows[0]?.total) || 0;
  const totalPages = Math.max(1, Math.ceil(filteredTotal / pageSize));
  return {
    stats: {
      total: Number(st?.total) || 0,
      checkedIn: Number(st?.checkedIn) || 0,
      pending: Number(st?.pending) || 0
    },
    pagination: {
      page: Math.min(page, totalPages),
      pageSize,
      total: filteredTotal,
      totalPages
    },
    participants: rows.map(formatPass)
  };
}

// src/lib/upload-token.ts
import crypto5 from "node:crypto";
var UPLOAD_TOKEN_TTL_MS = 20 * 60 * 1e3;
var DEFAULT_MAX_UPLOAD_BYTES = 2e9;
function generateUploadId() {
  return `u_${crypto5.randomBytes(12).toString("hex")}`;
}
function createSignedUploadToken(secret, params) {
  const cleanSecret = String(secret || "").trim();
  if (!cleanSecret) {
    throw new Error("Upload signing secret is not configured.");
  }
  const now = Date.now();
  const ttlMs = typeof params.ttlMs === "number" && Number.isFinite(params.ttlMs) && params.ttlMs > 0 ? Math.min(60 * 60 * 1e3, Math.round(params.ttlMs)) : UPLOAD_TOKEN_TTL_MS;
  const expiresAt = now + ttlMs;
  const uploadId = params.uploadId && /^[a-zA-Z0-9_-]{8,48}$/.test(params.uploadId) ? params.uploadId : generateUploadId();
  const maxBytes = typeof params.maxBytes === "number" && Number.isFinite(params.maxBytes) && params.maxBytes > 0 ? Math.min(DEFAULT_MAX_UPLOAD_BYTES, Math.round(params.maxBytes)) : DEFAULT_MAX_UPLOAD_BYTES;
  const claims = {
    v: 1,
    uid: String(params.uid || "").slice(0, 128),
    type: params.type,
    fileName: String(params.fileName || "upload").slice(0, 180),
    mimeType: String(params.mimeType || "application/octet-stream").slice(0, 120),
    uploadId,
    maxBytes,
    iat: now,
    exp: expiresAt
  };
  const payloadB64 = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
  const sigB64 = crypto5.createHmac("sha256", cleanSecret).update(payloadB64, "utf8").digest("base64url");
  return {
    uploadToken: `${payloadB64}.${sigB64}`,
    uploadId,
    expiresAt
  };
}

// src/db/ca.ts
import crypto6 from "node:crypto";
import { and as and4, desc as desc5, eq as eq5, isNull as isNull2, or as or3 } from "drizzle-orm";
var STOP_WORDS = /* @__PURE__ */ new Set([
  "of",
  "the",
  "and",
  "for",
  "college",
  "university",
  "school",
  "institute"
]);
var MAX_CODE_RETRY_ATTEMPTS = 10;
var MAX_CA_PHOTO_BYTES = 2 * 1024 * 1024;
var ALLOWED_PHOTO_MIMES = /* @__PURE__ */ new Set(["image/jpeg", "image/png", "image/webp"]);
var CA_SETTINGS_KEY = "ca_settings";
var DEFAULT_CA_SETTINGS = {
  emailSubject: "Congratulations! You are selected as a 9th NAF Campus Ambassador",
  emailBodyTemplate: [
    "Dear {{name}},",
    "",
    "Congratulations! You have been selected as an official Campus Ambassador for the 9th National Adventure Festival 2027 representing {{institution}}.",
    "",
    "Your permanent Campus Ambassador (CA) Code is: {{ca_code}}",
    "",
    "Please join our official Campus Ambassador Facebook group for instructions, outreach updates, and briefings:",
    "{{fb_group_url}}",
    "",
    "Best regards,",
    "Notre Dame Outward Bound Adventure Club (NDOBAC)"
  ].join("\n"),
  fbGroupUrl: "https://www.facebook.com/groups/",
  formTitle: "Apply as Campus Ambassador",
  formSubtitle: "Complete all fields below (one application per verified Google account). Selected ambassadors receive their permanent CA code here and via email.",
  submitButtonText: "Submit CA Application",
  photoWarningText: "Important Photo Requirement: Your face must be clearly visible. Please use a clean, clear background\u2014photos where your face is hidden, blurred, or unrecognizable will not be accepted.",
  photoConfirmText: "I confirm my face is clearly visible with a clean, clear background.",
  acknowledgementText: "I declare that all information provided above is true and accurate, and I agree to uphold all 9th NAF 2027 Campus Ambassador guidelines conducted by NDOBAC.",
  formFieldsConfig: {
    timestampInfo: {
      label: "Timestamp (Auto-generated)",
      placeholder: "Auto-recorded on submission",
      required: false,
      enabled: true
    },
    email: {
      label: "Email address (Verified Google Account)",
      placeholder: "Verified automatically from your Google account",
      required: true,
      enabled: true
    },
    fullName: { label: "Name", placeholder: "Your full name", required: true, enabled: true },
    institutionName: {
      label: "Your Institution",
      placeholder: "e.g. Notre Dame College, Dhaka",
      required: true,
      enabled: true
    },
    branch: {
      label: "Branch (If any)",
      placeholder: "e.g. Main / English Version / Evening (optional)",
      required: false,
      enabled: true
    },
    educationalLevel: {
      label: "Educational Level",
      placeholder: "e.g. Class 11\u201312 / HSC / Undergraduate",
      required: true,
      enabled: true
    },
    className: {
      label: "Educational Level",
      placeholder: "e.g. Class 11\u201312 / HSC / Undergraduate",
      required: true,
      enabled: true
    },
    rollNo: { label: "Roll No", placeholder: "e.g. 123456", required: false, enabled: false },
    phone: { label: "Phone Number", placeholder: "017XXXXXXXX", required: true, enabled: true },
    whatsappNumber: {
      label: "Whatsapp Number",
      placeholder: "017XXXXXXXX",
      required: true,
      enabled: true
    },
    facebookUrl: {
      label: "Facebook Profile URL",
      placeholder: "https://www.facebook.com/your.profile",
      required: true,
      enabled: true
    },
    instagramUrl: {
      label: "Instagram Profile URL",
      placeholder: "https://www.instagram.com/username or @username",
      required: false,
      enabled: true
    },
    socialFollowers: {
      label: "How many followers do you have on your social accounts",
      placeholder: "e.g. FB 2.4k, IG 1.2k",
      required: false,
      enabled: true
    },
    previousExperience: {
      label: "Do you have any previous experience of being a Campus Ambassador?",
      placeholder: "Share any previous Campus Ambassador roles or write N/A if none...",
      required: false,
      enabled: true
    },
    caAchievement: {
      label: "Do you have any achievement as a Campus Ambassador?",
      placeholder: "Awards, Best CA titles, milestone achievements (optional)",
      required: false,
      enabled: true
    },
    estimatedParticipants: {
      label: "How many participants can you bring approximately?",
      placeholder: "e.g. 25\u201340 participants",
      required: false,
      enabled: true
    },
    institutionalClubs: {
      label: "Are you connected with any Institutional clubs?",
      placeholder: "Club names and your position/role (if any)",
      required: false,
      enabled: true
    },
    extraCurricularActivities: {
      label: "Are you connected with any kind of extra-curricular activities?",
      placeholder: "Debate, science fairs, volunteering, sports, leadership, etc.",
      required: false,
      enabled: true
    },
    photo: {
      label: "Your picture (Original high-res JPG, PNG, WebP, or HEIC)",
      placeholder: "",
      required: true,
      enabled: true
    },
    obacMemberRef: {
      label: "OBAC Member Reference (If any)",
      placeholder: "Optional \u2014 Name of referring OBAC member (visible to Admin only)",
      required: false,
      enabled: true
    },
    acknowledgement: {
      label: "Acknowledgement",
      placeholder: "I declare that all information provided above is true and accurate, and I agree to uphold all 9th NAF 2027 Campus Ambassador guidelines conducted by NDOBAC.",
      required: true,
      enabled: true
    }
  },
  customQuestions: []
};
var schemaEnsurePromise = null;
var REQUIRED_CA_COLUMNS = [
  "branch",
  "educational_level",
  "class_name",
  "roll_no",
  "whatsapp_number",
  "facebook_url",
  "instagram_url",
  "social_followers",
  "previous_experience",
  "ca_achievement",
  "estimated_participants",
  "institutional_clubs",
  "extra_curricular_activities",
  "obac_member_ref",
  "acknowledged",
  "acknowledged_at",
  "custom_answers",
  "photo_data",
  "photo_mime",
  "photo_file_id",
  "photo_url",
  "photo_direct_url",
  "photo_file_name",
  "photo_file_size",
  "referral_count",
  "total_points",
  "ca_selection_email_sent_at",
  "email_sent_at",
  "selected_by",
  "selected_at",
  "rejection_reason"
];
async function ensureCaTableOnConnection(runner) {
  const existsRes = await runner.query(
    `SELECT to_regclass('public.ca_registrations') AS tbl`
  );
  let tableExists = Boolean(existsRes.rows?.[0]?.["tbl"]);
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
        `SELECT to_regclass('public.ca_registrations') AS tbl`
      );
      tableExists = Boolean(recheck.rows?.[0]?.["tbl"]);
      if (!tableExists) {
        return false;
      }
    }
  }
  try {
    const colRes = await runner.query(
      `SELECT column_name, is_nullable
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'ca_registrations'`
    );
    const existingCols = /* @__PURE__ */ new Map();
    for (const r of colRes.rows || []) {
      existingCols.set(String(r["column_name"] || ""), String(r["is_nullable"] || "YES"));
    }
    const missingCol = REQUIRED_CA_COLUMNS.some((c) => !existingCols.has(c));
    const caCodeNotNull = existingCols.get("ca_code") === "NO";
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
  }
  try {
    const idxRes = await runner.query(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'ca_registrations'`
    );
    const existingIdx = new Set((idxRes.rows || []).map((r) => String(r["indexname"] || "")));
    if (!existingIdx.has("idx_ca_institution_norm") || !existingIdx.has("idx_ca_status")) {
      await runner.query(`
        CREATE INDEX IF NOT EXISTS "idx_ca_institution_norm" ON "ca_registrations" ("institution_norm", "status");
        CREATE INDEX IF NOT EXISTS "idx_ca_status" ON "ca_registrations" ("status");
      `);
    }
  } catch {
  }
  try {
    const rlsRes = await runner.query(
      `SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('public.ca_registrations')`
    );
    const rlsOn = Boolean(rlsRes.rows?.[0]?.["relrowsecurity"]);
    if (!rlsOn) {
      await runner.query(`ALTER TABLE "ca_registrations" ENABLE ROW LEVEL SECURITY;`);
    }
  } catch {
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
  }
  return true;
}
async function ensureCaTableReady() {
  if (!schemaEnsurePromise) {
    schemaEnsurePromise = ensureCaTableOnConnection(primaryPool).then((ready) => {
      if (!ready) {
        throw new Error(
          'Table "ca_registrations" is missing and the database role lacks CREATE permission on schema public. Run supabase_schema.sql in the SQL Editor.'
        );
      }
    }).catch((err) => {
      schemaEnsurePromise = null;
      throw err;
    });
  }
  await schemaEnsurePromise;
}
function normalizeInstitutionName(raw) {
  return raw.trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}
function deriveInstitutionCode(institutionName) {
  const norm = normalizeInstitutionName(institutionName);
  const words = norm.split(" ").filter(Boolean);
  const meaningful = words.filter((w) => !STOP_WORDS.has(w));
  if (meaningful.length >= 2) {
    const initials = meaningful.map((w) => w[0] || "").join("").toUpperCase().slice(0, 6);
    if (initials) return initials;
  }
  if (meaningful.length === 1) {
    const single = meaningful[0].toUpperCase().slice(0, 3);
    if (single) return single;
  }
  const fallback = words.join("").toUpperCase().slice(0, 3);
  return fallback || "GEN";
}
function generateCaCode(instCode) {
  const cleanCode = (instCode || "GEN").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6) || "GEN";
  const random4 = String(crypto6.randomInt(0, 1e4)).padStart(4, "0");
  return `NAF9-CA-${cleanCode}-${random4}`;
}
function parseValidatedPhoto(rawBase64, rawMime) {
  let cleanB64 = String(rawBase64 || "").trim();
  let declaredMime = String(rawMime || "").split(";")[0].trim().toLowerCase();
  const dataUrlMatch = cleanB64.match(/^data:([^;]+);base64,(.+)$/i);
  if (dataUrlMatch) {
    if (!declaredMime) declaredMime = dataUrlMatch[1].trim().toLowerCase();
    cleanB64 = dataUrlMatch[2].trim();
  }
  if (!cleanB64) {
    throw new Error("Applicant photo is required (JPG, PNG, or WebP).");
  }
  if (declaredMime === "image/jpg") declaredMime = "image/jpeg";
  if (declaredMime && !ALLOWED_PHOTO_MIMES.has(declaredMime)) {
    throw new Error("Unsupported photo format. Please upload a JPG, PNG, or WebP image.");
  }
  const normalizedB64 = cleanB64.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/=]+$/.test(normalizedB64)) {
    throw new Error("Invalid image encoding.");
  }
  const buf = Buffer.from(normalizedB64, "base64");
  if (buf.length < 32) {
    throw new Error("Uploaded photo appears empty or corrupted.");
  }
  if (buf.length > MAX_CA_PHOTO_BYTES) {
    throw new Error("Applicant photo must be 2 MB or smaller.");
  }
  const detected = detectSafeImageMimeFromMagicBytes(buf);
  if (detected !== "image/jpeg" && detected !== "image/png" && detected !== "image/webp") {
    throw new Error("Invalid image file. Only genuine JPG, PNG, or WebP photos are allowed.");
  }
  if (declaredMime && declaredMime !== detected) {
    throw new Error("Uploaded photo content does not match its declared file type.");
  }
  return { buffer: buf, mime: detected };
}
function normalizeStoredCustomAnswers(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    const cleanKey = k.trim().slice(0, 64);
    if (!cleanKey) continue;
    if (typeof v === "string") {
      const ans = v.trim();
      if (ans) out[cleanKey] = { label: cleanKey, answer: ans };
    } else if (v && typeof v === "object" && !Array.isArray(v)) {
      const obj = v;
      const label = typeof obj["label"] === "string" && obj["label"].trim() ? obj["label"].trim().slice(0, 300) : cleanKey;
      const answer = typeof obj["answer"] === "string" ? obj["answer"].trim() : "";
      if (answer) out[cleanKey] = { label, answer };
    }
  }
  return out;
}
function formatCa(row) {
  const hasPhoto = typeof row.hasPhoto === "boolean" ? row.hasPhoto : Boolean(
    row.photoUrl || row.photoDirectUrl || row.photoMime || row.photoData && row.photoData.length > 0
  );
  const sentTs = row.caSelectionEmailSentAt || row.emailSentAt || null;
  const level = (row.educationalLevel || row.className || "").trim();
  return {
    id: row.id,
    caCode: row.status === "selected" ? row.caCode : null,
    ownerEmail: row.ownerEmail,
    fullName: row.fullName,
    institutionName: row.institutionName,
    institutionCode: row.institutionCode,
    branch: row.branch || "",
    educationalLevel: level,
    className: level,
    rollNo: row.rollNo,
    phone: row.phone,
    whatsappNumber: row.whatsappNumber || "",
    facebookUrl: row.facebookUrl || "",
    instagramUrl: row.instagramUrl || "",
    socialFollowers: row.socialFollowers || "",
    previousExperience: row.previousExperience || "",
    caAchievement: row.caAchievement || "",
    estimatedParticipants: row.estimatedParticipants || "",
    institutionalClubs: row.institutionalClubs || "",
    extraCurricularActivities: row.extraCurricularActivities || "",
    hasObacMemberRef: Boolean(row.obacMemberRef && row.obacMemberRef.trim()),
    acknowledged: Boolean(row.acknowledged),
    acknowledgedAt: row.acknowledgedAt ? row.acknowledgedAt.toISOString() : null,
    customAnswers: normalizeStoredCustomAnswers(row.customAnswers),
    hasPhoto,
    photoMime: row.photoMime || "",
    photoFileId: row.photoFileId || "",
    photoUrl: row.photoUrl || "",
    photoDirectUrl: row.photoDirectUrl || "",
    photoFileName: row.photoFileName || "",
    photoFileSize: Number(row.photoFileSize) || 0,
    status: row.status,
    rejectionReason: row.rejectionReason || "",
    emailSentAt: sentTs ? sentTs.toISOString() : null,
    caSelectionEmailSentAt: sentTs ? sentTs.toISOString() : null,
    selectedBy: row.selectedBy ?? null,
    selectedAt: row.selectedAt ? row.selectedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}
function formatCaForAdmin(row, stats) {
  return {
    ...formatCa(row),
    caCode: row.caCode ?? null,
    obacMemberRef: row.obacMemberRef || "",
    referralCount: stats?.referralCount ?? 0,
    totalPoints: stats?.totalPoints ?? 0
  };
}
var CaConflictError = class extends Error {
  constructor(code, message, ca) {
    super(message);
    this.statusCode = 409;
    this.code = code;
    this.ca = ca;
  }
};
function extractPgError(err) {
  let cur = err;
  for (let i = 0; i < 4 && cur && typeof cur === "object"; i++) {
    const obj = cur;
    if (typeof obj.code === "string") {
      return {
        code: obj.code,
        constraint: typeof obj.constraint === "string" ? obj.constraint : void 0
      };
    }
    cur = obj.cause;
  }
  return {};
}
function mergeCaSettings(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const rawFields = src["formFieldsConfig"] && typeof src["formFieldsConfig"] === "object" ? src["formFieldsConfig"] : {};
  const mergeField = (key, opts) => {
    const def = DEFAULT_CA_SETTINGS.formFieldsConfig[key];
    const fallbackKey = key === "educationalLevel" ? "className" : void 0;
    const rawCandidate = rawFields[key] && typeof rawFields[key] === "object" ? rawFields[key] : fallbackKey && rawFields[fallbackKey] && typeof rawFields[fallbackKey] === "object" ? rawFields[fallbackKey] : {};
    const f = rawCandidate;
    return {
      label: typeof f["label"] === "string" && f["label"].trim() ? f["label"].trim().slice(0, 240) : def.label,
      placeholder: typeof f["placeholder"] === "string" ? f["placeholder"].trim().slice(0, 300) : def.placeholder,
      required: opts?.forceRequired === true ? true : typeof f["required"] === "boolean" ? f["required"] : def.required,
      enabled: opts?.forceEnabled === true ? true : typeof f["enabled"] === "boolean" ? f["enabled"] : def.enabled !== false
    };
  };
  const fbRaw = typeof src["fbGroupUrl"] === "string" ? src["fbGroupUrl"].trim() : "";
  const fbSafe = !fbRaw || /^https:\/\//i.test(fbRaw) ? fbRaw || DEFAULT_CA_SETTINGS.fbGroupUrl : DEFAULT_CA_SETTINGS.fbGroupUrl;
  const rawQuestions = Array.isArray(src["customQuestions"]) ? src["customQuestions"] : [];
  const customQuestions = [];
  const seenIds = /* @__PURE__ */ new Set();
  for (const item of rawQuestions) {
    if (customQuestions.length >= 30) break;
    if (!item || typeof item !== "object") continue;
    const q = item;
    const label = typeof q["label"] === "string" ? q["label"].trim().slice(0, 300) : "";
    if (!label) continue;
    let id = typeof q["id"] === "string" ? q["id"].trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) : "";
    if (!id || seenIds.has(id)) {
      id = `q_${crypto6.randomBytes(4).toString("hex")}`;
    }
    seenIds.add(id);
    const placeholder = typeof q["placeholder"] === "string" ? q["placeholder"].trim().slice(0, 240) : "";
    customQuestions.push({
      id,
      label,
      placeholder,
      required: Boolean(q["required"]),
      enabled: q["enabled"] !== false,
      longText: q["longText"] !== false
    });
  }
  const educationalLevelCfg = mergeField("educationalLevel");
  return {
    emailSubject: typeof src["emailSubject"] === "string" && src["emailSubject"].trim() ? src["emailSubject"].trim().slice(0, 200) : DEFAULT_CA_SETTINGS.emailSubject,
    emailBodyTemplate: typeof src["emailBodyTemplate"] === "string" && src["emailBodyTemplate"].trim() ? src["emailBodyTemplate"].trim().slice(0, 4e3) : DEFAULT_CA_SETTINGS.emailBodyTemplate,
    fbGroupUrl: fbSafe.slice(0, 400),
    formTitle: typeof src["formTitle"] === "string" && src["formTitle"].trim() ? src["formTitle"].trim().slice(0, 120) : DEFAULT_CA_SETTINGS.formTitle,
    formSubtitle: typeof src["formSubtitle"] === "string" && src["formSubtitle"].trim() ? src["formSubtitle"].trim().slice(0, 500) : DEFAULT_CA_SETTINGS.formSubtitle,
    submitButtonText: typeof src["submitButtonText"] === "string" && src["submitButtonText"].trim() ? src["submitButtonText"].trim().slice(0, 80) : DEFAULT_CA_SETTINGS.submitButtonText,
    photoWarningText: typeof src["photoWarningText"] === "string" && src["photoWarningText"].trim() ? src["photoWarningText"].trim().slice(0, 600) : DEFAULT_CA_SETTINGS.photoWarningText,
    photoConfirmText: typeof src["photoConfirmText"] === "string" && src["photoConfirmText"].trim() ? src["photoConfirmText"].trim().slice(0, 300) : DEFAULT_CA_SETTINGS.photoConfirmText,
    acknowledgementText: typeof src["acknowledgementText"] === "string" && src["acknowledgementText"].trim() ? src["acknowledgementText"].trim().slice(0, 600) : DEFAULT_CA_SETTINGS.acknowledgementText,
    formFieldsConfig: {
      timestampInfo: mergeField("timestampInfo", { forceEnabled: true }),
      email: mergeField("email", { forceRequired: true, forceEnabled: true }),
      fullName: mergeField("fullName", { forceRequired: true, forceEnabled: true }),
      institutionName: mergeField("institutionName", { forceRequired: true, forceEnabled: true }),
      branch: mergeField("branch"),
      educationalLevel: educationalLevelCfg,
      className: educationalLevelCfg,
      rollNo: mergeField("rollNo"),
      phone: mergeField("phone"),
      whatsappNumber: mergeField("whatsappNumber"),
      facebookUrl: mergeField("facebookUrl"),
      instagramUrl: mergeField("instagramUrl"),
      socialFollowers: mergeField("socialFollowers"),
      previousExperience: mergeField("previousExperience"),
      caAchievement: mergeField("caAchievement"),
      estimatedParticipants: mergeField("estimatedParticipants"),
      institutionalClubs: mergeField("institutionalClubs"),
      extraCurricularActivities: mergeField("extraCurricularActivities"),
      photo: mergeField("photo", { forceRequired: true, forceEnabled: true }),
      obacMemberRef: mergeField("obacMemberRef"),
      acknowledgement: mergeField("acknowledgement", { forceRequired: true, forceEnabled: true })
    },
    customQuestions
  };
}
async function getCaSettings() {
  const [row] = await db.select({ data: siteSections.data }).from(siteSections).where(eq5(siteSections.key, CA_SETTINGS_KEY)).limit(1);
  return mergeCaSettings(row?.data);
}
async function saveCaSettings(input, actorEmail, actorUid) {
  const existing = await getCaSettings();
  const patch = input && typeof input === "object" ? input : {};
  const mergedInput = {
    ...existing,
    ...patch,
    formFieldsConfig: {
      ...existing.formFieldsConfig,
      ...patch["formFieldsConfig"] && typeof patch["formFieldsConfig"] === "object" ? patch["formFieldsConfig"] : {}
    }
  };
  const merged = mergeCaSettings(mergedInput);
  await db.insert(siteSections).values({
    key: CA_SETTINGS_KEY,
    data: merged,
    updatedBy: actorEmail,
    updatedAt: /* @__PURE__ */ new Date()
  }).onConflictDoUpdate({
    target: siteSections.key,
    set: {
      data: merged,
      updatedBy: actorEmail,
      updatedAt: /* @__PURE__ */ new Date()
    }
  });
  await logAuditEvent(
    actorEmail,
    actorUid,
    "update_ca_settings",
    CA_SETTINGS_KEY,
    "Updated CA email template, Facebook group URL, or form field config"
  );
  return merged;
}
var caSummarySelection = {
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
  updatedAt: caRegistrations.updatedAt
};
function cleanPhoneField(raw, fieldLabel, required) {
  const val = String(raw || "").trim().replace(/\s+/g, " ").slice(0, 40);
  if (!val) {
    if (required) throw new Error(`${fieldLabel} is required.`);
    return "";
  }
  const digits = val.replace(/\D/g, "");
  if (digits.length < 6 || !/^[+\d()\s-]{6,40}$/.test(val)) {
    throw new Error(`Please enter a valid ${fieldLabel}.`);
  }
  return val;
}
function cleanShortText(raw, maxLen) {
  return String(raw || "").trim().replace(/\s+/g, " ").slice(0, maxLen);
}
function cleanLongText(raw, maxLen = 4e3) {
  return String(raw || "").trim().slice(0, maxLen);
}
async function getMyCaRegistration(ownerUid, ownerEmail) {
  await ensureCaTableReady();
  const cleanEmail = ownerEmail.trim().toLowerCase();
  const [row] = await db.select(caSummarySelection).from(caRegistrations).where(or3(eq5(caRegistrations.ownerUid, ownerUid), eq5(caRegistrations.ownerEmail, cleanEmail))).limit(1);
  return row ? formatCa(row) : null;
}
async function getMyCaPhoto(ownerUid, ownerEmail) {
  await ensureCaTableReady();
  const cleanEmail = ownerEmail.trim().toLowerCase();
  const [row] = await db.select({
    photoData: caRegistrations.photoData,
    photoMime: caRegistrations.photoMime
  }).from(caRegistrations).where(or3(eq5(caRegistrations.ownerUid, ownerUid), eq5(caRegistrations.ownerEmail, cleanEmail))).limit(1);
  if (!row || !row.photoData || row.photoData.length === 0) return null;
  return {
    data: row.photoData,
    mime: row.photoMime || "image/jpeg"
  };
}
async function getCaPhotoByIdAdmin(caId) {
  await ensureCaTableReady();
  const [row] = await db.select({
    photoData: caRegistrations.photoData,
    photoMime: caRegistrations.photoMime
  }).from(caRegistrations).where(eq5(caRegistrations.id, caId)).limit(1);
  if (!row || !row.photoData || row.photoData.length === 0) return null;
  return {
    data: row.photoData,
    mime: row.photoMime || "image/jpeg"
  };
}
async function registerCampusAmbassador(ownerUid, ownerEmail, input) {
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
  const isFieldRequired = (key) => fcfg[key].enabled !== false && Boolean(fcfg[key].required);
  if (!cleanUid || !cleanEmail) {
    throw new Error("Verified Google account identity is required.");
  }
  if (!fullName || fullName.length < 2) {
    throw new Error(`${fcfg.fullName.label || "Name"} is required.`);
  }
  if (!institutionName || institutionName.length < 2) {
    throw new Error(`${fcfg.institutionName.label || "Your Institution"} is required.`);
  }
  if (isFieldRequired("branch") && !branch) {
    throw new Error(`${fcfg.branch.label || "Branch"} is required.`);
  }
  if (isFieldRequired("educationalLevel") && !educationalLevel) {
    throw new Error(`${fcfg.educationalLevel.label || "Educational Level"} is required.`);
  }
  if (isFieldRequired("rollNo") && !rollNo) {
    throw new Error(`${fcfg.rollNo.label || "Roll No"} is required.`);
  }
  const phone = cleanPhoneField(
    input.phone,
    fcfg.phone.label || "Phone Number",
    isFieldRequired("phone")
  );
  const whatsappNumber = cleanPhoneField(
    input.whatsappNumber,
    fcfg.whatsappNumber.label || "Whatsapp Number",
    isFieldRequired("whatsappNumber")
  );
  const facebookUrl = isFieldRequired("facebookUrl") ? validateSafeHttpsUrl(input.facebookUrl, fcfg.facebookUrl.label || "Facebook Profile URL") : validateOptionalHttpsUrl(input.facebookUrl, fcfg.facebookUrl.label || "Facebook Profile URL");
  const instagramUrl = validateInstagramUrlOrHandle(input.instagramUrl);
  if (isFieldRequired("instagramUrl") && !instagramUrl) {
    throw new Error(`${fcfg.instagramUrl.label || "Instagram Profile URL"} is required.`);
  }
  const socialFollowers = cleanShortText(input.socialFollowers, 160);
  if (isFieldRequired("socialFollowers") && !socialFollowers) {
    throw new Error(`${fcfg.socialFollowers.label || "Social Followers"} is required.`);
  }
  const previousExperience = cleanLongText(input.previousExperience, 2500);
  if (isFieldRequired("previousExperience") && !previousExperience) {
    throw new Error(`${fcfg.previousExperience.label || "Previous CA experience"} is required.`);
  }
  const caAchievement = cleanLongText(input.caAchievement, 2500);
  if (isFieldRequired("caAchievement") && !caAchievement) {
    throw new Error(`${fcfg.caAchievement.label || "CA achievement"} is required.`);
  }
  const estimatedParticipants = cleanShortText(input.estimatedParticipants, 80);
  if (isFieldRequired("estimatedParticipants") && !estimatedParticipants) {
    throw new Error(`${fcfg.estimatedParticipants.label || "Estimated participants"} is required.`);
  }
  const institutionalClubs = cleanLongText(input.institutionalClubs, 1500);
  if (isFieldRequired("institutionalClubs") && !institutionalClubs) {
    throw new Error(`${fcfg.institutionalClubs.label || "Institutional clubs"} is required.`);
  }
  const extraCurricularActivities = cleanLongText(input.extraCurricularActivities, 2500);
  if (isFieldRequired("extraCurricularActivities") && !extraCurricularActivities) {
    throw new Error(`${fcfg.extraCurricularActivities.label || "Extra-curricular activities"} is required.`);
  }
  const obacMemberRef = cleanShortText(input.obacMemberRef, 120);
  if (isFieldRequired("obacMemberRef") && !obacMemberRef) {
    throw new Error(`${fcfg.obacMemberRef.label || "OBAC Member Reference"} is required.`);
  }
  if (input.acknowledged !== true) {
    throw new Error("You must confirm the Acknowledgement checkbox before submitting.");
  }
  const acknowledgedAt = /* @__PURE__ */ new Date();
  const rawCustomAnswers = input.customAnswers && typeof input.customAnswers === "object" && !Array.isArray(input.customAnswers) ? input.customAnswers : {};
  const customAnswers = {};
  for (const q of settings.customQuestions) {
    if (!q.enabled) continue;
    const rawVal = rawCustomAnswers[q.id];
    const ans = typeof rawVal === "string" ? rawVal.trim().slice(0, 5e4) : "";
    if (q.required && !ans) {
      throw new Error(`${q.label} is required.`);
    }
    if (ans) {
      customAnswers[q.id] = { label: q.label, answer: ans };
    }
  }
  const institutionNorm = normalizeInstitutionName(institutionName);
  if (!institutionNorm) {
    throw new Error("Please enter a valid institution name.");
  }
  const institutionCode = deriveInstitutionCode(institutionName);
  const hasDrivePhoto = Boolean(input.photoUrl || input.photoFileId || input.photoDirectUrl);
  let photoData = null;
  let photoMime = "";
  let photoFileId = "";
  let photoUrl = "";
  let photoDirectUrl = "";
  let photoFileName = "";
  let photoFileSize = 0;
  if (hasDrivePhoto) {
    const normalized = normalizeDriveUploadResult({
      fileId: input.photoFileId,
      fileUrl: input.photoUrl,
      directViewUrl: input.photoDirectUrl
    });
    photoFileId = normalized.fileId;
    photoUrl = normalized.fileUrl;
    photoDirectUrl = normalized.directViewUrl;
    photoMime = sanitizeMimeType(input.photoMime, "image/jpeg");
    photoFileSize = sanitizeFileSize(input.photoFileSize);
    photoFileName = input.photoFileName ? sanitizeStoredFileName(input.photoFileName, "CA Photo") : buildStandardizedFileName({
      name: fullName,
      institution: institutionName,
      label: "CA",
      mimeType: photoMime
    });
  } else if (input.photoBase64 && input.photoBase64.trim()) {
    const photo = parseValidatedPhoto(input.photoBase64, input.photoMime);
    photoData = photo.buffer;
    photoMime = photo.mime;
    photoFileSize = photo.buffer.length;
    photoFileName = generateUuidStorageName(photo.mime, "jpg");
  } else {
    throw new Error("Your picture is required.");
  }
  try {
    return await db.transaction(async (tx) => {
      const [existingUser] = await tx.select(caSummarySelection).from(caRegistrations).where(or3(eq5(caRegistrations.ownerUid, cleanUid), eq5(caRegistrations.ownerEmail, cleanEmail))).limit(1);
      if (existingUser) {
        throw new CaConflictError(
          "ALREADY_REGISTERED",
          "You have already submitted a Campus Ambassador application with this Google account.",
          formatCa(existingUser)
        );
      }
      const [created] = await tx.insert(caRegistrations).values({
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
        status: "submitted"
      }).returning(caSummarySelection);
      return formatCa(created);
    });
  } catch (err) {
    if (err instanceof CaConflictError) throw err;
    const pgErr = extractPgError(err);
    if (pgErr.code === "23505") {
      const existing = await getMyCaRegistration(cleanUid, cleanEmail);
      if (existing) {
        throw new CaConflictError(
          "ALREADY_REGISTERED",
          "You have already submitted a Campus Ambassador application with this Google account.",
          existing
        );
      }
    }
    throw err;
  }
}
async function updateMyCaRegistration(ownerUid, ownerEmail, rawBody) {
  await ensureCaTableReady();
  const cleanUid = ownerUid.trim();
  const cleanEmail = ownerEmail.trim().toLowerCase();
  const forbiddenKeys = [
    "ca_code",
    "caCode",
    "status",
    "owner_email",
    "ownerEmail",
    "owner_uid",
    "ownerUid",
    "institution_name",
    "institutionName",
    "institution_code",
    "institutionCode",
    "selected_by",
    "selectedBy",
    "selected_at",
    "selectedAt",
    "email_sent_at",
    "emailSentAt",
    "ca_selection_email_sent_at",
    "caSelectionEmailSentAt",
    "acknowledged_at",
    "acknowledgedAt",
    "referral_count",
    "referralCount",
    "total_points",
    "totalPoints",
    "rejection_reason",
    "rejectionReason"
  ];
  for (const k of forbiddenKeys) {
    if (Object.prototype.hasOwnProperty.call(rawBody, k) && rawBody[k] !== void 0) {
      throw new Error(`Editing "${k}" is not permitted.`);
    }
  }
  const [existing] = await db.select().from(caRegistrations).where(or3(eq5(caRegistrations.ownerUid, cleanUid), eq5(caRegistrations.ownerEmail, cleanEmail))).limit(1);
  if (!existing) {
    throw new Error("No Campus Ambassador application found for your account.");
  }
  const wasRejected = existing.status === "rejected";
  const fullName = typeof rawBody["fullName"] === "string" ? cleanShortText(rawBody["fullName"], 120) : existing.fullName;
  const branch = typeof rawBody["branch"] === "string" ? cleanShortText(rawBody["branch"], 120) : existing.branch;
  const rawLevel = typeof rawBody["educationalLevel"] === "string" ? rawBody["educationalLevel"] : typeof rawBody["className"] === "string" ? rawBody["className"] : void 0;
  const educationalLevel = rawLevel !== void 0 ? cleanShortText(rawLevel, 80) : existing.educationalLevel || existing.className;
  const rollNo = typeof rawBody["rollNo"] === "string" ? cleanShortText(rawBody["rollNo"], 40) : existing.rollNo;
  const settings = await getCaSettings();
  const fcfg = settings.formFieldsConfig;
  const reqPhone = fcfg.phone.enabled !== false && Boolean(fcfg.phone.required);
  const reqWa = fcfg.whatsappNumber.enabled !== false && Boolean(fcfg.whatsappNumber.required);
  const reqEdu = fcfg.educationalLevel.enabled !== false && Boolean(fcfg.educationalLevel.required);
  const phone = typeof rawBody["phone"] === "string" ? cleanPhoneField(rawBody["phone"], fcfg.phone.label || "Phone Number", reqPhone) : existing.phone;
  const whatsappNumber = typeof rawBody["whatsappNumber"] === "string" ? cleanPhoneField(rawBody["whatsappNumber"], fcfg.whatsappNumber.label || "Whatsapp Number", reqWa) : existing.whatsappNumber;
  const facebookUrl = typeof rawBody["facebookUrl"] === "string" ? fcfg.facebookUrl.enabled !== false && Boolean(fcfg.facebookUrl.required) ? validateSafeHttpsUrl(rawBody["facebookUrl"], fcfg.facebookUrl.label || "Facebook Profile URL") : validateOptionalHttpsUrl(rawBody["facebookUrl"], fcfg.facebookUrl.label || "Facebook Profile URL") : existing.facebookUrl;
  const instagramUrl = typeof rawBody["instagramUrl"] === "string" ? validateInstagramUrlOrHandle(rawBody["instagramUrl"]) : existing.instagramUrl;
  const socialFollowers = typeof rawBody["socialFollowers"] === "string" ? cleanShortText(rawBody["socialFollowers"], 160) : existing.socialFollowers;
  const previousExperience = typeof rawBody["previousExperience"] === "string" ? cleanLongText(rawBody["previousExperience"], 2500) : existing.previousExperience;
  const caAchievement = typeof rawBody["caAchievement"] === "string" ? cleanLongText(rawBody["caAchievement"], 2500) : existing.caAchievement;
  const estimatedParticipants = typeof rawBody["estimatedParticipants"] === "string" ? cleanShortText(rawBody["estimatedParticipants"], 80) : existing.estimatedParticipants;
  const institutionalClubs = typeof rawBody["institutionalClubs"] === "string" ? cleanLongText(rawBody["institutionalClubs"], 1500) : existing.institutionalClubs;
  const extraCurricularActivities = typeof rawBody["extraCurricularActivities"] === "string" ? cleanLongText(rawBody["extraCurricularActivities"], 2500) : existing.extraCurricularActivities;
  if (!fullName || fullName.length < 2) {
    throw new Error(`${fcfg.fullName.label || "Name"} is required.`);
  }
  if (reqEdu && !educationalLevel) {
    throw new Error(`${fcfg.educationalLevel.label || "Educational Level"} is required.`);
  }
  let nextPhotoData = existing.photoData;
  let nextPhotoMime = existing.photoMime;
  let nextPhotoFileId = existing.photoFileId || "";
  let nextPhotoUrl = existing.photoUrl || "";
  let nextPhotoDirectUrl = existing.photoDirectUrl || "";
  let nextPhotoFileName = existing.photoFileName || "";
  let nextPhotoFileSize = Number(existing.photoFileSize) || 0;
  const rawPhoto = typeof rawBody["photoBase64"] === "string" ? rawBody["photoBase64"].trim() : "";
  const rawPhotoMime = typeof rawBody["photoMime"] === "string" ? rawBody["photoMime"] : "";
  const rawPhotoUrl = typeof rawBody["photoUrl"] === "string" ? rawBody["photoUrl"].trim() : "";
  const rawPhotoFileId = typeof rawBody["photoFileId"] === "string" ? rawBody["photoFileId"].trim() : "";
  const rawPhotoDirectUrl = typeof rawBody["photoDirectUrl"] === "string" ? rawBody["photoDirectUrl"].trim() : "";
  const rawPhotoFileName = typeof rawBody["photoFileName"] === "string" ? rawBody["photoFileName"].trim() : "";
  const rawPhotoFileSize = rawBody["photoFileSize"];
  if (rawPhotoUrl || rawPhotoFileId || rawPhotoDirectUrl) {
    const normalized = normalizeDriveUploadResult({
      fileId: rawPhotoFileId,
      fileUrl: rawPhotoUrl,
      directViewUrl: rawPhotoDirectUrl
    });
    nextPhotoData = null;
    nextPhotoFileId = normalized.fileId;
    nextPhotoUrl = normalized.fileUrl;
    nextPhotoDirectUrl = normalized.directViewUrl;
    nextPhotoMime = sanitizeMimeType(rawPhotoMime, "image/jpeg");
    nextPhotoFileSize = sanitizeFileSize(rawPhotoFileSize);
    nextPhotoFileName = rawPhotoFileName ? sanitizeStoredFileName(rawPhotoFileName, "CA Photo") : buildStandardizedFileName({
      name: fullName,
      institution: existing.institutionName,
      label: "CA",
      mimeType: nextPhotoMime
    });
  } else if (rawPhoto) {
    const parsed = parseValidatedPhoto(rawPhoto, rawPhotoMime);
    nextPhotoData = parsed.buffer;
    nextPhotoMime = parsed.mime;
    nextPhotoFileId = "";
    nextPhotoUrl = "";
    nextPhotoDirectUrl = "";
    nextPhotoFileSize = parsed.buffer.length;
    nextPhotoFileName = generateUuidStorageName(parsed.mime, "jpg");
  } else if (!nextPhotoUrl && !nextPhotoDirectUrl && (!nextPhotoData || nextPhotoData.length === 0)) {
    throw new Error("Applicant picture is required.");
  }
  let nextCustomAnswers = normalizeStoredCustomAnswers(existing.customAnswers);
  if (rawBody["customAnswers"] && typeof rawBody["customAnswers"] === "object" && !Array.isArray(rawBody["customAnswers"])) {
    const incoming = rawBody["customAnswers"];
    const merged = { ...nextCustomAnswers };
    for (const q of settings.customQuestions) {
      if (!q.enabled) continue;
      if (Object.prototype.hasOwnProperty.call(incoming, q.id)) {
        const rawVal = incoming[q.id];
        const ans = typeof rawVal === "string" ? rawVal.trim().slice(0, 5e4) : "";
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
  const [updated] = await db.update(caRegistrations).set({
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
    ...wasRejected ? { status: "submitted", rejectionReason: "" } : {},
    updatedAt: /* @__PURE__ */ new Date()
  }).where(eq5(caRegistrations.id, existing.id)).returning(caSummarySelection);
  return formatCa(updated);
}
async function listCaRegistrationsAdmin() {
  await ensureCaTableReady();
  const [rows, statsMap] = await Promise.all([
    db.select(caSummarySelection).from(caRegistrations).orderBy(desc5(caRegistrations.createdAt)).limit(1e3),
    getCaReferralStatsMapAdmin()
  ]);
  return rows.map((row) => formatCaForAdmin(row, statsMap.get(row.id)));
}
async function updateCaFieldsAdmin(caId, patch, actorEmail, actorUid) {
  await ensureCaTableReady();
  const [existing] = await db.select().from(caRegistrations).where(eq5(caRegistrations.id, caId)).limit(1);
  if (!existing) {
    throw new Error("Campus Ambassador application not found.");
  }
  const fullName = typeof patch.fullName === "string" && patch.fullName.trim() ? cleanShortText(patch.fullName, 120) : existing.fullName;
  const institutionName = typeof patch.institutionName === "string" && patch.institutionName.trim() ? cleanShortText(patch.institutionName, 160) : existing.institutionName;
  const institutionNorm = normalizeInstitutionName(institutionName) || existing.institutionNorm;
  const institutionCode = existing.caCode ? existing.institutionCode : deriveInstitutionCode(institutionName);
  const branch = typeof patch.branch === "string" ? cleanShortText(patch.branch, 120) : existing.branch;
  const levelInput = typeof patch.educationalLevel === "string" ? patch.educationalLevel : typeof patch.className === "string" ? patch.className : void 0;
  const educationalLevel = levelInput !== void 0 ? cleanShortText(levelInput, 80) : existing.educationalLevel || existing.className;
  const rollNo = typeof patch.rollNo === "string" ? cleanShortText(patch.rollNo, 40) : existing.rollNo;
  const phone = typeof patch.phone === "string" ? cleanPhoneField(patch.phone, "Phone Number", false) : existing.phone;
  const whatsappNumber = typeof patch.whatsappNumber === "string" ? cleanPhoneField(patch.whatsappNumber, "Whatsapp Number", false) : existing.whatsappNumber;
  const facebookUrl = typeof patch.facebookUrl === "string" ? validateOptionalHttpsUrl(patch.facebookUrl, "Facebook Profile URL") : existing.facebookUrl;
  const instagramUrl = typeof patch.instagramUrl === "string" ? validateInstagramUrlOrHandle(patch.instagramUrl) : existing.instagramUrl;
  const socialFollowers = typeof patch.socialFollowers === "string" ? cleanShortText(patch.socialFollowers, 160) : existing.socialFollowers;
  const previousExperience = typeof patch.previousExperience === "string" ? cleanLongText(patch.previousExperience, 2500) : existing.previousExperience;
  const caAchievement = typeof patch.caAchievement === "string" ? cleanLongText(patch.caAchievement, 2500) : existing.caAchievement;
  const estimatedParticipants = typeof patch.estimatedParticipants === "string" ? cleanShortText(patch.estimatedParticipants, 80) : existing.estimatedParticipants;
  const institutionalClubs = typeof patch.institutionalClubs === "string" ? cleanLongText(patch.institutionalClubs, 1500) : existing.institutionalClubs;
  const extraCurricularActivities = typeof patch.extraCurricularActivities === "string" ? cleanLongText(patch.extraCurricularActivities, 2500) : existing.extraCurricularActivities;
  const obacMemberRef = typeof patch.obacMemberRef === "string" ? cleanShortText(patch.obacMemberRef, 120) : existing.obacMemberRef;
  const [updated] = await db.update(caRegistrations).set({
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
    updatedAt: /* @__PURE__ */ new Date()
  }).where(eq5(caRegistrations.id, caId)).returning(caSummarySelection);
  await logAuditEvent(
    actorEmail,
    actorUid,
    "edit_ca_application",
    updated.caCode || updated.ownerEmail,
    `Edited CA fields for ${updated.fullName} (${updated.institutionName})`
  );
  return formatCaForAdmin(updated);
}
var CA_BACKUP_HEADERS = [
  "Timestamp",
  "Email address",
  "Name",
  "Your Institution",
  "Branch (If any)",
  "Educational Level",
  "Phone Number",
  "Whatsapp Number",
  "Facebook Profile URL",
  "Instagram Profile URL",
  "Social Followers",
  "Previous CA Experience",
  "CA Achievement",
  "Estimated Participants",
  "Institutional Clubs",
  "Extra-Curricular Activities",
  "Picture File Name",
  "Picture Drive Link",
  "OBAC Member Reference",
  "Acknowledgement",
  "Acknowledged At",
  "Status",
  "CA Code",
  "Selection Email Sent At",
  "Referrals Count",
  "Referral Points"
];
function caDtoToBackupRow(ca) {
  const emailSent = ca.caSelectionEmailSentAt || ca.emailSentAt || "";
  return [
    ca.createdAt,
    ca.ownerEmail,
    ca.fullName,
    ca.institutionName,
    ca.branch || "",
    ca.educationalLevel || ca.className || "",
    ca.phone || "",
    ca.whatsappNumber || "",
    ca.facebookUrl || "",
    ca.instagramUrl || "",
    ca.socialFollowers || "",
    ca.previousExperience || "",
    ca.caAchievement || "",
    ca.estimatedParticipants || "",
    ca.institutionalClubs || "",
    ca.extraCurricularActivities || "",
    ca.photoFileName || "",
    ca.photoUrl || ca.photoDirectUrl || "",
    ca.obacMemberRef || "",
    ca.acknowledged ? "Acknowledged" : "No",
    ca.acknowledgedAt || "",
    ca.status,
    ca.caCode || "",
    emailSent,
    String(ca.referralCount ?? 0),
    String(ca.totalPoints ?? 0)
  ];
}
async function buildCaExportSnapshotAdmin() {
  const list = await listCaRegistrationsAdmin();
  return {
    headers: CA_BACKUP_HEADERS,
    rows: list.map(caDtoToBackupRow),
    total: list.length
  };
}
var inFlightCaEmailIds = /* @__PURE__ */ new Set();
async function selectCaRegistrationAdmin(caId, actorEmail, actorUid) {
  await ensureCaTableReady();
  const selected = await db.transaction(async (tx) => {
    const [existing] = await tx.select(caSummarySelection).from(caRegistrations).where(eq5(caRegistrations.id, caId)).limit(1);
    if (!existing) {
      throw new Error("Campus Ambassador application not found.");
    }
    const now = /* @__PURE__ */ new Date();
    const instCode = existing.institutionCode || deriveInstitutionCode(existing.institutionName);
    if (existing.caCode) {
      const [row] = await tx.update(caRegistrations).set({
        status: "selected",
        rejectionReason: "",
        selectedBy: existing.selectedBy || actorEmail,
        selectedAt: existing.selectedAt || now,
        updatedAt: now
      }).where(eq5(caRegistrations.id, caId)).returning(caSummarySelection);
      return row;
    }
    for (let attempt = 0; attempt < MAX_CODE_RETRY_ATTEMPTS; attempt++) {
      const candidateCode = generateCaCode(instCode);
      try {
        const [row] = await tx.transaction(
          async (sp) => sp.update(caRegistrations).set({
            caCode: candidateCode,
            institutionCode: instCode,
            status: "selected",
            rejectionReason: "",
            selectedBy: actorEmail,
            selectedAt: now,
            updatedAt: now
          }).where(and4(eq5(caRegistrations.id, caId), isNull2(caRegistrations.caCode))).returning(caSummarySelection)
        );
        if (row) return row;
        const [reread] = await tx.select(caSummarySelection).from(caRegistrations).where(eq5(caRegistrations.id, caId)).limit(1);
        if (!reread) {
          throw new Error("Campus Ambassador application not found.");
        }
        return reread;
      } catch (err) {
        const pgErr = extractPgError(err);
        if (pgErr.code === "23505") {
          continue;
        }
        throw err;
      }
    }
    throw new CaConflictError(
      "CA_CODE_COLLISION",
      "Could not allocate a unique Campus Ambassador code right now. Please try again."
    );
  });
  if (selected.caSelectionEmailSentAt || selected.emailSentAt) {
    await logAuditEvent(
      actorEmail,
      actorUid,
      "select_ca",
      selected.caCode || selected.ownerEmail,
      `Confirmed ${selected.fullName} (${selected.institutionName}); selection email already sent earlier`
    );
    return {
      ca: formatCaForAdmin(selected),
      emailSent: false,
      alreadySent: true
    };
  }
  if (inFlightCaEmailIds.has(selected.id)) {
    return {
      ca: formatCaForAdmin(selected),
      emailSent: false,
      alreadySent: true
    };
  }
  inFlightCaEmailIds.add(selected.id);
  let mailResult;
  try {
    const settings = await getCaSettings();
    mailResult = await sendCaSelectionEmail({
      toEmail: selected.ownerEmail,
      recipientName: selected.fullName,
      institutionName: selected.institutionName,
      caCode: selected.caCode || "",
      fbGroupUrl: settings.fbGroupUrl,
      subjectTemplate: settings.emailSubject,
      bodyTemplate: settings.emailBodyTemplate
    });
  } finally {
    inFlightCaEmailIds.delete(selected.id);
  }
  let finalRow = selected;
  if (mailResult.sent) {
    const sentAt = /* @__PURE__ */ new Date();
    const [stamped] = await db.update(caRegistrations).set({
      emailSentAt: sentAt,
      caSelectionEmailSentAt: sentAt,
      updatedAt: sentAt
    }).where(eq5(caRegistrations.id, selected.id)).returning(caSummarySelection);
    if (stamped) finalRow = stamped;
  }
  await logAuditEvent(
    actorEmail,
    actorUid,
    "select_ca",
    finalRow.caCode || finalRow.ownerEmail,
    `Selected ${finalRow.fullName} (${finalRow.institutionName}); email ${mailResult.sent ? "sent" : mailResult.skipped ? "skipped (" + (mailResult.error || "unconfigured") + ")" : "pending (" + (mailResult.error || "error") + ")"}`
  );
  return {
    ca: formatCaForAdmin(finalRow),
    emailSent: mailResult.sent,
    emailSkipped: mailResult.skipped,
    emailError: mailResult.error
  };
}
async function resendCaSelectionEmailAdmin(caId, actorEmail, actorUid) {
  await ensureCaTableReady();
  const [existing] = await db.select(caSummarySelection).from(caRegistrations).where(eq5(caRegistrations.id, caId)).limit(1);
  if (!existing) {
    throw new Error("Campus Ambassador application not found.");
  }
  if (existing.status !== "selected" || !existing.caCode) {
    throw new Error("Applicant must be selected with a permanent CA code before sending a selection email.");
  }
  const settings = await getCaSettings();
  const mailResult = await sendCaSelectionEmail({
    toEmail: existing.ownerEmail,
    recipientName: existing.fullName,
    institutionName: existing.institutionName,
    caCode: existing.caCode,
    fbGroupUrl: settings.fbGroupUrl,
    subjectTemplate: settings.emailSubject,
    bodyTemplate: settings.emailBodyTemplate
  });
  let finalRow = existing;
  if (mailResult.sent) {
    const sentAt = /* @__PURE__ */ new Date();
    const [stamped] = await db.update(caRegistrations).set({
      emailSentAt: sentAt,
      caSelectionEmailSentAt: sentAt,
      updatedAt: sentAt
    }).where(eq5(caRegistrations.id, existing.id)).returning(caSummarySelection);
    if (stamped) finalRow = stamped;
  }
  await logAuditEvent(
    actorEmail,
    actorUid,
    "resend_ca_email",
    finalRow.caCode || finalRow.ownerEmail,
    `Manual resend CA email to ${finalRow.fullName}: ${mailResult.sent ? "sent" : mailResult.error || "failed"}`
  );
  return {
    ca: formatCaForAdmin(finalRow),
    emailSent: mailResult.sent,
    emailSkipped: mailResult.skipped,
    emailError: mailResult.error
  };
}
async function rejectCaRegistrationAdmin(caId, actorEmail, actorUid, reason) {
  await ensureCaTableReady();
  const [existing] = await db.select(caSummarySelection).from(caRegistrations).where(eq5(caRegistrations.id, caId)).limit(1);
  if (!existing) {
    throw new Error("Campus Ambassador application not found.");
  }
  const cleanReason = typeof reason === "string" ? reason.trim().slice(0, 600) : "";
  const [updated] = await db.update(caRegistrations).set({
    status: "rejected",
    rejectionReason: cleanReason,
    updatedAt: /* @__PURE__ */ new Date()
  }).where(eq5(caRegistrations.id, caId)).returning(caSummarySelection);
  await logAuditEvent(
    actorEmail,
    actorUid,
    "reject_ca",
    updated.caCode || updated.ownerEmail,
    `Rejected CA application for ${updated.fullName} (${updated.institutionName})${cleanReason ? ` \u2014 Reason: ${cleanReason}` : ""}`
  );
  return formatCaForAdmin(updated);
}

// src/lib/xlsx-export.ts
import zlib from "node:zlib";
function escapeXml(raw) {
  return String(raw || "").replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}
function columnLetters(zeroBasedIndex) {
  let n = zeroBasedIndex + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out || "A";
}
function safeCellText(raw) {
  const s = String(raw ?? "");
  if (!s) return "";
  if (/^[\s\u00A0]*[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}
var CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
    }
    tbl[i] = c >>> 0;
  }
  return tbl;
})();
function crc32(buf) {
  let crc = 4294967295;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 255] ^ crc >>> 8;
  }
  return (crc ^ 4294967295) >>> 0;
}
function buildZipArchive(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const uncompressed = entry.data;
    const compressed = zlib.deflateRawSync(uncompressed, { level: 6 });
    const crc = crc32(uncompressed);
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(67324752, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(2048, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(21537, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    localParts.push(localHeader, nameBuf, compressed);
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(33639248, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(2048, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(21537, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }
  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(101010256, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralDir, eocd]);
}
function buildReadOnlyXlsxBuffer(options) {
  const safeSheetName = String(options.sheetName || "CA Backup").replace(/[:\\/?*\[\]]/g, " ").trim().slice(0, 31) || "CA Backup";
  const colCount = Math.max(1, options.headers.length);
  const lastCol = columnLetters(colCount - 1);
  const lastRow = Math.max(1, options.rows.length + 1);
  const widths = options.headers.map((h, colIdx) => {
    let maxLen = String(h || "").length;
    for (let r = 0; r < Math.min(options.rows.length, 200); r++) {
      const val = String(options.rows[r]?.[colIdx] || "");
      const firstLineLen = val.split(/\r?\n/)[0]?.length || 0;
      if (firstLineLen > maxLen) maxLen = firstLineLen;
    }
    return Math.max(14, Math.min(46, maxLen + 4));
  });
  const colsXml = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("");
  const buildRowXml = (rowIdx1Based, cells, styleIdx) => {
    const cellXml = cells.map((val, colIdx) => {
      const ref = `${columnLetters(colIdx)}${rowIdx1Based}`;
      const text2 = rowIdx1Based === 1 ? String(val ?? "") : safeCellText(val);
      return `<c r="${ref}" t="inlineStr" s="${styleIdx}"><is><t xml:space="preserve">${escapeXml(text2)}</t></is></c>`;
    }).join("");
    return `<row r="${rowIdx1Based}"${rowIdx1Based === 1 ? ' ht="24" customHeight="1"' : ""}>${cellXml}</row>`;
  };
  const sheetRowsXml = [
    buildRowXml(1, options.headers, 1),
    ...options.rows.map((row, idx) => buildRowXml(idx + 2, row, 2))
  ].join("");
  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;
  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;
  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <fileSharing readOnlyRecommended="1"/>
  <sheets>
    <sheet name="${escapeXml(safeSheetName)}" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`;
  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;
  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><color rgb="FF1F1117"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF8C1339"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFD8C8CE"/></left>
      <right style="thin"><color rgb="FFD8C8CE"/></right>
      <top style="thin"><color rgb="FFD8C8CE"/></top>
      <bottom style="thin"><color rgb="FFD8C8CE"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="3">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
  </cellXfs>
</styleSheet>`;
  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <dimension ref="A1:${lastCol}${lastRow}"/>
  <sheetViews>
    <sheetView tabSelected="1" workbookViewId="0">
      <pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>
    </sheetView>
  </sheetViews>
  <sheetFormatPr defaultRowHeight="18"/>
  <cols>${colsXml}</cols>
  <sheetData>${sheetRowsXml}</sheetData>
  <sheetProtection sheet="1" objects="1" scenarios="1" sort="0" autoFilter="0"/>
  <autoFilter ref="A1:${lastCol}${lastRow}"/>
</worksheet>`;
  return buildZipArchive([
    { name: "[Content_Types].xml", data: Buffer.from(contentTypesXml, "utf8") },
    { name: "_rels/.rels", data: Buffer.from(rootRelsXml, "utf8") },
    { name: "xl/workbook.xml", data: Buffer.from(workbookXml, "utf8") },
    { name: "xl/_rels/workbook.xml.rels", data: Buffer.from(workbookRelsXml, "utf8") },
    { name: "xl/styles.xml", data: Buffer.from(stylesXml, "utf8") },
    { name: "xl/worksheets/sheet1.xml", data: Buffer.from(sheetXml, "utf8") }
  ]);
}

// src/lib/sheets-backup.ts
import crypto7 from "node:crypto";
import net from "node:net";
var state = {
  state: "idle",
  lastSyncAt: null,
  lastError: null,
  lastRowCount: 0
};
var activePromise = null;
var debounceTimer = null;
var outdatedBackoffUntil = 0;
var OUTDATED_BACKOFF_MS = 30 * 60 * 1e3;
var OUTDATED_DEPLOYMENT_MSG = "Deployed Google Apps Script Web App is missing the CA Sheets backup handler. Copy the latest docs/gas-upload-webapp.gs into Apps Script, set CA_BACKUP_SHEET_ID in Script Properties, and deploy a New version.";
var SHEETS_SCOPE_MISSING_MSG = "Apps Script lacks Google Sheets permission. In Apps Script Editor, copy latest docs/gas-upload-webapp.gs, select authorizeBackupPermissions and click Run -> Review permissions -> Allow, then Deploy -> Manage deployments -> Edit -> New version.";
function isOutdatedDeploymentError(msg) {
  return /missing upload authorization token/i.test(msg);
}
function isMissingSheetsScopeError(msg) {
  return /auth\/spreadsheets|SpreadsheetApp\.openById/i.test(msg);
}
function isPrivateOrBlockedHost(hostname) {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!lower) return true;
  if (lower === "localhost" || lower === "metadata.google.internal" || lower.endsWith(".local") || lower.endsWith(".internal")) {
    return true;
  }
  const ipVer = net.isIP(lower);
  if (ipVer === 4) {
    const parts = lower.split(".").map((p) => Number(p));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  } else if (ipVer === 6) {
    if (lower === "::1" || lower === "::" || lower.startsWith("fe80") || lower.startsWith("fc") || lower.startsWith("fd")) {
      return true;
    }
  }
  return false;
}
function sanitizeSheetBackupCell(val) {
  const s = String(val ?? "");
  if (!s) return "";
  if (/^[\s\u00A0]*[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}
function getSheetsWebhookConfig() {
  const dedicatedUrl = (process.env["GAS_SHEETS_WEBHOOK_URL"] || "").trim();
  const fallbackUploadUrl = (process.env["GAS_UPLOAD_URL"] || "").trim();
  const rawUrl = dedicatedUrl || fallbackUploadUrl;
  const secret = (process.env["GAS_SHEETS_SECRET"] || process.env["GAS_UPLOAD_SECRET"] || "").trim();
  if (!rawUrl || !secret) {
    return { enabled: false, url: "", secret: "" };
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || isPrivateOrBlockedHost(parsed.hostname)) {
      return { enabled: false, url: "", secret: "" };
    }
    return { enabled: true, url: parsed.toString(), secret };
  } catch {
    return { enabled: false, url: "", secret: "" };
  }
}
function createBackupSyncToken(secret) {
  const now = Date.now();
  const claims = {
    v: 1,
    scope: "ca_sheets_backup",
    iat: now,
    exp: now + 5 * 60 * 1e3
  };
  const payloadB64 = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
  const sigB64 = crypto7.createHmac("sha256", secret).update(payloadB64, "utf8").digest("base64url");
  return `${payloadB64}.${sigB64}`;
}
function getSheetsBackupStatus() {
  const cfg = getSheetsWebhookConfig();
  return {
    configured: cfg.enabled,
    state: state.state,
    lastSyncAt: state.lastSyncAt,
    lastError: state.lastError,
    lastRowCount: state.lastRowCount
  };
}
function runOneWayCaSheetsBackupSync(options) {
  const cfg = getSheetsWebhookConfig();
  if (!cfg.enabled) {
    return Promise.resolve(getSheetsBackupStatus());
  }
  if (options?.background && Date.now() < outdatedBackoffUntil) {
    return Promise.resolve(getSheetsBackupStatus());
  }
  if (activePromise) return activePromise;
  state.state = "syncing";
  state.lastError = null;
  activePromise = (async () => {
    try {
      const snapshot = await buildCaExportSnapshotAdmin();
      const syncToken = createBackupSyncToken(cfg.secret);
      const controller = new AbortController();
      const safeHeaders = snapshot.headers.map((h) => sanitizeSheetBackupCell(h));
      const safeRows = snapshot.rows.map(
        (row) => Array.isArray(row) ? row.map((cell) => sanitizeSheetBackupCell(cell)) : []
      );
      const timeout = setTimeout(() => controller.abort(), 2e4);
      try {
        const res = await fetch(cfg.url, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify({
            action: "sync_ca_backup",
            syncToken,
            generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
            headers: safeHeaders,
            rows: safeRows
          }),
          signal: controller.signal
        });
        const text2 = await res.text();
        let body = {};
        try {
          body = JSON.parse(text2);
        } catch {
          throw new Error(`Sheets webhook returned non-JSON (HTTP ${res.status}).`);
        }
        if (!res.ok || body["ok"] !== true) {
          const msg = typeof body["error"] === "string" && body["error"].trim() ? body["error"].trim() : `Sheets backup failed (HTTP ${res.status}).`;
          if (isOutdatedDeploymentError(msg) || isMissingSheetsScopeError(msg)) {
            const friendly = isMissingSheetsScopeError(msg) ? SHEETS_SCOPE_MISSING_MSG : OUTDATED_DEPLOYMENT_MSG;
            const wasBackedOff = Date.now() < outdatedBackoffUntil;
            outdatedBackoffUntil = Date.now() + OUTDATED_BACKOFF_MS;
            state.state = "error";
            state.lastError = friendly;
            if (!wasBackedOff) {
              console.warn("One-way CA Sheets backup skipped:", friendly);
            }
            return getSheetsBackupStatus();
          }
          throw new Error(msg);
        }
      } finally {
        clearTimeout(timeout);
      }
      outdatedBackoffUntil = 0;
      state.state = "ok";
      state.lastSyncAt = (/* @__PURE__ */ new Date()).toISOString();
      state.lastError = null;
      state.lastRowCount = snapshot.total;
    } catch (err) {
      state.state = "error";
      state.lastError = (err instanceof Error ? err.message : "Sheets backup failed.").slice(0, 240);
      console.error("One-way CA Sheets backup sync failed:", state.lastError);
    } finally {
      activePromise = null;
    }
    return getSheetsBackupStatus();
  })();
  return activePromise;
}
function scheduleCaSheetsBackupSync(delayMs = 5e3) {
  const cfg = getSheetsWebhookConfig();
  if (!cfg.enabled) return;
  if (Date.now() < outdatedBackoffUntil) return;
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void runOneWayCaSheetsBackupSync({ background: true });
  }, delayMs);
}

// src/lib/firebase-admin.ts
import { initializeApp, getApps, getApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

// firebase-applet-config.json
var firebase_applet_config_default = {
  projectId: "mythical-toolbox-x4cnq",
  appId: "1:356685123833:web:7256cb9f5e0bbbbfa09228",
  apiKey: "AIzaSyBucqDAYIe2HYRBkzKh6N7inDvQY-AYmq0",
  authDomain: "mythical-toolbox-x4cnq.firebaseapp.com",
  storageBucket: "mythical-toolbox-x4cnq.firebasestorage.app",
  messagingSenderId: "356685123833",
  measurementId: "",
  oAuthClientId: "356685123833-s8993htdq81mmht8stamdqo2ku8b7nmj.apps.googleusercontent.com",
  recaptchaSiteKey: ""
};

// src/lib/firebase-admin.ts
var clientProjectId = (process.env["VITE_FIREBASE_PROJECT_ID"] || firebase_applet_config_default.projectId || "").trim();
var envServerProjectId = (process.env["FIREBASE_PROJECT_ID"] || "").trim();
if (envServerProjectId && clientProjectId && envServerProjectId !== clientProjectId) {
  console.warn(
    `[FirebaseAdmin] FIREBASE_PROJECT_ID ("${envServerProjectId}") does not match the client Firebase project ("${clientProjectId}"). Using "${clientProjectId}" to verify tokens. Update or remove the stale FIREBASE_PROJECT_ID secret.`
  );
}
var projectId = clientProjectId || envServerProjectId;
var adminApp = getApps().length ? getApp() : initializeApp({
  projectId
});
var adminAuth = getAuth(adminApp);

// src/middleware/auth.ts
var isProd = process.env["NODE_ENV"] === "production";
function respondSyncError(res, error) {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("already bound to another identity")) {
    res.status(409).json({
      error: "This email address is already linked to a different sign-in account.",
      code: "EMAIL_IDENTITY_CONFLICT"
    });
    return;
  }
  if (isPgAuthError(error) || message.includes("Database password authentication failed")) {
    res.status(503).json({
      error: isProd ? "Sign-in succeeded, but the database is temporarily unavailable. Please try again shortly." : "Sign-in succeeded, but database password authentication failed. Check Cloud SQL credentials and restart.",
      code: "DB_AUTH_FAILED"
    });
    return;
  }
  res.status(503).json({
    error: "Sign-in succeeded, but the server could not load your account right now. Please try again shortly.",
    code: "DB_UNAVAILABLE"
  });
}
function getSupabaseAuthConfig() {
  const url = (process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"] || "").trim().replace(/\/+$/, "");
  const anonKey = (process.env["SUPABASE_ANON_KEY"] || process.env["VITE_SUPABASE_ANON_KEY"] || "").trim();
  if (!url || !anonKey) return null;
  return { url, anonKey };
}
async function verifySupabaseAccessToken(token) {
  const cfg = getSupabaseAuthConfig();
  if (!cfg) return null;
  try {
    const res = await fetch(`${cfg.url}/auth/v1/user`, {
      method: "GET",
      headers: {
        apikey: anonKeyHeader(cfg.anonKey),
        Authorization: `Bearer ${token}`
      }
    });
    if (!res.ok) return null;
    const body = await res.json();
    if (!body || typeof body.id !== "string" || !body.id.trim()) return null;
    return body;
  } catch {
    return null;
  }
}
function anonKeyHeader(k) {
  return k;
}
var requireAuth = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    res.status(401).json({ error: "Unauthorized: Please sign in first." });
    return;
  }
  const token = authHeader.slice("Bearer ".length).trim();
  if (!token) {
    res.status(401).json({ error: "Unauthorized: Empty sign-in token." });
    return;
  }
  let decoded = null;
  let firebaseVerifyError = null;
  try {
    decoded = await adminAuth.verifyIdToken(token);
  } catch (err) {
    firebaseVerifyError = err;
    decoded = null;
  }
  if (decoded) {
    req.user = decoded;
    req.signInProvider = decoded.firebase?.sign_in_provider || "firebase";
    try {
      const dbUser = await syncAuthenticatedUser(
        decoded.uid,
        decoded.email ?? "",
        typeof decoded.name === "string" ? decoded.name : "",
        decoded.email_verified === true
      );
      req.dbUser = dbUser;
      next();
    } catch (syncError) {
      respondSyncError(res, syncError);
    }
    return;
  }
  const sbUser = await verifySupabaseAccessToken(token);
  if (sbUser && sbUser.id) {
    try {
      const meta = sbUser.user_metadata || {};
      const displayName = String(meta["full_name"] || meta["name"] || "").trim().slice(0, 80);
      const email = (sbUser.email || "").trim().toLowerCase() || `fb-${sbUser.id.slice(0, 12)}@facebook.local`;
      const dbUser = await syncAuthenticatedUser(`sb:${sbUser.id}`, email, displayName, false);
      req.dbUser = dbUser;
      req.signInProvider = "supabase";
      next();
    } catch (error) {
      console.error("Supabase user sync error:", error);
      respondSyncError(res, error);
    }
    return;
  }
  if (firebaseVerifyError) {
    const code = typeof firebaseVerifyError === "object" && "code" in firebaseVerifyError ? String(firebaseVerifyError.code || "") : "";
    const msg = firebaseVerifyError instanceof Error ? firebaseVerifyError.message : String(firebaseVerifyError);
    console.warn("Firebase verifyIdToken failed:", code || "unknown", msg.slice(0, 220));
    if (!isProd) {
      const detail = /incorrect "aud"|incorrect "iss"|audience/i.test(msg) ? "FIREBASE_PROJECT_ID does not match your Firebase client project." : code === "auth/id-token-expired" ? "Your sign-in token expired. Please sign in again." : msg.slice(0, 140);
      res.status(401).json({
        error: `Unauthorized: Invalid or expired session. (${detail})`,
        code: code || "INVALID_SESSION"
      });
      return;
    }
  }
  res.status(401).json({ error: "Unauthorized: Invalid or expired session." });
};
var requireCaAccount = (req, res, next) => {
  const isGoogle = req.signInProvider === "google.com" && Boolean(req.user?.email) && req.user?.email_verified === true;
  const isEmailPassword = req.signInProvider === "password" && Boolean(req.user?.email && req.user.email.includes("@"));
  if (!isGoogle && !isEmailPassword) {
    res.status(403).json({
      error: "Please sign in with your Email & Password or Google account to access Campus Ambassador registration.",
      code: "CA_SIGNIN_REQUIRED"
    });
    return;
  }
  next();
};
var requireSuperAdmin = (req, res, next) => {
  if (!req.dbUser || !req.dbUser.active || req.dbUser.role !== "super_admin") {
    res.status(403).json({ error: "Forbidden: Main Admin access required." });
    return;
  }
  next();
};

// src/middleware/gateAuth.ts
import crypto8 from "crypto";
function sha256Digest(value) {
  return crypto8.createHash("sha256").update(value, "utf8").digest();
}
var MIN_GATE_SECRET_LENGTH = 16;
var requireGateSecret = (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  res.vary("Authorization");
  res.removeHeader("Access-Control-Allow-Origin");
  const expected = (process.env["GATE_API_SECRET"] || "").trim();
  if (!expected || expected.length < MIN_GATE_SECRET_LENGTH) {
    res.status(503).json({
      error: "Service Unavailable: Gate API authentication is not properly configured."
    });
    return;
  }
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    res.status(401).json({ error: "Unauthorized: Missing Bearer token." });
    return;
  }
  const provided = authHeader.slice("Bearer ".length).trim();
  if (!provided) {
    res.status(401).json({ error: "Unauthorized: Empty Bearer token." });
    return;
  }
  const expectedBuf = sha256Digest(expected);
  const providedBuf = sha256Digest(provided);
  if (!crypto8.timingSafeEqual(expectedBuf, providedBuf)) {
    res.status(401).json({ error: "Unauthorized: Invalid gate API secret." });
    return;
  }
  next();
};

// src/middleware/rateLimit.ts
function createRateLimiter(options) {
  const buckets = /* @__PURE__ */ new Map();
  const windowMs = Math.max(1e3, options.windowMs);
  const max = Math.max(1, options.max);
  const message = options.message || "Too many requests. Please wait a moment and try again.";
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [k, entry] of buckets.entries()) {
      if (entry.resetAt <= now) {
        buckets.delete(k);
      }
    }
  }, Math.min(windowMs, 6e4));
  cleanup.unref?.();
  return (req, res, next) => {
    const now = Date.now();
    const clientIp = (req.ip || req.socket.remoteAddress || "unknown").trim();
    const key = `${options.keyPrefix}:${clientIp}`;
    let entry = buckets.get(key);
    if (!entry || entry.resetAt <= now) {
      if (buckets.size > 1e4) {
        buckets.clear();
      }
      entry = { count: 1, resetAt: now + windowMs };
      buckets.set(key, entry);
    } else {
      entry.count += 1;
    }
    const remaining = Math.max(0, max - entry.count);
    const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1e3));
    res.setHeader("X-RateLimit-Limit", String(max));
    res.setHeader("X-RateLimit-Remaining", String(remaining));
    res.setHeader("X-RateLimit-Reset", String(Math.ceil(entry.resetAt / 1e3)));
    if (entry.count > max) {
      res.setHeader("Retry-After", String(retryAfterSec));
      res.status(429).json({
        error: message,
        code: "RATE_LIMITED",
        retryAfterSeconds: retryAfterSec
      });
      return;
    }
    next();
  };
}

// src/db/scanner.ts
import { eq as eq6 } from "drizzle-orm";
var MAX_QR_LENGTH = 512;
var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var ScannerMigrationMissingError = class extends Error {
  constructor() {
    super(
      "Multi-operator scanner migration has not been run yet. Execute supabase/migration_multi_operator_scanner_prod.sql in Supabase SQL Editor."
    );
    this.code = "SCANNER_SCHEMA_MISSING";
    this.name = "ScannerMigrationMissingError";
  }
};
function isMissingMigrationError(err) {
  const e = err;
  const code = e?.code || e?.cause?.code || "";
  const msg = String(e?.message || e?.cause?.message || "").toLowerCase();
  return code === "42883" || // undefined_function
  code === "42P01" || // undefined_table
  msg.includes("rpc_scanner_") && msg.includes("does not exist") || msg.includes("rpc_admin_") && msg.includes("does not exist");
}
function rethrowIfSchemaMissing(err) {
  if (isMissingMigrationError(err)) {
    throw new ScannerMigrationMissingError();
  }
  throw err;
}
function isValidUuid(value) {
  return UUID_RE.test(value.trim());
}
async function createScannerOperatorAdmin(input) {
  try {
    const res = await primaryPool.query(
      `SELECT public.rpc_admin_create_scanner_operator($1, $2, $3, $4, $5) AS result`,
      [
        input.operatorName.trim(),
        input.gateLocation.trim(),
        input.createdBy.trim(),
        input.customScannerId?.trim() || null,
        input.customPin?.trim() || null
      ]
    );
    return res.rows[0].result;
  } catch (err) {
    rethrowIfSchemaMissing(err);
  }
}
async function listScannerOperatorsAdmin() {
  try {
    const res = await primaryPool.query(
      `SELECT public.rpc_admin_list_scanner_operators() AS result`
    );
    return Array.isArray(res.rows[0]?.result) ? res.rows[0].result : [];
  } catch (err) {
    rethrowIfSchemaMissing(err);
  }
}
async function setScannerOperatorStatusAdmin(operatorId, status, reason, actorEmail) {
  if (!isValidUuid(operatorId)) {
    throw new Error("Invalid operator ID.");
  }
  try {
    const res = await primaryPool.query(`SELECT public.rpc_admin_set_scanner_operator_status($1::uuid, $2, $3, $4) AS result`, [
      operatorId.trim(),
      status,
      reason.trim().slice(0, 240),
      actorEmail.trim()
    ]);
    return res.rows[0].result;
  } catch (err) {
    rethrowIfSchemaMissing(err);
  }
}
async function listScannerCheckinsAdmin(limit = 100) {
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
  try {
    const res = await primaryPool.query(
      `SELECT public.rpc_admin_list_scanner_checkins($1::int) AS result`,
      [safeLimit]
    );
    return Array.isArray(res.rows[0]?.result) ? res.rows[0].result : [];
  } catch (err) {
    rethrowIfSchemaMissing(err);
  }
}
async function scannerOperatorLogin(scannerId, pin, userAgent) {
  try {
    const res = await primaryPool.query(
      `SELECT public.rpc_scanner_login($1, $2, $3) AS result`,
      [scannerId.trim().toUpperCase(), pin.trim(), userAgent.slice(0, 240)]
    );
    const payload = res.rows[0]?.result || { ok: false, status: 500, error: "Login failed." };
    const status = Number(payload.status) || (payload["ok"] ? 200 : 401);
    return { status, body: payload };
  } catch (err) {
    rethrowIfSchemaMissing(err);
  }
}
async function scannerOperatorLogout(sessionToken) {
  try {
    await primaryPool.query(`SELECT public.rpc_scanner_logout($1)`, [sessionToken.trim()]);
  } catch (err) {
    rethrowIfSchemaMissing(err);
  }
}
async function scannerOperatorSessionInfo(sessionToken) {
  try {
    const res = await primaryPool.query(
      `SELECT public.rpc_scanner_session_info($1) AS result`,
      [sessionToken.trim()]
    );
    const payload = res.rows[0]?.result || { ok: false, status: 401, code: "UNAUTHORIZED" };
    const status = Number(payload.status) || (payload["ok"] ? 200 : 401);
    return { status, body: payload };
  } catch (err) {
    rethrowIfSchemaMissing(err);
  }
}
async function scannerVerifySignedQr(sessionToken, rawQrPayload, entryScope) {
  const cleanQr = rawQrPayload.trim();
  if (!cleanQr || cleanQr.length > MAX_QR_LENGTH) {
    return {
      status: 400,
      body: {
        ok: false,
        outcome: "invalid",
        code: "INVALID_QR_LENGTH",
        error: "QR payload must be between 1 and 512 characters."
      }
    };
  }
  if (!isSignedQrPayload(cleanQr)) {
    return {
      status: 400,
      body: {
        ok: false,
        outcome: "invalid",
        code: "SIGNED_QR_REQUIRED",
        error: "Manual ticket lookup is disabled for gate operators. Scan a valid signed QR pass."
      }
    };
  }
  const verified = verifyQrPayload(cleanQr);
  if (!verified.valid) {
    return {
      status: 400,
      body: {
        ok: false,
        outcome: "invalid",
        code: "INVALID_QR_SIGNATURE",
        error: "Invalid or tampered QR pass signature."
      }
    };
  }
  let ticketId = "";
  if (verified.version === 2) {
    const [row] = await db.select({ ticketId: participants.ticketId }).from(participants).where(eq6(participants.qrJti, verified.jti)).limit(1);
    if (!row) {
      return {
        status: 404,
        body: {
          ok: false,
          outcome: "invalid",
          code: "NOT_FOUND",
          error: "Ticket not found, revoked, or cancelled."
        }
      };
    }
    ticketId = row.ticketId;
  } else {
    ticketId = verified.ticketId;
  }
  const safeScope = entryScope === "daily_entry" ? "daily_entry" : "single_festival_entry";
  try {
    const res = await primaryPool.query(
      `SELECT public.rpc_scanner_verify_pass($1, $2, $3, $4::int) AS result`,
      [sessionToken.trim(), ticketId, safeScope, cleanQr.length]
    );
    const payload = res.rows[0]?.result || { ok: false, status: 500, error: "Verification failed." };
    const status = Number(payload.status) || (payload["ok"] ? 200 : 400);
    return { status, body: payload };
  } catch (err) {
    rethrowIfSchemaMissing(err);
  }
}
async function scannerConfirmCheckin(sessionToken, verificationToken) {
  try {
    const res = await primaryPool.query(
      `SELECT public.rpc_scanner_confirm_checkin($1, $2) AS result`,
      [sessionToken.trim(), verificationToken.trim()]
    );
    const payload = res.rows[0]?.result || { ok: false, status: 500, error: "Check-in failed." };
    const status = Number(payload.status) || (payload["ok"] ? 200 : 400);
    return { status, body: payload };
  } catch (err) {
    rethrowIfSchemaMissing(err);
  }
}

// src/lib/validation.ts
import { z } from "zod";
var safeOptStr = (max) => z.string().max(max).optional();
var safeOptBool = () => z.boolean().optional();
var safeOptNum = () => z.number().finite().optional();
var safeOptInt = (min, max) => z.number().int().min(min).max(max).optional();
function parseBody(schema, rawBody, res) {
  const input = rawBody === void 0 || rawBody === null ? {} : rawBody;
  const result = schema.safeParse(input);
  if (!result.success) {
    const first = result.error.issues[0];
    const path2 = first?.path?.length ? first.path.join(".") : "request";
    const detail = first?.code === "unrecognized_keys" ? `Unexpected field(s): ${(first.keys || []).slice(0, 5).join(", ")}` : first?.message || "Invalid input.";
    res.status(400).json({
      error: path2 && first?.code !== "unrecognized_keys" ? `Invalid ${path2}: ${detail}` : detail,
      code: "VALIDATION_ERROR"
    });
    return null;
  }
  return result.data;
}
var requestAccessSchema = z.object({
  note: z.string().max(1e3).optional()
}).strict();
var approveRequestSchema = z.object({
  allowedPages: z.array(z.string().min(1).max(80)).max(64).optional()
}).strict();
var saveSectionSchema = z.object({
  data: z.record(z.string(), z.unknown())
}).strict();
var createPageSchema = z.object({
  label: z.string().trim().min(1, "Page label is required.").max(120),
  slug: safeOptStr(120),
  title: safeOptStr(200),
  subtitle: safeOptStr(400),
  showInNav: safeOptBool(),
  showInFooter: safeOptBool()
}).strict();
var updatePageSchema = z.object({
  label: safeOptStr(120),
  title: safeOptStr(200),
  subtitle: safeOptStr(400),
  showInNav: safeOptBool(),
  showInFooter: safeOptBool()
}).strict();
var upsertUserSchema = z.object({
  email: z.string().trim().min(3, "Valid email is required.").max(160).email("Valid email is required."),
  allowedPages: z.array(z.string().min(1).max(80)).max(64).optional(),
  active: safeOptBool()
}).strict();
var createGateCodesSchema = z.object({
  label: safeOptStr(120),
  expiresInHours: z.union([z.number().finite().positive().max(720), z.string().max(20), z.null()]).optional()
}).strict();
var createParticipantSchema = z.object({
  participantName: z.string().trim().min(1, "Participant name is required.").max(120),
  institutionName: z.string().trim().min(1, "Institution name is required.").max(160),
  email: safeOptStr(160),
  phone: safeOptStr(40),
  segments: z.union([z.array(z.string().max(100)).max(30), z.string().max(1e3)]).optional()
}).strict();
var uploadsConfigSchema = z.object({
  type: z.enum(["ca", "lensation"]),
  regId: z.union([z.number().int().positive(), z.string().regex(/^\d+$/).max(16), z.null()]).optional(),
  name: safeOptStr(160),
  institution: safeOptStr(200),
  originalFileName: safeOptStr(260),
  mimeType: safeOptStr(120),
  fileSize: z.number().finite().nonnegative().max(2e9).optional()
}).strict();
var customAnswersSchema = z.record(z.string().min(1).max(64), z.string().max(5e4)).refine((obj) => Object.keys(obj).length <= 40, "Too many custom answers.");
var caRegisterSchema = z.object({
  fullName: z.string().trim().min(2, "Name is required.").max(120),
  institutionName: z.string().trim().min(2, "Institution is required.").max(160),
  branch: safeOptStr(120),
  educationalLevel: safeOptStr(80),
  className: safeOptStr(80),
  rollNo: safeOptStr(40),
  phone: safeOptStr(40),
  whatsappNumber: safeOptStr(40),
  facebookUrl: safeOptStr(1e3),
  instagramUrl: safeOptStr(1e3),
  socialFollowers: safeOptStr(160),
  previousExperience: safeOptStr(2500),
  caAchievement: safeOptStr(2500),
  estimatedParticipants: safeOptStr(80),
  institutionalClubs: safeOptStr(1500),
  extraCurricularActivities: safeOptStr(2500),
  obacMemberRef: safeOptStr(120),
  acknowledged: z.literal(true, {
    message: "You must confirm the Acknowledgement checkbox before submitting."
  }),
  customAnswers: customAnswersSchema.optional(),
  photoBase64: z.string().max(4e6).optional(),
  photoMime: safeOptStr(120),
  photoFileId: safeOptStr(160),
  photoUrl: safeOptStr(1e3),
  photoDirectUrl: safeOptStr(1e3),
  photoFileName: safeOptStr(260),
  photoFileSize: z.number().finite().nonnegative().max(2e9).optional()
}).strict();
var caUpdateMeSchema = z.object({
  fullName: safeOptStr(120),
  branch: safeOptStr(120),
  educationalLevel: safeOptStr(80),
  className: safeOptStr(80),
  rollNo: safeOptStr(40),
  phone: safeOptStr(40),
  whatsappNumber: safeOptStr(40),
  facebookUrl: safeOptStr(1e3),
  instagramUrl: safeOptStr(1e3),
  socialFollowers: safeOptStr(160),
  previousExperience: safeOptStr(2500),
  caAchievement: safeOptStr(2500),
  estimatedParticipants: safeOptStr(80),
  institutionalClubs: safeOptStr(1500),
  extraCurricularActivities: safeOptStr(2500),
  customAnswers: customAnswersSchema.optional(),
  photoBase64: z.string().max(4e6).optional(),
  photoMime: safeOptStr(120),
  photoFileId: safeOptStr(160),
  photoUrl: safeOptStr(1e3),
  photoDirectUrl: safeOptStr(1e3),
  photoFileName: safeOptStr(260),
  photoFileSize: z.number().finite().nonnegative().max(2e9).optional()
}).strict();
var caFieldConfigSchema = z.object({
  label: safeOptStr(240),
  placeholder: safeOptStr(300),
  required: safeOptBool(),
  enabled: safeOptBool()
}).strict();
var caCustomQuestionSchema = z.object({
  id: safeOptStr(64),
  label: z.string().max(300),
  placeholder: safeOptStr(240),
  required: safeOptBool(),
  enabled: safeOptBool(),
  longText: safeOptBool()
}).strict();
var caSettingsSchema = z.object({
  emailSubject: safeOptStr(200),
  emailBodyTemplate: safeOptStr(4e3),
  fbGroupUrl: safeOptStr(400),
  formTitle: safeOptStr(120),
  formSubtitle: safeOptStr(500),
  submitButtonText: safeOptStr(80),
  photoWarningText: safeOptStr(600),
  photoConfirmText: safeOptStr(300),
  acknowledgementText: safeOptStr(600),
  formFieldsConfig: z.record(z.string().max(64), caFieldConfigSchema).optional(),
  customQuestions: z.array(caCustomQuestionSchema).max(30).optional()
}).strict();
var referralSettingsSchema = z.object({
  soloPoints: safeOptInt(0, 1e4),
  paidEventPoints: safeOptInt(0, 1e4),
  freeEventPoints: safeOptInt(0, 1e4),
  pointMode: z.enum(["max", "stack", "category_only"]).optional(),
  caRefPlaceholder: safeOptStr(200),
  caRefComment: safeOptStr(400),
  clubMemberPlaceholder: safeOptStr(200),
  clubMemberComment: safeOptStr(400)
}).strict();
var adminCaPatchSchema = z.object({
  fullName: safeOptStr(120),
  institutionName: safeOptStr(160),
  branch: safeOptStr(120),
  educationalLevel: safeOptStr(80),
  className: safeOptStr(80),
  rollNo: safeOptStr(40),
  phone: safeOptStr(40),
  whatsappNumber: safeOptStr(40),
  facebookUrl: safeOptStr(1e3),
  instagramUrl: safeOptStr(1e3),
  socialFollowers: safeOptStr(160),
  previousExperience: safeOptStr(2500),
  caAchievement: safeOptStr(2500),
  estimatedParticipants: safeOptStr(80),
  institutionalClubs: safeOptStr(1500),
  extraCurricularActivities: safeOptStr(2500),
  obacMemberRef: safeOptStr(120)
}).strict();
var rejectReasonSchema = z.object({
  reason: safeOptStr(600)
}).strict();
var naf9RegisterSchema = z.object({
  name: z.string().trim().min(1, "Participant name is required.").max(120),
  institution: z.string().trim().min(1, "Institution is required.").max(160),
  classBatch: safeOptStr(40),
  phone: safeOptStr(40),
  segmentId: z.string().trim().min(1, "Segment is required.").max(60),
  segmentTitle: safeOptStr(100),
  segmentCategory: safeOptStr(40),
  amount: z.number().finite().nonnegative().max(1e5).optional(),
  fee: z.number().finite().nonnegative().max(1e5).optional(),
  method: safeOptStr(80),
  senderNumber: safeOptStr(40),
  trxId: safeOptStr(80),
  team: safeOptStr(240),
  caReferralCode: safeOptStr(60),
  clubMemberRef: safeOptStr(120),
  subCategory: safeOptStr(80),
  gender: safeOptStr(40)
}).strict();
var verifyCaCodeSchema = z.object({
  code: z.string().trim().min(1, "CA code is required.").max(60)
}).strict();
var naf9ResubmitSchema = z.object({
  method: safeOptStr(80),
  senderNumber: safeOptStr(40),
  trxId: safeOptStr(80)
}).strict();
var naf9DriveSubmissionSchema = z.object({
  driveUrl: safeOptStr(1e3),
  fileUrl: safeOptStr(1e3),
  fileId: safeOptStr(160),
  directViewUrl: safeOptStr(1e3),
  fileName: safeOptStr(260),
  mimeType: safeOptStr(120),
  fileSize: z.number().finite().nonnegative().max(2e9).optional()
}).strict();
var adminPaymentPatchSchema = z.object({
  participantName: safeOptStr(120),
  institutionName: safeOptStr(160),
  classBatch: safeOptStr(40),
  amount: safeOptNum(),
  paymentMethod: safeOptStr(80),
  senderNumber: safeOptStr(40),
  trxId: safeOptStr(80)
}).strict();
var createPaymentMethodSchema = z.object({
  name: z.string().trim().min(1, "Payment method name is required.").max(80),
  accountNumber: safeOptStr(80),
  accountType: safeOptStr(60),
  instructions: safeOptStr(1e3),
  requireTrxId: safeOptBool(),
  trxMinLen: safeOptInt(0, 64),
  trxMaxLen: safeOptInt(0, 64),
  trxRegex: safeOptStr(200),
  trxPlaceholder: safeOptStr(80),
  enabled: safeOptBool(),
  sortOrder: safeOptInt(-1e3, 1e4)
}).strict();
var updatePaymentMethodSchema = createPaymentMethodSchema.partial().strict();
var gateUnlockSchema = z.object({
  code1: z.string().min(1, "Access code 1 is required.").max(120),
  code2: z.string().min(1, "Access code 2 is required.").max(120),
  volunteer_name: safeOptStr(120)
}).strict();
var gateSessionSchema = z.object({
  session_id: z.string().max(160).optional()
}).strict();
var gateCheckInSchema = z.object({
  qr_payload: safeOptStr(2048),
  token: safeOptStr(2048),
  ticket_id: safeOptStr(120),
  scanned_by: safeOptStr(120),
  scanned_at: safeOptStr(80),
  session_id: safeOptStr(160)
}).strict();
var gateLookupSchema = z.object({
  ticket_id: safeOptStr(120),
  ticketId: safeOptStr(120),
  session_id: safeOptStr(160)
}).strict();
var gateSearchSchema = z.object({
  query: z.string().max(120).optional(),
  session_id: safeOptStr(160)
}).strict();
var createScannerOperatorSchema = z.object({
  operatorName: z.string().trim().min(1, "Operator name is required.").max(120),
  gateLocation: z.string().trim().min(1, "Gate location is required.").max(120),
  customScannerId: safeOptStr(64),
  customPin: safeOptStr(32)
}).strict();
var scannerOperatorStatusSchema = z.object({
  status: z.enum(["active", "inactive", "revoked"]),
  reason: safeOptStr(400)
}).strict();
var scannerLoginSchema = z.object({
  scanner_id: z.string().min(1, "Scanner ID is required.").max(64),
  pin: z.string().min(1, "PIN is required.").max(32)
}).strict();
var scannerVerifySchema = z.object({
  qr_payload: safeOptStr(2048),
  token: safeOptStr(2048),
  entry_scope: z.enum(["daily_entry", "single_festival_entry"]).optional()
}).strict();
var scannerConfirmSchema = z.object({
  verification_token: z.string().min(1, "Verification token is required.").max(256)
}).strict();

// server.ts
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
var isProd2 = process.env["NODE_ENV"] === "production";
var PORT = Number(process.env["PORT"] || 3e3);
var VALID_SECTIONS = new Set(ALLOWED_SECTION_KEYS);
var apiRateLimiter = createRateLimiter({
  windowMs: 60 * 1e3,
  max: 240,
  keyPrefix: "api_global",
  message: "Too many requests. Please slow down and try again shortly."
});
var authRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1e3,
  max: 40,
  keyPrefix: "api_auth",
  message: "Too many authentication requests. Please wait before trying again."
});
var caRegisterRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1e3,
  max: 20,
  keyPrefix: "ca_reg",
  message: "Too many Campus Ambassador registration attempts. Please try again later."
});
var gateRateLimiter = createRateLimiter({
  windowMs: 60 * 1e3,
  max: 120,
  keyPrefix: "gate_api",
  message: "Gate API rate limit exceeded. Slow down requests and retry shortly."
});
var gateUnlockRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1e3,
  max: 15,
  keyPrefix: "gate_unlock",
  message: "Too many gate unlock attempts. Wait before trying again."
});
var scannerLoginRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1e3,
  max: 20,
  keyPrefix: "scanner_login",
  message: "Too many scanner login attempts. Please wait before retrying."
});
var scannerScanRateLimiter = createRateLimiter({
  windowMs: 60 * 1e3,
  max: 120,
  keyPrefix: "scanner_scan",
  message: "Too many scan requests. Slow down and retry shortly."
});
var uploadConfigRateLimiter = createRateLimiter({
  windowMs: 60 * 1e3,
  max: 60,
  keyPrefix: "uploads_config",
  message: "Too many upload session requests. Please wait a moment and retry."
});
var naf9WriteRateLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1e3,
  max: 30,
  keyPrefix: "naf9_write",
  message: "Too many registration or submission requests. Please try again shortly."
});
var caVerifyRateLimiter = createRateLimiter({
  windowMs: 60 * 1e3,
  max: 40,
  keyPrefix: "ca_verify",
  message: "Too many CA code checks. Please wait a moment and try again."
});
var registerInFlight = /* @__PURE__ */ new Set();
var PUBLIC_CACHE_TTL_MS = 3e4;
var CA_VERIFY_CACHE_TTL_MS = 15e3;
var PUBLIC_CACHE_HEADER = "public, max-age=30, s-maxage=60, stale-while-revalidate=120";
var shortPublicCache = /* @__PURE__ */ new Map();
var shortInFlight = /* @__PURE__ */ new Map();
function csvCell(value) {
  let str = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(str)) {
    str = "'" + str;
  }
  return `"${str.replace(/"/g, '""')}"`;
}
async function withShortCache(key, ttlMs, loader) {
  const now = Date.now();
  const hit = shortPublicCache.get(key);
  if (hit && hit.expiresAt > now) {
    return hit.value;
  }
  const pending = shortInFlight.get(key);
  if (pending) return pending;
  const work = loader().then((val) => {
    if (shortPublicCache.size > 2e3) {
      const cutoff = Date.now();
      for (const [k, v] of shortPublicCache) {
        if (v.expiresAt <= cutoff) shortPublicCache.delete(k);
      }
    }
    shortPublicCache.set(key, { expiresAt: Date.now() + ttlMs, value: val });
    return val;
  }).finally(() => {
    shortInFlight.delete(key);
  });
  shortInFlight.set(key, work);
  return work;
}
function invalidateShortCache(key) {
  shortPublicCache.delete(key);
}
function invalidateShortCacheByPrefix(prefix) {
  for (const key of shortPublicCache.keys()) {
    if (key.startsWith(prefix)) shortPublicCache.delete(key);
  }
}
function buildContentSecurityPolicy(nonce) {
  const scriptSrc = nonce ? isProd2 ? `script-src 'self' 'nonce-${nonce}' https://apis.google.com https://accounts.google.com` : `script-src 'self' 'nonce-${nonce}' 'unsafe-eval' https://apis.google.com https://accounts.google.com` : isProd2 ? "script-src 'self' https://apis.google.com https://accounts.google.com" : "script-src 'self' 'unsafe-eval' https://apis.google.com https://accounts.google.com";
  return [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https:",
    isProd2 ? "connect-src 'self' https://script.google.com https://script.googleusercontent.com https://*.supabase.co wss://*.supabase.co https://*.googleapis.com https://*.firebaseapp.com https://*.firebaseio.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://accounts.google.com" : "connect-src 'self' ws: wss: https://script.google.com https://script.googleusercontent.com https://*.supabase.co wss://*.supabase.co https://*.googleapis.com https://*.firebaseapp.com https://*.firebaseio.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://accounts.google.com",
    "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com",
    "object-src 'none'",
    "base-uri 'self'"
  ].join("; ");
}
function injectScriptNonce(html, nonce) {
  return html.replace(/<script\b(?![^>]*\bnonce=)/gi, `<script nonce="${nonce}"`);
}
function safeServerErrorMessage(err, fallback) {
  if (!isProd2 && err instanceof Error && err.message) {
    return err.message;
  }
  return fallback;
}
async function createApp(options = {}) {
  const enableVite = options.enableVite ?? !isProd2;
  const enableScheduler = options.enableScheduler ?? false;
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use((req, res, next) => {
    const nonce = crypto9.randomBytes(16).toString("base64");
    res.locals["cspNonce"] = nonce;
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(self), microphone=(), geolocation=()");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader("Content-Security-Policy", buildContentSecurityPolicy(nonce));
    const forwardedProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
    if (req.secure || forwardedProto === "https") {
      res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
    next();
  });
  app.use("/api", apiRateLimiter);
  app.use("/api/auth", authRateLimiter);
  const defaultJsonParser = express.json({ limit: "2mb" });
  app.use((req, res, next) => {
    if (req.method === "POST" && req.path === "/api/ca/register" || req.method === "PATCH" && req.path === "/api/ca/me") {
      next();
      return;
    }
    defaultJsonParser(req, res, next);
  });
  app.get("/api/auth/supabase-config", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const url = (process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"] || "").trim().replace(/\/+$/, "");
    const anonKey = (process.env["SUPABASE_ANON_KEY"] || process.env["VITE_SUPABASE_ANON_KEY"] || "").trim();
    if (!url || !anonKey) {
      res.json({ enabled: false, url: "", anonKey: "" });
      return;
    }
    res.json({ enabled: true, url, anonKey });
  });
  app.get("/api/auth/me", requireAuth, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const u = req.dbUser;
    let accessRequest = null;
    if (u.role !== "super_admin") {
      try {
        accessRequest = await getMyAccessRequest(u.uid);
      } catch {
        accessRequest = null;
      }
    }
    const validPages = await getValidSectionKeys().catch(() => [...ALLOWED_SECTION_KEYS]);
    res.json({
      user: {
        id: u.id,
        email: u.email,
        displayName: u.displayName,
        role: u.role,
        active: u.active,
        signInProvider: req.signInProvider || "",
        isGoogleSignIn: req.signInProvider === "google.com" && req.user?.email_verified === true,
        canAccessCa: req.signInProvider === "google.com" && req.user?.email_verified === true || req.signInProvider === "password" && Boolean(req.user?.email && req.user.email.includes("@")),
        allowedPages: u.active ? u.role === "super_admin" ? validPages : u.allowedPages : [],
        accessRequest
      },
      allPages: validPages
    });
  });
  app.post("/api/auth/request-access", requireAuth, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const body = parseBody(requestAccessSchema, req.body, res);
    if (!body) return;
    const note = body.note || "";
    try {
      const saved = await submitAccessRequest(
        req.dbUser.uid,
        req.dbUser.email,
        req.dbUser.displayName,
        note
      );
      res.status(201).json({ ok: true, accessRequest: saved });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to submit access request.";
      res.status(400).json({ error: msg });
    }
  });
  app.get("/api/admin/requests", requireAuth, requireSuperAdmin, async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const rows = await listAccessRequests();
      const pendingCount = rows.filter((r) => r.status === "pending").length;
      res.json({ requests: rows, pendingCount });
    } catch (error) {
      console.error("GET /api/admin/requests error:", error);
      res.status(500).json({ error: "Failed to load access requests." });
    }
  });
  app.post("/api/admin/requests/:id/approve", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const requestId = Number(req.params["id"]);
    if (!Number.isInteger(requestId) || requestId <= 0) {
      res.status(400).json({ error: "Invalid request ID." });
      return;
    }
    const body = parseBody(approveRequestSchema, req.body, res);
    if (!body) return;
    try {
      await approveAccessRequest(
        requestId,
        body.allowedPages,
        req.dbUser.email,
        req.dbUser.uid
      );
      res.json({ ok: true });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to approve request.";
      res.status(400).json({ error: msg });
    }
  });
  app.post("/api/admin/requests/:id/deny", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const requestId = Number(req.params["id"]);
    if (!Number.isInteger(requestId) || requestId <= 0) {
      res.status(400).json({ error: "Invalid request ID." });
      return;
    }
    try {
      await denyAccessRequest(requestId, req.dbUser.email, req.dbUser.uid);
      res.json({ ok: true });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to deny request.";
      res.status(400).json({ error: msg });
    }
  });
  app.get("/api/sections", async (_req, res) => {
    try {
      const map = await withShortCache("sections", PUBLIC_CACHE_TTL_MS, async () => {
        const rows = await getAllSiteSections();
        const out = {};
        for (const row of rows) out[row.key] = row.data;
        return out;
      });
      res.setHeader("Cache-Control", PUBLIC_CACHE_HEADER);
      res.json({ sections: map });
    } catch (error) {
      console.error("GET /api/sections error:", error);
      res.status(500).json({ error: "Failed to load site sections." });
    }
  });
  app.put("/api/sections/:key", requireAuth, async (req, res) => {
    const key = String(req.params["key"] || "");
    const isBuiltIn = VALID_SECTIONS.has(key);
    let isAllowedKey = isBuiltIn;
    if (!isAllowedKey && key.startsWith("custom-")) {
      const customPages = await getCustomPagesRegistry().catch(() => []);
      isAllowedKey = customPages.some((p) => p.key === key);
    }
    if (!isAllowedKey) {
      res.status(400).json({ error: "Invalid section key." });
      return;
    }
    if (!canUserAccessSection(req.dbUser, key)) {
      res.status(403).json({
        error: `Access denied: You do not have permission to edit "${key}".`,
        code: "FORBIDDEN_SECTION"
      });
      return;
    }
    const body = parseBody(saveSectionSchema, req.body, res);
    if (!body) return;
    const payload = body.data;
    try {
      const saved = await saveSiteSection(
        key,
        payload,
        req.dbUser.email,
        req.dbUser.uid
      );
      invalidateShortCache("sections");
      res.json({ ok: true, key: saved.key, updatedAt: saved.updatedAt });
    } catch (error) {
      console.error(`PUT /api/sections/${key} error:`, error);
      res.status(500).json({ error: "Failed to save changes." });
    }
  });
  app.get("/api/admin/pages", requireAuth, requireSuperAdmin, async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const pages = await getCustomPagesRegistry();
      res.json({ pages });
    } catch (error) {
      console.error("GET /api/admin/pages error:", error);
      res.status(500).json({ error: "Failed to load custom pages." });
    }
  });
  app.post("/api/admin/pages", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const body = parseBody(createPageSchema, req.body, res);
    if (!body) return;
    try {
      const result = await createCustomPageAdmin(
        {
          label: body.label,
          slug: body.slug,
          title: body.title,
          subtitle: body.subtitle,
          showInNav: body.showInNav !== false,
          showInFooter: body.showInFooter !== false
        },
        req.dbUser.email,
        req.dbUser.uid
      );
      invalidateShortCache("sections");
      res.status(201).json({ ok: true, ...result });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to create custom page.";
      res.status(400).json({ error: msg });
    }
  });
  app.put("/api/admin/pages/:key", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const body = parseBody(updatePageSchema, req.body, res);
    if (!body) return;
    try {
      const result = await updateCustomPageMetaAdmin(
        String(req.params["key"] || ""),
        {
          label: body.label,
          title: body.title,
          subtitle: body.subtitle,
          showInNav: body.showInNav,
          showInFooter: body.showInFooter
        },
        req.dbUser.email,
        req.dbUser.uid
      );
      invalidateShortCache("sections");
      res.json({ ok: true, ...result });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to update custom page.";
      res.status(400).json({ error: msg });
    }
  });
  app.delete("/api/admin/pages/:key", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const pages = await deleteCustomPageAdmin(
        String(req.params["key"] || ""),
        req.dbUser.email,
        req.dbUser.uid
      );
      invalidateShortCache("sections");
      res.json({ ok: true, pages });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to delete custom page.";
      res.status(400).json({ error: msg });
    }
  });
  app.get("/api/admin/users", requireAuth, requireSuperAdmin, async (_req, res) => {
    try {
      const rows = await listAccessUsers();
      res.json({
        users: rows.map((r) => ({
          id: r.id,
          email: r.email,
          displayName: r.displayName,
          role: r.role,
          active: r.active,
          allowedPages: r.allowedPages,
          grantedBy: r.grantedBy,
          pending: r.pending.startsWith("pending:"),
          updatedAt: r.updatedAt
        }))
      });
    } catch (error) {
      console.error("GET /api/admin/users error:", error);
      res.status(500).json({ error: "Failed to load access list." });
    }
  });
  app.post("/api/admin/users", requireAuth, requireSuperAdmin, async (req, res) => {
    const body = parseBody(upsertUserSchema, req.body, res);
    if (!body) return;
    const email = body.email;
    const allowedPages = body.allowedPages;
    const active = body.active !== false;
    try {
      const saved = await upsertSubAdmin(
        email,
        allowedPages,
        active,
        req.dbUser.email,
        req.dbUser.uid
      );
      res.json({
        ok: true,
        user: {
          id: saved.id,
          email: saved.email,
          displayName: saved.displayName,
          role: saved.role,
          active: saved.active,
          allowedPages: saved.allowedPages,
          pending: saved.uid.startsWith("pending:")
        }
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to update permissions.";
      res.status(400).json({ error: msg });
    }
  });
  app.delete("/api/admin/users/:id", requireAuth, requireSuperAdmin, async (req, res) => {
    const targetId = Number(req.params["id"]);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      res.status(400).json({ error: "Invalid user ID." });
      return;
    }
    try {
      await revokeSubAdmin(targetId, req.dbUser.email, req.dbUser.uid);
      res.json({ ok: true });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to revoke access.";
      res.status(400).json({ error: msg });
    }
  });
  app.get("/api/admin/audit", requireAuth, requireSuperAdmin, async (_req, res) => {
    try {
      const logs = await listAuditLogs();
      res.json({ logs });
    } catch (error) {
      console.error("GET /api/admin/audit error:", error);
      res.status(500).json({ error: "Failed to load audit logs." });
    }
  });
  app.get("/api/admin/gate", requireAuth, requireSuperAdmin, async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const overview = await listGateOverview();
      res.json(overview);
    } catch (error) {
      console.error("GET /api/admin/gate error:", error);
      res.status(500).json({ error: "Failed to load gate access codes." });
    }
  });
  app.post("/api/admin/gate/codes", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const body = parseBody(createGateCodesSchema, req.body, res);
    if (!body) return;
    const label = body.label || "Gate Desk";
    const rawHours = body.expiresInHours;
    const expiresInHours = rawHours === null || rawHours === void 0 || rawHours === "" ? null : Number(rawHours);
    if (expiresInHours !== null && (!Number.isFinite(expiresInHours) || expiresInHours <= 0 || expiresInHours > 720)) {
      res.status(400).json({ error: "Expiry hours must be between 1 and 720 (or left blank)." });
      return;
    }
    try {
      const created = await generateGateCodePair(
        label,
        expiresInHours,
        req.dbUser.email,
        req.dbUser.uid
      );
      res.status(201).json({ ok: true, pair: created });
    } catch (error) {
      console.error("POST /api/admin/gate/codes error:", error);
      res.status(500).json({ error: "Failed to generate gate access codes." });
    }
  });
  app.post("/api/admin/gate/codes/:id/revoke", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const pairId = Number(req.params["id"]);
    if (!Number.isInteger(pairId) || pairId <= 0) {
      res.status(400).json({ error: "Invalid code pair ID." });
      return;
    }
    try {
      await revokeGateCodePair(pairId, req.dbUser.email, req.dbUser.uid);
      res.json({ ok: true });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to revoke access code pair.";
      res.status(400).json({ error: msg });
    }
  });
  app.get("/api/admin/participants", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const data = await listParticipantsForAdmin({
        page: Number(req.query["page"]) || 1,
        pageSize: Number(req.query["pageSize"]) || 50,
        search: typeof req.query["search"] === "string" ? req.query["search"].slice(0, 120) : "",
        status: typeof req.query["status"] === "string" ? req.query["status"].slice(0, 32) : ""
      });
      res.json(data);
    } catch (error) {
      console.error("GET /api/admin/participants error:", error);
      res.status(500).json({ error: "Failed to load participants." });
    }
  });
  app.post("/api/admin/participants", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const body = parseBody(createParticipantSchema, req.body, res);
    if (!body) return;
    const participantName = body.participantName;
    const institutionName = body.institutionName;
    const segments = Array.isArray(body.segments) ? body.segments : typeof body.segments === "string" ? body.segments.split(",").map((s) => s.trim()).filter(Boolean) : [];
    try {
      const pass = await createParticipantPass({
        participantName,
        institutionName,
        email: body.email || "",
        phone: body.phone || "",
        segments
      });
      const qrPayload = signOpaqueQrJti(pass.qrJti);
      const qrDataUrl = await QRCode3.toDataURL(qrPayload, {
        width: 260,
        margin: 2,
        errorCorrectionLevel: "M"
      });
      res.status(201).json({ ok: true, pass, qr_payload: qrPayload, qr_data_url: qrDataUrl });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to create participant pass.";
      res.status(400).json({ error: msg });
    }
  });
  app.get("/api/admin/participants/:ticketId/qr", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const ticketId = String(req.params["ticketId"] || "").trim().toUpperCase();
    if (!/^(NAF-2027-03-[A-Z0-9]-[A-Z0-9]{4}|N9[TR]-[A-F0-9]{6,16}|NAF27-[A-Z0-9]{6,12})$/.test(ticketId)) {
      res.status(400).json({ error: "Invalid ticket ID format." });
      return;
    }
    try {
      const { qrJti, qrRevoked } = await ensureParticipantQrJti(ticketId);
      if (qrRevoked) {
        res.status(409).json({ error: "This QR pass has been revoked." });
        return;
      }
      const qrPayload = signOpaqueQrJti(qrJti);
      const qrDataUrl = await QRCode3.toDataURL(qrPayload, {
        width: 260,
        margin: 2,
        errorCorrectionLevel: "M"
      });
      res.json({ ok: true, ticket_id: ticketId, qr_payload: qrPayload, qr_data_url: qrDataUrl });
    } catch (error) {
      if (error instanceof QrSigningConfigError) {
        res.status(503).json({ error: error.message, code: error.code });
        return;
      }
      console.error("QR generation error:", error);
      res.status(500).json({ error: "Failed to generate QR pass." });
    }
  });
  app.post("/api/admin/participants/:ticketId/revoke-qr", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const ticketId = String(req.params["ticketId"] || "").trim().toUpperCase();
    if (!/^(NAF-2027-03-[A-Z0-9]-[A-Z0-9]{4}|N9[TR]-[A-F0-9]{6,16}|NAF27-[A-Z0-9]{6,12})$/.test(ticketId)) {
      res.status(400).json({ error: "Invalid ticket ID format." });
      return;
    }
    try {
      const pass = await revokeParticipantQrAdmin(ticketId, req.dbUser.email, req.dbUser.uid);
      res.json({ ok: true, pass });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to revoke QR pass.";
      res.status(400).json({ error: msg });
    }
  });
  app.get("/api/ca/settings", async (_req, res) => {
    try {
      const payload = await withShortCache("ca_settings", PUBLIC_CACHE_TTL_MS, async () => {
        const settings = await getCaSettings();
        return {
          formTitle: settings.formTitle,
          formSubtitle: settings.formSubtitle,
          submitButtonText: settings.submitButtonText,
          formFieldsConfig: settings.formFieldsConfig,
          photoWarningText: settings.photoWarningText,
          photoConfirmText: settings.photoConfirmText,
          acknowledgementText: settings.acknowledgementText,
          customQuestions: settings.customQuestions
        };
      });
      res.setHeader("Cache-Control", PUBLIC_CACHE_HEADER);
      res.json(payload);
    } catch (error) {
      console.error("GET /api/ca/settings error:", error);
      res.status(500).json({ error: "Failed to load CA form configuration." });
    }
  });
  const enrichCaForSelf = async (ca) => {
    if (ca && ca.status === "selected") {
      const settings = await getCaSettings().catch(() => null);
      if (settings) {
        const safeFb = settings.fbGroupUrl && /^https:\/\//i.test(settings.fbGroupUrl) ? settings.fbGroupUrl : "";
        const msg = String(settings.emailBodyTemplate || "").replace(/\{\{\s*name\s*\}\}/gi, ca.fullName || "").replace(/\{\{\s*institution\s*\}\}/gi, ca.institutionName || "").replace(/\{\{\s*ca_code\s*\}\}/gi, ca.caCode || "").replace(/\{\{\s*fb_group_url\s*\}\}/gi, safeFb);
        return {
          ...ca,
          selectionMessage: msg,
          fbGroupUrl: safeFb
        };
      }
    }
    return ca;
  };
  app.get("/api/ca/me", requireAuth, requireCaAccount, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const ca = await getMyCaRegistration(req.dbUser.uid, req.dbUser.email);
      res.json({ ca: await enrichCaForSelf(ca) });
    } catch (error) {
      console.error("GET /api/ca/me error:", error);
      res.status(500).json({ error: "Failed to load Campus Ambassador status." });
    }
  });
  app.get("/api/ca/me/photo", requireAuth, requireCaAccount, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    try {
      const photo = await getMyCaPhoto(req.dbUser.uid, req.dbUser.email);
      if (!photo) {
        res.status(404).json({ error: "Photo not found." });
        return;
      }
      res.setHeader("Content-Type", photo.mime);
      res.send(photo.data);
    } catch (error) {
      console.error("GET /api/ca/me/photo error:", error);
      res.status(500).json({ error: "Failed to load photo." });
    }
  });
  app.post("/api/uploads/config", requireAuth, uploadConfigRateLimiter, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const body = parseBody(uploadsConfigSchema, req.body, res);
    if (!body) return;
    const uploadType = body.type;
    const originalFileName = body.originalFileName || "";
    let mimeType = sanitizeMimeType(body.mimeType, "application/octet-stream");
    let standardizedFileName = "";
    try {
      mimeType = assertSafeUploadMimeType(uploadType, mimeType, originalFileName);
      if (uploadType === "ca") {
        const isGoogle = req.signInProvider === "google.com" && req.user?.email_verified === true;
        const isEmailPassword = req.signInProvider === "password" && Boolean(req.user?.email && req.user.email.includes("@"));
        if (!isGoogle && !isEmailPassword) {
          res.status(403).json({
            error: "Campus Ambassador uploads require signing in with Email & Password or Google.",
            code: "CA_SIGNIN_REQUIRED"
          });
          return;
        }
        const name = body.name || req.dbUser.displayName || "Applicant";
        const institution = body.institution || "Institution";
        standardizedFileName = buildStandardizedFileName({
          name,
          institution,
          label: "CA",
          originalFileName,
          mimeType
        });
      } else {
        const regDbId = Number(body.regId);
        if (!Number.isInteger(regDbId) || regDbId <= 0) {
          res.status(400).json({ error: "Valid registration ID is required for Lensation uploads." });
          return;
        }
        const reg = await getVerifiedLensationRegistrationForUpload(req.dbUser.uid, regDbId);
        standardizedFileName = buildStandardizedFileName({
          name: reg.participantName,
          institution: reg.institutionName,
          label: reg.segmentTitle || "Lensation",
          originalFileName,
          mimeType
        });
      }
    } catch (error) {
      if (error instanceof SegmentUnavailableError) {
        res.status(403).json({ error: error.message, code: error.code });
        return;
      }
      const msg = error instanceof Error ? error.message : "Upload authorization failed.";
      res.status(400).json({ error: msg });
      return;
    }
    const cfg = getGasUploadConfig();
    if (!cfg.enabled) {
      res.json({
        enabled: false,
        type: uploadType,
        fileName: standardizedFileName,
        mimeType,
        error: "Direct Google Drive upload is not configured yet (set GAS_UPLOAD_URL and GAS_UPLOAD_SECRET)."
      });
      return;
    }
    const session = createSignedUploadToken(cfg.secret, {
      uid: req.dbUser.uid,
      type: uploadType,
      fileName: standardizedFileName,
      mimeType
    });
    res.json({
      enabled: true,
      type: uploadType,
      uploadUrl: cfg.uploadUrl,
      uploadToken: session.uploadToken,
      uploadId: session.uploadId,
      expiresAt: session.expiresAt,
      fileName: standardizedFileName,
      mimeType,
      singleMaxBytes: cfg.singleMaxBytes,
      chunkRawBytes: cfg.chunkRawBytes
    });
  });
  app.post(
    "/api/ca/register",
    requireAuth,
    requireCaAccount,
    caRegisterRateLimiter,
    express.json({ limit: "4mb" }),
    async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      const body = parseBody(caRegisterSchema, req.body, res);
      if (!body) return;
      const educationalLevel = body.educationalLevel ?? body.className ?? "";
      const className = body.className ?? educationalLevel;
      try {
        const ca = await registerCampusAmbassador(req.dbUser.uid, req.dbUser.email, {
          fullName: body.fullName,
          institutionName: body.institutionName,
          branch: body.branch ?? "",
          educationalLevel,
          className,
          rollNo: body.rollNo ?? "",
          phone: body.phone ?? "",
          whatsappNumber: body.whatsappNumber ?? "",
          facebookUrl: body.facebookUrl ?? "",
          instagramUrl: body.instagramUrl ?? "",
          socialFollowers: body.socialFollowers ?? "",
          previousExperience: body.previousExperience ?? "",
          caAchievement: body.caAchievement ?? "",
          estimatedParticipants: body.estimatedParticipants ?? "",
          institutionalClubs: body.institutionalClubs ?? "",
          extraCurricularActivities: body.extraCurricularActivities ?? "",
          obacMemberRef: body.obacMemberRef ?? "",
          acknowledged: body.acknowledged,
          customAnswers: body.customAnswers,
          photoBase64: body.photoBase64,
          photoMime: body.photoMime ?? "",
          photoFileId: body.photoFileId,
          photoUrl: body.photoUrl,
          photoDirectUrl: body.photoDirectUrl,
          photoFileName: body.photoFileName,
          photoFileSize: body.photoFileSize
        });
        scheduleCaSheetsBackupSync();
        res.status(201).json({ ok: true, ca });
      } catch (error) {
        if (error instanceof CaConflictError) {
          res.status(409).json({
            error: error.message,
            code: error.code,
            ca: error.ca ?? null
          });
          return;
        }
        const msg = error instanceof Error ? error.message : "Failed to submit CA registration.";
        res.status(400).json({ error: msg });
      }
    }
  );
  app.patch(
    "/api/ca/me",
    requireAuth,
    requireCaAccount,
    caRegisterRateLimiter,
    express.json({ limit: "4mb" }),
    async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      const body = parseBody(caUpdateMeSchema, req.body, res);
      if (!body) return;
      try {
        const ca = await updateMyCaRegistration(
          req.dbUser.uid,
          req.dbUser.email,
          body
        );
        scheduleCaSheetsBackupSync();
        res.json({ ok: true, ca: await enrichCaForSelf(ca) });
      } catch (error) {
        const msg = error instanceof Error ? error.message : "Failed to update CA profile.";
        res.status(400).json({ error: msg });
      }
    }
  );
  app.get("/api/admin/ca", requireAuth, requireSuperAdmin, async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const registrations = await listCaRegistrationsAdmin();
      res.json({ registrations });
    } catch (error) {
      console.error("GET /api/admin/ca error:", error);
      res.status(500).json({ error: "Failed to load CA registrations." });
    }
  });
  app.get("/api/admin/ca/settings", requireAuth, requireSuperAdmin, async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const settings = await getCaSettings();
      res.json({ settings });
    } catch (error) {
      console.error("GET /api/admin/ca/settings error:", error);
      res.status(500).json({ error: "Failed to load CA settings." });
    }
  });
  app.put("/api/admin/ca/settings", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const body = parseBody(caSettingsSchema, req.body, res);
    if (!body) return;
    try {
      const settings = await saveCaSettings(body, req.dbUser.email, req.dbUser.uid);
      invalidateShortCache("ca_settings");
      res.json({ ok: true, settings });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to save CA settings.";
      res.status(400).json({ error: msg });
    }
  });
  app.get("/api/admin/ca/export.xlsx", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    try {
      const snapshot = await buildCaExportSnapshotAdmin();
      const buffer = buildReadOnlyXlsxBuffer({
        sheetName: "9th NAF CA 2027",
        headers: snapshot.headers,
        rows: snapshot.rows
      });
      await logAuditEvent(
        req.dbUser.email,
        req.dbUser.uid,
        "export_ca_xlsx",
        `rows:${snapshot.total}`,
        `Exported ${snapshot.total} CA applications to read-only Excel (.xlsx)`
      );
      const dateStamp = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
      res.setHeader(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      );
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="9th-naf-2027-ca-applications-${dateStamp}.xlsx"`
      );
      res.send(buffer);
    } catch (error) {
      console.error("GET /api/admin/ca/export.xlsx error:", error);
      res.status(500).json({ error: "Failed to export CA applications Excel backup." });
    }
  });
  app.get("/api/admin/ca/sheets-status", requireAuth, requireSuperAdmin, (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({ status: getSheetsBackupStatus() });
  });
  app.post("/api/admin/ca/sync-sheets", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const current = getSheetsBackupStatus();
      if (!current.configured) {
        res.status(400).json({
          error: "Google Sheets backup webhook is not configured. Set GAS_SHEETS_WEBHOOK_URL (or GAS_UPLOAD_URL) and GAS_SHEETS_SECRET (or GAS_UPLOAD_SECRET) in server environment variables.",
          status: current
        });
        return;
      }
      const status = await runOneWayCaSheetsBackupSync();
      if (status.state === "error") {
        res.status(500).json({
          error: isProd2 ? "Google Sheets one-way backup sync failed." : status.lastError || "Google Sheets one-way backup sync failed.",
          status: isProd2 ? { ...status, lastError: status.lastError ? "Sync failed (see server logs)." : null } : status
        });
        return;
      }
      await logAuditEvent(
        req.dbUser.email,
        req.dbUser.uid,
        "sync_ca_sheets",
        `rows:${status.lastRowCount}`,
        `Synced ${status.lastRowCount} CA applications one-way to Google Sheets backup`
      );
      res.json({ ok: true, status });
    } catch (error) {
      console.error("POST /api/admin/ca/sync-sheets error:", error);
      res.status(500).json({
        error: safeServerErrorMessage(error, "Google Sheets backup sync failed."),
        status: getSheetsBackupStatus()
      });
    }
  });
  app.post("/api/admin/ca/recalculate-points", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const result = await recalculateAllReferralPointsAdmin(req.dbUser.email, req.dbUser.uid);
      scheduleCaSheetsBackupSync();
      res.json({ ok: true, ...result });
    } catch (error) {
      console.error("POST /api/admin/ca/recalculate-points error:", error);
      res.status(500).json({ error: "Failed to recalculate referral points." });
    }
  });
  app.get("/api/admin/referrals/settings", requireAuth, requireSuperAdmin, async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const settings = await getReferralSettingsAdmin();
      res.json({ settings });
    } catch (error) {
      console.error("GET /api/admin/referrals/settings error:", error);
      res.status(500).json({ error: "Failed to load referral settings." });
    }
  });
  app.put("/api/admin/referrals/settings", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const body = parseBody(referralSettingsSchema, req.body, res);
    if (!body) return;
    try {
      const settings = await saveReferralSettingsAdmin(
        body,
        req.dbUser.email,
        req.dbUser.uid
      );
      invalidateShortCache("referral_fields");
      res.json({ ok: true, settings });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to save referral settings.";
      res.status(400).json({ error: msg });
    }
  });
  app.get("/api/admin/referrals/club-members", requireAuth, requireSuperAdmin, async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const members = await listClubMemberReferralsAdmin();
      res.json({ members });
    } catch (error) {
      console.error("GET /api/admin/referrals/club-members error:", error);
      res.status(500).json({ error: "Failed to load club member referrals." });
    }
  });
  app.get("/api/admin/ca/:id/photo", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    const caId = Number(req.params["id"]);
    if (!Number.isInteger(caId) || caId <= 0) {
      res.status(400).json({ error: "Invalid CA registration ID." });
      return;
    }
    try {
      const photo = await getCaPhotoByIdAdmin(caId);
      if (!photo) {
        res.status(404).json({ error: "Photo not found." });
        return;
      }
      res.setHeader("Content-Type", photo.mime);
      res.send(photo.data);
    } catch (error) {
      console.error("GET /api/admin/ca/:id/photo error:", error);
      res.status(500).json({ error: "Failed to load photo." });
    }
  });
  app.patch("/api/admin/ca/:id", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const caId = Number(req.params["id"]);
    if (!Number.isInteger(caId) || caId <= 0) {
      res.status(400).json({ error: "Invalid CA registration ID." });
      return;
    }
    const body = parseBody(adminCaPatchSchema, req.body, res);
    if (!body) return;
    try {
      const ca = await updateCaFieldsAdmin(
        caId,
        body,
        req.dbUser.email,
        req.dbUser.uid
      );
      scheduleCaSheetsBackupSync();
      res.json({ ok: true, ca });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to update CA application.";
      res.status(400).json({ error: msg });
    }
  });
  app.post("/api/admin/ca/:id/select", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const caId = Number(req.params["id"]);
    if (!Number.isInteger(caId) || caId <= 0) {
      res.status(400).json({ error: "Invalid CA registration ID." });
      return;
    }
    try {
      const result = await selectCaRegistrationAdmin(caId, req.dbUser.email, req.dbUser.uid);
      invalidateShortCacheByPrefix("ca_verify:");
      scheduleCaSheetsBackupSync();
      res.json({ ok: true, ...result });
    } catch (error) {
      if (error instanceof CaConflictError) {
        res.status(409).json({ error: error.message, code: error.code });
        return;
      }
      const msg = error instanceof Error ? error.message : "Failed to select Campus Ambassador.";
      res.status(400).json({ error: msg });
    }
  });
  app.post("/api/admin/ca/:id/resend-email", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const caId = Number(req.params["id"]);
    if (!Number.isInteger(caId) || caId <= 0) {
      res.status(400).json({ error: "Invalid CA registration ID." });
      return;
    }
    try {
      const result = await resendCaSelectionEmailAdmin(caId, req.dbUser.email, req.dbUser.uid);
      scheduleCaSheetsBackupSync();
      res.json({ ok: true, ...result });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to resend CA selection email.";
      res.status(400).json({ error: msg });
    }
  });
  app.post("/api/admin/ca/:id/reject", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const caId = Number(req.params["id"]);
    if (!Number.isInteger(caId) || caId <= 0) {
      res.status(400).json({ error: "Invalid CA registration ID." });
      return;
    }
    const body = parseBody(rejectReasonSchema, req.body, res);
    if (!body) return;
    const reason = body.reason || "";
    try {
      const ca = await rejectCaRegistrationAdmin(caId, req.dbUser.email, req.dbUser.uid, reason);
      invalidateShortCacheByPrefix("ca_verify:");
      scheduleCaSheetsBackupSync();
      res.json({ ok: true, ca });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to reject Campus Ambassador.";
      res.status(400).json({ error: msg });
    }
  });
  app.get("/api/naf9/my-registrations", requireAuth, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const data = await getMyNaf9PortalData(req.dbUser.uid);
      const signedTickets = await Promise.all(
        data.tickets.map(async (t) => {
          let qrDataUrl = null;
          let qrPayload = null;
          const { qrJti, qrRevoked } = await ensureParticipantQrJti(t.ticketId);
          if (!qrRevoked) {
            try {
              qrPayload = signOpaqueQrJti(qrJti);
              qrDataUrl = await QRCode3.toDataURL(qrPayload, {
                width: 300,
                margin: 2,
                errorCorrectionLevel: "M"
              });
            } catch (qrErr) {
              if (!(qrErr instanceof QrSigningConfigError)) throw qrErr;
            }
          }
          return { ...t, qrPayload, qrDataUrl };
        })
      );
      res.json({
        user: {
          email: req.dbUser.email,
          displayName: req.dbUser.displayName
        },
        tickets: signedTickets,
        ticket: signedTickets[0] ?? null,
        registrations: data.registrations
      });
    } catch (error) {
      console.error("GET /api/naf9/my-registrations error:", error);
      res.status(500).json({ error: "Failed to load your registrations." });
    }
  });
  app.get("/api/naf9/payment-methods", async (_req, res) => {
    try {
      const methods = await withShortCache(
        "payment_methods",
        PUBLIC_CACHE_TTL_MS,
        () => listPublicPaymentMethods()
      );
      res.setHeader("Cache-Control", PUBLIC_CACHE_HEADER);
      res.json({ methods });
    } catch (error) {
      console.error("GET /api/naf9/payment-methods error:", error);
      res.status(500).json({ error: "Failed to load payment methods." });
    }
  });
  app.get("/api/naf9/referral-fields", async (_req, res) => {
    try {
      const fields = await withShortCache(
        "referral_fields",
        PUBLIC_CACHE_TTL_MS,
        () => getPublicReferralFieldHints()
      );
      res.setHeader("Cache-Control", PUBLIC_CACHE_HEADER);
      res.json(fields);
    } catch (error) {
      console.error("GET /api/naf9/referral-fields error:", error);
      res.status(500).json({ error: "Failed to load referral field hints." });
    }
  });
  const handleVerifyCaCode = async (rawCode, res) => {
    res.setHeader("Cache-Control", "no-store");
    const normalized = String(rawCode ?? "").trim().toUpperCase().replace(/\s+/g, "").slice(0, 48);
    if (!normalized) {
      res.status(400).json({ valid: false, code: "", message: "Please enter a CA code to verify." });
      return;
    }
    try {
      const result = await withShortCache(
        `ca_verify:${normalized}`,
        CA_VERIFY_CACHE_TTL_MS,
        () => verifyCaReferralCodePublic(normalized)
      );
      if (!result.valid) {
        res.status(404).json(result);
        return;
      }
      res.json(result);
    } catch (error) {
      console.error("verify-ca-code error:", error);
      res.status(500).json({ valid: false, code: normalized, message: "Could not verify CA code right now." });
    }
  };
  app.get("/api/naf9/verify-ca-code", caVerifyRateLimiter, async (req, res) => {
    await handleVerifyCaCode(req.query["code"], res);
  });
  app.post("/api/naf9/verify-ca-code", caVerifyRateLimiter, async (req, res) => {
    const body = parseBody(verifyCaCodeSchema, req.body, res);
    if (!body) return;
    await handleVerifyCaCode(body.code, res);
  });
  app.post("/api/naf9/register", requireAuth, naf9WriteRateLimiter, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const body = parseBody(naf9RegisterSchema, req.body, res);
    if (!body) return;
    const lockKey = `${req.dbUser.uid}:${body.segmentId.trim().toLowerCase()}:${body.name.trim().toLowerCase()}`;
    if (registerInFlight.has(lockKey)) {
      res.status(409).json({
        error: "Your registration is already being submitted. Please wait a moment.",
        code: "DUPLICATE_SUBMIT_IN_FLIGHT"
      });
      return;
    }
    registerInFlight.add(lockKey);
    try {
      const created = await createNaf9Registration(req.dbUser.uid, req.dbUser.email, {
        participantName: body.name,
        institutionName: body.institution,
        classBatch: body.classBatch ?? "",
        phone: body.phone ?? "",
        segmentId: body.segmentId,
        segmentTitle: body.segmentTitle ?? "",
        segmentCategory: body.segmentCategory ?? "INDOOR",
        amount: body.amount ?? body.fee ?? 0,
        paymentMethod: body.method ?? "bKash",
        senderNumber: body.senderNumber ?? "",
        trxId: body.trxId ?? "",
        teamMembers: body.team ?? "",
        caReferralCode: body.caReferralCode ?? "",
        clubMemberRef: body.clubMemberRef ?? "",
        subCategory: body.subCategory ?? "",
        gender: body.gender ?? ""
      });
      res.status(201).json({
        ok: true,
        id: created.id,
        regId: created.regId,
        division: created.division || "",
        status: created.status
      });
    } catch (error) {
      if (error instanceof SegmentUnavailableError) {
        res.status(403).json({ error: error.message, code: error.code });
        return;
      }
      const msg = error instanceof Error ? error.message : "Failed to save registration.";
      res.status(400).json({ error: msg });
    } finally {
      registerInFlight.delete(lockKey);
    }
  });
  app.post("/api/naf9/registrations/:id/resubmit", requireAuth, naf9WriteRateLimiter, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const regDbId = Number(req.params["id"]);
    if (!Number.isInteger(regDbId) || regDbId <= 0) {
      res.status(400).json({ error: "Invalid registration ID." });
      return;
    }
    const body = parseBody(naf9ResubmitSchema, req.body, res);
    if (!body) return;
    try {
      await resubmitNaf9Payment(
        req.dbUser.uid,
        regDbId,
        body.method ?? "bKash",
        body.senderNumber ?? "",
        body.trxId ?? ""
      );
      res.json({ ok: true });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to resubmit payment.";
      res.status(400).json({ error: msg });
    }
  });
  app.post("/api/naf9/registrations/:id/submission/file", requireAuth, async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.status(410).json({
      error: "Binary uploads through the server are disabled so high-resolution files are not limited to 4.5 MB. Please use the direct Google Drive upload flow or attach a Drive link.",
      code: "USE_DIRECT_UPLOAD"
    });
  });
  app.post("/api/naf9/registrations/:id/submission/drive", requireAuth, naf9WriteRateLimiter, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const regDbId = Number(req.params["id"]);
    if (!Number.isInteger(regDbId) || regDbId <= 0) {
      res.status(400).json({ error: "Invalid registration ID." });
      return;
    }
    const body = parseBody(naf9DriveSubmissionSchema, req.body, res);
    if (!body) return;
    try {
      const meta = await addNaf9DriveSubmission(req.dbUser.uid, regDbId, {
        driveUrl: body.driveUrl ?? "",
        fileUrl: body.fileUrl,
        fileId: body.fileId,
        directViewUrl: body.directViewUrl,
        fileName: body.fileName,
        mimeType: body.mimeType,
        fileSize: body.fileSize
      });
      res.status(201).json({ ok: true, submission: meta });
    } catch (error) {
      if (error instanceof SegmentUnavailableError) {
        res.status(403).json({ error: error.message, code: error.code });
        return;
      }
      const msg = error instanceof Error ? error.message : "Failed to save Drive metadata.";
      res.status(400).json({ error: msg });
    }
  });
  app.get("/api/naf9/submissions/:id/file", requireAuth, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    const subId = Number(req.params["id"]);
    if (!Number.isInteger(subId) || subId <= 0) {
      res.status(400).json({ error: "Invalid submission ID." });
      return;
    }
    try {
      const isMain = req.dbUser.role === "super_admin" && req.dbUser.active;
      const file = await getSubmissionFileForDownload(subId, req.dbUser.uid, isMain);
      if (!file) {
        res.status(404).json({ error: "File not found." });
        return;
      }
      res.setHeader("Content-Type", file.mimeType);
      res.setHeader("Content-Disposition", `attachment; filename="${file.fileName.replace(/"/g, "")}"`);
      res.send(file.fileData);
    } catch (error) {
      if (error instanceof Error && error.message === "FORBIDDEN") {
        res.status(403).json({ error: "Access denied." });
        return;
      }
      console.error("GET /api/naf9/submissions/:id/file error:", error);
      res.status(500).json({ error: "Failed to download file." });
    }
  });
  app.delete("/api/naf9/submissions/:id", requireAuth, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const subId = Number(req.params["id"]);
    if (!Number.isInteger(subId) || subId <= 0) {
      res.status(400).json({ error: "Invalid submission ID." });
      return;
    }
    try {
      const isMain = req.dbUser.role === "super_admin" && req.dbUser.active;
      await deleteNaf9Submission(subId, req.dbUser.uid, isMain);
      res.json({ ok: true });
    } catch (error) {
      if (error instanceof Error && error.message === "FORBIDDEN") {
        res.status(403).json({ error: "Access denied." });
        return;
      }
      const msg = error instanceof Error ? error.message : "Failed to delete submission.";
      res.status(400).json({ error: msg });
    }
  });
  app.get("/api/admin/payments", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const data = await listAdminPayments({
        page: Number(req.query["page"]) || 1,
        pageSize: Number(req.query["pageSize"]) || 50,
        search: typeof req.query["search"] === "string" ? req.query["search"].slice(0, 120) : "",
        segment: typeof req.query["segment"] === "string" ? req.query["segment"].slice(0, 120) : "",
        status: typeof req.query["status"] === "string" ? req.query["status"].slice(0, 32) : "",
        caCode: typeof req.query["caCode"] === "string" ? req.query["caCode"].slice(0, 60) : ""
      });
      res.json(data);
    } catch (error) {
      console.error("GET /api/admin/payments error:", error);
      res.status(500).json({ error: "Failed to load payments." });
    }
  });
  app.get("/api/admin/payments/export.csv", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const query = {
      search: typeof req.query["search"] === "string" ? req.query["search"].slice(0, 120) : "",
      segment: typeof req.query["segment"] === "string" ? req.query["segment"].slice(0, 120) : "",
      status: typeof req.query["status"] === "string" ? req.query["status"].slice(0, 32) : "",
      caCode: typeof req.query["caCode"] === "string" ? req.query["caCode"].slice(0, 60) : ""
    };
    const dateStamp = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
    try {
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="9th-naf-2027-registrations-${dateStamp}.csv"`
      );
      res.write("\uFEFF");
      res.write(
        [
          "Reg ID",
          "Ticket ID",
          "Participant Name",
          "Institution",
          "Class / Batch",
          "Division",
          "Email",
          "Phone",
          "Segment",
          "Category",
          "Amount (BDT)",
          "Payment Method",
          "Sender Number",
          "TrxID",
          "Team Members",
          "CA Referral Code",
          "Club Member Ref",
          "Referral Status",
          "Awarded Points",
          "Status",
          "Rejection Reason",
          "Verified By",
          "Drive URLs",
          "Created At"
        ].map(csvCell).join(",") + "\r\n"
      );
      let exportedCount = 0;
      for await (const batch of iterateAdminPaymentsForExport(query, 500)) {
        const chunk = batch.map(
          (r) => [
            r.regId,
            r.ticketId,
            r.participantName,
            r.institutionName,
            r.classBatch,
            r.division,
            r.ownerEmail,
            r.phone,
            r.segmentTitle,
            r.segmentCategory,
            r.amount,
            r.paymentMethod,
            r.senderNumber,
            r.trxId,
            r.teamMembers,
            r.caReferralCode,
            r.clubMemberRef,
            r.referralStatus,
            r.awardedPoints,
            r.status,
            r.rejectionReason,
            r.verifiedBy,
            r.driveUrls,
            r.createdAt
          ].map(csvCell).join(",")
        ).join("\r\n");
        if (chunk) {
          exportedCount += batch.length;
          res.write(chunk + "\r\n");
        }
      }
      res.end();
      void logAuditEvent(
        req.dbUser.email,
        req.dbUser.uid,
        "export_registrations_csv",
        "naf9_registrations",
        `Exported ${exportedCount} registrations to CSV`
      ).catch(() => {
      });
    } catch (error) {
      console.error("GET /api/admin/payments/export.csv error:", error);
      if (!res.headersSent) {
        res.status(500).json({ error: "Failed to export registrations CSV." });
      } else {
        res.end();
      }
    }
  });
  app.post("/api/admin/payments/:id/verify", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const regDbId = Number(req.params["id"]);
    if (!Number.isInteger(regDbId) || regDbId <= 0) {
      res.status(400).json({ error: "Invalid registration ID." });
      return;
    }
    try {
      const result = await verifyRegistrationPayment(regDbId, req.dbUser.email, req.dbUser.uid);
      if (result.referralAwarded) {
        scheduleCaSheetsBackupSync();
      }
      res.json(result);
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to verify payment.";
      res.status(400).json({ error: msg });
    }
  });
  app.post("/api/admin/payments/:id/resend-ticket-email", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const regDbId = Number(req.params["id"]);
    if (!Number.isInteger(regDbId) || regDbId <= 0) {
      res.status(400).json({ error: "Invalid registration ID." });
      return;
    }
    try {
      const result = await resendRegistrationTicketEmailAdmin(regDbId, req.dbUser.email, req.dbUser.uid);
      res.json(result);
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to resend ticket email.";
      res.status(400).json({ error: msg });
    }
  });
  app.post("/api/admin/payments/:id/reject", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const regDbId = Number(req.params["id"]);
    if (!Number.isInteger(regDbId) || regDbId <= 0) {
      res.status(400).json({ error: "Invalid registration ID." });
      return;
    }
    const body = parseBody(rejectReasonSchema, req.body, res);
    if (!body) return;
    const reason = body.reason || "";
    try {
      await rejectRegistrationPayment(regDbId, reason, req.dbUser.email, req.dbUser.uid);
      res.json({ ok: true });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to reject payment.";
      res.status(400).json({ error: msg });
    }
  });
  app.patch("/api/admin/payments/:id", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const regDbId = Number(req.params["id"]);
    if (!Number.isInteger(regDbId) || regDbId <= 0) {
      res.status(400).json({ error: "Invalid registration ID." });
      return;
    }
    const body = parseBody(adminPaymentPatchSchema, req.body, res);
    if (!body) return;
    try {
      await updateRegistrationAdmin(
        regDbId,
        body,
        req.dbUser.email,
        req.dbUser.uid
      );
      res.json({ ok: true });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to update registration.";
      res.status(400).json({ error: msg });
    }
  });
  app.delete("/api/admin/payments/:id", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const regDbId = Number(req.params["id"]);
    if (!Number.isInteger(regDbId) || regDbId <= 0) {
      res.status(400).json({ error: "Invalid registration ID." });
      return;
    }
    try {
      await deleteRegistrationAdmin(regDbId, req.dbUser.email, req.dbUser.uid);
      res.json({ ok: true });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to delete registration.";
      res.status(400).json({ error: msg });
    }
  });
  app.get("/api/admin/payment-methods", requireAuth, requireSuperAdmin, async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const methods = await listAllPaymentMethodsAdmin();
      res.json({ methods });
    } catch (error) {
      console.error("GET /api/admin/payment-methods error:", error);
      res.status(500).json({ error: "Failed to load payment methods." });
    }
  });
  app.post("/api/admin/payment-methods", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const body = parseBody(createPaymentMethodSchema, req.body, res);
    if (!body) return;
    try {
      const method = await createPaymentMethodAdmin(
        {
          name: body.name,
          accountNumber: body.accountNumber ?? "",
          accountType: body.accountType ?? "Send Money",
          instructions: body.instructions ?? "",
          requireTrxId: body.requireTrxId !== false,
          trxMinLen: body.trxMinLen,
          trxMaxLen: body.trxMaxLen,
          trxRegex: body.trxRegex ?? "",
          trxPlaceholder: body.trxPlaceholder ?? "9B4K7L2M8P",
          enabled: body.enabled !== false,
          sortOrder: body.sortOrder
        },
        req.dbUser.email,
        req.dbUser.uid
      );
      invalidateShortCache("payment_methods");
      res.status(201).json({ ok: true, method });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to create payment method.";
      res.status(400).json({ error: msg });
    }
  });
  app.patch("/api/admin/payment-methods/:id", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const methodId = Number(req.params["id"]);
    if (!Number.isInteger(methodId) || methodId <= 0) {
      res.status(400).json({ error: "Invalid payment method ID." });
      return;
    }
    const body = parseBody(updatePaymentMethodSchema, req.body, res);
    if (!body) return;
    try {
      const method = await updatePaymentMethodAdmin(
        methodId,
        body,
        req.dbUser.email,
        req.dbUser.uid
      );
      invalidateShortCache("payment_methods");
      res.json({ ok: true, method });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to update payment method.";
      res.status(400).json({ error: msg });
    }
  });
  app.delete("/api/admin/payment-methods/:id", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const methodId = Number(req.params["id"]);
    if (!Number.isInteger(methodId) || methodId <= 0) {
      res.status(400).json({ error: "Invalid payment method ID." });
      return;
    }
    try {
      await deletePaymentMethodAdmin(methodId, req.dbUser.email, req.dbUser.uid);
      invalidateShortCache("payment_methods");
      res.json({ ok: true });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to delete payment method.";
      res.status(400).json({ error: msg });
    }
  });
  app.use("/api/gate", requireGateSecret, gateRateLimiter);
  app.post("/api/gate/unlock", gateUnlockRateLimiter, async (req, res) => {
    const body = parseBody(gateUnlockSchema, req.body, res);
    if (!body) return;
    const code1 = body.code1;
    const code2 = body.code2;
    const volunteerName = body.volunteer_name || "";
    try {
      const result = await unlockGateSession(code1, code2, volunteerName);
      if (!result) {
        res.status(401).json({ error: "Invalid, expired, or revoked access codes." });
        return;
      }
      res.status(200).json(result);
    } catch (error) {
      console.error("POST /api/gate/unlock error:", error);
      res.status(500).json({ error: "Gate unlock failed." });
    }
  });
  app.post("/api/gate/status", async (req, res) => {
    const body = parseBody(gateSessionSchema, req.body, res);
    if (!body) return;
    const sessionId = body.session_id || "";
    try {
      const active = await verifyActiveGateSession(sessionId);
      if (!active) {
        res.status(401).json({ active: false, revoked: true });
        return;
      }
      res.status(200).json({ active: true });
    } catch (error) {
      console.error("POST /api/gate/status error:", error);
      res.status(500).json({ error: "Status check failed." });
    }
  });
  app.post("/api/gate/lock", async (req, res) => {
    const body = parseBody(gateSessionSchema, req.body, res);
    if (!body) return;
    const sessionId = body.session_id || "";
    if (!sessionId.trim()) {
      res.status(400).json({ error: "session_id is required." });
      return;
    }
    try {
      await lockGateSession(sessionId);
      res.status(200).json({ ok: true, locked: true });
    } catch (error) {
      console.error("POST /api/gate/lock error:", error);
      res.status(500).json({ error: "Failed to lock session." });
    }
  });
  app.post("/api/gate/check-in", async (req, res) => {
    const body = parseBody(gateCheckInSchema, req.body, res);
    if (!body) return;
    const rawQr = body.qr_payload || body.token || body.ticket_id || "";
    const scannedBy = body.scanned_by || "";
    const scannedAt = body.scanned_at;
    const sessionId = body.session_id || "";
    try {
      const result = await verifyAndCheckInPass(rawQr, scannedBy, scannedAt, sessionId, {
        requireSignedQr: true
      });
      if (result.status === 200 && result.body && result.body.outcome === "valid") {
      }
      res.status(result.status).json(result.body);
    } catch (error) {
      if (error instanceof QrSigningConfigError) {
        res.status(503).json({ error: error.message, code: error.code });
        return;
      }
      console.error("POST /api/gate/check-in error:", error);
      res.status(500).json({ error: "Gate check-in failed." });
    }
  });
  app.post("/api/gate/verify", async (req, res) => {
    const body = parseBody(gateCheckInSchema, req.body, res);
    if (!body) return;
    const ticketOrQr = body.qr_payload || body.ticket_id || body.token || "";
    const scannedBy = body.scanned_by || "";
    const scannedAt = body.scanned_at;
    const sessionId = body.session_id || "";
    try {
      const result = await verifyAndCheckInPass(ticketOrQr, scannedBy, scannedAt, sessionId);
      if (result.status === 200 && result.body && result.body.outcome === "valid") {
      }
      res.status(result.status).json(result.body);
    } catch (error) {
      if (error instanceof QrSigningConfigError) {
        res.status(503).json({ error: error.message, code: error.code });
        return;
      }
      console.error("POST /api/gate/verify error:", error);
      res.status(500).json({ error: "Verification failed." });
    }
  });
  app.get("/api/gate/tickets/:ticketId", async (req, res) => {
    const ticketId = String(req.params["ticketId"] || "");
    const headerSess = req.headers["x-gate-session"];
    const sessionId = typeof headerSess === "string" ? headerSess : typeof req.query["session_id"] === "string" ? req.query["session_id"] : "";
    try {
      const result = await lookupGatePassByTicketId(ticketId, sessionId);
      res.status(result.status).json(result.body);
    } catch (error) {
      console.error("GET /api/gate/tickets/:ticketId error:", error);
      res.status(500).json({ error: "Ticket lookup failed." });
    }
  });
  app.post("/api/gate/lookup", async (req, res) => {
    const body = parseBody(gateLookupSchema, req.body, res);
    if (!body) return;
    const ticketId = body.ticket_id || body.ticketId || "";
    const sessionId = body.session_id || (typeof req.headers["x-gate-session"] === "string" ? req.headers["x-gate-session"] : "");
    try {
      const result = await lookupGatePassByTicketId(ticketId, sessionId);
      res.status(result.status).json(result.body);
    } catch (error) {
      console.error("POST /api/gate/lookup error:", error);
      res.status(500).json({ error: "Ticket lookup failed." });
    }
  });
  app.post("/api/gate/search", async (req, res) => {
    const body = parseBody(gateSearchSchema, req.body, res);
    if (!body) return;
    const query = body.query || "";
    const sessionId = body.session_id || "";
    try {
      const result = await searchGatePasses(query, sessionId);
      res.status(result.status).json(result.body);
    } catch (error) {
      console.error("POST /api/gate/search error:", error);
      res.status(500).json({ error: "Search failed." });
    }
  });
  app.all("/api/gate/*", (_req, res) => {
    res.status(404).json({ error: "Gate endpoint not found." });
  });
  app.get("/api/admin/scanner/operators", requireAuth, requireSuperAdmin, async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const operators = await listScannerOperatorsAdmin();
      res.json({ operators });
    } catch (error) {
      if (error instanceof ScannerMigrationMissingError) {
        res.status(503).json({ error: error.message, code: error.code });
        return;
      }
      console.error("GET /api/admin/scanner/operators error:", error);
      res.status(500).json({ error: "Failed to load scanner operators." });
    }
  });
  app.post("/api/admin/scanner/operators", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const body = parseBody(createScannerOperatorSchema, req.body, res);
    if (!body) return;
    try {
      const operator = await createScannerOperatorAdmin({
        operatorName: body.operatorName,
        gateLocation: body.gateLocation,
        createdBy: req.dbUser.email,
        customScannerId: body.customScannerId,
        customPin: body.customPin
      });
      res.status(201).json({ ok: true, operator });
    } catch (error) {
      if (error instanceof ScannerMigrationMissingError) {
        res.status(503).json({ error: error.message, code: error.code });
        return;
      }
      const msg = error instanceof Error ? error.message : "Failed to create scanner operator.";
      res.status(400).json({ error: msg });
    }
  });
  app.post(
    "/api/admin/scanner/operators/:id/status",
    requireAuth,
    requireSuperAdmin,
    async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      const id = String(req.params["id"] || "").trim();
      if (!isValidUuid(id)) {
        res.status(400).json({ error: "Invalid operator ID." });
        return;
      }
      const body = parseBody(scannerOperatorStatusSchema, req.body, res);
      if (!body) return;
      try {
        const operator = await setScannerOperatorStatusAdmin(
          id,
          body.status,
          body.reason || "",
          req.dbUser.email
        );
        res.json({ ok: true, operator });
      } catch (error) {
        if (error instanceof ScannerMigrationMissingError) {
          res.status(503).json({ error: error.message, code: error.code });
          return;
        }
        const msg = error instanceof Error ? error.message : "Failed to update operator status.";
        res.status(400).json({ error: msg });
      }
    }
  );
  app.get("/api/admin/scanner/checkins", requireAuth, requireSuperAdmin, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const limit = Number(req.query["limit"]) || 100;
    try {
      const checkins = await listScannerCheckinsAdmin(limit);
      res.json({ checkins });
    } catch (error) {
      if (error instanceof ScannerMigrationMissingError) {
        res.status(503).json({ error: error.message, code: error.code });
        return;
      }
      console.error("GET /api/admin/scanner/checkins error:", error);
      res.status(500).json({ error: "Failed to load check-in attribution feed." });
    }
  });
  const extractScannerBearer = (req) => {
    const auth = req.headers.authorization || "";
    if (!auth.startsWith("Bearer ")) return "";
    return auth.slice("Bearer ".length).trim();
  };
  const allowedScannerOrigins = new Set(
    (process.env["SCANNER_ALLOWED_ORIGINS"] || "").split(",").map((s) => s.trim().replace(/\/+$/, "")).filter((s) => /^https?:\/\/[^/\s*]+$/i.test(s))
  );
  app.use("/api/scanner", (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    res.vary("Authorization");
    res.vary("Origin");
    const reqOrigin = typeof req.headers.origin === "string" ? req.headers.origin.trim().replace(/\/+$/, "") : "";
    if (reqOrigin && allowedScannerOrigins.has(reqOrigin)) {
      res.setHeader("Access-Control-Allow-Origin", reqOrigin);
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
      res.setHeader("Access-Control-Max-Age", "600");
      if (req.method === "OPTIONS") {
        res.status(204).end();
        return;
      }
    }
    next();
  });
  app.post("/api/scanner/login", scannerLoginRateLimiter, async (req, res) => {
    const body = parseBody(scannerLoginSchema, req.body, res);
    if (!body) return;
    const scannerId = body.scanner_id;
    const pin = body.pin;
    const userAgent = String(req.headers["user-agent"] || "");
    try {
      const result = await scannerOperatorLogin(scannerId, pin, userAgent);
      res.status(result.status).json(result.body);
    } catch (error) {
      if (error instanceof ScannerMigrationMissingError) {
        res.status(503).json({ error: error.message, code: error.code });
        return;
      }
      console.error("POST /api/scanner/login error:", error);
      res.status(500).json({ error: "Scanner login failed." });
    }
  });
  app.post("/api/scanner/logout", scannerScanRateLimiter, async (req, res) => {
    const token = extractScannerBearer(req);
    try {
      if (token) await scannerOperatorLogout(token);
      res.json({ ok: true });
    } catch (error) {
      if (error instanceof ScannerMigrationMissingError) {
        res.status(503).json({ error: error.message, code: error.code });
        return;
      }
      res.status(500).json({ error: "Logout failed." });
    }
  });
  app.get("/api/scanner/me", scannerScanRateLimiter, async (req, res) => {
    const token = extractScannerBearer(req);
    if (!token) {
      res.status(401).json({ ok: false, code: "UNAUTHORIZED", error: "Missing session token." });
      return;
    }
    try {
      const result = await scannerOperatorSessionInfo(token);
      res.status(result.status).json(result.body);
    } catch (error) {
      if (error instanceof ScannerMigrationMissingError) {
        res.status(503).json({ error: error.message, code: error.code });
        return;
      }
      res.status(500).json({ error: "Session verification failed." });
    }
  });
  app.post("/api/scanner/verify", scannerScanRateLimiter, async (req, res) => {
    const token = extractScannerBearer(req);
    if (!token) {
      res.status(401).json({ ok: false, code: "UNAUTHORIZED", error: "Missing session token." });
      return;
    }
    const body = parseBody(scannerVerifySchema, req.body, res);
    if (!body) return;
    const qrPayload = body.qr_payload || body.token || "";
    const entryScope = body.entry_scope === "daily_entry" ? "daily_entry" : "single_festival_entry";
    try {
      const result = await scannerVerifySignedQr(token, qrPayload, entryScope);
      res.status(result.status).json(result.body);
    } catch (error) {
      if (error instanceof QrSigningConfigError || error instanceof ScannerMigrationMissingError) {
        res.status(503).json({ error: error.message, code: error.code });
        return;
      }
      console.error("POST /api/scanner/verify error:", error);
      res.status(500).json({ error: "QR verification failed." });
    }
  });
  app.post("/api/scanner/confirm", scannerScanRateLimiter, async (req, res) => {
    const token = extractScannerBearer(req);
    if (!token) {
      res.status(401).json({ ok: false, code: "UNAUTHORIZED", error: "Missing session token." });
      return;
    }
    const body = parseBody(scannerConfirmSchema, req.body, res);
    if (!body) return;
    const verificationToken = body.verification_token;
    try {
      const result = await scannerConfirmCheckin(token, verificationToken);
      if (result.status === 200 && result.body["outcome"] === "valid") {
      }
      res.status(result.status).json(result.body);
    } catch (error) {
      if (error instanceof ScannerMigrationMissingError) {
        res.status(503).json({ error: error.message, code: error.code });
        return;
      }
      console.error("POST /api/scanner/confirm error:", error);
      res.status(500).json({ error: "Check-in confirmation failed." });
    }
  });
  app.all("/api/scanner/*", (_req, res) => {
    res.status(404).json({ error: "Scanner API endpoint not found." });
  });
  app.all("/api/*", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.status(404).json({ error: "API endpoint not found." });
  });
  app.use(
    "/api",
    (err, req, res, next) => {
      if (res.headersSent) {
        next(err);
        return;
      }
      const e = err && typeof err === "object" ? err : {};
      res.setHeader("Cache-Control", "no-store");
      if (e.type === "entity.too.large" || e.status === 413) {
        res.status(413).json({
          error: "Uploaded payload is too large. Please choose a smaller image and try again.",
          code: "PAYLOAD_TOO_LARGE"
        });
        return;
      }
      if (e.type === "entity.parse.failed" || err instanceof SyntaxError && e.status === 400) {
        res.status(400).json({
          error: "Invalid JSON request body.",
          code: "INVALID_JSON"
        });
        return;
      }
      const rawStatus = Number(e.status || e.statusCode || 500);
      const status = rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;
      console.error(`API error on ${req.method} ${req.originalUrl}:`, err);
      res.status(status).json({
        error: status >= 500 ? "Internal server error." : e.message || "Request failed.",
        code: status === 503 ? "SERVICE_UNAVAILABLE" : "API_ERROR"
      });
    }
  );
  if (enableVite) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "custom"
    });
    app.use(vite.middlewares);
    app.get("*", async (req, res, next) => {
      if (req.path === "/api" || req.path.startsWith("/api/")) {
        res.setHeader("Cache-Control", "no-store");
        res.status(404).json({ error: "API endpoint not found." });
        return;
      }
      try {
        const indexPath = path.resolve(__dirname, "index.html");
        const template = fs.readFileSync(indexPath, "utf8");
        const transformed = await vite.transformIndexHtml(req.originalUrl, template);
        const nonce = String(res.locals["cspNonce"] || "");
        const finalHtml = nonce ? injectScriptNonce(transformed, nonce) : transformed;
        res.setHeader("Cache-Control", "no-store");
        res.type("html").send(finalHtml);
      } catch (err) {
        vite.ssrFixStacktrace(err);
        next(err);
      }
    });
  } else if (!process.env["VERCEL"]) {
    const distDir = path.resolve(__dirname, "dist");
    const distIndexPath = path.join(distDir, "index.html");
    const cachedIndexHtml = fs.existsSync(distIndexPath) ? fs.readFileSync(distIndexPath, "utf8") : "";
    app.use(
      express.static(distDir, {
        index: false,
        setHeaders(res, filePath) {
          const normalized = filePath.replace(/\\/g, "/");
          if (normalized.includes("/assets/")) {
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          } else if (normalized.includes("/images/")) {
            res.setHeader("Cache-Control", "public, max-age=604800, stale-while-revalidate=86400");
          } else {
            res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
          }
        }
      })
    );
    app.get("*", (req, res) => {
      if (req.path === "/api" || req.path.startsWith("/api/")) {
        res.setHeader("Cache-Control", "no-store");
        res.status(404).json({ error: "API endpoint not found." });
        return;
      }
      const nonce = String(res.locals["cspNonce"] || "");
      const html = cachedIndexHtml || fs.readFileSync(distIndexPath, "utf8");
      res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
      res.type("html").send(nonce ? injectScriptNonce(html, nonce) : html);
    });
  }
  return app;
}
function readCliArg(name) {
  const idx = process.argv.indexOf(name);
  if (idx !== -1 && process.argv[idx + 1]) {
    return process.argv[idx + 1];
  }
  const prefixed = process.argv.find((arg) => arg.startsWith(`${name}=`));
  return prefixed ? prefixed.slice(name.length + 1) : void 0;
}
function isRunningDirectly() {
  if (process.env["VERCEL"] || !process.argv[1]) return false;
  const entry = path.resolve(process.argv[1]);
  const self = path.resolve(__filename);
  if (entry === self) return true;
  const stripExt = (p) => p.replace(/\.(ts|mts|cts|js|mjs|cjs)$/, "");
  return stripExt(entry) === stripExt(self);
}
if (isRunningDirectly()) {
  const cliPort = Number(readCliArg("--port"));
  const listenPort = Number.isFinite(cliPort) && cliPort > 0 ? cliPort : PORT;
  const listenHost = readCliArg("--host") || process.env["HOST"] || "0.0.0.0";
  createApp({ enableVite: !isProd2, enableScheduler: false }).then((app) => {
    app.listen(listenPort, listenHost, () => {
      console.log(`NDOBAC server listening on http://${listenHost}:${listenPort}`);
    });
  }).catch((err) => {
    console.error("Server failed to start:", err);
    process.exit(1);
  });
}

// src/vercel-api.ts
var appPromise = null;
function getApp2() {
  if (!appPromise) {
    appPromise = createApp({ enableVite: false, enableScheduler: false }).catch((err) => {
      appPromise = null;
      throw err;
    });
  }
  return appPromise;
}
function normalizeRequestUrl(req) {
  const rawUrl = req.url || "/";
  let parsed;
  try {
    parsed = new URL(rawUrl, "http://localhost");
  } catch {
    return;
  }
  const isIndexPath = parsed.pathname === "/api/index" || parsed.pathname === "/api/index.js";
  const rewritePath = parsed.searchParams.get("__path");
  if (rewritePath !== null) {
    parsed.searchParams.delete("__path");
  }
  const qs = parsed.searchParams.toString();
  const suffix = qs ? `?${qs}` : "";
  if (isIndexPath) {
    if (rewritePath !== null) {
      const cleaned = rewritePath.replace(/[\x00-\x1f\x7f]/g, "").replace(/^\/+/, "");
      if (cleaned && !cleaned.split("/").some((seg) => seg === "..")) {
        req.url = `/api/${cleaned}${suffix}`;
        return;
      }
      req.url = `/api${suffix}`;
      return;
    }
    const origHeader = String(
      req.headers["x-vercel-original-url"] || req.headers["x-forwarded-uri"] || req.headers["x-invoke-path"] || ""
    ).trim();
    if (origHeader.startsWith("/api/") && !origHeader.startsWith("/api/index") && !/[\x00-\x1f\x7f]/.test(origHeader)) {
      req.url = origHeader;
      return;
    }
    req.url = `/api${suffix}`;
    return;
  }
  if (rewritePath !== null) {
    req.url = `${parsed.pathname}${suffix}`;
  }
}
async function handler(req, res) {
  try {
    normalizeRequestUrl(req);
    if (req.readableEnded && req.body !== void 0) {
      req._body = true;
    }
    const app = await getApp2();
    await new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        res.removeListener("finish", done);
        res.removeListener("close", done);
        resolve();
      };
      res.once("finish", done);
      res.once("close", done);
      if (res.writableEnded || res.destroyed) {
        done();
        return;
      }
      app(req, res);
    });
  } catch (err) {
    console.error("Serverless API initialization error:", err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.end(
        JSON.stringify({
          error: "API initialization failed.",
          code: "SERVERLESS_INIT_ERROR"
        })
      );
    }
  }
}
export {
  handler as default
};
