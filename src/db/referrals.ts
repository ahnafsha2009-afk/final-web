import { and, desc, eq, sql } from 'drizzle-orm';
import { db, primaryPool } from './index.ts';
import {
  caRegistrations,
  clubMemberReferrals,
  naf9Registrations,
  referralPointLedger,
  referralPointsSettings,
  type ClubMemberSegmentEntry,
  type ReferralPointMode,
} from './schema.ts';
import { logAuditEvent } from './access.ts';

export type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface ReferralSettingsDTO {
  soloPoints: number;
  paidEventPoints: number;
  freeEventPoints: number;
  pointMode: ReferralPointMode;
  caRefPlaceholder: string;
  caRefComment: string;
  clubMemberPlaceholder: string;
  clubMemberComment: string;
  updatedBy: string;
  updatedAt: string | null;
}

export interface PublicReferralFieldHints {
  caRefPlaceholder: string;
  caRefComment: string;
  clubMemberPlaceholder: string;
  clubMemberComment: string;
}

export interface ClubMemberReferralDTO {
  id: number;
  normalizedName: string;
  memberName: string;
  referralCount: number;
  totalPoints: number;
  segments: ClubMemberSegmentEntry[];
  updatedAt: string;
}

export interface CaReferralStats {
  referralCount: number;
  totalPoints: number;
}

export const DEFAULT_REFERRAL_SETTINGS: Omit<ReferralSettingsDTO, 'updatedBy' | 'updatedAt'> = {
  soloPoints: 3,
  paidEventPoints: 10,
  freeEventPoints: 0,
  pointMode: 'max',
  caRefPlaceholder: 'e.g. NDC-2027-XXXX (optional)',
  caRefComment: 'Optional: Enter your Campus Ambassador referral code.',
  clubMemberPlaceholder: 'Club member full name (optional)',
  clubMemberComment: 'Optional: Referred by an NDOBAC club member? Write their full name.',
};

const VALID_POINT_MODES = new Set<ReferralPointMode>(['max', 'stack', 'category_only']);

let ensurePromise: Promise<void> | null = null;

