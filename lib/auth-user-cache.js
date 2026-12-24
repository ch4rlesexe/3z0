/**
 * Cache authenticated user rows (Redis + in-process) keyed by userId:token_version.
 */
const pool = require('../config/database');
const { getRedisClient, isRedisEnabled } = require('../config/redis');

const TTL_SEC = Number(process.env.AUTH_USER_CACHE_TTL_SEC)
    || (process.env.NODE_ENV === 'production' ? 60 : 120);
const PREFIX = 'auth:user:v1:';
const MEM_MAX = 10_000;
/** @type {Map<string, { user: object, expires: number }>} */
const mem = new Map();

function cacheKey(userId, tokenVersion) {
    return `${userId}:${Number(tokenVersion) || 0}`;
}

function getMem(key) {
    const hit = mem.get(key);
    if (!hit || hit.expires <= Date.now()) {
        if (hit) mem.delete(key);
        return null;
    }
    return hit.user;
}

function setMem(key, user) {
    if (mem.size >= MEM_MAX) {
        const first = mem.keys().next().value;
        if (first) mem.delete(first);
    }
    mem.set(key, { user, expires: Date.now() + TTL_SEC * 1000 });
}

async function fetchAuthUserFromDb(userId) {
    let users;
    try {
        [users] = await pool.execute(
            `SELECT id, username, email, first_name, last_name, is_admin, is_verified, is_banned,
                    is_deactivated, is_archived, account_status, ban_expires_at, deactivation_expires_at,
                    token_version, totp_enabled
             FROM users WHERE id = ?`,
            [userId]
        );
    } catch (_) {
        try {
            [users] = await pool.execute(
                `SELECT id, username, email, first_name, last_name, is_admin, is_verified, is_banned,
                        is_deactivated, is_archived, account_status, ban_expires_at, deactivation_expires_at,
                        token_version
                 FROM users WHERE id = ?`,
                [userId]
            );
        } catch (_) {
            try {
                [users] = await pool.execute(
                    `SELECT id, username, email, first_name, last_name, is_admin, is_verified, is_banned,
                            is_deactivated, token_version FROM users WHERE id = ?`,
                    [userId]
                );
            } catch (_) {
                [users] = await pool.execute(
                    `SELECT id, username, email, first_name, last_name, is_admin, is_verified, is_banned, is_deactivated
                     FROM users WHERE id = ?`,
                    [userId]
                );
            }
        }
    }
    return users[0] || null;
}

/**
 * @param {number} userId
 * @param {number} [tokenVersionFromJwt]
 */
async function getAuthUser(userId, tokenVersionFromJwt) {
    if (!userId) return null;

    const tvHint = tokenVersionFromJwt != null ? Number(tokenVersionFromJwt) : null;
    const key = cacheKey(userId, tvHint ?? 0);

    const memHit = getMem(key);
    if (memHit) return { ...memHit };

    if (isRedisEnabled()) {
        const redis = getRedisClient();
        if (redis) {
            try {
                const raw = await redis.get(`${PREFIX}${key}`);
                if (raw) {
                    const user = JSON.parse(raw);
                    setMem(key, user);
                    return { ...user };
                }
            } catch (_) { /* fall through */ }
        }
    }

    const user = await fetchAuthUserFromDb(userId);
    if (!user) return null;

    const storeKey = cacheKey(userId, user.token_version);
    setMem(storeKey, user);

    if (isRedisEnabled()) {
        const redis = getRedisClient();
        if (redis) {
            try {
                await redis.set(`${PREFIX}${storeKey}`, JSON.stringify(user), 'EX', TTL_SEC);
            } catch (_) { /* ignore */ }
        }
    }

    return { ...user };
}

function clearAuthUserCacheLocal(userId) {
    if (!userId) return;
    const prefix = `${userId}:`;
    for (const k of mem.keys()) {
        if (k.startsWith(prefix)) mem.delete(k);
    }
}

function clearAuthUserCache(userId) {
    if (!userId) return;
    clearAuthUserCacheLocal(userId);
    if (isRedisEnabled()) {
        const redis = getRedisClient();
        if (redis) {
            const pattern = `${PREFIX}${userId}:*`;
            (async () => {
                try {
                    let cursor = '0';
                    const toDelete = [];
                    do {
                        const [next, keys] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
                        cursor = next;
                        if (keys && keys.length) toDelete.push(...keys);
                    } while (cursor !== '0');
                    if (toDelete.length) await redis.del(...toDelete);
                } catch (_) { /* ignore */ }
            })();
        }
    }
}

module.exports = {
    getAuthUser,
    clearAuthUserCache,
    clearAuthUserCacheLocal,
    fetchAuthUserFromDb,
};
