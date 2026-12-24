/** Small helpers for page heads, feeds and link previews. */

function stripTrailingSlashes(origin) {
    return String(origin || '').trim().replace(/\/+$/, '');
}

/**
 * Absolute URL of the picture link previews show for pages without one.
 * `SEO_DEFAULT_OG_IMAGE`: full HTTPS URL or site-relative path (e.g. /assets/share.png).
 */
function resolveDefaultOpenGraphUrl(origin) {
    const raw = String(process.env.SEO_DEFAULT_OG_IMAGE || '').trim();
    if (raw.startsWith('http://') || raw.startsWith('https://')) return raw;
    const o = stripTrailingSlashes(origin);
    if (!o) return '';
    if (raw.startsWith('/')) return o + raw;
    return `${o}/assets/3z0.png`;
}

/**
 * Plain text excerpt for descriptions (strips HTML, collapses whitespace).
 */
function seoPlainSnippet(source, maxLen = 160) {
    const t = String(source || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!t) return '';
    if (t.length <= maxLen) return t;
    return `${t.slice(0, Math.max(0, maxLen - 1)).trim()}…`;
}

module.exports = {
    resolveDefaultOpenGraphUrl,
    seoPlainSnippet,
    stripTrailingSlashes,
};