export async function ensureReferralSchemaReady(): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      const client = await primaryPool.connect();
      try {
        await client.query(`
          CREATE TABLE IF NOT EXISTS public.referral_points_settings (
            id integer PRIMARY KEY CHECK (id = 1),
            solo_points integer NOT NULL DEFAULT 3 CHECK (solo_points >= 0 AND solo_points <= 1000),
            paid_event_points integer NOT NULL DEFAULT 10 CHECK (paid_event_points >= 0 AND paid_event_points <= 1000),
            free_event_points integer NOT NULL DEFAULT 0 CHECK (free_event_points >= 0 AND free_event_points <= 1000),
            point_mode text NOT NULL DEFAULT 'max' CHECK (point_mode IN ('max', 'stack', 'category_only')),
            ca_ref_placeholder text NOT NULL DEFAULT 'e.g. NDC-2027-XXXX (optional)',
            ca_ref_comment text NOT NULL DEFAULT 'Optional: Enter your Campus Ambassador referral code.',
            club_member_placeholder text NOT NULL DEFAULT 'Club member full name (optional)',
            club_member_comment text NOT NULL DEFAULT 'Optional: Referred by an NDOBAC club member? Write their full name.',
            updated_by text NOT NULL DEFAULT '',
            updated_at timestamptz NOT NULL DEFAULT now()
          )
        `);
        await client.query(`
          INSERT INTO public.referral_points_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS public.club_member_referrals (
            id serial PRIMARY KEY,
            normalized_name text NOT NULL UNIQUE,
            member_name text NOT NULL,
            referral_count integer NOT NULL DEFAULT 0 CHECK (referral_count >= 0),
            total_points integer NOT NULL DEFAULT 0 CHECK (total_points >= 0),
            segments jsonb NOT NULL DEFAULT '[]'::jsonb,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
          )
        `);
        await client.query(`
          ALTER TABLE public.naf9_registrations
            ADD COLUMN IF NOT EXISTS ca_referral_code text NOT NULL DEFAULT '',
            ADD COLUMN IF NOT EXISTS club_member_ref text NOT NULL DEFAULT '',
            ADD COLUMN IF NOT EXISTS referral_status text NOT NULL DEFAULT 'none',
            ADD COLUMN IF NOT EXISTS awarded_points integer NOT NULL DEFAULT 0,
            ADD COLUMN IF NOT EXISTS points_awarded_at timestamptz
        `);
        await client.query(`
          ALTER TABLE public.ca_registrations
            ADD COLUMN IF NOT EXISTS referral_count integer NOT NULL DEFAULT 0,
            ADD COLUMN IF NOT EXISTS total_points integer NOT NULL DEFAULT 0
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS public.referral_point_ledger (
            id serial PRIMARY KEY,
            registration_id integer NOT NULL UNIQUE REFERENCES public.naf9_registrations(id) ON DELETE CASCADE,
            reg_id text NOT NULL,
            ca_registration_id integer REFERENCES public.ca_registrations(id) ON DELETE SET NULL,
            ca_referral_code text NOT NULL DEFAULT '',
            club_member_norm text NOT NULL DEFAULT '',
            club_member_name text NOT NULL DEFAULT '',
            segment_title text NOT NULL DEFAULT '',
            amount integer NOT NULL DEFAULT 0,
            is_solo boolean NOT NULL DEFAULT false,
            points_awarded integer NOT NULL DEFAULT 0 CHECK (points_awarded >= 0),
            point_mode_used text NOT NULL DEFAULT 'max' CHECK (point_mode_used IN ('max', 'stack', 'category_only')),
            awarded_at timestamptz NOT NULL DEFAULT now()
          )
        `);
        await client.query(`ALTER TABLE public.referral_points_settings ENABLE ROW LEVEL SECURITY`).catch(() => {});
        await client.query(`ALTER TABLE public.club_member_referrals ENABLE ROW LEVEL SECURITY`).catch(() => {});
        await client.query(`ALTER TABLE public.referral_point_ledger ENABLE ROW LEVEL SECURITY`).catch(() => {});
        await client.query(`
          DO $$
          DECLARE r text;
          BEGIN
            REVOKE ALL ON TABLE public.referral_points_settings FROM PUBLIC;
            REVOKE ALL ON TABLE public.club_member_referrals FROM PUBLIC;
            REVOKE ALL ON TABLE public.referral_point_ledger FROM PUBLIC;
            FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
                EXECUTE format('REVOKE ALL ON TABLE public.referral_points_settings FROM %I;', r);
                EXECUTE format('REVOKE ALL ON TABLE public.club_member_referrals FROM %I;', r);
                EXECUTE format('REVOKE ALL ON TABLE public.referral_point_ledger FROM %I;', r);
              END IF;
            END LOOP;
          END $$;
        `).catch(() => {});
      } finally {
        client.release();
      }
    })().catch((err) => {
      ensurePromise = null;
      throw err;
    });
  }
  return ensurePromise;
}

export function sanitizeCaReferralCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toUpperCase().replace(/\s+/g, '').slice(0, 48);
}

export function sanitizeClubMemberRef(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/\s+/g, ' ').slice(0, 120);
}

export function normalizeClubMemberName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

function clampPoints(val: unknown, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(1000, Math.round(num)));
}

function sanitizeHintText(val: unknown, fallback: string, maxLen: number): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim().slice(0, maxLen);
  return trimmed;
}

function formatSettingsRow(row?: typeof referralPointsSettings.$inferSelect): ReferralSettingsDTO {
  if (!row) {
    return {
      ...DEFAULT_REFERRAL_SETTINGS,
      updatedBy: '',
      updatedAt: null,
    };
  }
  const mode: ReferralPointMode = VALID_POINT_MODES.has(row.pointMode)
    ? row.pointMode
    : DEFAULT_REFERRAL_SETTINGS.pointMode;
  return {
    soloPoints: row.soloPoints,
    paidEventPoints: row.paidEventPoints,
    freeEventPoints: row.freeEventPoints,
    pointMode: mode,
    caRefPlaceholder: row.caRefPlaceholder ?? DEFAULT_REFERRAL_SETTINGS.caRefPlaceholder,
    caRefComment: row.caRefComment ?? DEFAULT_REFERRAL_SETTINGS.caRefComment,
    clubMemberPlaceholder: row.clubMemberPlaceholder ?? DEFAULT_REFERRAL_SETTINGS.clubMemberPlaceholder,
    clubMemberComment: row.clubMemberComment ?? DEFAULT_REFERRAL_SETTINGS.clubMemberComment,
    updatedBy: row.updatedBy || '',
    updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null,
  };
}

