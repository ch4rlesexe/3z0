/**
 * Shared rate-limit presets for routers and server edge middleware.
 *
 * Layering when rate limits are enabled: global /api/ limiter → prefix/method edge
 * limiters (server.js) → router.use read/write caps → handler-specific limiters.
 */

const { createLimiter } = require('./rate-limit');
const { silentAnalyticsIngestHandler } = require('./analytics-ingest');

const IS_PRODUCTION = process.env.NODE_ENV === 'production';

function ipKey(req) {
    return `ip:${req.ip}`;
}

function userOrIpKey(req) {
    if (req.user && req.user.id) return `user:${req.user.id}`;
    return ipKey(req);
}

const DEFAULT_MSG = { message: 'Too many requests. Please slow down.' };

function resolveMax(devMax, productionMax) {
    return IS_PRODUCTION ? productionMax : devMax;
}

function createIpLimiter(prefix, productionMax, devMax, windowMs = 60 * 1000, extra = {}) {
    return createLimiter({
        prefix,
        windowMs,
        max: resolveMax(devMax, productionMax),
        keyGenerator: ipKey,
        message: DEFAULT_MSG,
        skipSuccessfulRequests: false,
        skipFailedRequests: false,
        ...extra,
    });
}

/** Analytics ingest: silently drop when capped (204, no console 429). */
function createAnalyticsIngestIpLimiter(prefix, productionMax, devMax, windowMs = 60 * 1000) {
    return createIpLimiter(prefix, productionMax, devMax, windowMs, {
        handler: silentAnalyticsIngestHandler,
    });
}

function createUserOrIpLimiter(prefix, productionMax, devMax, windowMs = 60 * 1000) {
    return createLimiter({
        prefix,
        windowMs,
        max: resolveMax(devMax, productionMax),
        keyGenerator: userOrIpKey,
        message: DEFAULT_MSG,
        skipSuccessfulRequests: false,
        skipFailedRequests: false,
    });
}

/**
 * GET/HEAD/OPTIONS → readLimiter; everything else → writeLimiter.
 * Apply once per Express router so every mount path is capped.
 */
function methodRateLimit(readLimiter, writeLimiter) {
    return (req, res, next) => {
        const lim = ['GET', 'HEAD', 'OPTIONS'].includes(req.method)
            ? readLimiter
            : writeLimiter;
        return lim(req, res, next);
    };
}

function attachStandardRouterLimits(router, prefix, readProd, readDev, writeProd, writeDev) {
    router.use(methodRateLimit(
        createIpLimiter(`${prefix}-read`, readProd, readDev),
        createUserOrIpLimiter(`${prefix}-write`, writeProd, writeDev)
    ));
    return router;
}

module.exports = {
    IS_PRODUCTION,
    resolveMax,
    ipKey,
    userOrIpKey,
    createIpLimiter,
    createAnalyticsIngestIpLimiter,
    createUserOrIpLimiter,
    methodRateLimit,
    attachStandardRouterLimits,
};
