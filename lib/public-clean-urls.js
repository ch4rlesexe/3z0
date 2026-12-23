/**
 * Clean public page URLs (no .html suffix). Admin panel and HTML partials
 * under /styling/ keep .html paths.
 */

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

const PUBLIC_CLEAN_PAGES = new Set(Object.values(PUBLIC_HTML_TO_CLEAN));

function isAdminOrPartialHtmlPath(pathname) {
    const p = String(pathname || '').toLowerCase();
    return p.startsWith('/admin/') || p.startsWith('/styling/');
}

/**
 * @param {string} pathname e.g. /account.html
 * @returns {string|null} clean path or null if no redirect
 */
function cleanPathForPublicHtml(pathname) {
    if (!pathname || isAdminOrPartialHtmlPath(pathname)) return null;
    const lower = pathname.toLowerCase();
    if (!lower.endsWith('.html')) return null;
    if (Object.prototype.hasOwnProperty.call(PUBLIC_HTML_TO_CLEAN, lower)) {
        return PUBLIC_HTML_TO_CLEAN[lower];
    }
    return null;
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

/** Rewrite user-facing links and canonicals in served HTML. */
function rewritePublicHtmlLinks(html) {
    if (!html || typeof html !== 'string') return html;
    let out = html;
    for (const [htmlPath, cleanPath] of Object.entries(PUBLIC_HTML_TO_CLEAN)) {
        const esc = htmlPath.replace(/\./g, '\\.');
        out = out.replace(new RegExp(`href="${esc}(\\?[^"#]*)?(#[^"]*)?"`, 'gi'), (_m, qs, hash) => {
            return `href="${cleanPath}${qs || ''}${hash || ''}"`;
        });
        out = out.replace(new RegExp(`href='${esc}(\\?[^'#]*)?(#[^']*)?'`, 'gi'), (_m, qs, hash) => {
            return `href='${cleanPath}${qs || ''}${hash || ''}'`;
        });
        out = out.replace(new RegExp(`https://3z0\\.org${esc}(?=["'\\s>])`, 'gi'), () => {
            return cleanPath === '/' ? 'https://3z0.org/' : `https://3z0.org${cleanPath}`;
        });
        out = out.replace(new RegExp(`https://www\\.3z0\\.org${esc}(?=["'\\s>])`, 'gi'), () => {
            return cleanPath === '/' ? 'https://www.3z0.org/' : `https://www.3z0.org${cleanPath}`;
        });
    }
    return out;
}

module.exports = {
    PUBLIC_HTML_TO_CLEAN,
    PUBLIC_CLEAN_PAGES,
    cleanPathForPublicHtml,
    publicHtmlRedirectMiddleware,
    rewritePublicHtmlLinks,
    isAdminOrPartialHtmlPath,
};