export async function getReferralSettingsTx(runner: DbTx | typeof db = db): Promise<ReferralSettingsDTO> {
  const [row] = await runner
    .select()
    .from(referralPointsSettings)
    .where(eq(referralPointsSettings.id, 1))
    .limit(1);
  return formatSettingsRow(row);
}

export async function getReferralSettingsAdmin(): Promise<ReferralSettingsDTO> {
  await ensureReferralSchemaReady();
  return getReferralSettingsTx(db);
}

/**
 * STRICTLY PUBLIC: Returns ONLY form placeholder strings and hint comments.
 * Never exposes point values, counts, rankings, or CA/member referral totals.
 */
export async function getPublicReferralFieldHints(): Promise<PublicReferralFieldHints> {
  await ensureReferralSchemaReady();
  const s = await getReferralSettingsTx(db);
  return {
    caRefPlaceholder: s.caRefPlaceholder,
    caRefComment: s.caRefComment,
    clubMemberPlaceholder: s.clubMemberPlaceholder,
    clubMemberComment: s.clubMemberComment,
  };
}

export async function saveReferralSettingsAdmin(
  payload: Record<string, unknown>,
  actorEmail: string,
  actorUid: string,
): Promise<ReferralSettingsDTO> {
  await ensureReferralSchemaReady();
  const current = await getReferralSettingsTx(db);

  const soloPoints = clampPoints(payload['soloPoints'] ?? payload['solo_points'], current.soloPoints);
  const paidEventPoints = clampPoints(
    payload['paidEventPoints'] ?? payload['paid_event_points'],
    current.paidEventPoints,
  );
  const freeEventPoints = clampPoints(
    payload['freeEventPoints'] ?? payload['free_event_points'],
    current.freeEventPoints,
  );

  const rawMode = String(payload['pointMode'] ?? payload['point_mode'] ?? current.pointMode).trim();
  if (!VALID_POINT_MODES.has(rawMode as ReferralPointMode)) {
    throw new Error("Invalid point mode. Must be 'max', 'stack', or 'category_only'.");
  }
  const pointMode = rawMode as ReferralPointMode;

  const caRefPlaceholder = sanitizeHintText(
    payload['caRefPlaceholder'] ?? payload['ca_ref_placeholder'],
    current.caRefPlaceholder,
    120,
  );
  const caRefComment = sanitizeHintText(
    payload['caRefComment'] ?? payload['ca_ref_comment'],
    current.caRefComment,
    240,
  );
  const clubMemberPlaceholder = sanitizeHintText(
    payload['clubMemberPlaceholder'] ?? payload['club_member_placeholder'],
    current.clubMemberPlaceholder,
    120,
  );
  const clubMemberComment = sanitizeHintText(
    payload['clubMemberComment'] ?? payload['club_member_comment'],
    current.clubMemberComment,
    240,
  );

  const [saved] = await db
    .insert(referralPointsSettings)
    .values({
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
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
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
        updatedAt: new Date(),
      },
    })
    .returning();

  await logAuditEvent(
    actorEmail,
    actorUid,
    'update_referral_settings',
    'referral_points_settings',
    `solo=${soloPoints}, paid=${paidEventPoints}, free=${freeEventPoints}, mode=${pointMode}`,
  );

  return formatSettingsRow(saved);
}

/**
 * Validates an optional CA referral code against currently selected CAs.
 * Returns empty string if omitted. Throws a readable error if provided but invalid/unselected.
 */
