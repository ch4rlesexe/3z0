/**
 * Cross-process local-cache invalidation via Redis pub/sub.
 * Auth/permission Maps are per-process; Redis key deletes alone leave other
 * replicas stale until TTL. Publish after local clear so peers drop their Maps.
 */
const { getRedisClient, isRedisEnabled } = require('../config/redis');

const CHANNEL = 'cache:invalidate:v1';

/** @type {import('ioredis') | null} */
let subscriber = null;
let started = false;
/** @type {Set<(msg: { type: string, userId?: number }) => void>} */
const listeners = new Set();

function parseMessage(raw) {
    try {
        const msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (!msg || typeof msg.type !== 'string') return null;
        return msg;
    } catch (_) {
        return null;
    }
}

/**
 * @param {(msg: { type: string, userId?: number }) => void} handler
 */
function onInvalidate(handler) {
    if (typeof handler === 'function') listeners.add(handler);
    return () => listeners.delete(handler);
}

/**
 * Broadcast to other processes. Caller must clear local caches first.
 * @param {{ type: string, userId?: number }} msg
 */
async function publishInvalidate(msg) {
    if (!msg || !msg.type) return;
    if (!isRedisEnabled()) return;
    const redis = getRedisClient();
    if (!redis || redis.status !== 'ready') return;
    try {
        await redis.publish(CHANNEL, JSON.stringify(msg));
    } catch (_) { /* degrade to local-only */ }
}

function startCacheInvalidateBus() {
    if (started || process.env.NODE_ENV === 'test') return;
    if (!isRedisEnabled()) return;
    started = true;

    try {
        const Redis = require('ioredis');
        subscriber = new Redis(process.env.REDIS_URL, {
            maxRetriesPerRequest: null,
            // Keep the offline queue on: subscribe() runs before the socket is ready,
            // and with the queue disabled it failed immediately, so peers never saw invalidations.
            enableOfflineQueue: true,
            connectTimeout: 5000,
            lazyConnect: false,
            retryStrategy(times) {
                if (times > 8) return null;
                return Math.min(times * 200, 3000);
            },
        });
        subscriber.on('error', (err) => {
            const now = Date.now();
            if (!subscriber.__lastErrLog || now - subscriber.__lastErrLog > 60_000) {
                console.warn('Cache invalidate bus error:', err.message);
                subscriber.__lastErrLog = now;
            }
        });
        subscriber.subscribe(CHANNEL, (err) => {
            if (err) console.warn('Cache invalidate subscribe failed:', err.message);
        });
        subscriber.on('message', (channel, raw) => {
            if (channel !== CHANNEL) return;
            const msg = parseMessage(raw);
            if (!msg) return;
            // Peers only — publisher already ran notifyLocal.
            for (const handler of listeners) {
                try {
                    handler(msg);
                } catch (_) { /* ignore */ }
            }
        });
    } catch (err) {
        console.warn('Cache invalidate bus init failed:', err.message || err);
        subscriber = null;
        started = false;
    }
}

async function stopCacheInvalidateBus() {
    started = false;
    const sub = subscriber;
    subscriber = null;
    if (!sub) return;
    try {
        await sub.quit();
    } catch (_) {
        try { sub.disconnect(false); } catch (_) { /* ignore */ }
    }
}

module.exports = {
    CHANNEL,
    onInvalidate,
    publishInvalidate,
    startCacheInvalidateBus,
    stopCacheInvalidateBus,
};
