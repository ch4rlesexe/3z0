const pool = require('../config/database');
const { clearAuthUserCache, clearAuthUserCacheLocal } = require('./auth-user-cache');
const { clearPermissionCacheForUser } = require('./permissions');
const { publishInvalidate, onInvalidate } = require('./cache-invalidate-bus');

// Register immediately so replicas clear Maps even before their first local invalidate.
onInvalidate((msg) => {
    if (!msg || msg.type !== 'user-sessions' || !msg.userId) return;
    // Peers: drop in-process Maps only. Redis keys were cleared by the originator.
    clearAuthUserCacheLocal(msg.userId);
    clearPermissionCacheForUser(msg.userId);
});

function invalidateUserSessions(userId) {
    if (!userId) return;
    clearAuthUserCache(userId);
    clearPermissionCacheForUser(userId);
    publishInvalidate({ type: 'user-sessions', userId: Number(userId) }).catch(() => { });
}

/**
 * Bump token_version (kills JWTs) and clear auth/permission caches.
 * Use on ban, deactivate, admin password reset, and role privilege changes.
 */
async function bumpAndInvalidateUserSessions(userId) {
    if (!userId) return;
    try {
        await pool.execute(
            'UPDATE users SET token_version = COALESCE(token_version, 0) + 1 WHERE id = ?',
            [userId]
        );
    } catch (_) {
        /* token_version column may be missing on very old schemas */
    }
    invalidateUserSessions(userId);
}

module.exports = { invalidateUserSessions, bumpAndInvalidateUserSessions };
