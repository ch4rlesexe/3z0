/**
 * The public origin for links in emails, from BASE_URL only: the request's Host
 * header can be forged. Null when unset, or when it is loopback in production.
 */
function getCanonicalBaseUrl() {
    const raw = (process.env.BASE_URL || '').trim();
    if (!raw) return null;
    try {
        const url = new URL(raw);
        if (!['http:', 'https:'].includes(url.protocol)) return null;
        const isLoopback = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname);
        return isLoopback && process.env.NODE_ENV === 'production' ? null : url.origin;
    } catch (_) {
        return null;
    }
}

module.exports = { getCanonicalBaseUrl };
