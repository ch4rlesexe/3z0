/**
 * Grammar and spelling checks via LanguageTool (public API or self-hosted).
 */

const { assertSafeOutboundUrl } = require('./safe-fetch-url');

const DEFAULT_API_URL = 'https://api.languagetool.org/v2/check';
const DEFAULT_MAX_CHARS = 20000;
const REQUEST_TIMEOUT_MS = 15000;

const DEFAULT_ALLOW_HOSTS = [
    'api.languagetool.org',
    'api.languagetoolplus.com',
];

function resolveAllowedHosts() {
    const extra = String(process.env.LANGUAGETOOL_ALLOW_HOSTS || '')
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
    return [...new Set([...DEFAULT_ALLOW_HOSTS, ...extra])];
}

function normalizeLanguage(language) {
    const raw = String(language || 'en-US').trim();
    if (!raw) return 'en-US';
    if (/^[a-z]{2}(-[A-Za-z]{2})?$/.test(raw)) return raw;
    return 'en-US';
}

function prepareTextForCheck(text, maxChars = DEFAULT_MAX_CHARS) {
    const normalized = String(text || '').replace(/\r\n/g, '\n');
    if (!normalized.trim()) {
        return { text: '', truncated: false, originalLength: 0 };
    }
    if (normalized.length <= maxChars) {
        return { text: normalized, truncated: false, originalLength: normalized.length };
    }
    return {
        text: normalized.slice(0, maxChars),
        truncated: true,
        originalLength: normalized.length,
    };
}

function mapMatch(match) {
    return {
        offset: match.offset,
        length: match.length,
        message: match.message || '',
        shortMessage: match.shortMessage || '',
        replacements: Array.isArray(match.replacements)
            ? match.replacements.slice(0, 5).map((r) => ({ value: r.value }))
            : [],
        context: match.context
            ? {
                text: match.context.text || '',
                offset: match.context.offset || 0,
                length: match.context.length || 0,
            }
            : null,
        ruleId: match.rule && match.rule.id ? match.rule.id : null,
        category: match.rule && match.rule.category && match.rule.category.name
            ? match.rule.category.name
            : null,
    };
}

async function checkGrammar(text, options = {}) {
    const language = normalizeLanguage(options.language);
    const maxChars = Number(options.maxChars) > 0 ? Number(options.maxChars) : DEFAULT_MAX_CHARS;
    const prepared = prepareTextForCheck(text, maxChars);

    if (!prepared.text.trim()) {
        return {
            matches: [],
            truncated: false,
            checkedLength: 0,
            language,
        };
    }

    const params = new URLSearchParams();
    params.set('text', prepared.text);
    params.set('language', language);
    params.set('enabledOnly', 'false');

    const apiKey = process.env.LANGUAGETOOL_API_KEY;
    const apiUsername = process.env.LANGUAGETOOL_USERNAME;
    if (apiKey && apiUsername) {
        params.set('username', apiUsername);
        params.set('apiKey', apiKey);
    }

    const apiUrl = process.env.LANGUAGETOOL_API_URL || DEFAULT_API_URL;
    const safety = await assertSafeOutboundUrl(apiUrl, { allowHosts: resolveAllowedHosts() });
    if (!safety.ok) {
        const err = new Error(`Grammar service URL rejected: ${safety.reason}`);
        err.status = 503;
        throw err;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
        const response = await fetch(safety.url.toString(), {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: params.toString(),
            signal: controller.signal,
            redirect: 'error',
        });

        const payload = await response.json().catch(() => ({}));
        if (!response.ok) {
            const message = payload.message || payload.error || `Grammar service error (${response.status})`;
            const err = new Error(message);
            err.status = response.status;
            throw err;
        }

        const matches = Array.isArray(payload.matches)
            ? payload.matches.map(mapMatch)
            : [];

        return {
            matches,
            truncated: prepared.truncated,
            checkedLength: prepared.text.length,
            originalLength: prepared.originalLength,
            language,
        };
    } finally {
        clearTimeout(timeout);
    }
}

module.exports = {
    checkGrammar,
    prepareTextForCheck,
    normalizeLanguage,
    DEFAULT_MAX_CHARS,
    DEFAULT_API_URL,
    resolveAllowedHosts,
};
