/**
 * Idempotent RBAC backfill: guarantees every permission referenced by the
 * application exists in the `permissions` table and that the seeded `admin`
 * role holds ALL of them (admin is the full super-admin role).
 *
 * Why this exists: route guards were consolidated onto permissions such as
 * `users.manage`, `users.manage_roles`, `settings.manage`, `admin.superuser`,
 * etc., but older database seeds only granted the admin role the finer-grained
 * permissions (`users.edit`, `users.ban`, …). Without this backfill an admin
 * gets 403 ("Permission 'users.manage' required") when editing users, disabling
 * MFA, changing settings, and so on. Runs at startup like the other
 * `ensure*Schema` helpers so the live database self-heals on deploy.
 */

const { getDriver } = require('./db-dialect');

/**
 * Canonical permission catalogue. Anything a route can require via
 * requirePermission()/userHasPermission() should appear here so it exists in
 * the DB and can be granted to the admin role.
 */
const CORE_PERMISSIONS = [
    // User management
    ['users.view', 'View users', 'user_management'],
    ['users.edit', 'Edit user details', 'user_management'],
    ['users.manage', 'Manage users (edit, reset password, MFA, verify)', 'user_management'],
    ['users.delete', 'Delete users', 'user_management'],
    ['users.ban', 'Ban, warn, and moderate users', 'user_management'],
    ['users.verify', 'Manually verify user emails', 'user_management'],
    ['users.roles', 'Assign and manage user roles', 'user_management'],
    ['users.manage_roles', 'Assign and remove roles on users', 'user_management'],
    ['users.export', 'Export user data', 'user_management'],
    ['roles.manage', 'Create and edit roles and their permissions', 'user_management'],
    ['contributors.manage', 'Create and view contributor invite codes', 'user_management'],
    // Post management
    ['posts.view', 'View all posts including drafts', 'post_management'],
    ['posts.create', 'Create new posts', 'post_management'],
    ['posts.edit', 'Edit existing posts', 'post_management'],
    ['posts.delete', 'Delete posts', 'post_management'],
    ['posts.publish', 'Publish and unpublish posts', 'post_management'],
    ['posts.categories', 'Manage post categories', 'post_management'],
    // Comment management
    ['comments.view', 'View all comments', 'comment_management'],
    ['comments.approve', 'Approve pending comments', 'comment_management'],
    ['comments.edit', 'Edit and change visibility of comments', 'comment_management'],
    ['comments.delete', 'Delete comments', 'comment_management'],
    // Analytics
    ['analytics.view', 'View analytics and statistics', 'analytics'],
    ['analytics.export', 'Export analytics data', 'analytics'],
    ['analytics.manage', 'Purge / manage analytics data', 'analytics'],
    // System / admin
    ['system.settings', 'Manage system settings', 'system'],
    ['system.backup', 'Create and restore backups', 'system'],
    ['system.logs', 'View system and audit logs', 'system'],
    ['settings.manage', 'Update site settings', 'system'],
    ['settings.manage_secret', 'Update secret site settings (SMTP, keys)', 'system'],
    ['announcements.manage', 'Create and manage announcements', 'system'],
    ['contact.manage', 'Manage contact requests', 'system'],
    ['admin.access', 'Access admin panel and dashboard', 'system'],
    ['admin.terminal', 'Use the admin terminal', 'system'],
    ['admin.superuser', 'Full super-admin authority over privileged actions', 'system'],
];

/**
 * Default permissions for the contributor role. Applied on startup and when a
 * contributor invite code is redeemed so older databases always match seeds.
 */
const CONTRIBUTOR_DEFAULT_PERMISSIONS = [
    'posts.view',
    'posts.create',
    'posts.edit',
    'posts.publish',
    'comments.view',
    'analytics.view',
];

async function ensureContributorRole(pool) {
    const isPg = getDriver() === 'postgres';
    try {
        if (isPg) {
            await pool.execute(`
                INSERT INTO roles (name, description, color, is_system_role)
                VALUES ('contributor', 'Can create, edit, and publish posts', '#2563EB', 1)
                ON CONFLICT (name) DO NOTHING
            `);
        } else {
            await pool.execute(`
                INSERT IGNORE INTO roles (name, description, color, is_system_role)
                VALUES ('contributor', 'Can create, edit, and publish posts', '#2563EB', 1)
            `);
        }
    } catch (e) {
        console.warn('ensureContributorRole failed:', e && e.message ? e.message : e);
    }
}

async function ensureContributorDefaultPermissions(pool) {
    const isPg = getDriver() === 'postgres';

    await ensureContributorRole(pool);

    for (const permissionName of CONTRIBUTOR_DEFAULT_PERMISSIONS) {
        const meta = CORE_PERMISSIONS.find(([name]) => name === permissionName);
        if (meta) {
            const [name, description, category] = meta;
            const sql = isPg
                ? 'INSERT INTO permissions (name, description, category) VALUES (?, ?, ?) ON CONFLICT (name) DO NOTHING'
                : 'INSERT IGNORE INTO permissions (name, description, category) VALUES (?, ?, ?)';
            try {
                await pool.execute(sql, [name, description, category]);
            } catch (_) {
                /* permission row missing table or duplicate — non-fatal */
            }
        }

        try {
            await pool.execute(`
                INSERT INTO role_permissions (role_id, permission_id)
                SELECT r.id, p.id
                FROM roles r
                JOIN permissions p ON p.name = ?
                WHERE r.name = 'contributor'
                  AND NOT EXISTS (
                      SELECT 1 FROM role_permissions rp
                      WHERE rp.role_id = r.id AND rp.permission_id = p.id
                  )
            `, [permissionName]);
        } catch (e) {
            console.warn(
                `ensureContributorDefaultPermissions: contributor ${permissionName} grant failed:`,
                e && e.message ? e.message : e
            );
        }
    }
}

async function ensureCorePermissions(pool) {
    const isPg = getDriver() === 'postgres';

    // 1) Ensure every permission row exists.
    for (const [name, description, category] of CORE_PERMISSIONS) {
        const sql = isPg
            ? 'INSERT INTO permissions (name, description, category) VALUES (?, ?, ?) ON CONFLICT (name) DO NOTHING'
            : 'INSERT IGNORE INTO permissions (name, description, category) VALUES (?, ?, ?)';
        try {
            await pool.execute(sql, [name, description, category]);
        } catch (_) {
            /* table missing or duplicate — non-fatal */
        }
    }

    // 2) Grant ALL existing permissions to the admin role. Uses NOT EXISTS so it
    //    is idempotent and dialect-neutral (no INSERT IGNORE / ON CONFLICT
    //    dependency on a specific constraint name).
    try {
        await pool.execute(`
            INSERT INTO role_permissions (role_id, permission_id)
            SELECT r.id, p.id
            FROM roles r
            CROSS JOIN permissions p
            WHERE r.name = 'admin'
              AND NOT EXISTS (
                  SELECT 1 FROM role_permissions rp
                  WHERE rp.role_id = r.id AND rp.permission_id = p.id
              )
        `);
    } catch (e) {
        console.warn('ensureCorePermissions: admin role grant failed:', e && e.message ? e.message : e);
    }

    // 3) Contributors get the canonical default permission set (includes posts.publish).
    await ensureContributorDefaultPermissions(pool);
}

module.exports = {
    ensureCorePermissions,
    ensureContributorRole,
    ensureContributorDefaultPermissions,
    CORE_PERMISSIONS,
    CONTRIBUTOR_DEFAULT_PERMISSIONS,
};
