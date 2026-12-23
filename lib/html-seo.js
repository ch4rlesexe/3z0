/**
 * Shared HTML SEO transforms for statically authored public/*.html shells.
 *
 * Canonical / Open Graph markup in repo files often literals `https://3z0.org...`
 * plus stock Unsplash social images. Sent pages are rewritten per request using
 * `BASE_URL`-derived origin so clones and staging get correct discovery hints.
 */

function stripTrailingSlashes(origin) {
    return String(origin || '').trim().replace(/\/+$/, '');
}

/**
 * Absolute URL used as the default OG / Twitter image when markup points at placeholder stock photos.
 * `SEO_DEFAULT_OG_IMAGE`: full HTTPS URL or site-relative path (e.g. /assets/share.png).
 */
function resolveDefaultOpenGraphUrl(origin) {
    const raw = String(process.env.SEO_DEFAULT_OG_IMAGE || '').trim();
    const o = stripTrailingSlashes(origin);
    if (!o) return '';
    if (raw.startsWith('http://') || raw.startsWith('https://')) return raw;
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

/**
 * Rewrite marketing-domain literals and OG image placeholders inside <head>.
 */
function applyPublicHtmlSeo(html, requestOrigin) {
    if (!html || typeof html !== 'string') return html;
    const origin = stripTrailingSlashes(requestOrigin);
    if (!origin) return html;

    const defOg = resolveDefaultOpenGraphUrl(origin);

    return html.replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, (headFragment) => {
        let out = headFragment.replace(/https:\/\/www\.3z0\.org/gi, origin);
        out = out.replace(/https:\/\/3z0\.org/gi, origin);
        if (defOg) {
            out = out.replace(/https:\/\/images\.unsplash\.com\/[^\s"'>)]+/gi, defOg);
        }
        return out;
    });
}

module.exports = {
    applyPublicHtmlSeo,
    resolveDefaultOpenGraphUrl,
    seoPlainSnippet,
    stripTrailingSlashes,
};
