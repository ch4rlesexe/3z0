/** Old addresses ending in .html (/blog.html) still lead to their page (/blog). */

/** @type {Record<string, string>} */
const PUBLIC_HTML_TO_CLEAN = {
    '/index.html': '/',
    '/login.html': '/login',
    '/signup.html': '/signup',
    '/account.html': '/account',
    '/contributor.html': '/contributor',
    '/notifications.html': '/notifications',
    '/blog.html': '/blog',
    '/blog-post.html': '/blog',
    '/search.html': '/search',
    '/about.html': '/about',
    '/contact.html': '/contact',
    '/forgot-password.html': '/forgot-password',
    '/reset-password.html': '/reset-password',
    '/verify-email.html': '/verify-email',
    '/reactivate.html': '/reactivate',
    '/terms.html': '/terms',
    '/privacy.html': '/privacy',
    '/security.html': '/security',
    '/guidelines.html': '/guidelines',
    '/cookies.html': '/cookies',
    '/dmca.html': '/dmca',
    '/setup.html': '/setup',
    '/user.html': '/',
};

/**
 * @param {string} pathname e.g. /account.html
 * @returns {string|null} clean path or null if no redirect
 */
function cleanPathForPublicHtml(pathname) {
    const lower = String(pathname || '').toLowerCase();
    return Object.hasOwn(PUBLIC_HTML_TO_CLEAN, lower) ? PUBLIC_HTML_TO_CLEAN[lower] : null;
}

/**
 * Express middleware: 301 redirect legacy *.html public pages to clean URLs.
 */
function publicHtmlRedirectMiddleware(req, res, next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const clean = cleanPathForPublicHtml(req.path);
    if (!clean) return next();
    const qIndex = req.originalUrl.indexOf('?');
    const qs = qIndex >= 0 ? req.originalUrl.slice(qIndex) : '';
    return res.redirect(301, clean + qs);
}

module.exports = { cleanPathForPublicHtml, publicHtmlRedirectMiddleware };
