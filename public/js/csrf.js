/**
 * Fetch and attach session CSRF tokens on mutating same-origin requests.
 */
(function (global) {
    let cachedToken = null;
    let inflight = null;

    function readMetaToken() {
        try {
            const meta = document.querySelector('meta[name="csrf-token"]');
            const v = meta && meta.getAttribute('content');
            return v ? String(v).trim() : '';
        } catch (_) {
            return '';
        }
    }

    async function fetchCsrfToken(force) {
        if (!force) {
            const meta = readMetaToken();
            if (meta) {
                cachedToken = meta;
                return meta;
            }
            if (cachedToken) return cachedToken;
        }
        if (inflight) return inflight;
        inflight = fetch('/api/csrf', { credentials: 'same-origin', headers: { Accept: 'application/json' } })
            .then(async (res) => {
                if (!res.ok) return '';
                const data = await res.json().catch(() => ({}));
                cachedToken = data && data.csrfToken ? String(data.csrfToken) : '';
                return cachedToken;
            })
            .catch(() => '')
            .finally(() => { inflight = null; });
        return inflight;
    }

    function withCsrfHeaders(headers) {
        const out = Object.assign({ 'X-Requested-With': 'XMLHttpRequest' }, headers || {});
        const token = cachedToken || readMetaToken();
        if (token) out['X-CSRF-Token'] = token;
        return out;
    }

    async function ensureCsrfHeaders(headers) {
        await fetchCsrfToken(false);
        return withCsrfHeaders(headers);
    }

    global.Csrf = {
        getToken: fetchCsrfToken,
        headers: withCsrfHeaders,
        ensureHeaders: ensureCsrfHeaders,
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => { fetchCsrfToken(false); });
    } else {
        fetchCsrfToken(false);
    }
})(typeof window !== 'undefined' ? window : globalThis);
