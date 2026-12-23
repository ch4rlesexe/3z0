/**
 * Public analytics ingest paths — excluded from generic API write caps and
 * rate-limited with silent 204 responses so browsers do not log 429 errors.
 */

const PUBLIC_ANALYTICS_INGEST_PATHS = new Set([
    '/api/analytics/track',
    '/api/analytics/event',
    '/api/analytics/search',
]);

function skipPublicAnalyticsIngest(req) {
    const path = (req.originalUrl || req.url || '').split('?')[0];
    return PUBLIC_ANALYTICS_INGEST_PATHS.has(path);
}

/** Drop excess ingest quietly (no JSON 429 for anonymous clients). */
function silentAnalyticsIngestHandler(_req, res) {
    res.status(204).end();
}

module.exports = {
    PUBLIC_ANALYTICS_INGEST_PATHS,
    skipPublicAnalyticsIngest,
    silentAnalyticsIngestHandler,
};
