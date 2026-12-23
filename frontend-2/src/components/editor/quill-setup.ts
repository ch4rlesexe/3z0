/**
 * Quill 2 setup for the post editor.
 *
 * Every editor gets its own Parchment registry, so the custom `divider` and
 * `table` embeds below never collide with Quill's own (row-based) table
 * format, whichever other code registers globally.
 *
 * Storage contract (lib/quill-content.js on the server):
 *   - content is a Quill delta, JSON-encoded;
 *   - a horizontal rule is `{insert:{divider:true}}`;
 *   - a table is `{insert:{table:"<table>…</table>"}}` (sanitised to
 *     table/thead/tbody/tr/th/td/br on save).
 * Old posts may hold a double-encoded delta, HTML, or plain text.
 */
import Quill, { Delta, Parchment } from 'quill';
import { BlockEmbed } from 'quill/blots/block';
import DOMPurify from 'dompurify';

export const DIVIDER = 'divider';
export const TABLE = 'table';
export const MAX_TABLE_ROWS = 20; // including the header row
export const MAX_TABLE_COLS = 8;

/* ─── Blots ────────────────────────────────────────────────────────── */

class DividerBlot extends BlockEmbed {
  static blotName = DIVIDER;
  static tagName = 'HR';

  static create(value?: unknown) {
    const node = super.create(value) as HTMLElement;
    node.setAttribute('contenteditable', 'false');
    return node;
  }

  static value() {
    return true;
  }
}

/** Only allow table markup into the editor DOM. */
export function cleanTableHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ['table', 'thead', 'tbody', 'tr', 'th', 'td', 'br'],
    ALLOWED_ATTR: [],
  });
}

class TableEmbedBlot extends BlockEmbed {
  static blotName = TABLE;
  static tagName = 'DIV';
  static className = 'ql-table-embed';

  static create(value?: unknown) {
    const node = super.create(value) as HTMLElement;
    node.setAttribute('contenteditable', 'false');
    node.setAttribute('role', 'group');
    node.setAttribute('aria-label', 'Table. Use the table button or click it to edit.');
    node.title = 'Click to edit this table';
    const html = typeof value === 'string' ? cleanTableHtml(value) : '';
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    const table = tpl.content.querySelector('table');
    if (table) {
      const scroll = document.createElement('div');
      scroll.className = 'table-scroll';
      scroll.appendChild(table);
      node.appendChild(scroll);
    }
    return node;
  }

  /**
   * Only our own wrapper counts as a table. A plain pasted <div> also maps to
   * this blot by tag name; returning undefined lets the clipboard keep its
   * text instead of swallowing it.
   */
  static value(node: HTMLElement) {
    if (!node.classList?.contains('ql-table-embed')) return undefined as unknown as string;
    const table = node.querySelector('table');
    return table ? table.outerHTML : '';
  }
}

/* ─── Registry ─────────────────────────────────────────────────────── */

const CORE = ['blots/block', 'blots/break', 'blots/cursor', 'blots/inline', 'blots/scroll', 'blots/text'];
const FORMATS = [
  'formats/header',
  'formats/bold',
  'formats/italic',
  'formats/underline',
  'formats/strike',
  'formats/color',
  'formats/background',
  'formats/list',
  'formats/blockquote',
  'formats/code-block',
  'formats/code',
  'formats/link',
  'formats/image',
];

export function createEditorRegistry(): Parchment.Registry {
  const registry = new Parchment.Registry();
  const add = (def: unknown) => {
    let cur = def as (Parchment.RegistryDefinition & { requiredContainer?: unknown }) | null;
    let guard = 0;
    while (cur && guard++ < 10) {
      registry.register(cur);
      cur = 'blotName' in cur ? ((cur.requiredContainer as typeof cur | undefined) ?? null) : null;
    }
  };
  [...CORE, ...FORMATS].forEach((path) => add(Quill.import(path)));
  add(DividerBlot);
  add(TableEmbedBlot);
  return registry;
}

