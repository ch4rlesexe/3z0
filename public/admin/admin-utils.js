// Shared pure helpers for admin UI (escape, URLs, API error text).
// Load before admin-dashboard.js, admin-posts.js, or legacy public/admin/admin.js.

function formatAdminApiSaveError(data, fallback) {
    if (!data || typeof data !== 'object') return fallback;
    if (typeof data.message === 'string' && data.message.trim()) return data.message.trim();
    if (Array.isArray(data.errors) && data.errors.length) {
        const parts = data.errors
            .map((e) => (e && (e.msg || e.message)) || '')
            .map((s) => String(s).trim())
            .filter(Boolean);
        if (parts.length) return [...new Set(parts)].join(' ');
    }
    if (typeof data.error === 'string' && data.error.trim()) return data.error.trim();
    return fallback;
}

// Every string from the database must be encoded before innerHTML templates.
function _adminEscapeHtml(value) {
    if (value === null || value === undefined) return '';
    const div = document.createElement('div');
    div.textContent = String(value);
    return div.innerHTML;
}

function _adminEscapeAttr(value) {
    return _adminEscapeHtml(value).replace(/`/g, '&#96;');
}

/** Safe CSS class token from DB strings (e.g. post status). */
function _adminCssToken(value) {
    const slug = String(value || '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
    return slug || 'unknown';
}

function _adminSafeUrl(url, fallback = '') {
    const raw = String(url == null ? '' : url).trim();
    if (!raw) return fallback;
    if (raw.startsWith('/') && !raw.startsWith('//')) return raw;
    if (/^https?:\/\//i.test(raw)) return raw;
    return fallback;
}

if (typeof window !== 'undefined') {
    window._adminEscapeHtml = _adminEscapeHtml;
    window._adminEscapeAttr = _adminEscapeAttr;
    window._adminCssToken = _adminCssToken;
    window._adminSafeUrl = _adminSafeUrl;
    window.formatAdminPostSaveError = function (data, fallback = 'Error saving post') {
        return formatAdminApiSaveError(data, fallback);
    };
    window.formatPostSaveError = function (data, fallback = 'Failed to save post') {
        return formatAdminApiSaveError(data, fallback);
    };
    // Aliases used by admin-posts.js
    window._postEscHtml = _adminEscapeHtml;
    window._postEscAttr = _adminEscapeAttr;
    window._postCssToken = _adminCssToken;
    window._postSafeUrl = _adminSafeUrl;
}