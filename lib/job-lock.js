/**
 * Distributed job lock (Redis SET NX). Single winner across app replicas.
 * Without Redis, runs the job anyway (single-node dev).
 */
const crypto = require('crypto');
const { getRedisClient, whenRedisReady } = require('../config/redis');

/**
 * @param {string} lockKey
 * @param {number} ttlSec
 * @param {() => Promise<void>} fn
 */
async function withJobLock(lockKey, ttlSec, fn) {
    let redis = null;
    try {
        redis = await whenRedisReady();
    } catch (_) {
        redis = null;
    }

    if (!redis) {
        await fn();
        return;
    }

    const token = crypto.randomBytes(16).toString('hex');
    const key = `joblock:${lockKey}`;
    let acquired = false;
    try {
        const res = await redis.set(key, token, 'EX', ttlSec, 'NX');
        acquired = res === 'OK';
    } catch (err) {
        // Redis errors should not silently drop cron work — run unlocked (degraded).
        console.warn(`Job lock ${lockKey} acquire failed — running without lock:`, err.message);
        await fn();
        return;
    }

    if (!acquired) return;

    try {
        await fn();
    } finally {
        try {
            await redis.eval(
                "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
                1,
                key,
                token
            );
        } catch (_) { /* lock expires via TTL */ }
    }
}

module.exports = { withJobLock };
