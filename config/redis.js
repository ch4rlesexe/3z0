/**
 * Optional Redis Connection
 *
 * Connects to Redis ONLY if REDIS_URL is set. Downstream consumers degrade
 * to in-memory behavior when Redis is unavailable.
 *
 * @module config/redis
 */

let client = null;
let _connectAttempted = false;
let _readyPromise = null;
const IS_TEST = process.env.NODE_ENV === 'test';
const REDIS_READY_TIMEOUT_MS = 10_000;

function _isEnabled() {
    const url = (process.env.REDIS_URL || '').trim();
    return url.length > 0;
}

/**
 * @returns {import('ioredis') | null}
 */
function getRedisClient() {
    if (!_isEnabled()) return null;
    if (client && client.status !== 'end') return client;
    if (client && client.status === 'end') {
        client = null;
        _connectAttempted = false;
        _readyPromise = null;
    }
    if (_connectAttempted) return null;
    _connectAttempted = true;

    try {
        const Redis = require('ioredis');
        client = new Redis(process.env.REDIS_URL, {
            maxRetriesPerRequest: null,
            enableOfflineQueue: false,
            connectTimeout: 5000,
            lazyConnect: false,
            retryStrategy(times) {
                if (times > 8) return null;
                return Math.min(times * 200, 3000);
            },
            reconnectOnError(err) {
                const msg = String(err && err.message || '');
                return /ECONNRESET|READONLY|ETIMEDOUT|ECONNREFUSED/i.test(msg);
            },
        });
        client.on('error', (err) => {
            const now = Date.now();
            if (!client.__lastErrLog || now - client.__lastErrLog > 60_000) {
                console.warn('Redis error:', err.message);
                client.__lastErrLog = now;
            }
        });
        if (!IS_TEST) {
            client.on('connect', () => console.log('Redis connected'));
        }
        return client;
    } catch (err) {
        console.error('Redis init failed — falling back to in-memory:', err.message);
        client = null;
        return null;
    }
}

/**
 * Run a Redis command; returns null on failure (callers should degrade).
 * @param {...unknown} args
 * @returns {Promise<unknown|null>}
 */
/**
 * Resolves when the Redis client is ready for commands, or rejects on error/timeout.
 * @returns {Promise<import('ioredis') | null>}
 */
async function whenRedisReady() {
    const r = getRedisClient();
    if (!r) return null;
    if (r.status === 'ready') return r;
    if (r.status === 'end') return null;

    if (!_readyPromise) {
        _readyPromise = new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                cleanup();
                reject(new Error('Redis connection timeout'));
            }, REDIS_READY_TIMEOUT_MS);

            const onReady = () => {
                cleanup();
                resolve(r);
            };
            const onError = (err) => {
                cleanup();
                reject(err);
            };
            const cleanup = () => {
                clearTimeout(timeout);
                r.off('ready', onReady);
                r.off('error', onError);
            };

            if (r.status === 'ready') {
                cleanup();
                resolve(r);
                return;
            }

            r.once('ready', onReady);
            r.once('error', onError);
        }).catch((err) => {
            _readyPromise = null;
            throw err;
        });
    }

    return _readyPromise;
}

async function safeRedisCall(...args) {
    const r = getRedisClient();
    if (!r || r.status === 'end') return null;
    try {
        return await r.call(...args);
    } catch (err) {
        const now = Date.now();
        if (!safeRedisCall.__lastWarn || now - safeRedisCall.__lastWarn > 60_000) {
            console.warn('Redis command failed:', err.message);
            safeRedisCall.__lastWarn = now;
        }
        return null;
    }
}

async function closeRedis() {
    if (!client) {
        _connectAttempted = false;
        _readyPromise = null;
        return;
    }
    const c = client;
    client = null;
    _connectAttempted = false;
    _readyPromise = null;
    try {
        if (typeof c.quit === 'function') {
            await Promise.race([
                c.quit(),
                new Promise((resolve) => setTimeout(resolve, 1500)),
            ]);
        }
    } catch (_) { /* ignore */ }
    try {
        c.disconnect(false);
    } catch (_) { /* ignore */ }
}

module.exports = {
    getRedisClient,
    whenRedisReady,
    safeRedisCall,
    closeRedis,
    isRedisEnabled: _isEnabled,
};
