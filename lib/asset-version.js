const pkg = require('../package.json');

/** Bump via ASSET_VERSION in .env or package.json version on release. */
const ASSET_VERSION = String(process.env.ASSET_VERSION || pkg.version || '1').trim();

/**
 * Rewrite ?v= query params on local static assets in HTML served through sendHtml().
 * Covers /js/, /css/, root stylesheets (style.css, blog-post.css, contributor.css, …),
 * and /admin/*.js|css so page-level hardcoded versions stay in sync after deploy.
 * @param {string} html
 * @returns {string}
 */
function injectAssetVersion(html) {
    if (!html || !ASSET_VERSION) return html;
    const v = ASSET_VERSION.replace(/[^a-zA-Z0-9._-]/g, '');
    return html
        .replace(/(\/(?:css|js)\/[^"'?>\s]+)\?v=[^"'>\s]*/g, `$1?v=${v}`)
        .replace(/(\/(?:style|blog-post|contributor|home|search|account|user|auth)\.css)\?v=[^"'>\s]*/g, `$1?v=${v}`)
        .replace(/(\/admin\/[^"'?>\s]+\.(?:js|css))\?v=[^"'>\s]*/g, `$1?v=${v}`);
}

module.exports = { ASSET_VERSION, injectAssetVersion };
