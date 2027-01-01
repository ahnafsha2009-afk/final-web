import crypto from 'crypto';
import QRCode from 'qrcode';
import { and, desc, eq, gt, ilike, isNull, or, sql } from 'drizzle-orm';
import { db, ensureTicketSecurityColumns } from './index.ts';
import { gateCodePairs, gateSessions, participants } from './schema.ts';
import { logAuditEvent } from './access.ts';
import { generateQrJti, isSignedQrPayload, signOpaqueQrJti, verifyQrPayload } from '../lib/qr-sign.ts';
import { sendEventTicketEmail } from '../lib/mailer.ts';
import { generateUnifiedTicketId } from './naf9.ts';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateReadableCode(): string {
  const bytes = crypto.randomBytes(8);
  let raw = '';
  for (let i = 0; i < 8; i++) {
    raw += CODE_ALPHABET[bytes[i]! % CODE_ALPHABET.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

function normalizeCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function maskCode(formatted: string): string {
  const clean = normalizeCode(formatted);
  return `••••-${clean.slice(-4)}`;
}

function hashGateCode(normalizedCode: string, salt: string): string {
  return crypto.createHmac('sha256', salt).update(normalizedCode, 'utf8').digest('hex');
}

function safeHexEqual(aHex: string, bHex: string): boolean {
  if (aHex.length !== bHex.length) return false;
  return crypto.timingSafeEqual(Buffer.from(aHex, 'hex'), Buffer.from(bHex, 'hex'));
}

function escapeLikePattern(input: string): string {
  return input.replace(/[\\%_]/g, '\\$&');
}

export function generateOpaqueTicketId(segmentTitle = ''): string {
  return generateUnifiedTicketId(segmentTitle);
}

export function generateOpaqueRegId(): string {
  return `N9R-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

export interface GatePassPayload {
  id: number;
  ticket_id: string;
  reg_id: string;
  participant_name: string;
  institution_name: string;
  class_batch: string;
  segments: string[];
  status: 'pending' | 'verified' | 'checked_in' | 'cancelled';
  scanned_at: string | null;
  scanned_by: string | null;
}

function formatPass(row: typeof participants.$inferSelect): GatePassPayload {
  return {
    id: row.id,
    ticket_id: row.ticketId,
    reg_id: row.regId,
    participant_name: row.participantName,
    institution_name: row.institutionName,
    class_batch: row.classBatch || '',
    segments: Array.isArray(row.segments) ? row.segments : [],
    status:
      row.status === 'checked_in'
        ? 'checked_in'
        : row.status === 'verified'
          ? 'verified'
          : row.status === 'cancelled'
            ? 'cancelled'
            : 'pending',
    scanned_at: row.scannedAt ? row.scannedAt.toISOString() : null,
    scanned_by: row.scannedBy ?? null,
  };
}

export async function generateGateCodePair(
  rawLabel: string,
  expiresInHours: number | null,
  actorEmail: string,
  actorUid: string,
) {
  const label = rawLabel.trim().slice(0, 80) || 'Gate Desk';
  let expiresAt: Date | null = null;
  if (typeof expiresInHours === 'number' && Number.isFinite(expiresInHours) && expiresInHours > 0) {
    const capped = Math.min(expiresInHours, 720);
    expiresAt = new Date(Date.now() + capped * 60 * 60 * 1000);
  }

  const code1 = generateReadableCode();
  const code2 = generateReadableCode();
  const salt = crypto.randomBytes(16).toString('hex');
  const code1Hash = hashGateCode(normalizeCode(code1), salt);
  const code2Hash = hashGateCode(normalizeCode(code2), salt);

  const [created] = await db
    .insert(gateCodePairs)
    .values({
      label,
      salt,
      code1Hash,
      code2Hash,
      code1Hint: maskCode(code1),
      code2Hint: maskCode(code2),
      status: 'active',
      expiresAt,
      createdBy: actorEmail,
    })
    .returning();

  await logAuditEvent(
    actorEmail,
    actorUid,
    'create_gate_codes',
    label,
    expiresAt ? `Expires ${expiresAt.toISOString()}` : 'No expiry set',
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
    createdAt: created.createdAt.toISOString(),
  };
}

export async function listGateOverview() {
  const [pairs, sessions] = await Promise.all([
    db
      .select({
        id: gateCodePairs.id,
        label: gateCodePairs.label,
        code1Hint: gateCodePairs.code1Hint,
        code2Hint: gateCodePairs.code2Hint,
        status: gateCodePairs.status,
        expiresAt: gateCodePairs.expiresAt,
        createdBy: gateCodePairs.createdBy,
        revokedBy: gateCodePairs.revokedBy,
        revokedAt: gateCodePairs.revokedAt,
        createdAt: gateCodePairs.createdAt,
      })
      .from(gateCodePairs)
      .orderBy(desc(gateCodePairs.createdAt))
      .limit(50),
    db
      .select({
        id: gateSessions.id,
        sessionId: gateSessions.sessionId,
        codePairId: gateSessions.codePairId,
        volunteerName: gateSessions.volunteerName,
        status: gateSessions.status,
        expiresAt: gateSessions.expiresAt,
        lastSeenAt: gateSessions.lastSeenAt,
        closedAt: gateSessions.closedAt,
        createdAt: gateSessions.createdAt,
      })
      .from(gateSessions)
      .orderBy(desc(gateSessions.createdAt))
      .limit(60),
  ]);

  const now = Date.now();
  const activeCountByPair = new Map<number, number>();
  for (const s of sessions) {
    const isExp = s.expiresAt ? s.expiresAt.getTime() <= now : false;
    if (s.status === 'active' && !isExp) {
      activeCountByPair.set(s.codePairId, (activeCountByPair.get(s.codePairId) || 0) + 1);
    }
  }

  const pairLabelMap = new Map<number, string>();
  const pairStatusMap = new Map<number, string>();
  const formattedPairs = pairs.map((p) => {
    const isExpired = p.status === 'active' && p.expiresAt && p.expiresAt.getTime() <= now;
    const effectiveStatus = p.status === 'revoked' ? 'revoked' : isExpired ? 'expired' : 'active';
    pairLabelMap.set(p.id, p.label);
    pairStatusMap.set(p.id, effectiveStatus);
    return {
      id: p.id,
      label: p.label,
      code1Hint: p.code1Hint,
      code2Hint: p.code2Hint,
      status: effectiveStatus,
      activeSessions: effectiveStatus === 'active' ? activeCountByPair.get(p.id) || 0 : 0,
      expiresAt: p.expiresAt ? p.expiresAt.toISOString() : null,
      createdBy: p.createdBy,
      revokedAt: p.revokedAt ? p.revokedAt.toISOString() : null,
      createdAt: p.createdAt.toISOString(),
    };
  });

  const formattedSessions = sessions.map((s) => {
    const pairStatus = pairStatusMap.get(s.codePairId) || 'revoked';
    const isExpired = s.expiresAt ? s.expiresAt.getTime() <= now : false;
    const effectiveStatus =
      s.status === 'revoked' || pairStatus === 'revoked'
        ? 'revoked'
        : s.status === 'closed'
          ? 'closed'
          : isExpired || pairStatus === 'expired'
            ? 'expired'
            : 'active';
    return {
      id: s.id,
      sessionIdPreview: `${s.sessionId.slice(0, 10)}…`,
      codePairId: s.codePairId,
      pairLabel: pairLabelMap.get(s.codePairId) || 'Gate Desk',
      volunteerName: s.volunteerName,
      status: effectiveStatus,
      lastSeenAt: s.lastSeenAt.toISOString(),
      expiresAt: s.expiresAt ? s.expiresAt.toISOString() : null,
      createdAt: s.createdAt.toISOString(),
    };
  });

  return { pairs: formattedPairs, sessions: formattedSessions };
}

export async function revokeGateCodePair(pairId: number, actorEmail: string, actorUid: string) {
  const now = new Date();
  const [existing] = await db
    .select({ id: gateCodePairs.id, label: gateCodePairs.label })
    .from(gateCodePairs)
    .where(eq(gateCodePairs.id, pairId))
    .limit(1);

  if (!existing) {
    throw new Error('Access code pair not found.');
  }

  await db.transaction(async (tx) => {
    await tx
      .update(gateCodePairs)
      .set({
        status: 'revoked',
        revokedBy: actorEmail,
        revokedAt: now,
      })
      .where(eq(gateCodePairs.id, pairId));

    await tx
      .update(gateSessions)
      .set({
        status: 'revoked',
        closedAt: now,
      })
      .where(and(eq(gateSessions.codePairId, pairId), eq(gateSessions.status, 'active')));
  });

  await logAuditEvent(
    actorEmail,
    actorUid,
    'revoke_gate_codes',
    existing.label,
    'Code pair and active volunteer sessions revoked immediately',
  );
}

export async function unlockGateSession(rawCode1: string, rawCode2: string, rawVolunteer: string) {
  const norm1 = normalizeCode(rawCode1);
  const norm2 = normalizeCode(rawCode2);
  const volunteerName = rawVolunteer.trim().slice(0, 80) || 'Volunteer';

  if (norm1.length < 4 || norm2.length < 4) {
    return null;
  }

  const nowDate = new Date();
  const activePairs = await db
    .select()
    .from(gateCodePairs)
    .where(
      and(
        eq(gateCodePairs.status, 'active'),
        or(isNull(gateCodePairs.expiresAt), gt(gateCodePairs.expiresAt, nowDate)),
      ),
    )
    .limit(100);

  const now = nowDate.getTime();
  let matchedPair: (typeof activePairs)[number] | null = null;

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

  const sessionId = `gs_${crypto.randomBytes(24).toString('base64url')}`;
  const defaultSessionExpiry = new Date(now + 24 * 60 * 60 * 1000);
  const expiresAt =
    matchedPair.expiresAt && matchedPair.expiresAt.getTime() < defaultSessionExpiry.getTime()
      ? matchedPair.expiresAt
      : defaultSessionExpiry;

  await db.insert(gateSessions).values({
    sessionId,
    codePairId: matchedPair.id,
    volunteerName,
    status: 'active',
    expiresAt,
  });

  return {
    valid: true as const,
    session_id: sessionId,
    volunteer_name: volunteerName,
    expires_at: expiresAt.toISOString(),
  };
}

export async function verifyActiveGateSession(sessionId: string) {
  const clean = sessionId.trim();
  if (!clean || clean.length > 160) return null;

  const nowDate = new Date();
  const rows = await db
    .select({
      sessionDbId: gateSessions.id,
      sessionId: gateSessions.sessionId,
      sessionStatus: gateSessions.status,
      sessionExpiresAt: gateSessions.expiresAt,
      volunteerName: gateSessions.volunteerName,
      pairStatus: gateCodePairs.status,
      pairExpiresAt: gateCodePairs.expiresAt,
    })
    .from(gateSessions)
    .innerJoin(gateCodePairs, eq(gateSessions.codePairId, gateCodePairs.id))
    .where(
      and(
        eq(gateSessions.sessionId, clean),
        eq(gateSessions.status, 'active'),
        eq(gateCodePairs.status, 'active'),
        or(isNull(gateSessions.expiresAt), gt(gateSessions.expiresAt, nowDate)),
        or(isNull(gateCodePairs.expiresAt), gt(gateCodePairs.expiresAt, nowDate)),
      ),
    )
    .limit(1);

  if (rows.length === 0) return null;
  const row = rows[0]!;

  await db
    .update(gateSessions)
    .set({ lastSeenAt: new Date() })
    .where(eq(gateSessions.id, row.sessionDbId));

  return row;
}

export async function lockGateSession(sessionId: string) {
  const clean = sessionId.trim();
  if (!clean || clean.length > 160) return false;

  const [updated] = await db
    .update(gateSessions)
    .set({
      status: 'closed',
      closedAt: new Date(),
    })
    .where(and(eq(gateSessions.sessionId, clean), eq(gateSessions.status, 'active')))
    .returning({ id: gateSessions.id });

  return Boolean(updated);
}

export async function verifyAndCheckInPass(
  rawQrOrTicketId: string,
  rawScannedBy: string,
  _rawScannedAt: string | undefined,
  sessionId: string,
  options: { requireSignedQr?: boolean } = {},
): Promise<
  | { status: 401; body: { revoked: true } }
  | {
      status: 400;
      body: { outcome: 'invalid'; code: 'INVALID_QR' | 'NOT_VERIFIED'; error: string };
    }
  | { status: 404; body: { outcome: 'invalid'; code: 'NOT_FOUND'; error: string } }
  | {
      status: 409;
      body: {
        outcome: 'duplicate';
        code: 'ALREADY_ENTERED';
        already_used: true;
        scanned_at: string | null;
        scanned_by: string | null;
        pass: GatePassPayload;
      };
    }
  | {
      status: 200;
      body: {
        outcome: 'valid';
        code: 'ENTRY_ALLOWED';
        already_used: false;
        pass: GatePassPayload;
      };
    }
> {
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
      'gate_scan_invalid_qr',
      'empty_or_oversized',
      'Rejected empty or oversized QR/ticket payload',
    );
    return {
      status: 400,
      body: { outcome: 'invalid', code: 'INVALID_QR', error: 'Invalid or tampered QR pass.' },
    };
  }

  let matchField: 'qrJti' | 'ticketId' | 'either' = 'either';
  let lookup = '';

  if (isSignedQrPayload(trimmedInput) || options.requireSignedQr) {
    const verified = verifyQrPayload(trimmedInput);
    if (!verified.valid) {
      await logAuditEvent(
        scannedBy,
        sessionId,
        'gate_scan_invalid_qr',
        trimmedInput.slice(0, 64),
        `Rejected tampered/invalid QR (${verified.reason})`,
      );
      return {
        status: 400,
        body: {
          outcome: 'invalid',
          code: 'INVALID_QR',
          error: 'Invalid or tampered QR pass signature.',
        },
      };
    }
    if (verified.version === 2) {
      matchField = 'qrJti';
      lookup = verified.jti;
    } else {
      matchField = 'ticketId';
      lookup = verified.ticketId;
    }
  } else {
    matchField = 'either';
    lookup = trimmedInput.toUpperCase();
  }

  if (!lookup || lookup.length > 120) {
    await logAuditEvent(
      scannedBy,
      sessionId,
      'gate_scan_invalid_qr',
      lookup.slice(0, 64),
      'Rejected invalid ticket identifier format',
    );
    return {
      status: 400,
      body: { outcome: 'invalid', code: 'INVALID_QR', error: 'Invalid QR pass payload.' },
    };
  }

  const lookupCond =
    matchField === 'qrJti'
      ? eq(participants.qrJti, lookup)
      : matchField === 'ticketId'
        ? eq(participants.ticketId, lookup)
        : or(eq(participants.ticketId, lookup), eq(participants.regId, lookup));

  // Atomic single-use check-in: ONLY updates when status = 'verified' AND qr_revoked = false
  const [checkedIn] = await db
    .update(participants)
    .set({
      status: 'checked_in',
      scannedAt: sql`now()`,
      scannedBy,
      updatedAt: sql`now()`,
    })
    .where(and(lookupCond, eq(participants.status, 'verified'), eq(participants.qrRevoked, false)))
    .returning();

  if (checkedIn) {
    await logAuditEvent(
      scannedBy,
      sessionId,
      'gate_check_in',
      checkedIn.ticketId,
      `ENTRY_ALLOWED for ${checkedIn.participantName} (${checkedIn.institutionName})`,
    );
    return {
      status: 200,
      body: {
        outcome: 'valid',
        code: 'ENTRY_ALLOWED',
        already_used: false,
        pass: formatPass(checkedIn),
      },
    };
  }

  const [found] = await db.select().from(participants).where(lookupCond).limit(1);

  if (!found || found.status === 'cancelled' || found.qrRevoked) {
    await logAuditEvent(
      scannedBy,
      sessionId,
      'gate_scan_not_found',
      found?.ticketId || lookup,
      found?.qrRevoked ? 'QR pass was revoked' : found ? 'Ticket was cancelled' : 'Ticket not found',
    );
    return {
      status: 404,
      body: { outcome: 'invalid', code: 'NOT_FOUND', error: 'Ticket not found, revoked, or cancelled.' },
    };
  }

  if (found.status === 'checked_in') {
    const formatted = formatPass(found);
    await logAuditEvent(
      scannedBy,
      sessionId,
      'gate_scan_duplicate',
      found.ticketId,
      `ALREADY_ENTERED (originally scanned at ${formatted.scanned_at || 'unknown'} by ${formatted.scanned_by || 'unknown'})`,
    );
    return {
      status: 409,
      body: {
        outcome: 'duplicate',
        code: 'ALREADY_ENTERED',
        already_used: true,
        scanned_at: formatted.scanned_at,
        scanned_by: formatted.scanned_by,
        pass: formatted,
      },
    };
  }

  // found.status === 'pending' (not verified yet)
  await logAuditEvent(
    scannedBy,
    sessionId,
    'gate_scan_unverified',
    found.ticketId,
    'Rejected pending/unverified pass at gate',
  );
  return {
    status: 400,
    body: {
      outcome: 'invalid',
      code: 'NOT_VERIFIED',
      error: 'Participant payment has not been verified yet.',
    },
  };
}

export async function lookupGatePassByTicketId(
  rawTicketId: string,
  sessionId: string,
): Promise<
  | { status: 401; body: { revoked: true } }
  | { status: 404; body: { found: false; error: string } }
  | { status: 200; body: { found: true; pass: GatePassPayload } }
> {
  const activeSession = await verifyActiveGateSession(sessionId);
  if (!activeSession) {
    return { status: 401, body: { revoked: true } };
  }

  const clean = rawTicketId.trim().toUpperCase().slice(0, 120);
  if (!clean) {
    return { status: 404, body: { found: false, error: 'Ticket ID is required.' } };
  }

  const [found] = await db
    .select()
    .from(participants)
    .where(or(eq(participants.ticketId, clean), eq(participants.regId, clean)))
    .limit(1);

  if (!found) {
    return { status: 404, body: { found: false, error: 'Participant ticket not found.' } };
  }

  return { status: 200, body: { found: true, pass: formatPass(found) } };
}

export async function searchGatePasses(
  rawQuery: string,
  sessionId: string,
): Promise<
  | { status: 401; body: { revoked: true } }
  | { status: 200; body: { results: GatePassPayload[] } }
> {
  const activeSession = await verifyActiveGateSession(sessionId);
  if (!activeSession) {
    return { status: 401, body: { revoked: true } };
  }

  const q = rawQuery.trim().slice(0, 80);
  if (!q) {
    return { status: 200, body: { results: [] } };
  }

  const pattern = `%${escapeLikePattern(q)}%`;
  const rows = await db
    .select()
    .from(participants)
    .where(
      or(
        ilike(participants.ticketId, pattern),
        ilike(participants.regId, pattern),
        ilike(participants.participantName, pattern),
      ),
    )
    .orderBy(desc(participants.updatedAt))
    .limit(8);

  return {
    status: 200,
    body: {
      results: rows.map(formatPass),
    },
  };
}

export interface CreateParticipantInput {
  participantName: string;
  institutionName: string;
  classBatch?: string;
  email?: string;
  phone?: string;
  segments: string[];
  paymentMethod?: string;
  trxId?: string;
  teamMembers?: string;
}

export async function ensureParticipantQrJti(
  ticketId: string,
): Promise<{ qrJti: string; qrRevoked: boolean; pass: GatePassPayload }> {
  await ensureTicketSecurityColumns();
  const cleanId = ticketId.trim().toUpperCase();
  const [existing] = await db
    .select()
    .from(participants)
    .where(eq(participants.ticketId, cleanId))
    .limit(1);

  if (!existing) {
    throw new Error('Participant ticket not found.');
  }
  if (existing.qrJti) {
    return {
      qrJti: existing.qrJti,
      qrRevoked: Boolean(existing.qrRevoked),
      pass: formatPass(existing),
    };
  }

  const candidateJti = generateQrJti();
  const [updated] = await db
    .update(participants)
    .set({ qrJti: candidateJti, updatedAt: new Date() })
    .where(and(eq(participants.id, existing.id), isNull(participants.qrJti)))
    .returning();

  if (updated?.qrJti) {
    return {
      qrJti: updated.qrJti,
      qrRevoked: Boolean(updated.qrRevoked),
      pass: formatPass(updated),
    };
  }

  const [reloaded] = await db
    .select()
    .from(participants)
    .where(eq(participants.id, existing.id))
    .limit(1);
  if (!reloaded?.qrJti) {
    throw new Error('Could not initialize opaque QR token for ticket.');
  }
  return {
    qrJti: reloaded.qrJti,
    qrRevoked: Boolean(reloaded.qrRevoked),
    pass: formatPass(reloaded),
  };
}

export async function revokeParticipantQrAdmin(
  ticketId: string,
  actorEmail: string,
  actorUid: string,
) {
  await ensureTicketSecurityColumns();
  const cleanId = ticketId.trim().toUpperCase();
  const [existing] = await db
    .select()
    .from(participants)
    .where(eq(participants.ticketId, cleanId))
    .limit(1);

  if (!existing) {
    throw new Error('Participant ticket not found.');
  }

  const [updated] = await db
    .update(participants)
    .set({
      qrRevoked: true,
      status: existing.status === 'checked_in' ? 'checked_in' : 'cancelled',
      updatedAt: new Date(),
    })
    .where(eq(participants.id, existing.id))
    .returning();

  await logAuditEvent(
    actorEmail,
    actorUid,
    'revoke_participant_qr',
    cleanId,
    `Revoked QR pass for ${existing.participantName} (${existing.institutionName})`,
  );

  return formatPass(updated || existing);
}

export async function createParticipantPass(input: CreateParticipantInput) {
  await ensureTicketSecurityColumns();
  const participantName = input.participantName.trim().slice(0, 120);
  const institutionName = input.institutionName.trim().slice(0, 160);
  if (!participantName || !institutionName) {
    throw new Error('Participant name and institution are required.');
  }

  const segments = Array.isArray(input.segments)
    ? input.segments.map((s) => String(s).trim().slice(0, 80)).filter(Boolean).slice(0, 12)
    : [];

  for (let attempt = 0; attempt < 10; attempt++) {
    const ticketId = generateOpaqueTicketId(segments[0] || '');
    const regId = generateOpaqueRegId();
    const qrJti = generateQrJti();
    try {
      const [created] = await db
        .insert(participants)
        .values({
          ticketId,
          regId,
          participantName,
          institutionName,
          classBatch: (input.classBatch || '').trim().slice(0, 40),
          email: (input.email || '').trim().slice(0, 160),
          phone: (input.phone || '').trim().slice(0, 40),
          segments,
          paymentMethod: (input.paymentMethod || '').trim().slice(0, 40),
          trxId: (input.trxId || '').trim().slice(0, 80),
          teamMembers: (input.teamMembers || '').trim().slice(0, 240),
          status: 'verified',
          qrJti,
          qrRevoked: false,
        })
        .returning();

      let emailSent = false;
      if (created.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(created.email) && !created.ticketEmailSentAt) {
        const qrPayload = signOpaqueQrJti(qrJti);
        const qrPngBuffer = await QRCode.toBuffer(qrPayload, {
          type: 'png',
          width: 320,
          margin: 2,
          errorCorrectionLevel: 'M',
        });
        const mailRes = await sendEventTicketEmail({
          toEmail: created.email,
          participantName: created.participantName,
          institutionName: created.institutionName,
          segments: Array.isArray(created.segments) ? created.segments : [],
          ticketId: created.ticketId,
          qrPngBuffer,
        });
        if (mailRes.sent) {
          emailSent = true;
          await db
            .update(participants)
            .set({ ticketEmailSentAt: new Date(), updatedAt: new Date() })
            .where(eq(participants.id, created.id));
        }
      }

      return { ...formatPass(created), qrJti, emailSent };
    } catch (error) {
      if (attempt === 9) throw error;
    }
  }
  throw new Error('Failed to generate unique ticket ID.');
}

export interface AdminParticipantsQuery {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: string;
}

export async function listParticipantsForAdmin(query: AdminParticipantsQuery = {}) {
  await ensureTicketSecurityColumns();
  const rawPage = Number(query.page);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const rawSize = Number(query.pageSize);
  const allowedSizes = [25, 50, 100];
  const pageSize = allowedSizes.includes(rawSize) ? rawSize : 50;
  const offset = (page - 1) * pageSize;

  const conditions = [];
  const status = (query.status || '').trim().toLowerCase();
  if (status === 'pending' || status === 'verified' || status === 'checked_in' || status === 'cancelled') {
    conditions.push(eq(participants.status, status));
  }
  const search = (query.search || '').trim();
  if (search) {
    const pattern = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
    conditions.push(
      or(
        ilike(participants.ticketId, pattern),
        ilike(participants.regId, pattern),
        ilike(participants.participantName, pattern),
        ilike(participants.institutionName, pattern),
        ilike(participants.email, pattern),
        ilike(participants.phone, pattern),
      )!,
    );
  }
  const whereClause = conditions.length ? and(...conditions) : undefined;

  const [statRows, totalMatchRows, rows] = await Promise.all([
    db
      .select({
        total: sql<number>`count(*)::int`,
        checkedIn: sql<number>`count(*) filter (where ${participants.status} = 'checked_in')::int`,
        pending: sql<number>`count(*) filter (where ${participants.status} not in ('checked_in', 'cancelled'))::int`,
      })
      .from(participants),
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(participants)
      .where(whereClause),
    db
      .select()
      .from(participants)
      .where(whereClause)
      .orderBy(desc(participants.createdAt), desc(participants.id))
      .limit(pageSize)
      .offset(offset),
  ]);

  const st = statRows[0];
  const filteredTotal = Number(totalMatchRows[0]?.total) || 0;
  const totalPages = Math.max(1, Math.ceil(filteredTotal / pageSize));

  return {
    stats: {
      total: Number(st?.total) || 0,
      checkedIn: Number(st?.checkedIn) || 0,
      pending: Number(st?.pending) || 0,
    },
    pagination: {
      page: Math.min(page, totalPages),
      pageSize,
      total: filteredTotal,
      totalPages,
    },
    participants: rows.map(formatPass),
  };
}
