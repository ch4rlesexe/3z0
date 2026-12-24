const pool = require('../config/database');
const { userHasPermission } = require('./permissions');

/**
 * Permission names that represent privileged / admin-level authority.
 * Granting or removing a role that contains any of these permissions, or
 * acting on a user who holds any of them, requires the requester to ALSO
 * hold that permission (prevents low-priv moderators from escalating).
 */
const PRIVILEGED_PERMISSIONS = new Set([
    'admin.access',
    'admin.terminal',
    'admin.superuser',
    'users.manage_roles',
    'roles.manage',
    'settings.manage',
    'settings.manage_secret'
]);

const PROTECTED_ROLE_NAMES = new Set(['admin', 'super_admin', 'owner', 'staff']);

/**
 * Return the set of permission names held (via any role) by a user.
 */
async function getUserPermissionNames(userId) {
    if (!userId) return new Set();
    const [rows] = await pool.execute(
        `SELECT DISTINCT p.name
         FROM permissions p
         JOIN role_permissions rp ON p.id = rp.permission_id
         JOIN user_roles ur ON rp.role_id = ur.role_id
         WHERE ur.user_id = ?`,
        [userId]
    );
    return new Set(rows.map(r => r.name));
}

async function isUserPrivileged(userId) {
    const perms = await getUserPermissionNames(userId);
    for (const p of perms) {
        if (PRIVILEGED_PERMISSIONS.has(p)) return true;
    }
    return false;
}

/**
 * Guard: return { ok: false, message } if the requester is attempting
 * to moderate a privileged user they do not outrank.
 */
async function ensureCanActOnUser(req, targetUserId, { allowSelf = false } = {}) {
    const requesterId = req.user && req.user.id;
    if (!requesterId) return { ok: false, status: 401, message: 'Authentication required' };
    if (!allowSelf && Number(targetUserId) === Number(requesterId)) {
        return { ok: false, status: 400, message: 'You cannot perform this action on yourself.' };
    }
    const targetIsPrivileged = await isUserPrivileged(targetUserId);
    if (!targetIsPrivileged) return { ok: true };
    const isSuper = await userHasPermission(requesterId, 'admin.superuser');
    if (isSuper) return { ok: true };
    return { ok: false, status: 403, message: 'Target user is privileged; insufficient authority to perform this action.' };
}

/**
 * Guard: can this requester grant/remove this role?
 */
async function ensureCanAssignRole(req, roleId) {
    const requesterId = req.user && req.user.id;
    if (!requesterId) return { ok: false, status: 401, message: 'Authentication required' };

    const [roleRows] = await pool.execute('SELECT id, name FROM roles WHERE id = ?', [roleId]);
    if (roleRows.length === 0) return { ok: false, status: 404, message: 'Role not found' };
    const role = roleRows[0];

    const [permRows] = await pool.execute(
        `SELECT p.name
         FROM permissions p
         JOIN role_permissions rp ON p.id = rp.permission_id
         WHERE rp.role_id = ?`,
        [roleId]
    );
    const perms = permRows.map(r => r.name);
    const rolePrivileged =
        PROTECTED_ROLE_NAMES.has((role.name || '').toLowerCase()) ||
        perms.some(p => PRIVILEGED_PERMISSIONS.has(p));

    if (!rolePrivileged) return { ok: true, role };

    const isSuper = await userHasPermission(requesterId, 'admin.superuser');
    if (isSuper) return { ok: true, role };
    return { ok: false, status: 403, message: `Role '${role.name}' is privileged; only a super-admin may assign or remove it.` };
}

/**
 * Guard: nobody may hand out authority they do not have themselves. Returns the
 * names in `permissionNames` that the requester lacks (always empty for a
 * super-admin).
 */
async function permissionsBeyondRequester(req, permissionNames) {
    const requesterId = req.user && req.user.id;
    if (await userHasPermission(requesterId, 'admin.superuser')) return [];
    const held = await getUserPermissionNames(requesterId);
    return permissionNames.filter((name) => !held.has(name));
}

/**
 * Guard: can this requester give this role to this user? On top of the role
 * check, nobody may hand out permissions they do not hold themselves (to
 * themselves or to another account).
 */
async function ensureCanGrantRole(req, roleId, _targetUserId) {
    const roleGuard = await ensureCanAssignRole(req, roleId);
    if (!roleGuard.ok) return roleGuard;

    const [rows] = await pool.execute(
        `SELECT p.name FROM permissions p
         JOIN role_permissions rp ON p.id = rp.permission_id
         WHERE rp.role_id = ?`,
        [roleId]
    );
    const beyond = await permissionsBeyondRequester(req, rows.map((r) => r.name));
    if (!beyond.length) return roleGuard;
    return {
        ok: false,
        status: 403,
        message: `You cannot grant permissions you do not have: ${beyond.join(', ')}.`,
    };
}

module.exports = {
    permissionsBeyondRequester,
    ensureCanGrantRole,
    PRIVILEGED_PERMISSIONS,
    PROTECTED_ROLE_NAMES,
    getUserPermissionNames,
    isUserPrivileged,
    ensureCanActOnUser,
    ensureCanAssignRole,
};