/**
 * Shared same-origin API helper: credentials + CSRF / X-Requested-With headers.
 * Depends on optional window.Csrf from /js/csrf.js.
 */
(function (global) {
    function mergeHeaders(base, extra) {
        const out = Object.assign({}, base || {});
        if (extra && typeof extra === 'object') {
            Object.keys(extra).forEach((k) => {
                if (extra[k] != null) out[k] = extra[k];
            });
        }
        return out;
    }

    async function buildHeaders(extra, jsonBody) {
        let headers = mergeHeaders({ Accept: 'application/json' }, extra);
        if (jsonBody && !headers['Content-Type'] && !headers['content-type']) {
            headers['Content-Type'] = 'application/json';
        }
        if (global.Csrf && typeof global.Csrf.ensureHeaders === 'function') {
            headers = await global.Csrf.ensureHeaders(headers);
        } else if (!headers['X-Requested-With']) {
            headers['X-Requested-With'] = 'XMLHttpRequest';
        }
        return headers;
    }

    /**
     * @param {string} url
     * @param {RequestInit & { json?: unknown }} [options]
     */
    async function apiFetch(url, options) {
        const opts = Object.assign({}, options || {});
        const jsonBody = Object.prototype.hasOwnProperty.call(opts, 'json');
        const headers = await buildHeaders(opts.headers, jsonBody);
        const init = {
            method: opts.method || (jsonBody ? 'POST' : 'GET'),
            credentials: opts.credentials || 'same-origin',
            headers,
        };
        if (jsonBody) {
            init.body = JSON.stringify(opts.json);
        } else if (opts.body != null) {
            init.body = opts.body;
        }
        if (opts.signal) init.signal = opts.signal;
        return fetch(url, init);
    }

    async function apiJson(url, options) {
        const res = await apiFetch(url, options);
        let data = {};
        try {
            data = await res.json();
        } catch (_) {
            data = {};
        }
        return { res, data, ok: res.ok, status: res.status };
    }

    global.ApiClient = {
        fetch: apiFetch,
        json: apiJson,
        headers: buildHeaders,
    };
})(typeof window !== 'undefined' ? window : globalThis);
