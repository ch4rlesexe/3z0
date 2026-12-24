/**
 * Redis + in-process cache for hot public post reads (lists, detail, filters, SSR).
 * Uses version counters so invalidation is O(1) without SCAN/KEYS.
 */
const crypto = require('crypto');
const { getRedisClient, isRedisEnabled } = require('../config/redis');

const PREFIX = 'posts:pub:v1:';
const LIST_VER_KEY = `${PREFIX}listver`;
const postVerKey = (postId) => `${PREFIX}postver:${Number(postId)}`;

const TTL_LIST = Number(process.env.POST_LIST_CACHE_TTL_SEC)
    || (process.env.NODE_ENV === 'production' ? 90 : 45);
const TTL_DETAIL = Number(process.env.POST_PUBLIC_CACHE_TTL_SEC)
    || (process.env.NODE_ENV === 'production' ? 120 : 60);
const TTL_FILTERS = Number(process.env.POST_FILTERS_CACHE_TTL_SEC || 180);

const MEM_MAX = 2000;
/** @type {Map<string, { value: unknown, expires: number }>} */
const mem = new Map();

function memGet(key) {
    const hit = mem.get(key);
    if (!hit) return undefined;
    if (hit.expires <= Date.now()) {
        mem.delete(key);
        return undefined;
    }
    return hit.value;
}

function memSet(key, value, ttlSec) {
    if (mem.size >= MEM_MAX) {
        const first = mem.keys().next().value;
        if (first) mem.delete(first);
    }
    mem.set(key, {
        value,
        expires: Date.now() + Math.max(1, ttlSec) * 1000,
    });
}

async function redisGet(key) {
    if (!isRedisEnabled()) return null;
    const redis = getRedisClient();
    if (!redis) return null;
    try {
        const raw = await redis.get(key);
        return raw ? JSON.parse(raw) : null;
    } catch (_) {
        return null;
    }
}

async function redisSet(key, value, ttlSec) {
    if (!isRedisEnabled()) return;
    const redis = getRedisClient();
    if (!redis) return;
    try {
        await redis.set(key, JSON.stringify(value), 'EX', Math.max(1, ttlSec));
    } catch (_) { /* ignore */ }
}

async function cacheGet(key) {
    const memHit = memGet(key);
    if (memHit !== undefined) return memHit;
    const redisHit = await redisGet(key);
    if (redisHit !== null) {
        memSet(key, redisHit, TTL_DETAIL);
        return redisHit;
    }
    return null;
}

async function cacheSet(key, value, ttlSec) {
    memSet(key, value, ttlSec);
    await redisSet(key, value, ttlSec);
}

/**
 * Versions bumped by this process. Unlike cached values these never expire: a
 * version that fell back to 0 would match entries cached before the bump, and
 * an unpublished post would come back until those entries timed out.
 * @type {Map<string, number>}
 */
const localVersions = new Map();

/** Short memo so replicas re-read Redis often enough to stay aligned. */
const VERSION_MEM_TTL_SEC = Math.min(5, Math.max(1, Math.floor(TTL_LIST / 18) || 2));

async function readVersion(key) {
    const memHit = memGet(key);
    if (memHit !== undefined) return Number(memHit) || 0;
    if (isRedisEnabled()) {
        const redis = getRedisClient();
        if (redis) {
            try {
                const local = localVersions.get(key) || 0;
                let n = Number(await redis.get(key)) || 0;
                if (n < local) {
                    // Bumped locally while Redis was unreachable (or Redis was flushed):
                    // publish our version so no replica serves the older entries.
                    await redis.set(key, String(local));
                    n = local;
                }
                memSet(key, n, VERSION_MEM_TTL_SEC);
                return n;
            } catch (_) { /* fall through */ }
        }
    }
    return localVersions.get(key) || 0;
}