export async function validateOptionalCaReferralCode(raw: unknown): Promise<string> {
  const code = sanitizeCaReferralCode(raw);
  if (!code) return '';
  if (!/^[A-Z0-9-]{3,48}$/.test(code)) {
    throw new Error('Invalid Campus Ambassador referral code format.');
  }
  const [match] = await db
    .select({ id: caRegistrations.id, caCode: caRegistrations.caCode, status: caRegistrations.status })
    .from(caRegistrations)
    .where(and(eq(caRegistrations.caCode, code), eq(caRegistrations.status, 'selected')))
    .limit(1);

  if (!match || !match.caCode) {
    throw new Error('Invalid or inactive Campus Ambassador referral code. Leave it blank if you do not have one.');
  }
  return match.caCode;
}

export function computeReferralPoints(
  settings: Pick<ReferralSettingsDTO, 'soloPoints' | 'paidEventPoints' | 'freeEventPoints' | 'pointMode'>,
  reg: { amount: number; teamMembers: string },
): { points: number; isSolo: boolean } {
  const isSolo = (reg.teamMembers || '').trim().length === 0;
  const isPaid = Number(reg.amount) > 0;
  const soloVal = isSolo ? settings.soloPoints : 0;
  const eventVal = isPaid ? settings.paidEventPoints : settings.freeEventPoints;

  let points = 0;
  switch (settings.pointMode) {
    case 'stack':
      points = soloVal + eventVal;
      break;
    case 'category_only':
      points = isSolo ? settings.soloPoints : eventVal;
      break;
    case 'max':
    default:
      points = Math.max(soloVal, eventVal);
      break;
  }

  return { points: Math.max(0, Math.round(points)), isSolo };
}

export async function recomputeCaTotalsTx(tx: DbTx, caRegistrationId: number): Promise<void> {
  const [agg] = await tx
    .select({
      cnt: sql<number>`count(*)::int`,
      pts: sql<number>`coalesce(sum(${referralPointLedger.pointsAwarded}), 0)::int`,
    })
    .from(referralPointLedger)
    .where(eq(referralPointLedger.caRegistrationId, caRegistrationId));

  await tx
    .update(caRegistrations)
    .set({
      referralCount: agg?.cnt ?? 0,
      totalPoints: agg?.pts ?? 0,
      updatedAt: new Date(),
    })
    .where(eq(caRegistrations.id, caRegistrationId));
}

export async function recomputeClubMemberTotalsTx(tx: DbTx, clubMemberNorm: string): Promise<void> {
  if (!clubMemberNorm) return;
  const rows = await tx
    .select({
      memberName: referralPointLedger.clubMemberName,
      segmentTitle: referralPointLedger.segmentTitle,
      pointsAwarded: referralPointLedger.pointsAwarded,
    })
    .from(referralPointLedger)
    .where(eq(referralPointLedger.clubMemberNorm, clubMemberNorm));

  if (rows.length === 0) {
    await tx.delete(clubMemberReferrals).where(eq(clubMemberReferrals.normalizedName, clubMemberNorm));
    return;
  }

  const displayName = rows.find((r) => r.memberName.trim())?.memberName.trim() || clubMemberNorm;
  const segMap = new Map<string, ClubMemberSegmentEntry>();
  let totalPoints = 0;

  for (const r of rows) {
    const title = (r.segmentTitle || 'Event Segment').trim();
    const entry = segMap.get(title) || { segmentTitle: title, count: 0, points: 0 };
    entry.count += 1;
    entry.points += r.pointsAwarded;
    segMap.set(title, entry);
    totalPoints += r.pointsAwarded;
  }

  const segments = [...segMap.values()].sort(
    (a, b) => b.count - a.count || a.segmentTitle.localeCompare(b.segmentTitle),
  );

  await tx
    .insert(clubMemberReferrals)
    .values({
      normalizedName: clubMemberNorm,
      memberName: displayName,
      referralCount: rows.length,
      totalPoints,
      segments,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: clubMemberReferrals.normalizedName,
      set: {
        memberName: displayName,
        referralCount: rows.length,
        totalPoints,
        segments,
        updatedAt: new Date(),
      },
    });
}

