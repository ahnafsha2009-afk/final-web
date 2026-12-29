import { desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  accessRequests,
  ALLOWED_SECTION_KEYS,
  auditLogs,
  siteSections,
  users,
  type SectionKey,
  type UserRole,
} from './schema.ts';

export function getSuperAdminEmail(): string {
  return (process.env['SUPER_ADMIN_EMAIL'] || 'ahnafsha2009@gmail.com').trim().toLowerCase();
}

export function sanitizeAllowedPages(input: unknown): SectionKey[] {
  if (!Array.isArray(input)) return [];
  const validSet = new Set<string>(ALLOWED_SECTION_KEYS);
  const out = new Set<SectionKey>();
  for (const item of input) {
    if (typeof item === 'string' && validSet.has(item)) {
      out.add(item as SectionKey);
    }
  }
  return [...out];
}

export function canUserAccessSection(
  user: { role: string; active: boolean; allowedPages: string[] } | undefined,
  key: string,
): boolean {
  if (!user || !user.active) return false;
  if (user.role === 'super_admin') return true;
  if (user.role !== 'sub_admin') return false;
  return Array.isArray(user.allowedPages) && user.allowedPages.includes(key);
}

export async function logAuditEvent(
  actorEmail: string,
  actorUid: string,
  action: string,
  target: string,
  details = '',
) {
  try {
    await db.insert(auditLogs).values({
      actorEmail: actorEmail.slice(0, 200),
      actorUid: actorUid.slice(0, 128),
      action: action.slice(0, 64),
      target: target.slice(0, 200),
      details: details.slice(0, 500),
    });
  } catch (error) {
    console.error('Audit log write failed:', error);
  }
}

