/**
 * Shared rate-limiter factory.
 *
 * Enabled by default. Set RATE_LIMIT_ENABLED=false in .env to disable HTTP
 * and email send caps (see config/email.js).
 *
 * When enabled, wraps express-rate-limit with optional Redis-backed storage
 * (rate-limit-redis) when REDIS_URL is configured. Falls back to in-memory
 * counts immediately if Redis is not ready (never blocks requests waiting
 * on Redis reconnect).
 */

const rateLimit = require('express-rate-limit');
const { MemoryStore } = require('express-rate-limit');
const { getRedisClient, whenRedisReady } = require('../config/redis');
const { logSecurityEvent } = require('./security-log');

const TRUST_PROXY_FOR_LIMITER = process.env.TRUST_PROXY === 'true';

/** @returns {boolean} */
function isRateLimitEnabled() {
    const raw = process.env.RATE_LIMIT_ENABLED;
    if (raw === undefined || raw === null || String(raw).trim() === '') {
        return true;
    }
    const v = String(raw).trim().toLowerCase();
    if (v === 'false' || v === '0' || v === 'no' || v === 'off') {
        return false;
    }
    return true;
}

/** No-op middleware used when RATE_LIMIT_ENABLED=false. */
function disabledLimiter(_req, _res, next) {
    next();
}

let _redisStoreCtor = null;
let _redisSendCommand = null;
/** True after Redis has been ready at least once — avoids blocking requests during reconnect. */
let _redisWasReady = false;

/** Collect Redis script-load failures and log a single summary instead of one line per limiter. */
const _scriptLoadFailures = [];
let _scriptLoadSummaryScheduled = false;
function _scheduleScriptLoadSummary() {
    if (_scriptLoadSummaryScheduled) return;
    _scriptLoadSummaryScheduled = true;
    setTimeout(() => {
        if (_scriptLoadFailures.length) {
            console.warn(
                `Rate-limit Redis script load failed for ${_scriptLoadFailures.length} limiter(s) — using memory fallback. Affected: ${_scriptLoadFailures.join(', ')}`
            );
            _scriptLoadFailures.length = 0;
        }
        _scriptLoadSummaryScheduled = false;
    }, 50);
}

/**
 * Fail fast when Redis drops after first connect; on initial startup wait for
 * ready so Lua scripts can load (limiters are created during route import).
 */
function _getRedisSendCommand() {
    if (_redisSendCommand) return _redisSendCommand;
    _redisSendCommand = async (command, ...args) => {
        let r = getRedisClient();
        if (!r || r.status === 'end') {
            throw new Error('Redis unavailable');
        }
        if (r.status !== 'ready') {
            const connecting = r.status === 'connect' || r.status === 'connecting' || r.status === 'wait';
            if (!_redisWasReady && connecting) {
                try {
                    await whenRedisReady();
                    r = getRedisClient();
                } catch (_) {
                    throw new Error('Redis unavailable');
                }
            } else {
                throw new Error('Redis unavailable');
            }
        }
        if (!r || r.status !== 'ready') {
            throw new Error('Redis unavailable');
        }
        _redisWasReady = true;
        return r.call(command, ...args);
    };
    return _redisSendCommand;
}

function _loadRedisStore() {
    if (_redisStoreCtor !== null) return _redisStoreCtor;
    try {
        const mod = require('rate-limit-redis');
        _redisStoreCtor = mod.default || mod.RedisStore || mod;
    } catch (e) {
        _redisStoreCtor = false;
    }
    return _redisStoreCtor;
}

/**
 * Use Redis when healthy; otherwise delegate to a per-limiter memory store.
 * @param {object} redisStore
 * @param {MemoryStore} memoryStore
 */
function _wrapStoreWithMemoryFallback(redisStore, memoryStore) {
    const callRedis = async (method, key, ...rest) => {
        const r = getRedisClient();
        if (!r || r.status !== 'ready') {
            throw new Error('Redis not ready');
        }
        return redisStore[method](key, ...rest);
    };

    return {
        init(options) {
            memoryStore.init(options);
            return redisStore.init?.(options);
        },
        async increment(key) {
            try {
                return await callRedis('increment', key);
            } catch (_) {
                return memoryStore.increment(key);
            }
        },
        async decrement(key) {
            try {
                return await callRedis('decrement', key);
            } catch (_) {
                return memoryStore.decrement(key);
            }
        },
        async resetKey(key) {
            try {
                return await callRedis('resetKey', key);
            } catch (_) {
                return memoryStore.resetKey(key);
            }
        },
    };
}

/**
 * @param {object} opts - express-rate-limit options, plus:
 *   - prefix: string (namespace in Redis when enabled)
 */
function createLimiter(opts = {}) {
    if (!isRateLimitEnabled()) {
        return disabledLimiter;
    }

    const { prefix, validate: callerValidate, ...rest } = opts;
    const userHandler = rest.handler;
    delete rest.handler;
    const Store = getRedisClient() ? _loadRedisStore() : null;

    const finalOpts = {
        standardHeaders: true,
        legacyHeaders: false,
        ...rest,
        validate: { trustProxy: TRUST_PROXY_FOR_LIMITER, singleCount: false, ...(callerValidate || {}) },
        handler: async (request, response, next, optionsUsed) => {
            try {
                logSecurityEvent('http.rate_limited', request, { limiter: prefix || 'default' });
            } catch (_) { /* never break rate limiting */ }
            if (typeof userHandler === 'function') {
                await userHandler(request, response, next, optionsUsed);
                return;
            }
            const code = (optionsUsed && optionsUsed.statusCode) || 429;
            response.status(code);
            const msg = typeof finalOpts.message === 'function'
                ? await finalOpts.message(request, response)
                : finalOpts.message;
            if (!response.writableEnded) response.send(msg ?? 'Too many requests');
        }
    };

    if (Store) {
        try {
            const memoryStore = new MemoryStore();
            const redisStore = new Store({
                sendCommand: _getRedisSendCommand(),
                prefix: `rl:${prefix || 'default'}:`
            });
            Promise.all([redisStore.incrementScriptSha, redisStore.getScriptSha]).catch(() => {
                _scriptLoadFailures.push(prefix || 'default');
                _scheduleScriptLoadSummary();
            });
            finalOpts.store = _wrapStoreWithMemoryFallback(redisStore, memoryStore);
        } catch (err) {
            console.warn('Rate-limit Redis store init failed — using memory:', err.message);
        }
    }

    return rateLimit(finalOpts);
}

module.exports = { createLimiter, isRateLimitEnabled, disabledLimiter };