/**
 * Strictly idempotent: inserts into referral_point_ledger ONCE per registration_id.
 * Recomputes affected CA and Club Member aggregates from the ledger inside the same transaction.
 */
export async function awardReferralPointsTx(
  tx: DbTx,
  reg: {
    id: number;
    regId: string;
    segmentTitle: string;
    amount: number;
    teamMembers: string;
    caReferralCode: string;
    clubMemberRef: string;
  },
): Promise<{ awarded: boolean; points: number }> {
  const caCode = sanitizeCaReferralCode(reg.caReferralCode);
  const clubName = sanitizeClubMemberRef(reg.clubMemberRef);
  const clubNorm = clubName ? normalizeClubMemberName(clubName) : '';

  if (!caCode && !clubNorm) {
    await tx
      .update(naf9Registrations)
      .set({
        referralStatus: 'none',
        awardedPoints: 0,
        pointsAwardedAt: null,
      })
      .where(eq(naf9Registrations.id, reg.id));
    return { awarded: false, points: 0 };
  }

  // If already in ledger, do not double-count
  const [existingLedger] = await tx
    .select({
      id: referralPointLedger.id,
      pointsAwarded: referralPointLedger.pointsAwarded,
    })
    .from(referralPointLedger)
    .where(eq(referralPointLedger.registrationId, reg.id))
    .limit(1);

  if (existingLedger) {
    return { awarded: false, points: existingLedger.pointsAwarded };
  }

  let caRegistrationId: number | null = null;
  if (caCode) {
    const [ca] = await tx
      .select({ id: caRegistrations.id })
      .from(caRegistrations)
      .where(and(eq(caRegistrations.caCode, caCode), eq(caRegistrations.status, 'selected')))
      .limit(1);
    caRegistrationId = ca?.id ?? null;
  }

  // If CA code no longer maps to a selected CA and there is no club member ref, mark none safely
  if (!caRegistrationId && !clubNorm) {
    await tx
      .update(naf9Registrations)
      .set({
        referralStatus: 'none',
        awardedPoints: 0,
        pointsAwardedAt: null,
      })
      .where(eq(naf9Registrations.id, reg.id));
    return { awarded: false, points: 0 };
  }

  const settings = await getReferralSettingsTx(tx);
  const { points, isSolo } = computeReferralPoints(settings, {
    amount: reg.amount,
    teamMembers: reg.teamMembers,
  });

  const now = new Date();
  const [inserted] = await tx
    .insert(referralPointLedger)
    .values({
      registrationId: reg.id,
      regId: reg.regId,
      caRegistrationId,
      caReferralCode: caRegistrationId ? caCode : '',
      clubMemberNorm: clubNorm,
      clubMemberName: clubNorm ? clubName : '',
      segmentTitle: reg.segmentTitle,
      amount: reg.amount,
      isSolo,
      pointsAwarded: points,
      pointModeUsed: settings.pointMode,
      awardedAt: now,
    })
    .onConflictDoNothing({ target: referralPointLedger.registrationId })
    .returning();

  if (!inserted) {
    return { awarded: false, points: 0 };
  }

  await tx
    .update(naf9Registrations)
    .set({
      referralStatus: 'awarded',
      awardedPoints: points,
      pointsAwardedAt: now,
    })
    .where(eq(naf9Registrations.id, reg.id));

  if (caRegistrationId !== null) {
    await recomputeCaTotalsTx(tx, caRegistrationId);
  }
  if (clubNorm) {
    await recomputeClubMemberTotalsTx(tx, clubNorm);
  }

  return { awarded: true, points };
}

/**
 * Reverses ledger points cleanly when a verified registration is rejected (or reverted).
 * Recomputes affected CA and Club Member totals from the remaining ledger rows.
 */
