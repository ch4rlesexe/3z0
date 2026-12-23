/**
 * Redis cache for heavy admin analytics dashboard payloads.
 */
const { getRedisClient, isRedisEnabled } = require('../config/redis');

const PREFIX = 'analytics:dashboard:v1:';
const TTL_SEC = Number(process.env.ANALYTICS_CACHE_TTL_SEC || 120);

async function getCachedDashboard(period) {
    if (!isRedisEnabled()) return null;
    const redis = getRedisClient();
    if (!redis) return null;
    try {
        const raw = await redis.get(`${PREFIX}${period}`);
        return raw ? JSON.parse(raw) : null;
    } catch (_) {
        return null;
    }
}

async function setCachedDashboard(period, payload) {
    if (!isRedisEnabled()) return;
    const redis = getRedisClient();
    if (!redis) return;
    try {
        await redis.set(`${PREFIX}${period}`, JSON.stringify(payload), 'EX', TTL_SEC);
    } catch (err) {
        console.warn('Analytics cache set failed:', err.message);
    }
}

async function invalidateDashboardCache() {
    if (!isRedisEnabled()) return;
    const redis = getRedisClient();
    if (!redis) return;
    try {
        const keys = await redis.keys(`${PREFIX}*`);
        if (keys.length) await redis.del(...keys);
    } catch (_) { /* ignore */ }
}

module.exports = {
    getCachedDashboard,
    setCachedDashboard,
    invalidateDashboardCache,
};
