/**
 * Convert a constrained Markdown subset (used by PDF import) into a Quill delta.
 * Supports: headings, paragraphs, bullet/ordered lists, images, tables, bold/italic/code/links.
 */

const { normalizeUploadUrl } = require('./safe-url');

/**
 * @param {string} markdown
 * @returns {{ ops: object[] }}
 */
function markdownToQuillDelta(markdown) {
    const text = String(markdown || '').replace(/\r\n/g, '\n').trim();
    const ops = [];
    if (!text) {
        return { ops: [{ insert: '\n' }] };
    }

    const lines = text.split('\n');
    let paragraph = [];

    const flushParagraph = () => {
        if (!paragraph.length) return;
        const joined = paragraph.join(' ').replace(/\s+/g, ' ').trim();
        paragraph = [];
        if (!joined) return;
        pushInline(ops, joined);
        ops.push({ insert: '\n' });
    };

    for (let i = 0; i < lines.length; i += 1) {
        const raw = lines[i];
        const line = raw.trimEnd();
        const trimmed = line.trim();

        if (!trimmed) {
            flushParagraph();
            continue;
        }

        const table = tryParseGfmTable(lines, i);
        if (table) {
            flushParagraph();
            ops.push({ insert: { table: table.html } });
            ops.push({ insert: '\n' });
            i = table.endIndex;
            continue;
        }

        const heading = /^(#{1,6})\s+(.+)$/.exec(trimmed);
        if (heading) {
            flushParagraph();
            const level = Math.min(6, heading[1].length);
            pushInline(ops, heading[2].trim());
            ops.push({ insert: '\n', attributes: { header: level } });
            continue;
        }

        if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
            flushParagraph();
            // BlockEmbed — Quill renders a real <hr> (attr-only `hr` was dropped as blank space).
            ops.push({ insert: { divider: true } });
            ops.push({ insert: '\n' });
            continue;
        }

        if (/^```/.test(trimmed)) {
            flushParagraph();
            const codeLines = [];
            i += 1;
            while (i < lines.length && !/^```/.test(String(lines[i] || '').trim())) {
                codeLines.push(String(lines[i] || '').replace(/\s+$/g, ''));
                i += 1;
            }
            // Quill stores one newline + code-block attr per line (not one blob + trailing newline).
            for (const codeLine of codeLines) {
                if (codeLine) {
                    ops.push({ insert: codeLine });
                }
                ops.push({ insert: '\n', attributes: { 'code-block': true } });
            }
            continue;
        }

        const imageOnly = /^!\[([^\]]*)\]\(([^)\s]+)\)$/.exec(trimmed);
        if (imageOnly) {
            flushParagraph();
            const src = normalizeUploadUrl(imageOnly[2]) || safeHttpUrl(imageOnly[2]);
            if (src) {
                ops.push({ insert: { image: src } });
                ops.push({ insert: '\n' });
            }
            continue;
        }

        const bullet = /^[-*•]\s+(.+)$/.exec(trimmed);
        if (bullet) {
            flushParagraph();
            pushInline(ops, bullet[1].trim());
            ops.push({ insert: '\n', attributes: { list: 'bullet' } });
            continue;
        }

        const ordered = /^(\d+)[.)]\s+(.+)$/.exec(trimmed);
        if (ordered) {
            flushParagraph();
            pushInline(ops, ordered[2].trim());
            ops.push({ insert: '\n', attributes: { list: 'ordered' } });
            continue;
        }

        const quote = /^>\s?(.*)$/.exec(trimmed);
        if (quote) {
            flushParagraph();
            pushInline(ops, quote[1].trim());
            ops.push({ insert: '\n', attributes: { blockquote: true } });
            continue;
        }

        paragraph.push(trimmed);
    }

    flushParagraph();

    if (!ops.length) {
        ops.push({ insert: '\n' });
    } else {
        const last = ops[ops.length - 1];
        if (!(typeof last.insert === 'string' && last.insert.endsWith('\n'))) {
            ops.push({ insert: '\n' });
        }
    }

    return { ops };
}

/**
 * Parse a GFM pipe table starting at lines[start].
 * @returns {{ html: string, endIndex: number } | null}
 */
