import { desc, eq } from 'drizzle-orm';
import { db, getSafeDbTargetLabel, isPgAuthError } from './index.ts';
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
  return (process.env['SUPER_ADMIN_EMAIL'] || '').trim().toLowerCase();
}

export const CUSTOM_PAGES_REGISTRY_KEY = '__site_pages__';

export interface CustomPageMeta {
  key: string;
  label: string;
  title: string;
  subtitle: string;
  showInNav: boolean;
  showInFooter: boolean;
  createdAt: string;
}

export function slugifyCustomPageKey(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  if (!cleaned) return '';
  return cleaned.startsWith('custom-') ? cleaned : `custom-${cleaned}`;
}

export async function getCustomPagesRegistry(): Promise<CustomPageMeta[]> {
  try {
    const [row] = await db
      .select({ data: siteSections.data })
      .from(siteSections)
      .where(eq(siteSections.key, CUSTOM_PAGES_REGISTRY_KEY))
      .limit(1);
    const list = row?.data && Array.isArray((row.data as Record<string, unknown>)['pages'])
      ? ((row.data as Record<string, unknown>)['pages'] as unknown[])
      : [];
    const out: CustomPageMeta[] = [];
    const seen = new Set<string>();
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const key = typeof obj['key'] === 'string' ? slugifyCustomPageKey(obj['key']) : '';
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push({
        key,
        label: typeof obj['label'] === 'string' && obj['label'].trim() ? obj['label'].trim().slice(0, 40) : key,
        title: typeof obj['title'] === 'string' && obj['title'].trim() ? obj['title'].trim().slice(0, 120) : (typeof obj['label'] === 'string' ? obj['label'].trim() : key),
        subtitle: typeof obj['subtitle'] === 'string' ? obj['subtitle'].trim().slice(0, 300) : '',
        showInNav: obj['showInNav'] !== false,
        showInFooter: obj['showInFooter'] !== false,
        createdAt: typeof obj['createdAt'] === 'string' ? obj['createdAt'] : new Date().toISOString(),
      });
    }
    return out;
  } catch (error) {
    console.error('Failed to load custom pages registry:', error);
    return [];
  }
}

export async function getValidSectionKeys(): Promise<string[]> {
  const custom = await getCustomPagesRegistry();
  return [...ALLOWED_SECTION_KEYS, ...custom.map((p) => p.key)];
}