/** Clipboard matchers: keep <hr> and <table> from pasted or loaded HTML. */
export const CLIPBOARD_MATCHERS: [string, (node: Node, delta: Delta) => Delta][] = [
  ['HR', () => new Delta().insert({ [DIVIDER]: true })],
  [
    'TABLE',
    (node) => {
      const html = cleanTableHtml((node as HTMLElement).outerHTML || '');
      return /<table\b/i.test(html) ? new Delta().insert({ [TABLE]: html }) : new Delta();
    },
  ],
];

/* ─── Loading stored content ───────────────────────────────────────── */

export interface DeltaLike {
  ops: { insert?: unknown; attributes?: Record<string, unknown>; [k: string]: unknown }[];
}

export type StoredContent =
  | { kind: 'empty' }
  | { kind: 'delta'; delta: DeltaLike }
  | { kind: 'html'; html: string }
  | { kind: 'text'; text: string };

/** Old divider shapes (`{hr:true}` line attributes, `{hr:true}` embeds) → `{divider:true}`. */
export function normalizeDelta(delta: DeltaLike): DeltaLike {
  const ops: DeltaLike['ops'] = [];
  for (const op of delta.ops) {
    if (!op || op.insert == null) continue;
    const ins = op.insert;
    if (typeof ins === 'object') {
      const o = ins as Record<string, unknown>;
      if (o.divider || o.hr) ops.push({ insert: { [DIVIDER]: true } });
      else if (typeof o.table === 'string') ops.push({ insert: { [TABLE]: o.table } });
      else ops.push(op);
      continue;
    }
    if (typeof ins !== 'string') continue;
    const attrs = op.attributes ?? {};
    if (!attrs.hr) {
      ops.push(op);
      continue;
    }
    const rest = { ...attrs };
    delete rest.hr;
    const keep = Object.keys(rest).length ? rest : undefined;
    const parts = ins.split('\n');
    parts.forEach((part, i) => {
      if (part) ops.push(keep ? { insert: part, attributes: { ...keep } } : { insert: part });
      if (i < parts.length - 1) {
        if (i === parts.length - 2) ops.push({ insert: { [DIVIDER]: true } });
        else ops.push(keep ? { insert: '\n', attributes: { ...keep } } : { insert: '\n' });
      }
    });
  }
  return { ops };
}

export function parseStoredContent(raw: unknown): StoredContent {
  if (raw && typeof raw === 'object' && Array.isArray((raw as DeltaLike).ops)) {
    return { kind: 'delta', delta: normalizeDelta(raw as DeltaLike) };
  }
  let s = typeof raw === 'string' ? raw : '';
  if (!s.trim()) return { kind: 'empty' };
  for (let i = 0; i < 2; i += 1) {
    try {
      const parsed: unknown = JSON.parse(s);
      if (parsed && typeof parsed === 'object' && Array.isArray((parsed as DeltaLike).ops)) {
        return { kind: 'delta', delta: normalizeDelta(parsed as DeltaLike) };
      }
      if (typeof parsed === 'string') {
        s = parsed;
        continue;
      }
    } catch {
      /* not JSON */
    }
    break;
  }
  const clean = s.replace(/<script[\s\S]*?<\/script>/gi, '').trim();
  if (/<([a-z][\w:-]*)\b[^>]*>/i.test(clean)) {
    return { kind: 'html', html: DOMPurify.sanitize(clean, { USE_PROFILES: { html: true } }) };
  }
  return { kind: 'text', text: clean };
}

/** Put stored content into an editor, without an undo step. */
export function loadIntoQuill(quill: Quill, raw: unknown) {
  const parsed = parseStoredContent(raw);
  if (parsed.kind === 'delta') quill.setContents(new Delta(parsed.delta.ops as never), 'api');
  else if (parsed.kind === 'html') quill.setContents(quill.clipboard.convert({ html: parsed.html }), 'api');
  else if (parsed.kind === 'text') quill.setText(parsed.text, 'api');
  else quill.setContents(new Delta(), 'api');
  quill.history.clear();
}

/* ─── Saving ───────────────────────────────────────────────────────── */

/** True when the document has any text or embed (Quill always keeps one trailing newline). */
export function deltaHasContent(delta: DeltaLike): boolean {
  return delta.ops.some((op) => (typeof op.insert === 'string' ? op.insert.trim().length > 0 : op.insert != null));
}

