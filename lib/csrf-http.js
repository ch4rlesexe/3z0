/**
 * Mount CSRF token endpoint + mutating /api gate (after express-session).
 */
const { ensureCsrfToken, csrfOrXrwOk } = require('./csrf');

const CSRF_EXEMPT_PATHS = new Set([
    '/api/security/csp-report',
    '/api/analytics/track',
    '/api/analytics/event',
    '/api/analytics/search',
    '/api/analytics/session/end',
]);

/**
 * @param {import('express').Application} app
 * @param {{ createIpLimiter: Function }} deps
 */
function mountCsrfProtection(app, deps) {
    const createIpLimiter = deps && deps.createIpLimiter;
    if (!app || typeof createIpLimiter !== 'function') {
        throw new Error('mountCsrfProtection requires app and createIpLimiter');
    }

    app.get('/api/csrf', createIpLimiter('edge-csrf', 60, 240), (req, res) => {
        const token = ensureCsrfToken(req);
        res.set('Cache-Control', 'no-store');
        if (!token) {
            return res.status(503).json({ message: 'Session unavailable for CSRF token.' });
        }
        if (typeof req.session.save === 'function') {
            return req.session.save(() => res.json({ csrfToken: token }));
        }
        return res.json({ csrfToken: token });
    });

    app.use('/api/', (req, res, next) => {
        if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
        const apiPath = req.originalUrl.split('?')[0];
        if (CSRF_EXEMPT_PATHS.has(apiPath)) return next();
        ensureCsrfToken(req);
        if (!csrfOrXrwOk(req)) {
            return res.status(403).json({
                message: 'This request could not be verified. Please refresh the page and try again.',
            });
        }
        next();
    });
}

module.exports = {
    CSRF_EXEMPT_PATHS,
    mountCsrfProtection,
};
