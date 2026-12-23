/**
 * RBAC permission checks (no legacy is_admin bypass).
 */
const pool = require('../config/database');

const PERM_CACHE_TTL_MS = Number(process.env.PERM_CACHE_TTL_MS)
    || (process.env.NODE_ENV === 'production' ? 30_000 : 60_000);
const PERM_CACHE_MAX = 20_000;
/** @type {Map<string, { value: boolean, expires: number }>} */
const permCache = new Map();

function permCacheKey(userId, permissionName) {
    return `${userId}:${permissionName}`;
}

function getPermCached(userId, permissionName) {
    const key = permCacheKey(userId, permissionName);
    const hit = permCache.get(key);
    if (!hit || hit.expires <= Date.now()) {
        if (hit) permCache.delete(key);
        return null;
    }
    return hit.value;
}

function setPermCached(userId, permissionName, value) {
    if (permCache.size >= PERM_CACHE_MAX) {
        const first = permCache.keys().next().value;
        if (first) permCache.delete(first);
    }
    permCache.set(permCacheKey(userId, permissionName), {
        value,
        expires: Date.now() + PERM_CACHE_TTL_MS,
    });
}

async function userHasPermission(userId, permissionName) {
    if (!userId || !permissionName) return false;

    const cached = getPermCached(userId, permissionName);
    if (cached !== null) return cached;

    const [rows] = await pool.execute(
        `SELECT 1
         FROM permissions p
         JOIN role_permissions rp ON p.id = rp.permission_id
         JOIN user_roles ur ON rp.role_id = ur.role_id
         WHERE ur.user_id = ? AND p.name = ?
         LIMIT 1`,
        [userId, permissionName]
    );
    const allowed = rows.length > 0;
    setPermCached(userId, permissionName, allowed);
    return allowed;
}

async function userHasAdminAccess(userId) {
    return userHasPermission(userId, 'admin.access');
}

/**
 * Sets req.user.is_admin from admin.access (compat for 2FA / a few legacy checks).
 * Authorization must use userHasPermission / requirePermission, not the column.
 */
async function attachAdminContext(user) {
    if (!user) return;
    user.is_admin = await userHasAdminAccess(user.id);
}

function clearPermissionCacheForUser(userId) {
    if (!userId) return;
    const prefix = `${userId}:`;
    for (const key of permCache.keys()) {
        if (key.startsWith(prefix)) permCache.delete(key);
    }
}

module.exports = {
    userHasPermission,
    userHasAdminAccess,
    attachAdminContext,
    clearPermissionCacheForUser,
};
