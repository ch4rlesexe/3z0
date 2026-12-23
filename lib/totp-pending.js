/**
 * Pending TOTP secrets during enrollment — prefer Redis (TTL) over DB at rest.
 */
const pool = require('../config/database');
const { getRedisClient, isRedisEnabled } = require('../config/redis');

const PREFIX = '2fa:pending:v1:';
const TTL_SEC = Number(process.env.TOTP_PENDING_TTL_SEC) || 600;

function pendingKey(userId) {
    return `${PREFIX}${userId}`;
}

/**
 * @param {number} userId
 * @param {string} secretBase32
 */
async function setPendingTotpSecret(userId, secretBase32) {
    if (!userId || !secretBase32) return { stored: 'none' };

    if (isRedisEnabled()) {
        const redis = getRedisClient();
        if (redis && redis.status === 'ready') {
            await redis.set(pendingKey(userId), secretBase32, 'EX', TTL_SEC);
            try {
                await pool.execute('UPDATE users SET totp_secret = NULL, totp_enabled = 0 WHERE id = ?', [userId]);
            } catch (_) { /* legacy schema */ }
            return { stored: 'redis' };
        }
    }

    await pool.execute(
        'UPDATE users SET totp_secret = ?, totp_enabled = 0 WHERE id = ?',
        [secretBase32, userId]
    );
    return { stored: 'db' };
}

/**
 * @param {number} userId
 * @returns {Promise<string|null>}
 */
async function getPendingTotpSecret(userId) {
    if (!userId) return null;

    if (isRedisEnabled()) {
        const redis = getRedisClient();
        if (redis && redis.status === 'ready') {
            try {
                const fromRedis = await redis.get(pendingKey(userId));
                if (fromRedis) return fromRedis;
            } catch (_) { /* fall through */ }
        }
    }

    const [rows] = await pool.execute('SELECT totp_secret FROM users WHERE id = ?', [userId]);
    const s = rows[0] && rows[0].totp_secret;
    return s ? String(s) : null;
}

/**
 * Remove pending enrollment material (Redis only).
 * @param {number} userId
 */
async function clearPendingTotpRedis(userId) {
    if (!userId) return;
    if (!isRedisEnabled()) return;
    const redis = getRedisClient();
    if (redis && redis.status === 'ready') {
        try {
            await redis.del(pendingKey(userId));
        } catch (_) { /* ignore */ }
    }
}

module.exports = {
    setPendingTotpSecret,
    getPendingTotpSecret,
    clearPendingTotpRedis,
};