async function incrVersion(key) {
    if (isRedisEnabled()) {
        const redis = getRedisClient();
        if (redis) {
            try {
                const local = localVersions.get(key) || 0;
                let next = Number(await redis.incr(key)) || 0;
                if (next <= local) {
                    next = local + 1;
                    await redis.set(key, String(next));
                }
                localVersions.set(key, next);
                memSet(key, next, VERSION_MEM_TTL_SEC);
                return;
            } catch (_) { /* fall through to local bump */ }
        }
    }
    const next = Math.max(localVersions.get(key) || 0, Number(memGet(key)) || 0) + 1;
    localVersions.set(key, next);
    if (isRedisEnabled()) memSet(key, next, VERSION_MEM_TTL_SEC);
}

async function getListVersion() {
    return readVersion(LIST_VER_KEY);
}

async function bumpListVersion() {
    await incrVersion(LIST_VER_KEY);
}

async function getPostVersion(postId) {
    if (!postId) return 0;
    return readVersion(postVerKey(postId));
}

async function bumpPostVersion(postId) {
    if (!postId) return;
    await incrVersion(postVerKey(postId));
}

function hashQuery(obj) {
    const normalized = JSON.stringify(obj, Object.keys(obj || {}).sort());
    return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 20);
}

function listCacheKey(suffix, listVer) {
    return `${PREFIX}list:${listVer}:${suffix}`;
}

function detailCacheKey(postId, postVer) {
    return `${PREFIX}detail:${Number(postId)}:${postVer}`;
}

function reactionsCacheKey(postId, postVer) {
    return `${PREFIX}reactions:${Number(postId)}:${postVer}`;
}

function commentsCacheKey(postId, postVer, sort, limit, offset) {
    return `${PREFIX}comments:${Number(postId)}:${postVer}:${sort}:${limit}:${offset}`;
}

function ssrCacheKey(slug, listVer) {
    return `${PREFIX}ssr:${listVer}:${String(slug || '').trim()}`;
}

/** @type {Map<string, Promise<{ value: unknown, hit: boolean }>>} */
const inflight = new Map();

/**
 * @template T
 * @param {string} key
 * @param {number} ttlSec
 * @param {() => Promise<T|null>} loader
 * @returns {Promise<{ value: T|null, hit: boolean }>}
 */
async function getOrLoad(key, ttlSec, loader) {
    const hit = await cacheGet(key);
    if (hit !== null) return { value: hit, hit: true };

    const existing = inflight.get(key);
    if (existing) return existing;

    const promise = (async () => {
        try {
            const value = await loader();
            if (value !== null && value !== undefined) {
                await cacheSet(key, value, ttlSec);
            }
            return { value: value ?? null, hit: false };
        } finally {
            inflight.delete(key);
        }
    })();

    inflight.set(key, promise);
    return promise;
}

async function invalidatePostPublic(postId, { slug, bumpList = true } = {}) {
    try {
        if (postId) await bumpPostVersion(postId);
        if (bumpList) await bumpListVersion();
        if (slug && isRedisEnabled()) {
            const redis = getRedisClient();
            if (redis) {
                // Delete both current and previous list-version SSR keys best-effort.
                const listVer = await getListVersion();
                await redis.del(ssrCacheKey(slug, listVer));
                if (listVer > 0) await redis.del(ssrCacheKey(slug, listVer - 1));
            }
        }
    } catch (err) {
        console.warn('invalidatePostPublic failed:', err && err.message ? err.message : err);
    }
}

function setPublicCacheHeaders(res, hit) {
    if (!res || res.headersSent) return;
    res.set('Cache-Control', hit ? 'private, max-age=30, stale-while-revalidate=120' : 'private, max-age=15');
    res.set('X-Cache', hit ? 'HIT' : 'MISS');
}

module.exports = {
    PREFIX,
    TTL_LIST,
    TTL_DETAIL,
    TTL_FILTERS,
    getListVersion,
    bumpListVersion,
    getPostVersion,
    bumpPostVersion,
    hashQuery,
    listCacheKey,
    detailCacheKey,
    reactionsCacheKey,
    commentsCacheKey,
    ssrCacheKey,
    getOrLoad,
    cacheGet,
    cacheSet,
    invalidatePostPublic,
    setPublicCacheHeaders,
};
