/**
 * Quill delta ↔ HTML helpers for post content storage and display.
 *
 * Contributor/admin editors save Quill deltas. We store the delta JSON in the
 * database so edit round-trips preserve headers, lists, colors, etc. Public
 * views convert delta → sanitized HTML at render time.
 */
const { sanitize } = require('./sanitize');
const { normalizeUploadUrl } = require('./safe-url');
const {
    looksLikeMarkdown,
    markdownToHtml,
    deltaToPlainText,
    isMostlyUnformattedDelta,
} = require('./markdown');

function escapeDeltaHtml(value) {
    return String(value == null ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function normalizeDeltaColor(value) {
    const v = String(value || '').trim();
    if (!v) return '';
    if (/^[a-zA-Z]+$/.test(v)) return v;
    if (/^#[0-9a-fA-F]{3,8}$/.test(v)) return v;
    if (/^rgb\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\)$/.test(v)) return v;
    if (/^rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*[\d.]+\s*\)$/.test(v)) return v;
    return '';
}

function safeContentImageSrc(url) {
    return normalizeUploadUrl(url);
}

function isSafeContentUrl(url) {
    return !!safeContentImageSrc(url);
}

function isSafeLinkUrl(url) {
    const u = String(url || '').trim();
    if (!u) return false;
    if (/^mailto:/i.test(u)) return true;
    return /^https?:\/\//i.test(u);
}

/**
 * @param {string} raw
 * @returns {{ ops: object[] } | null}
 */
function parseQuillDelta(raw) {
    if (typeof raw !== 'string' || !raw.trim()) return null;
    let candidate = raw.trim();
    for (let i = 0; i < 2; i += 1) {
        try {
            const parsed = JSON.parse(candidate);
            if (parsed && Array.isArray(parsed.ops)) return parsed;
            if (typeof parsed === 'string') {
                candidate = parsed;
                continue;
            }
            return null;
        } catch (_) {
            return null;
        }
    }
    return null;
}

function isQuillDelta(value) {
    return !!(value && Array.isArray(value.ops));
}

function formatInlineText(text, attrs) {
    if (!text) return '';
    let html = escapeDeltaHtml(text);
    const a = attrs || {};

    if (a.bold) html = `<strong>${html}</strong>`;
    if (a.italic) html = `<em>${html}</em>`;
    if (a.underline) html = `<u>${html}</u>`;
    if (a.strike) html = `<s>${html}</s>`;
    if (a.code) html = `<code>${html}</code>`;

    // Prefer data-* over style="" so style-src-attr 'none' still shows colors
    // (image-fallback.js applies these through the CSSOM).
    const color = normalizeDeltaColor(a.color);
    const background = normalizeDeltaColor(a.background);
    if (color || background) {
        const dataAttrs = [];
        if (color) dataAttrs.push(`data-color="${color}"`);
        if (background) dataAttrs.push(`data-bg-color="${background}"`);
        html = `<span ${dataAttrs.join(' ')}>${html}</span>`;
    }

    if (a.link && isSafeLinkUrl(a.link)) {
        html = `<a href="${escapeDeltaHtml(a.link)}">${html}</a>`;
    }

    return html;
}

function deltaOpsToLines(ops) {
    const lines = [];
    let currentLine = '';
    let trailingBlockAttrs = {};

    for (const op of ops) {
        if (!op || op.insert == null) continue;

        if (typeof op.insert === 'object' && op.insert.image) {
            const src = safeContentImageSrc(op.insert.image);
            if (src) {
                // Images are block-level in the editor — flush any pending text first.
                if (currentLine) {
                    lines.push({
                        html: currentLine,
                        attrs: { ...trailingBlockAttrs },
                    });
                    currentLine = '';
                    trailingBlockAttrs = {};
                }
                lines.push({
                    html: `<img src="${escapeDeltaHtml(src)}" alt="" loading="lazy" decoding="async" />`,
                    attrs: {},
                    isImage: true,
                });
            }
            continue;
        }

        if (typeof op.insert === 'object' && (op.insert.divider || op.insert.hr)) {
            if (currentLine) {
                lines.push({
                    html: currentLine,
                    attrs: { ...trailingBlockAttrs },
                });
                currentLine = '';
                trailingBlockAttrs = {};
            }
            lines.push({ html: '', attrs: { hr: true } });
            continue;
        }

        if (typeof op.insert === 'object' && typeof op.insert.table === 'string') {
            if (currentLine) {
                lines.push({
                    html: currentLine,
                    attrs: { ...trailingBlockAttrs },
                });
                currentLine = '';
                trailingBlockAttrs = {};
            }
            lines.push({
                html: op.insert.table,
                attrs: {},
                isTable: true,
            });
            continue;
        }

        if (typeof op.insert !== 'string') continue;

        const segments = op.insert.split('\n');
        for (let i = 0; i < segments.length; i += 1) {
            if (segments[i]) {
                currentLine += formatInlineText(segments[i], op.attributes);
            }
            if (i < segments.length - 1) {
                lines.push({
                    html: currentLine,
                    attrs: { ...(op.attributes || {}) },
                });
                currentLine = '';
                trailingBlockAttrs = {};
            } else if (op.attributes && Object.keys(op.attributes).length > 0) {
                trailingBlockAttrs = { ...(op.attributes || {}) };
            }
        }
    }

    if (currentLine) {
        lines.push({ html: currentLine, attrs: trailingBlockAttrs });
    }

    return lines;
}

function renderLinesToHtml(lines) {
    let html = '';
    let openList = null;

    function closeList() {
        if (openList === 'ul') html += '</ul>';
        else if (openList === 'ol') html += '</ol>';
        openList = null;
    }

    for (let idx = 0; idx < lines.length; idx += 1) {
        const line = lines[idx];
        const attrs = line.attrs || {};
        const listType = attrs.list;
        const prev = idx > 0 ? lines[idx - 1] : null;
        const isEmpty = !line.html;
        const prevWasImage = prev && (prev.isImage || (prev.html && /^<img\b/i.test(prev.html)));
        const prevWasHr = prev && prev.attrs && prev.attrs.hr;
        const prevWasTable = prev && prev.isTable;

        // Skip the blank break Quill stores after an image / divider / table embed.
        if (isEmpty && (prevWasImage || prevWasHr || prevWasTable) && !listType && !attrs.header && !attrs.blockquote && !attrs['code-block'] && !attrs.hr) {
            continue;
        }

        if (attrs.hr) {
            closeList();
            html += '<hr>';
            continue;
        }

        if (line.isTable || (line.html && /^<table\b/i.test(line.html))) {
            closeList();
            html += `<div class="table-scroll">${line.html}</div>`;
            continue;
        }

        if (line.isImage || (line.html && /^<img\b/i.test(line.html))) {
            closeList();
            html += `<p class="post-content-image">${line.html}</p>`;
            continue;
        }

        if (listType === 'bullet' || listType === 'ordered') {
            const tag = listType === 'ordered' ? 'ol' : 'ul';
            if (openList !== tag) {
                closeList();
                openList = tag;
                html += tag === 'ul' ? '<ul>' : '<ol>';
            }
            html += `<li>${line.html || '<br>'}</li>`;
            continue;
        }

        closeList();

        if (attrs['code-block']) {
            const codeLines = [line.html || ''];
            while (idx + 1 < lines.length && lines[idx + 1].attrs && lines[idx + 1].attrs['code-block']) {
                idx += 1;
                codeLines.push(lines[idx].html || '');
            }
            html += `<pre class="ql-syntax">${codeLines.join('\n')}</pre>`;
        } else if (attrs.blockquote) {
            html += `<blockquote>${line.html || '<br>'}</blockquote>`;
        } else if (attrs.header) {
            const level = Math.min(6, Math.max(1, Number(attrs.header) || 1));
            html += `<h${level}>${line.html || '<br>'}</h${level}>`;
        } else if (line.html) {
            html += `<p>${line.html}</p>`;
        } else {
            html += '<p><br></p>';
        }
    }

    closeList();
    return html;
}

/**
 * Convert a Quill delta document to HTML (unsanitized — run through sanitize() for display).
 * @param {{ ops?: object[] }} contentObj
 * @returns {string}
 */
function quillDeltaToHtml(contentObj) {
    if (!isQuillDelta(contentObj)) return '';
    return renderLinesToHtml(deltaOpsToLines(contentObj.ops));
}

function sanitizeQuillDelta(delta) {
    if (!isQuillDelta(delta)) return { ops: [] };
    const ops = [];

    for (const op of delta.ops) {
        if (!op || op.insert == null) continue;

        if (typeof op.insert === 'object' && op.insert.image) {
            const src = safeContentImageSrc(op.insert.image);
            if (!src) continue;
            ops.push({ insert: { image: src } });
            continue;
        }

        if (typeof op.insert === 'object' && (op.insert.divider === true || op.insert.hr === true)) {
            ops.push({ insert: { divider: true } });
            continue;
        }

        if (typeof op.insert === 'object' && typeof op.insert.table === 'string') {
            const cleaned = sanitize(op.insert.table, {
                allowedTags: ['table', 'thead', 'tbody', 'tr', 'th', 'td', 'br'],
                allowedAttributes: {
                    table: ['class'],
                    thead: ['class'],
                    tbody: ['class'],
                    tr: ['class'],
                    th: ['class'],
                    td: ['class'],
                },
            });
            if (cleaned && /<table\b/i.test(cleaned)) {
                ops.push({ insert: { table: cleaned } });
            }
            continue;
        }

        if (typeof op.insert !== 'string') continue;

        // Legacy: `{ insert: '\n', attributes: { hr: true } }` → divider embed
        if (op.insert === '\n' && op.attributes && op.attributes.hr) {
            ops.push({ insert: { divider: true } });
            continue;
        }

        const out = { insert: op.insert };
        if (op.attributes && typeof op.attributes === 'object') {
            const attrs = { ...op.attributes };
            if (attrs.link && !isSafeLinkUrl(attrs.link)) delete attrs.link;
            if (attrs.hr) delete attrs.hr;
            if (Object.keys(attrs).length > 0) out.attributes = attrs;
        }
        ops.push(out);
    }

    return { ops };
}

/**
 * Normalize incoming post content for database storage.
 * Quill deltas are stored as JSON; markdown plain text is converted to HTML;
 * legacy HTML is sanitized.
 * @param {string} raw
 * @returns {string}
 */
function preparePostContentForStorage(raw) {
    if (typeof raw !== 'string' || !raw.trim()) return '';
    const delta = parseQuillDelta(raw);
    if (delta) {
        // Markdown pasted into Quill becomes an unformatted delta like
        // { ops: [{ insert: "# Title\n\nbody..." }] }. Convert that to HTML
        // so public pages and re-edits render headings/lists correctly.
        if (isMostlyUnformattedDelta(delta)) {
            const plain = deltaToPlainText(delta);
            if (looksLikeMarkdown(plain)) {
                return sanitize(markdownToHtml(plain) || plain);
            }
        }
        return JSON.stringify(sanitizeQuillDelta(delta));
    }
    if (looksLikeMarkdown(raw)) {
        return sanitize(markdownToHtml(raw) || raw);
    }
    return sanitize(raw);
}

/**
 * Convert stored post content to sanitized HTML for public display.
 * @param {string} raw
 * @returns {string}
 */
function preparePostContentForDisplay(raw) {
    if (typeof raw !== 'string' || !raw.trim()) return '';
    const delta = parseQuillDelta(raw);
    if (delta) {
        if (isMostlyUnformattedDelta(delta)) {
            const plain = deltaToPlainText(delta);
            if (looksLikeMarkdown(plain)) {
                return sanitize(markdownToHtml(plain) || plain);
            }
        }
        return sanitize(quillDeltaToHtml(delta));
    }
    if (looksLikeMarkdown(raw)) {
        return sanitize(markdownToHtml(raw) || raw);
    }
    return sanitize(raw);
}

/** The words of stored content (a Quill delta or HTML), without rendering it. */
function contentToPlainText(raw) {
    const delta = parseQuillDelta(typeof raw === 'string' ? raw : '');
    if (delta) return deltaToPlainText(delta).trim();
    return String(raw || '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/p>/gi, '\n')
        .replace(/<\/(h[1-6]|li|div|tr)>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

module.exports = {
    contentToPlainText,
    parseQuillDelta,
    isQuillDelta,
    quillDeltaToHtml,
    sanitizeQuillDelta,
    preparePostContentForStorage,
    preparePostContentForDisplay,
    looksLikeMarkdown,
    markdownToHtml,
};