export function sanitizeAllowedPages(input: unknown, validKeys?: Iterable<string>): string[] {
  if (!Array.isArray(input)) return [];
  const validSet = new Set<string>(validKeys || ALLOWED_SECTION_KEYS);
  const out = new Set<string>();
  for (const item of input) {
    if (typeof item === 'string' && validSet.has(item)) {
      out.add(item);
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
    if (isPgAuthError(error)) {
      console.error(
        `Database authentication failed during user sync (${getSafeDbTargetLabel()}). Check Cloud SQL credentials and restart.`,
      );
      throw new Error(
        'Database password authentication failed. Check Cloud SQL credentials and restart.',
        { cause: error },
      );
    }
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

  const validKeys = active ? await getValidSectionKeys() : [];
  const allowedPages = active ? sanitizeAllowedPages(allowedPagesInput, validKeys) : [];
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
    return await db.select().from(siteSections).limit(100);
  } catch (error) {
    if (isPgAuthError(error)) {
      console.error(
        `Database authentication failed while loading site sections (${getSafeDbTargetLabel()}). Check Cloud SQL credentials and restart.`,
      );
      throw new Error(
        'Database password authentication failed. Check Cloud SQL credentials and restart.',
        { cause: error },
      );
    }
    console.error('Failed to fetch site sections:', error);
    throw new Error('Failed to load site content.', { cause: error });
  }
}

export async function saveSiteSection(
  key: SectionKey | string,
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

export async function createCustomPageAdmin(
  input: {
    label: string;
    slug?: string;
    title?: string;
    subtitle?: string;
    showInNav?: boolean;
    showInFooter?: boolean;
  },
  actorEmail: string,
  actorUid: string,
): Promise<{ page: CustomPageMeta; pages: CustomPageMeta[] }> {
  const label = String(input.label || '').trim().slice(0, 40);
  if (!label || label.length < 2) {
    throw new Error('Please enter a page name (at least 2 characters).');
  }
  const key = slugifyCustomPageKey(input.slug || label);
  if (!key || key === 'custom-' || key.length < 9) {
    throw new Error('Please enter a valid page name or URL slug (letters/numbers).');
  }
  if ((ALLOWED_SECTION_KEYS as readonly string[]).includes(key)) {
    throw new Error('That page key is reserved by a built-in page.');
  }

  const pages = await getCustomPagesRegistry();
  if (pages.some((p) => p.key === key)) {
    throw new Error(`A page with link "#${key}" already exists.`);
  }
  if (pages.length >= 25) {
    throw new Error('Maximum of 25 custom pages reached.');
  }

  const newPage: CustomPageMeta = {
    key,
    label,
    title: String(input.title || label).trim().slice(0, 120) || label,
    subtitle: String(input.subtitle || '').trim().slice(0, 300),
    showInNav: input.showInNav !== false,
    showInFooter: input.showInFooter !== false,
    createdAt: new Date().toISOString(),
  };
  const nextPages = [...pages, newPage];

  await db
    .insert(siteSections)
    .values({
      key: CUSTOM_PAGES_REGISTRY_KEY,
      data: { pages: nextPages },
      updatedBy: actorEmail,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: siteSections.key,
      set: {
        data: { pages: nextPages },
        updatedBy: actorEmail,
        updatedAt: new Date(),
      },
    });

  await db
    .insert(siteSections)
    .values({
      key,
      data: {
        kicker: 'NDOBAC Information',
        heading: newPage.title,
        subtitle: newPage.subtitle || 'Edit every heading, paragraph, photo, and button on this page from the Admin Panel.',
        banner: '',
        ctaLabel: '',
        ctaHref: '',
        sections: [
          {
            title: 'Section Heading',
            body: 'Add your content here from the Admin Panel. You can add as many sections, images, and action buttons as you need.',
            image: '',
            buttonLabel: '',
            buttonHref: '',
          },
        ],
      },
      updatedBy: actorEmail,
      updatedAt: new Date(),
    })
    .onConflictDoNothing();

  await logAuditEvent(actorEmail, actorUid, 'create_custom_page', key, `Created page "${label}"`);
  return { page: newPage, pages: nextPages };
}

export async function updateCustomPageMetaAdmin(
  keyInput: string,
  patch: {
    label?: string;
    title?: string;
    subtitle?: string;
    showInNav?: boolean;
    showInFooter?: boolean;
  },
  actorEmail: string,
  actorUid: string,
): Promise<{ page: CustomPageMeta; pages: CustomPageMeta[] }> {
  const key = slugifyCustomPageKey(keyInput);
  const pages = await getCustomPagesRegistry();
  const idx = pages.findIndex((p) => p.key === key);
  if (idx === -1) {
    throw new Error('Custom page not found.');
  }
  const cur = pages[idx]!;
  const updated: CustomPageMeta = {
    ...cur,
    label: typeof patch.label === 'string' && patch.label.trim() ? patch.label.trim().slice(0, 40) : cur.label,
    title: typeof patch.title === 'string' && patch.title.trim() ? patch.title.trim().slice(0, 120) : cur.title,
    subtitle: typeof patch.subtitle === 'string' ? patch.subtitle.trim().slice(0, 300) : cur.subtitle,
    showInNav: typeof patch.showInNav === 'boolean' ? patch.showInNav : cur.showInNav,
    showInFooter: typeof patch.showInFooter === 'boolean' ? patch.showInFooter : cur.showInFooter,
  };
  const nextPages = [...pages];
  nextPages[idx] = updated;

  await db
    .insert(siteSections)
    .values({
      key: CUSTOM_PAGES_REGISTRY_KEY,
      data: { pages: nextPages },
      updatedBy: actorEmail,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: siteSections.key,
      set: {
        data: { pages: nextPages },
        updatedBy: actorEmail,
        updatedAt: new Date(),
      },
    });

  await logAuditEvent(actorEmail, actorUid, 'update_custom_page', key, `Updated meta for "${updated.label}"`);
  return { page: updated, pages: nextPages };
}

export async function deleteCustomPageAdmin(
  keyInput: string,
  actorEmail: string,
  actorUid: string,
): Promise<CustomPageMeta[]> {
  const key = slugifyCustomPageKey(keyInput);
  const pages = await getCustomPagesRegistry();
  const nextPages = pages.filter((p) => p.key !== key);
  if (nextPages.length === pages.length) {
    throw new Error('Custom page not found.');
  }

  await db
    .insert(siteSections)
    .values({
      key: CUSTOM_PAGES_REGISTRY_KEY,
      data: { pages: nextPages },
      updatedBy: actorEmail,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: siteSections.key,
      set: {
        data: { pages: nextPages },
        updatedBy: actorEmail,
        updatedAt: new Date(),
      },
    });

  await db.delete(siteSections).where(eq(siteSections.key, key));

  // Remove the deleted page key from any sub-admin allowedPages lists cleanly
  const allUsers = await db.select().from(users);
  for (const u of allUsers) {
    if (u.role === 'super_admin') continue;
    if (Array.isArray(u.allowedPages) && u.allowedPages.includes(key)) {
      const cleaned = u.allowedPages.filter((pk) => pk !== key);
      await db
        .update(users)
        .set({ allowedPages: cleaned, updatedAt: new Date() })
        .where(eq(users.id, u.id));
    }
  }

  await logAuditEvent(actorEmail, actorUid, 'delete_custom_page', key, 'Deleted custom page');
  return nextPages;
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
  const validKeys = await getValidSectionKeys();
  const allowedPages = sanitizeAllowedPages(allowedPagesInput, validKeys);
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

