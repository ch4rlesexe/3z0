/**
 * Buffer analytics writes in Redis; flush in batches to reduce DB load.
 */
const pool = require('../config/database');
const { getRedisClient, isRedisEnabled } = require('../config/redis');

const QUEUE_PAGE_VIEWS = 'analytics:queue:page_views';
const QUEUE_EVENTS = 'analytics:queue:events';
const QUEUE_SEARCH = 'analytics:queue:search_queries';
const FAILED_SUFFIX = ':failed';
const FAILED_MAX = Number(process.env.ANALYTICS_FAILED_MAX) || 500;
const FLUSH_INTERVAL_MS = Number(process.env.ANALYTICS_FLUSH_MS) || 2000;
const FLUSH_BATCH = Number(process.env.ANALYTICS_FLUSH_BATCH) || 40;
const SAMPLE_RATE = Math.min(1, Math.max(0, Number(process.env.ANALYTICS_SAMPLE_RATE) || 1));

let flushTimer = null;
let flushing = false;

function shouldSample() {
    if (SAMPLE_RATE >= 1) return true;
    return Math.random() < SAMPLE_RATE;
}

async function insertPageViewRow(row) {
    await pool.execute(
        `INSERT INTO page_views (
            page_url, session_id, user_id, ip_address, user_agent, referrer,
            country, region, city, device_type, browser, os, view_duration
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        row
    );
}

async function insertEventRow(row) {
    await pool.execute(
        'INSERT INTO user_events (session_id, user_id, event_type, event_data) VALUES (?, ?, ?, ?)',
        row
    );
}

/** @param {unknown[]} row */
function normalizeSearchRow(row) {
    const [sessionId, userId, query, resultsCount, clickedResult] = row || [];
    const clicked = clickedResult === true
        || clickedResult === 1
        || clickedResult === '1'
        || clickedResult === 'true';
    return [
        sessionId,
        userId,
        query,
        Number(resultsCount) || 0,
        clicked ? 1 : 0,
    ];
}

async function insertSearchRow(row) {
    await pool.execute(
        'INSERT INTO search_queries (session_id, user_id, query, results_count, clicked_result) VALUES (?, ?, ?, ?, ?)',
        normalizeSearchRow(row)
    );
}

async function pushFailed(redis, listKey, row) {
    const failedKey = `${listKey}${FAILED_SUFFIX}`;
    await redis.rpush(failedKey, JSON.stringify(row));
    // Cap failed lists so a bad schema cannot unbounded-grow Redis.
    await redis.ltrim(failedKey, -FAILED_MAX, -1);
}

async function flushQueue(listKey, inserter) {
    const redis = getRedisClient();
    if (!redis || redis.status !== 'ready') return 0;
    let flushed = 0;
    for (let i = 0; i < 20; i++) {
        let rawBatch;
        try {
            // ioredis supports LPOP key count (Redis 6.2+)
            rawBatch = await redis.lpop(listKey, FLUSH_BATCH);
        } catch (_) {
            rawBatch = null;
        }
        // Fallback: older Redis / single LPOP
        if (rawBatch == null) {
            const batch = [];
            for (let j = 0; j < FLUSH_BATCH; j++) {
                const raw = await redis.lpop(listKey);
                if (!raw) break;
                batch.push(raw);
            }
            rawBatch = batch;
        }
        if (!Array.isArray(rawBatch)) {
            rawBatch = rawBatch ? [rawBatch] : [];
        }
        if (!rawBatch.length) break;

        const batch = [];
        for (const raw of rawBatch) {
            try {
                batch.push(JSON.parse(raw));
            } catch (_) { /* skip */ }
        }
        if (!batch.length) {
            if (rawBatch.length < FLUSH_BATCH) break;
            continue;
        }
        for (const row of batch) {
            try {
                await inserter(row);
                flushed += 1;
            } catch (err) {
                console.warn('Analytics flush row failed:', err.message || err);
                try {
                    await pushFailed(redis, listKey, row);
                } catch (_) { /* drop if Redis unavailable */ }
            }
        }
        if (rawBatch.length < FLUSH_BATCH) break;
    }
    return flushed;
}

async function flushAnalyticsQueues() {
    if (flushing || !isRedisEnabled()) return;
    const redis = getRedisClient();
    if (!redis || redis.status !== 'ready') return;
    flushing = true;
    try {
        await flushQueue(QUEUE_PAGE_VIEWS, insertPageViewRow);
        await flushQueue(QUEUE_EVENTS, insertEventRow);
        await flushQueue(QUEUE_SEARCH, insertSearchRow);
    } finally {
        flushing = false;
    }
}

function startAnalyticsFlushLoop() {
    if (flushTimer || process.env.NODE_ENV === 'test') return;
    if (!isRedisEnabled()) return;
    flushTimer = setInterval(() => {
        flushAnalyticsQueues().catch((err) => {
            console.warn('Analytics flush error:', err.message || err);
        });
    }, FLUSH_INTERVAL_MS);
    if (flushTimer.unref) flushTimer.unref();
}

/**
 * Queue depths for ops dashboards / terminal commands.
 * @returns {Promise<{ page_views: number, events: number, search_queries: number, failed: object }|null>}
 */
async function getAnalyticsQueueStats() {
    if (!isRedisEnabled()) return null;
    const redis = getRedisClient();
    if (!redis || redis.status !== 'ready') return null;
    try {
        const keys = [QUEUE_PAGE_VIEWS, QUEUE_EVENTS, QUEUE_SEARCH];
        const failedKeys = keys.map((k) => `${k}${FAILED_SUFFIX}`);
        const lens = await Promise.all([...keys, ...failedKeys].map((k) => redis.llen(k)));
        return {
            page_views: Number(lens[0]) || 0,
            events: Number(lens[1]) || 0,
            search_queries: Number(lens[2]) || 0,
            failed: {
                page_views: Number(lens[3]) || 0,
                events: Number(lens[4]) || 0,
                search_queries: Number(lens[5]) || 0,
            },
        };
    } catch (_) {
        return null;
    }
}

async function enqueuePageView(params) {
    if (!shouldSample()) {
        return { queued: false, sampled: true };
    }
    if (!isRedisEnabled()) {
        await insertPageViewRow(params);
        return { queued: false, direct: true };
    }
    const redis = getRedisClient();
    if (!redis || redis.status !== 'ready') {
        await insertPageViewRow(params);
        return { queued: false, direct: true };
    }
    try {
        await redis.rpush(QUEUE_PAGE_VIEWS, JSON.stringify(params));
        return { queued: true };
    } catch (_) {
        await insertPageViewRow(params);
        return { queued: false, direct: true };
    }
}

async function enqueueEvent(params) {
    if (!shouldSample()) {
        return { queued: false, sampled: true };
    }
    if (!isRedisEnabled()) {
        await insertEventRow(params);
        return { queued: false, direct: true };
    }
    const redis = getRedisClient();
    if (!redis || redis.status !== 'ready') {
        await insertEventRow(params);
        return { queued: false, direct: true };
    }
    try {
        await redis.rpush(QUEUE_EVENTS, JSON.stringify(params));
        return { queued: true };
    } catch (_) {
        await insertEventRow(params);
        return { queued: false, direct: true };
    }
}

async function enqueueSearchQuery(params) {
    if (!shouldSample()) {
        return { queued: false, sampled: true };
    }
    if (!isRedisEnabled()) {
        await insertSearchRow(params);
        return { queued: false, direct: true };
    }
    const redis = getRedisClient();
    if (!redis || redis.status !== 'ready') {
        await insertSearchRow(params);
        return { queued: false, direct: true };
    }
    try {
        await redis.rpush(QUEUE_SEARCH, JSON.stringify(params));
        return { queued: true };
    } catch (_) {
        await insertSearchRow(params);
        return { queued: false, direct: true };
    }
}

module.exports = {
    enqueuePageView,
    enqueueEvent,
    enqueueSearchQuery,
    flushAnalyticsQueues,
    startAnalyticsFlushLoop,
    getAnalyticsQueueStats,
};