export async function syncAuthenticatedUser(
  uid: string,
  rawEmail: string,
  displayName: string,
  emailVerified: boolean,
) {
  const email = rawEmail.trim().toLowerCase();
  const isSuper = emailVerified && Boolean(email) && email === getSuperAdminEmail();

  try {
    if (email) {
      const existingByEmail = await db
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      if (existingByEmail.length > 0) {
        const existing = existingByEmail[0];
        const shouldBindUid =
          existing.uid === uid || (emailVerified && existing.uid.startsWith('pending:'));

        if (!shouldBindUid && existing.uid !== uid) {
          // Verified email mismatch with already-bound UID — refuse takeover
          throw new Error('Account email is already bound to another identity.');
        }

        const nextRole: UserRole = isSuper ? 'super_admin' : existing.role;
        const nextActive = isSuper ? true : existing.active;
        const nextPages = isSuper ? [...ALLOWED_SECTION_KEYS] : existing.allowedPages;

        const [updated] = await db
          .update(users)
          .set({
            uid: shouldBindUid ? uid : existing.uid,
            displayName: displayName || existing.displayName,
            role: nextRole,
            active: nextActive,
            allowedPages: nextPages,
            updatedAt: new Date(),
          })
          .where(eq(users.id, existing.id))
          .returning();

        return updated;
      }
    }

    const result = await db
      .insert(users)
      .values({
        uid,
        email: email || `${uid}@no-email.local`,
        displayName: displayName || '',
        role: isSuper ? 'super_admin' : 'viewer',
        active: true,
        allowedPages: isSuper ? [...ALLOWED_SECTION_KEYS] : [],
        grantedBy: isSuper ? 'system_owner' : '',
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          displayName: displayName || '',
          ...(isSuper
            ? {
                role: 'super_admin' as UserRole,
                active: true,
                allowedPages: [...ALLOWED_SECTION_KEYS],
              }
            : {}),
          updatedAt: new Date(),
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    console.error('Database user sync failed:', error);
    throw new Error('Failed to verify account access. Please try again.', { cause: error });
  }
}

export async function listAccessUsers() {
  try {
    return await db
      .select({
        id: users.id,
        email: users.email,
        displayName: users.displayName,
        role: users.role,
        active: users.active,
        allowedPages: users.allowedPages,
        grantedBy: users.grantedBy,
        pending: users.uid,
        updatedAt: users.updatedAt,
      })
      .from(users)
      .orderBy(desc(users.updatedAt))
      .limit(100);
  } catch (error) {
    console.error('Failed to list access users:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function upsertSubAdmin(
  targetEmail: string,
  allowedPagesInput: unknown,
  active: boolean,
  actorEmail: string,
  actorUid: string,
) {
  const email = targetEmail.trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Please enter a valid email address.');
  }
  if (email === getSuperAdminEmail()) {
    throw new Error('Main Admin access cannot be modified or restricted.');
  }

  const allowedPages = active ? sanitizeAllowedPages(allowedPagesInput) : [];
  const nextRole: UserRole = active && allowedPages.length > 0 ? 'sub_admin' : 'viewer';

  try {
    const existing = await db.select().from(users).where(eq(users.email, email)).limit(1);
    let saved;
    if (existing.length > 0) {
      const [updated] = await db
        .update(users)
        .set({
          role: nextRole,
          active,
          allowedPages,
          grantedBy: actorEmail,
          updatedAt: new Date(),
        })
        .where(eq(users.id, existing[0].id))
        .returning();
      saved = updated;
    } else {
      const [inserted] = await db
        .insert(users)
        .values({
          uid: `pending:${email}`,
          email,
          displayName: '',
          role: nextRole,
          active,
          allowedPages,
          grantedBy: actorEmail,
        })
        .returning();
      saved = inserted;
    }

    await logAuditEvent(
      actorEmail,
      actorUid,
      existing.length > 0 ? 'update_permissions' : 'grant_access',
      email,
      active ? `Pages: ${allowedPages.join(', ') || 'none'}` : 'Disabled / restricted',
    );
    return saved;
  } catch (error) {
    console.error('Failed to upsert sub-admin:', error);
    throw new Error('Failed to save user permissions.', { cause: error });
  }
}

export async function revokeSubAdmin(
  targetId: number,
  actorEmail: string,
  actorUid: string,
) {
  try {
    const [existing] = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
    if (!existing) {
      throw new Error('User not found.');
    }
    if (existing.email === getSuperAdminEmail() || existing.role === 'super_admin') {
      throw new Error('Main Admin access cannot be revoked.');
    }

    const [updated] = await db
      .update(users)
      .set({
        role: 'viewer',
        active: false,
        allowedPages: [],
        grantedBy: actorEmail,
        updatedAt: new Date(),
      })
      .where(eq(users.id, targetId))
      .returning();

    await logAuditEvent(actorEmail, actorUid, 'revoke_access', existing.email, 'Access revoked immediately');
    return updated;
  } catch (error) {
    console.error('Failed to revoke sub-admin:', error);
    if (error instanceof Error && (error.message === 'User not found.' || error.message.includes('Main Admin'))) {
      throw error;
    }
    throw new Error('Failed to revoke user access.', { cause: error });
  }
}

export async function listAuditLogs() {
  try {
    return await db
      .select({
        id: auditLogs.id,
        actorEmail: auditLogs.actorEmail,
        action: auditLogs.action,
        target: auditLogs.target,
        details: auditLogs.details,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .orderBy(desc(auditLogs.createdAt))
      .limit(50);
  } catch (error) {
    console.error('Failed to list audit logs:', error);
    throw new Error('Failed to load audit log.', { cause: error });
  }
}

export async function getAllSiteSections() {
  try {
    return await db.select().from(siteSections).limit(32);
  } catch (error) {
    console.error('Failed to fetch site sections:', error);
    throw new Error('Failed to load site content.', { cause: error });
  }
}

export async function saveSiteSection(
  key: SectionKey,
  data: Record<string, unknown>,
  actorEmail: string,
  actorUid: string,
) {
  try {
    const [saved] = await db
      .insert(siteSections)
      .values({
        key,
        data,
        updatedBy: actorEmail,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: siteSections.key,
        set: {
          data,
          updatedBy: actorEmail,
          updatedAt: new Date(),
        },
      })
      .returning();

    await logAuditEvent(actorEmail, actorUid, 'update_section', key, 'Saved content update');
    return saved;
  } catch (error) {
    console.error('Failed to save site section:', error);
    throw new Error('Failed to save section content.', { cause: error });
  }
}

export async function getMyAccessRequest(uid: string) {
  const rows = await db
    .select({
      id: accessRequests.id,
      status: accessRequests.status,
      note: accessRequests.note,
      updatedAt: accessRequests.updatedAt,
    })
    .from(accessRequests)
    .where(eq(accessRequests.uid, uid))
    .limit(1);
  return rows[0] ?? null;
}

export async function submitAccessRequest(
  uid: string,
  rawEmail: string,
  displayName: string,
  rawNote: string,
) {
  const email = rawEmail.trim().toLowerCase();
  if (!email) throw new Error('Account email is required.');
  if (email === getSuperAdminEmail()) {
    throw new Error('Main Admin already holds full access.');
  }
  const note = rawNote.trim().slice(0, 240);
  const now = new Date();

  const [saved] = await db
    .insert(accessRequests)
    .values({
      uid,
      email,
      displayName: displayName.trim().slice(0, 80),
      note,
      status: 'pending',
      reviewedBy: null,
      reviewedAt: null,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: accessRequests.uid,
      set: {
        email,
        displayName: displayName.trim().slice(0, 80),
        note,
        status: 'pending',
        reviewedBy: null,
        reviewedAt: null,
        updatedAt: now,
      },
    })
    .returning({
      id: accessRequests.id,
      status: accessRequests.status,
      note: accessRequests.note,
      updatedAt: accessRequests.updatedAt,
    });

  await logAuditEvent(
    email,
    uid,
    'request_admin_access',
    email,
    note ? `Requested access: ${note}` : 'Requested Admin Studio access',
  );

  return saved;
}

export async function listAccessRequests() {
  return db
    .select({
      id: accessRequests.id,
      uid: accessRequests.uid,
      email: accessRequests.email,
      displayName: accessRequests.displayName,
      note: accessRequests.note,
      status: accessRequests.status,
      reviewedBy: accessRequests.reviewedBy,
      reviewedAt: accessRequests.reviewedAt,
      createdAt: accessRequests.createdAt,
      updatedAt: accessRequests.updatedAt,
    })
    .from(accessRequests)
    .orderBy(desc(accessRequests.updatedAt))
    .limit(100);
}

export async function approveAccessRequest(
  requestId: number,
  allowedPagesInput: unknown,
  actorEmail: string,
  actorUid: string,
) {
  const allowedPages = sanitizeAllowedPages(allowedPagesInput);
  if (allowedPages.length === 0) {
    throw new Error('Select at least one page before approving access.');
  }

  const [reqRow] = await db
    .select()
    .from(accessRequests)
    .where(eq(accessRequests.id, requestId))
    .limit(1);

  if (!reqRow) throw new Error('Access request not found.');
  if (reqRow.email === getSuperAdminEmail()) {
    throw new Error('Main Admin already holds full access.');
  }

  const now = new Date();
  await db.transaction(async (tx) => {
    await tx
      .update(accessRequests)
      .set({
        status: 'approved',
        reviewedBy: actorEmail,
        reviewedAt: now,
        updatedAt: now,
      })
      .where(eq(accessRequests.id, requestId));

    const existing = await tx.select().from(users).where(eq(users.email, reqRow.email)).limit(1);
    if (existing.length > 0) {
      await tx
        .update(users)
        .set({
          uid: reqRow.uid,
          displayName: reqRow.displayName || existing[0]!.displayName,
          role: 'sub_admin',
          active: true,
          allowedPages,
          grantedBy: actorEmail,
          updatedAt: now,
        })
        .where(eq(users.id, existing[0]!.id));
    } else {
      await tx.insert(users).values({
        uid: reqRow.uid,
        email: reqRow.email,
        displayName: reqRow.displayName,
        role: 'sub_admin',
        active: true,
        allowedPages,
        grantedBy: actorEmail,
      });
    }
  });

  await logAuditEvent(
    actorEmail,
    actorUid,
    'approve_access_request',
    reqRow.email,
    `Approved pages: ${allowedPages.join(', ')}`,
  );
}

export async function denyAccessRequest(
  requestId: number,
  actorEmail: string,
  actorUid: string,
) {
  const [reqRow] = await db
    .select()
    .from(accessRequests)
    .where(eq(accessRequests.id, requestId))
    .limit(1);

  if (!reqRow) throw new Error('Access request not found.');
  if (reqRow.email === getSuperAdminEmail()) {
    throw new Error('Main Admin access cannot be denied.');
  }

  const now = new Date();
  await db.transaction(async (tx) => {
    await tx
      .update(accessRequests)
      .set({
        status: 'denied',
        reviewedBy: actorEmail,
        reviewedAt: now,
        updatedAt: now,
      })
      .where(eq(accessRequests.id, requestId));

    await tx
      .update(users)
      .set({
        role: 'viewer',
        active: false,
        allowedPages: [],
        grantedBy: actorEmail,
        updatedAt: now,
      })
      .where(eq(users.uid, reqRow.uid));
  });

  await logAuditEvent(actorEmail, actorUid, 'deny_access_request', reqRow.email, 'Access request denied');
}

