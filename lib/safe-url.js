/**
 * Safe URL helpers for SSR meta tags and image src attributes.
 */
const { stripTrailingSlashes } = require('./html-seo');

/**
 * @param {string} raw
 * @returns {string}
 */
function sanitizeHttpUrl(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) {
        try {
            const u = new URL(s);
            if (u.protocol === 'http:' || u.protocol === 'https:') {
                return u.href;
            }
        } catch (_) {
            return '';
        }
    }
    return '';
}

const UPLOAD_FILE_RE = /^[a-zA-Z0-9_./-]+\.(jpe?g|png|gif|webp|avif|svg)$/i;

/**
 * Normalize a stored post/upload image reference to a safe site-relative or absolute URL.
 * Handles `/uploads/...`, bare filenames, and accidental `uploads/...` (no leading slash).
 * @param {string} raw
 * @returns {string} Safe URL or empty string
 */
function normalizeUploadUrl(raw) {
    const fi = String(raw || '').trim();
    if (!fi) return '';

    const absolute = sanitizeHttpUrl(fi);
    if (absolute) return absolute;

    // Block protocol-relative and other schemes
    if (fi.startsWith('//') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/i.test(fi)) {
        return '';
    }

    if (fi.startsWith('/')) {
        return fi;
    }

    const cleaned = fi.replace(/^\/+/, '');
    if (/^uploads\//i.test(cleaned)) {
        return `/${cleaned}`;
    }
    if (UPLOAD_FILE_RE.test(cleaned)) {
        return `/uploads/${cleaned.replace(/^uploads\//i, '')}`;
    }
    return '';
}

/**
 * Build an absolute image URL for OG/img tags (blocks javascript: and data:).
 * @param {string} baseUrl
 * @param {string} featuredImage
 * @param {string|false|null} [fallbackPath] Pass null/false/'' to return '' when missing
 */
function resolveFeaturedImageUrl(baseUrl, featuredImage, fallbackPath = '/assets/3z0.png') {
    const origin = stripTrailingSlashes(baseUrl || '');
    const normalized = normalizeUploadUrl(featuredImage);
    if (normalized) {
        if (/^https?:\/\//i.test(normalized)) return normalized;
        return origin ? `${origin}${normalized}` : normalized;
    }
    if (fallbackPath === null || fallbackPath === false || fallbackPath === '') {
        return '';
    }
    const fb = String(fallbackPath).startsWith('/') ? String(fallbackPath) : `/${fallbackPath}`;
    return origin ? `${origin}${fb}` : fb;
}

module.exports = {
    sanitizeHttpUrl,
    normalizeUploadUrl,
    resolveFeaturedImageUrl,
};