function tryParseGfmTable(lines, start) {
    const headerLine = String(lines[start] || '').trim();
    if (!headerLine.includes('|')) return null;
    const sepLine = String(lines[start + 1] || '').trim();
    if (!/^\|?[\s:|-]+\|[\s:|-]+/.test(sepLine) && !/^[\s|:-]*-{3,}[\s|:-]*$/.test(sepLine)) {
        return null;
    }
    if (!sepLine.includes('-')) return null;

    const headerCells = splitPipeRow(headerLine);
    if (headerCells.length < 2) return null;
    const sepCells = splitPipeRow(sepLine);
    if (sepCells.length < 2) return null;

    const rows = [];
    let i = start + 2;
    for (; i < lines.length; i += 1) {
        const row = String(lines[i] || '').trim();
        if (!row || !row.includes('|')) break;
        if (/^(-{3,}|\*{3,}|_{3,})$/.test(row)) break;
        if (/^#{1,6}\s/.test(row)) break;
        const cells = splitPipeRow(row);
        if (cells.length < 2) break;
        rows.push(cells);
    }
    if (!rows.length) return null;

    const cols = headerCells.length;
    const esc = (s) => String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    let html = '<table><thead><tr>';
    for (let c = 0; c < cols; c += 1) html += `<th>${esc(headerCells[c])}</th>`;
    html += '</tr></thead><tbody>';
    for (const row of rows) {
        html += '<tr>';
        for (let c = 0; c < cols; c += 1) html += `<td>${esc(row[c] != null ? row[c] : '')}</td>`;
        html += '</tr>';
    }
    html += '</tbody></table>';

    return { html, endIndex: i - 1 };
}

function splitPipeRow(line) {
    let s = String(line || '').trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|')) s = s.slice(0, -1);
    return s.split('|').map((c) => c.replace(/\\\|/g, '|').trim());
}

function pushInline(ops, text) {
    const parts = tokenizeInline(text);
    for (const part of parts) {
        if (!part.insert) continue;
        const op = { insert: part.insert };
        if (part.attributes && Object.keys(part.attributes).length) {
            op.attributes = part.attributes;
        }
        ops.push(op);
    }
}

/**
 * Lightweight inline tokenizer for **bold**, *italic*, `code`, [label](url).
 * @param {string} text
 */
function tokenizeInline(text) {
    const src = String(text || '');
    const out = [];
    // Order matters: images shouldn't appear mid-line often; links; bold; italic; code
    const re = /(!\[([^\]]*)\]\(([^)\s]+)\))|(\[([^\]]+)\]\(([^)\s]+)\))|(\*\*([^*]+)\*\*)|(__([^_]+)__)|(\*([^*]+)\*)|(_([^_]+)_)|(`([^`]+)`)/g;
    let last = 0;
    let match;
    while ((match = re.exec(src)) !== null) {
        if (match.index > last) {
            out.push({ insert: src.slice(last, match.index) });
        }
        if (match[1]) {
            const srcUrl = normalizeUploadUrl(match[3]) || safeHttpUrl(match[3]);
            if (srcUrl) out.push({ insert: { image: srcUrl } });
        } else if (match[4]) {
            const href = safeHttpUrl(match[6]) || (String(match[6]).startsWith('/') ? String(match[6]) : '');
            if (href) out.push({ insert: match[5], attributes: { link: href } });
            else out.push({ insert: match[5] });
        } else if (match[7] || match[9]) {
            out.push({ insert: match[8] || match[10], attributes: { bold: true } });
        } else if (match[11] || match[13]) {
            out.push({ insert: match[12] || match[14], attributes: { italic: true } });
        } else if (match[15]) {
            out.push({ insert: match[16], attributes: { code: true } });
        }
        last = match.index + match[0].length;
    }
    if (last < src.length) out.push({ insert: src.slice(last) });
    if (!out.length) out.push({ insert: src });
    return out.filter((p) => p.insert != null && p.insert !== '');
}

function safeHttpUrl(raw) {
    const s = String(raw || '').trim();
    if (/^https?:\/\//i.test(s)) return s;
    return '';
}

module.exports = {
    markdownToQuillDelta,
    tokenizeInline,
};
