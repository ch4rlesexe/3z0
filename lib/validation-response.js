/**
 * Format express-validator / API error payloads for HTTP responses and clients.
 */

/**
 * @param {import('express-validator').Result|Array|{msg?:string,message?:string}[]} errors
 * @returns {{ message: string, errors: object[] }}
 */
function formatValidationErrors(errors) {
    const list = typeof errors?.array === 'function'
        ? errors.array()
        : (Array.isArray(errors) ? errors : []);
    const parts = list
        .map((e) => (e && (e.msg || e.message)) || '')
        .map((s) => String(s).trim())
        .filter(Boolean);
    const unique = [...new Set(parts)];
    return {
        message: unique.length ? unique.join(' ') : 'Validation failed.',
        errors: list,
    };
}

/**
 * Send a 400 with both a human-readable message and the raw error list.
 * @param {import('express').Response} res
 * @param {import('express-validator').Result} errors
 */
function sendValidationError(res, errors) {
    return res.status(400).json(formatValidationErrors(errors));
}

/**
 * Best-effort message from a JSON API error body.
 * @param {any} data
 * @param {string} [fallback]
 */
function messageFromApiError(data, fallback = 'Request failed.') {
    if (!data || typeof data !== 'object') return fallback;
    if (typeof data.message === 'string' && data.message.trim()) {
        return data.message.trim();
    }
    if (Array.isArray(data.errors) && data.errors.length) {
        return formatValidationErrors(data.errors).message || fallback;
    }
    if (typeof data.error === 'string' && data.error.trim()) {
        return data.error.trim();
    }
    return fallback;
}

module.exports = {
    formatValidationErrors,
    sendValidationError,
    messageFromApiError,
};