export async function reverseReferralPointsTx(
  tx: DbTx,
  regDbId: number,
  nextStatusWhenRefPresent: 'reversed' | 'pending' = 'reversed',
): Promise<{ reversed: boolean; pointsRemoved: number }> {
  const [deleted] = await tx
    .delete(referralPointLedger)
    .where(eq(referralPointLedger.registrationId, regDbId))
    .returning();

  const [reg] = await tx
    .select({
      caReferralCode: naf9Registrations.caReferralCode,
      clubMemberRef: naf9Registrations.clubMemberRef,
    })
    .from(naf9Registrations)
    .where(eq(naf9Registrations.id, regDbId))
    .limit(1);

  const hasRef = Boolean(
    (reg?.caReferralCode && reg.caReferralCode.trim()) ||
      (reg?.clubMemberRef && reg.clubMemberRef.trim()),
  );

  await tx
    .update(naf9Registrations)
    .set({
      referralStatus: hasRef ? nextStatusWhenRefPresent : 'none',
      awardedPoints: 0,
      pointsAwardedAt: null,
    })
    .where(eq(naf9Registrations.id, regDbId));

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

/**
 * Main Admin full reconciliation: rebuilds ledger, CA referral totals, and Club Member
 * referrals from scratch strictly from verified registrations using current point settings.
 */
export async function recalculateAllReferralPointsAdmin(actorEmail: string, actorUid: string) {
  await ensureReferralSchemaReady();

  const result = await db.transaction(async (tx) => {
    const settings = await getReferralSettingsTx(tx);

    // Clear ledger & derived club member aggregates, zero CA counters
    await tx.delete(referralPointLedger);
    await tx.delete(clubMemberReferrals);
    await tx.update(caRegistrations).set({ referralCount: 0, totalPoints: 0 });
    await tx.update(naf9Registrations).set({
      awardedPoints: 0,
      pointsAwardedAt: null,
      referralStatus: sql`CASE WHEN btrim(coalesce(${naf9Registrations.caReferralCode}, '')) <> '' OR btrim(coalesce(${naf9Registrations.clubMemberRef}, '')) <> '' THEN 'pending' ELSE 'none' END`,
    });

    const selectedCas = await tx
      .select({ id: caRegistrations.id, caCode: caRegistrations.caCode })
      .from(caRegistrations)
      .where(eq(caRegistrations.status, 'selected'));

    const caIdByCode = new Map<string, number>();
    for (const c of selectedCas) {
      if (c.caCode) caIdByCode.set(c.caCode.toUpperCase(), c.id);
    }

    const verifiedRegs = await tx
      .select({
        id: naf9Registrations.id,
        regId: naf9Registrations.regId,
        segmentTitle: naf9Registrations.segmentTitle,
        amount: naf9Registrations.amount,
        teamMembers: naf9Registrations.teamMembers,
        caReferralCode: naf9Registrations.caReferralCode,
        clubMemberRef: naf9Registrations.clubMemberRef,
      })
      .from(naf9Registrations)
      .where(eq(naf9Registrations.status, 'verified'));

    const caAgg = new Map<number, { count: number; points: number }>();
    const clubAgg = new Map<
      string,
      { memberName: string; count: number; points: number; segMap: Map<string, ClubMemberSegmentEntry> }
    >();

    const now = new Date();
    let awardedRows = 0;
    let totalPointsAwarded = 0;

    for (const r of verifiedRegs) {
      const caCode = sanitizeCaReferralCode(r.caReferralCode);
      const caId = caCode ? (caIdByCode.get(caCode) ?? null) : null;
      const clubName = sanitizeClubMemberRef(r.clubMemberRef);
      const clubNorm = clubName ? normalizeClubMemberName(clubName) : '';

      if (!caId && !clubNorm) continue;

      const { points, isSolo } = computeReferralPoints(settings, {
        amount: r.amount,
        teamMembers: r.teamMembers,
      });

      await tx.insert(referralPointLedger).values({
        registrationId: r.id,
        regId: r.regId,
        caRegistrationId: caId,
        caReferralCode: caId ? caCode : '',
        clubMemberNorm: clubNorm,
        clubMemberName: clubNorm ? clubName : '',
        segmentTitle: r.segmentTitle,
        amount: r.amount,
        isSolo,
        pointsAwarded: points,
        pointModeUsed: settings.pointMode,
        awardedAt: now,
      });

      await tx
        .update(naf9Registrations)
        .set({
          referralStatus: 'awarded',
          awardedPoints: points,
          pointsAwardedAt: now,
        })
        .where(eq(naf9Registrations.id, r.id));

      if (caId !== null) {
        const cur = caAgg.get(caId) || { count: 0, points: 0 };
        cur.count += 1;
        cur.points += points;
        caAgg.set(caId, cur);
      }

      if (clubNorm) {
        let cur = clubAgg.get(clubNorm);
        if (!cur) {
          cur = { memberName: clubName, count: 0, points: 0, segMap: new Map() };
          clubAgg.set(clubNorm, cur);
        }
        cur.count += 1;
        cur.points += points;
        const segTitle = (r.segmentTitle || 'Event Segment').trim();
        const seg = cur.segMap.get(segTitle) || { segmentTitle: segTitle, count: 0, points: 0 };
        seg.count += 1;
        seg.points += points;
        cur.segMap.set(segTitle, seg);
      }

      awardedRows += 1;
      totalPointsAwarded += points;
    }

    for (const [caId, stats] of caAgg.entries()) {
      await tx
        .update(caRegistrations)
        .set({
          referralCount: stats.count,
          totalPoints: stats.points,
          updatedAt: now,
        })
        .where(eq(caRegistrations.id, caId));
    }

    for (const [normName, stats] of clubAgg.entries()) {
      const segments = [...stats.segMap.values()].sort(
        (a, b) => b.count - a.count || a.segmentTitle.localeCompare(b.segmentTitle),
      );
      await tx.insert(clubMemberReferrals).values({
        normalizedName: normName,
        memberName: stats.memberName,
        referralCount: stats.count,
        totalPoints: stats.points,
        segments,
        updatedAt: now,
      });
    }

    return {
      awardedRegistrations: awardedRows,
      totalPointsAwarded,
      casWithReferrals: caAgg.size,
      clubMembersCount: clubAgg.size,
      pointMode: settings.pointMode,
    };
  });

  await logAuditEvent(
    actorEmail,
    actorUid,
    'recalculate_referral_points',
    'referral_point_ledger',
    `Rebuilt ${result.awardedRegistrations} referrals (${result.totalPointsAwarded} pts, ${result.casWithReferrals} CAs, ${result.clubMembersCount} club members)`,
  );

  return result;
}

/**
 * STRICTLY ADMIN-ONLY: Lists all club member referral aggregates ordered by points & count.
 */
export async function listClubMemberReferralsAdmin(): Promise<ClubMemberReferralDTO[]> {
  await ensureReferralSchemaReady();
  const rows = await db
    .select()
    .from(clubMemberReferrals)
    .orderBy(desc(clubMemberReferrals.totalPoints), desc(clubMemberReferrals.referralCount))
    .limit(500);

  return rows.map((r) => ({
    id: r.id,
    normalizedName: r.normalizedName,
    memberName: r.memberName,
    referralCount: r.referralCount,
    totalPoints: r.totalPoints,
    segments: Array.isArray(r.segments) ? r.segments : [],
    updatedAt: r.updatedAt ? r.updatedAt.toISOString() : new Date().toISOString(),
  }));
}

/**
 * STRICTLY ADMIN-ONLY: Returns map of ca_registration_id -> { referralCount, totalPoints }.
 */
export async function getCaReferralStatsMapAdmin(): Promise<Map<number, CaReferralStats>> {
  await ensureReferralSchemaReady();
  const rows = await db
    .select({
      caId: referralPointLedger.caRegistrationId,
      cnt: sql<number>`count(*)::int`,
      pts: sql<number>`coalesce(sum(${referralPointLedger.pointsAwarded}), 0)::int`,
    })
    .from(referralPointLedger)
    .where(sql`${referralPointLedger.caRegistrationId} IS NOT NULL`)
    .groupBy(referralPointLedger.caRegistrationId);

  const map = new Map<number, CaReferralStats>();
  for (const row of rows) {
    if (row.caId !== null) {
      map.set(row.caId, {
        referralCount: Number(row.cnt) || 0,
        totalPoints: Number(row.pts) || 0,
      });
    }
  }
  return map;
}
