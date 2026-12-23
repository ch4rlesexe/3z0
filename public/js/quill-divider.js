/**
 * Quill embeds for PDF import: horizontal rules + HTML tables.
 * Native Quill has neither — unknown formats become blank gaps.
 */
(function (global) {
    'use strict';

    const DIVIDER = 'divider';
    const TABLE = 'table';

    function registerQuillDivider(Quill) {
        if (!Quill) return;
        const BlockEmbed = Quill.import('blots/block/embed');

        if (!Quill.__dividerRegistered) {
            class DividerBlot extends BlockEmbed {
                static create() {
                    const node = super.create();
                    node.setAttribute('contenteditable', 'false');
                    return node;
                }
            }
            DividerBlot.blotName = DIVIDER;
            DividerBlot.tagName = 'HR';
            Quill.register(DividerBlot, true);
            Quill.__dividerRegistered = true;
        }

        if (!Quill.__tableRegistered) {
            class TableBlot extends BlockEmbed {
                static create(value) {
                    const node = super.create();
                    node.setAttribute('contenteditable', 'false');
                    node.classList.add('ql-table-embed');
                    const html = typeof value === 'string' ? value : '';
                    const wrap = document.createElement('div');
                    wrap.innerHTML = html;
                    const table = wrap.querySelector('table');
                    if (table) {
                        const scroll = document.createElement('div');
                        scroll.className = 'table-scroll';
                        scroll.appendChild(table);
                        node.appendChild(scroll);
                    }
                    return node;
                }

                static value(node) {
                    const table = node && node.querySelector && node.querySelector('table');
                    return table ? table.outerHTML : '';
                }
            }
            TableBlot.blotName = TABLE;
            TableBlot.tagName = 'DIV';
            TableBlot.className = 'ql-table-embed';
            Quill.register(TableBlot, true);
            Quill.__tableRegistered = true;
        }
    }

    /**
     * Convert legacy `{ insert: '\\n', attributes: { hr: true } }` into
     * `{ insert: { divider: true } }` so Quill can render a real <hr>.
     */
    function normalizeDeltaDividers(delta) {
        if (!delta || !Array.isArray(delta.ops)) return delta;
        const ops = [];
        for (const op of delta.ops) {
            if (!op || op.insert == null) {
                continue;
            }
            if (typeof op.insert === 'object' && (op.insert.divider || op.insert.hr)) {
                ops.push({ insert: { [DIVIDER]: true } });
                continue;
            }
            if (typeof op.insert === 'object' && typeof op.insert.table === 'string') {
                ops.push({ insert: { [TABLE]: op.insert.table } });
                continue;
            }
            if (typeof op.insert !== 'string') {
                ops.push(op);
                continue;
            }
            const attrs = op.attributes || {};
            if (attrs.hr && op.insert === '\n') {
                ops.push({ insert: { [DIVIDER]: true } });
                continue;
            }
            if (attrs.hr && op.insert.includes('\n')) {
                const parts = op.insert.split('\n');
                const restAttrs = { ...attrs };
                delete restAttrs.hr;
                for (let i = 0; i < parts.length; i += 1) {
                    if (parts[i]) {
                        const out = { insert: parts[i] };
                        if (Object.keys(restAttrs).length) out.attributes = { ...restAttrs };
                        ops.push(out);
                    }
                    if (i < parts.length - 1) {
                        if (i === parts.length - 2 && attrs.hr) {
                            ops.push({ insert: { [DIVIDER]: true } });
                        } else {
                            const nl = { insert: '\n' };
                            if (Object.keys(restAttrs).length) nl.attributes = { ...restAttrs };
                            ops.push(nl);
                        }
                    }
                }
                continue;
            }
            ops.push(op);
        }
        return { ops };
    }

    function ensureClipboardMatcher(quill) {
        if (!quill || !quill.clipboard) return;
        const Q = global.Quill;
        if (!Q) return;
        if (!quill.__dividerClipboard) {
            quill.clipboard.addMatcher('HR', () => {
                const Delta = Q.import('delta');
                return new Delta().insert({ [DIVIDER]: true });
            });
            quill.__dividerClipboard = true;
        }
        if (!quill.__tableClipboard) {
            quill.clipboard.addMatcher('TABLE', (node) => {
                const Delta = Q.import('delta');
                const html = node && node.outerHTML ? node.outerHTML : '';
                return new Delta().insert({ [TABLE]: html });
            });
            quill.__tableClipboard = true;
        }
    }

    function installQuillDivider(quill) {
        registerQuillDivider(global.Quill);
        if (quill) ensureClipboardMatcher(quill);
    }

    /** Shared toolbar rows for contributor, admin, and blog post editors. */
    function defaultToolbar() {
        return [
            [{ header: [1, 2, 3, false] }],
            ['bold', 'italic', 'underline', 'strike'],
            [{ color: [] }, { background: [] }],
            [{ list: 'ordered' }, { list: 'bullet' }],
            ['blockquote', 'code-block'],
            ['link', 'image'],
            ['clean'],
        ];
    }

    function buildTableHtml(rows, cols) {
        const r = Math.min(20, Math.max(1, Number(rows) || 3));
        const c = Math.min(8, Math.max(1, Number(cols) || 2));
        let html = '<table><thead><tr>';
        for (let col = 0; col < c; col += 1) {
            html += `<th>Header ${col + 1}</th>`;
        }
        html += '</tr></thead><tbody>';
        for (let row = 0; row < Math.max(0, r - 1); row += 1) {
            html += '<tr>';
            for (let col = 0; col < c; col += 1) {
                html += '<td></td>';
            }
            html += '</tr>';
        }
        html += '</tbody></table>';
        return html;
    }

    function insertDivider(quill) {
        if (!quill) return;
        const range = quill.getSelection(true);
        const index = range ? range.index : quill.getLength();
        quill.insertEmbed(index, DIVIDER, true, 'user');
        quill.insertText(index + 1, '\n', 'user');
        quill.setSelection(index + 2, 0, 'user');
    }

    function insertTable(quill) {
        if (!quill) return;
        const rowsRaw = global.prompt('Table rows (including header row):', '3');
        if (rowsRaw == null) return;
        const colsRaw = global.prompt('Table columns:', '2');
        if (colsRaw == null) return;
        const html = buildTableHtml(rowsRaw, colsRaw);
        const range = quill.getSelection(true);
        const index = range ? range.index : quill.getLength();
        quill.insertEmbed(index, TABLE, html, 'user');
        quill.insertText(index + 1, '\n', 'user');
        quill.setSelection(index + 2, 0, 'user');
    }

    function addToolbarButton(toolbar, className, title, label, onClick) {
        if (!toolbar || toolbar.querySelector(`.${className}`)) return;
        const wrap = document.createElement('span');
        wrap.className = `ql-formats ${className}`;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = className;
        btn.title = title;
        btn.setAttribute('aria-label', title);
        btn.innerHTML = label;
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            onClick();
        });
        wrap.appendChild(btn);
        toolbar.appendChild(wrap);
    }

    /** Add divider + table buttons (call after Quill init). */
    function installExtendedToolbar(quill, options) {
        if (!quill) return;
        installQuillDivider(quill);
        const toolbar = quill.getModule('toolbar')?.container;
        if (!toolbar) return;

        const opts = options && typeof options === 'object' ? options : {};
        const includeDivider = opts.divider !== false;
        const includeTable = opts.table !== false;

        if (includeDivider) {
            addToolbarButton(
                toolbar,
                'ql-divider',
                'Insert horizontal rule (line break / divider)',
                '―',
                () => insertDivider(quill)
            );
        }
        if (includeTable) {
            addToolbarButton(
                toolbar,
                'ql-table',
                'Insert table',
                '&#8862;',
                () => insertTable(quill)
            );
        }
    }

    global.QuillDivider = {
        register: registerQuillDivider,
        normalizeDelta: normalizeDeltaDividers,
        install: installQuillDivider,
        installExtendedToolbar,
        defaultToolbar,
        insertDivider,
        insertTable,
        blotName: DIVIDER,
    };
})(typeof window !== 'undefined' ? window : globalThis);
