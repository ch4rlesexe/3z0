/**
 * Redis-backed sliding-window counters for outbound email rate limits.
 *
 * When REDIS_URL is set, per-recipient and global caps are enforced with a
 * single atomic Lua script so all app instances share the same counts (and
 * restarts don't reset quotas). Falls back to in-memory logic in config/email.js
 * when Redis is unavailable or the script errors.
 *
 * Keys:
 *   emlr:global   — sorted set, score = unix ms, member = unique id
 *   emlr:r:<hash> — per (category + recipient) window
 */

const crypto = require('crypto');
const { getRedisClient } = require('../config/redis');

// KEYS[1] = recipient key, KEYS[2] = global key
// ARGV: now, winR, maxR, winG, maxG, memR, memG (all numeric except members)
const SLIDING_LUA = `
local rkey = KEYS[1]
local gkey = KEYS[2]
local now = tonumber(ARGV[1])
local winR = tonumber(ARGV[2])
local maxR = tonumber(ARGV[3])
local winG = tonumber(ARGV[4])
local maxG = tonumber(ARGV[5])
local memR = ARGV[6]
local memG = ARGV[7]

redis.call('ZREMRANGEBYSCORE', rkey, '-inf', now - winR)
redis.call('ZREMRANGEBYSCORE', gkey, '-inf', now - winG)
if redis.call('ZCARD', gkey) >= maxG then return 0 end
if redis.call('ZCARD', rkey) >= maxR then return 0 end
redis.call('ZADD', rkey, now, memR)
redis.call('ZADD', gkey, now, memG)
redis.call('PEXPIRE', rkey, winR + 60000)
redis.call('PEXPIRE', gkey, winG + 60000)
return 1
`;

function _recipientKey(category, addr) {
    const h = crypto.createHash('sha256')
        .update(`${category || 'default'}:${addr}`)
        .digest('hex')
        .slice(0, 40);
    return `emlr:r:${h}`;
}

const GLOBAL_ZSET = 'emlr:global';

/**
 * Atomically records one send in both global and per-recipient windows if allowed.
 *
 * @param {object} opts
 * @param {string} opts.category
 * @param {string} opts.addr - lowercased recipient
 * @param {object} opts.recipientLimits - map category -> { windowMs, max }
 * @param {object} opts.globalLimit - { windowMs, max }
 * @returns {Promise<boolean|null>} true/false, or null = Redis not used / error (use memory path)
 */
async function tryConsumeEmailSlots(opts) {
    const redis = getRedisClient();
    if (!redis) return null;

    const { category, addr, recipientLimits, globalLimit } = opts;
    const lim = recipientLimits[category] || recipientLimits.default;
    const now = Date.now();
    const memR = `${now}:${Math.random().toString(36).slice(2, 12)}`;
    const memG = `${now}:${Math.random().toString(36).slice(2, 12)}`;

    try {
        const ok = await redis.eval(
            SLIDING_LUA,
            2,
            _recipientKey(category, addr),
            GLOBAL_ZSET,
            String(now),
            String(lim.windowMs),
            String(lim.max),
            String(globalLimit.windowMs),
            String(globalLimit.max),
            memR,
            memG
        );
        return ok === 1;
    } catch (err) {
        console.warn('Email Redis rate limit error — falling back to memory:', err.message);
        return null;
    }
}

/** Test / maintenance: delete all emlr:* keys. */
async function resetEmailRateLimitRedis() {
    const redis = getRedisClient();
    if (!redis) return;
    try {
        const keys = await redis.keys('emlr:*');
        if (keys && keys.length) await redis.del(...keys);
    } catch (_) { /* ignore */ }
}

module.exports = { tryConsumeEmailSlots, resetEmailRateLimitRedis };