export function dataUrlToBlob(url: string): Blob | null {
  const m = url.match(/^data:([^;,]+)(;base64)?,(.*)$/s);
  if (!m) return null;
  try {
    const bin = m[2] ? atob(m[3]!) : decodeURIComponent(m[3]!);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: m[1] });
  } catch {
    return null;
  }
}

/**
 * Upload inline base64 images (pasted or dropped before the upload finished)
 * and swap in their URLs; the server drops data: images otherwise.
 */
export async function uploadInlineImages(delta: DeltaLike, upload: (b: Blob, name: string) => Promise<string>): Promise<DeltaLike> {
  const out: DeltaLike['ops'] = [];
  let n = 0;
  for (const op of delta.ops) {
    const ins = op.insert as Record<string, unknown> | undefined;
    if (ins && typeof ins === 'object' && typeof ins.image === 'string' && ins.image.startsWith('data:')) {
      const blob = dataUrlToBlob(ins.image);
      if (!blob) continue;
      const ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
      const url = await upload(blob, `pasted-${++n}.${ext}`);
      out.push({ ...op, insert: { image: url } });
    } else out.push(op);
  }
  return { ops: out };
}

/* ─── Text offsets (grammar check) ─────────────────────────────────── */

/**
 * Quill's getText() skips embeds, but document indexes count each embed as
 * one. Map an offset in getText() back to a document index.
 */
export function textOffsetToIndex(quill: Quill, offset: number): number {
  const ops = quill.getContents().ops;
  let text = 0;
  let index = 0;
  for (const op of ops) {
    if (typeof op.insert === 'string') {
      const len = op.insert.length;
      if (offset <= text + len) return index + (offset - text);
      text += len;
      index += len;
    } else if (op.insert != null) {
      index += 1;
    }
  }
  return index;
}

/** The text of the editor without its trailing newline, as sent for checking. */
export function editorText(quill: Quill): string {
  return quill.getText().replace(/\n$/, '');
}

/* ─── Tables ───────────────────────────────────────────────────────── */

export interface TableModel {
  header: boolean;
  rows: string[][];
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function tableToHtml(model: TableModel): string {
  const cell = (tag: 'th' | 'td', v: string) => `<${tag}>${esc(v).replace(/\n/g, '<br>')}</${tag}>`;
  const [first, ...rest] = model.rows;
  let html = '<table>';
  if (model.header && first) {
    html += `<thead><tr>${first.map((v) => cell('th', v)).join('')}</tr></thead>`;
    html += `<tbody>${rest.map((r) => `<tr>${r.map((v) => cell('td', v)).join('')}</tr>`).join('')}</tbody>`;
  } else {
    html += `<tbody>${model.rows.map((r) => `<tr>${r.map((v) => cell('td', v)).join('')}</tr>`).join('')}</tbody>`;
  }
  return `${html}</table>`;
}

export function htmlToTable(html: string): TableModel {
  const tpl = document.createElement('template');
  tpl.innerHTML = cleanTableHtml(html);
  const trs = Array.from(tpl.content.querySelectorAll('tr'));
  const cellText = (c: Element) => {
    const clone = c.cloneNode(true) as Element;
    clone.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
    return (clone.textContent ?? '').trim();
  };
  let rows = trs.map((tr) => Array.from(tr.children).map(cellText)).filter((r) => r.length);
  const cols = Math.min(MAX_TABLE_COLS, Math.max(1, ...rows.map((r) => r.length)));
  rows = rows.slice(0, MAX_TABLE_ROWS).map((r) => Array.from({ length: cols }, (_, i) => r[i] ?? ''));
  if (!rows.length) rows = [Array.from({ length: cols }, () => '')];
  const header = !!trs[0] && (trs[0].parentElement?.tagName === 'THEAD' || trs[0].querySelector('th') != null);
  return { header, rows };
}

export function emptyTable(rows = 3, cols = 2): TableModel {
  return {
    header: true,
    rows: Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => (r === 0 ? `Header ${c + 1}` : ''))),
  };
}
