/**
 * Markdown detection + HTML conversion for post content.
 */
const { marked } = require('marked');

marked.setOptions({
    gfm: true,
    breaks: true,
});

/*
 * These patterns run on whole post bodies, so each must be linear. Every
 * repeated class excludes the character that starts the next attempt ('<', '[',
 * '('); otherwise a body such as '<a <a <a …' rescans to the end at every
 * start and blocks the event loop for seconds.
 */
const HTML_TAG = /<\/?[a-z][\w:-]*(?:[\s/][^<>]*)?>/i;
const MD_HEADING = /^\s{0,3}#{1,6}\s+\S/m;
const MD_FENCE = /^\s{0,3}```/m;
const MD_LIST = /^\s{0,3}([-*+]|\d+\.)\s+\S/m;
const MD_QUOTE = /^\s{0,3}>\s+\S/m;
// Link targets may hold one level of balanced parentheses (…/Foo_(bar)).
const MD_LINK = /\[[^[\]]+\]\((?:https?:\/)?\/(?:[^()\s]|\([^()\s]*\))*\)/;
const MD_IMAGE = /!\[[^[\]]*\]\((?:https?:\/)?\/(?:[^()\s]|\([^()\s]*\))*\)/;
const MD_BOLD = /\*\*[^*\n]+\*\*|__[^_\n]+__/;
const MD_ITALIC = /(^|[^*])\*[^*\n]+\*([^*]|$)|(^|[^_])_[^_\n]+_([^_]|$)/;
const MD_INLINE_CODE = /`[^`\n]+`/;
const MD_HR = /^\s{0,3}(-{3,}|\*{3,}|_{3,})\s*$/m;

/**
 * True when the string looks more like Markdown than HTML/plain prose.
 * @param {string} raw
 * @returns {boolean}
 */
function looksLikeMarkdown(raw) {
    const text = String(raw || '').replace(/\r\n/g, '\n').trim();
    if (!text || text.length < 2) return false;
    // Already HTML-ish — leave to HTML sanitizer path.
    if (HTML_TAG.test(text) && !MD_HEADING.test(text)) {
        return false;
    }

    let score = 0;
    if (MD_HEADING.test(text)) score += 3;
    if (MD_FENCE.test(text)) score += 3;
    if (MD_LIST.test(text)) score += 2;
    if (MD_QUOTE.test(text)) score += 2;
    if (MD_LINK.test(text)) score += 2;
    if (MD_IMAGE.test(text)) score += 2;
    if (MD_BOLD.test(text)) score += 1;
    if (MD_ITALIC.test(text)) score += 1;
    if (MD_INLINE_CODE.test(text)) score += 1;
    if (MD_HR.test(text)) score += 1;

    // A leading AT heading alone is enough (common paste case).
    if (/^\s{0,3}#{1,6}\s+\S/.test(text)) return true;
    return score >= 2;
}

/**
 * Convert Markdown source to HTML (unsanitized — caller must sanitize).
 * @param {string} raw
 * @returns {string}
 */
function markdownToHtml(raw) {
    const text = String(raw || '').replace(/\r\n/g, '\n');
    if (!text.trim()) return '';
    try {
        const out = marked.parse(text, { async: false });
        return typeof out === 'string' ? out : String(out || '');
    } catch (err) {
        console.warn('markdownToHtml failed:', err && err.message ? err.message : err);
        return '';
    }
}

/**
 * Extract plain text from a Quill delta (images become newlines).
 * @param {{ ops?: object[] }} delta
 * @returns {string}
 */
function deltaToPlainText(delta) {
    if (!delta || !Array.isArray(delta.ops)) return '';
    let out = '';
    for (const op of delta.ops) {
        if (!op || op.insert == null) continue;
        if (typeof op.insert === 'string') {
            out += op.insert;
        } else if (typeof op.insert === 'object' && op.insert.image) {
            out += '\n';
        } else if (typeof op.insert === 'object' && (op.insert.divider || op.insert.hr)) {
            out += '\n---\n';
        } else if (typeof op.insert === 'object' && op.insert.table) {
            out += '\n';
        }
    }
    return out;
}

/**
 * True when a delta is mostly unformatted plain inserts (markdown paste case).
 * @param {{ ops?: object[] }} delta
 * @returns {boolean}
 */
function isMostlyUnformattedDelta(delta) {
    if (!delta || !Array.isArray(delta.ops) || delta.ops.length === 0) return false;
    let textOps = 0;
    for (const op of delta.ops) {
        if (!op || op.insert == null) continue;
        if (typeof op.insert === 'object') {
            // Embeds mean it's already rich content, not a markdown paste.
            if (op.insert.image || op.insert.divider || op.insert.hr || op.insert.table) return false;
            continue;
        }
        textOps += 1;
        const attrs = op.attributes || {};
        const keys = Object.keys(attrs).filter((k) => attrs[k] != null && attrs[k] !== false);
        // Allow only linebreak-level attrs that Quill adds; reject rich formatting.
        const rich = keys.some((k) => !['align'].includes(k) && !(k === 'header' || k === 'list' || k === 'blockquote' || k === 'code-block'));
        // If Quill already applied header/list/etc., prefer native delta rendering.
        if (keys.some((k) => k === 'header' || k === 'list' || k === 'blockquote' || k === 'code-block')) {
            return false;
        }
        if (rich) return false;
        if (keys.some((k) => ['bold', 'italic', 'underline', 'strike', 'link', 'color', 'background', 'code'].includes(k))) {
            return false;
        }
    }
    return textOps > 0;
}

module.exports = {
    looksLikeMarkdown,
    markdownToHtml,
    deltaToPlainText,
    isMostlyUnformattedDelta,
};
