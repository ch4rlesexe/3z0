/**
 * The "what this save changed" view for a post revision. The server sends a
 * paragraph-level diff; runs of removed and added paragraphs are word-diffed
 * here so a one-word edit (or a curly → straight quote) doesn't paint the
 * whole paragraph red and then green.
 */
import { Fragment } from 'react';
import clsx from 'clsx';
import type { RevisionDiffField } from '../../lib/api-editor';

type Line = RevisionDiffField['lines'][number];
type Part = { type: 'equal' | 'add' | 'remove'; text: string };
type Block =
  | { kind: 'equal'; text: string }
  | { kind: 'skip' }
  | { kind: 'change'; parts: Part[] };

/** Above this many token pairs, show the old and new paragraphs whole instead of word-diffing. */
const MAX_WORD_DIFF_CELLS = 2_000_000;

const FIELD_LABELS: Record<string, string> = {
  title: 'Title',
  slug: 'Slug',
  content: 'Content',
  excerpt: 'Excerpt',
  featured_image: 'Cover image',
  status: 'Status',
  category: 'Category',
  tags: 'Tags',
  published_at: 'Publish date',
};

/** Words, runs of whitespace, and single punctuation marks, so a changed apostrophe doesn't mark the whole word. */
function tokenize(text: string): string[] {
  return text.split(/(\s+|[^\p{L}\p{N}\s])/u).filter(Boolean);
}

/** A removed or added paragraph break, shown as a pilcrow so it's visible. */
function partText(p: Part) {
  if (!/\n/.test(p.text) || p.text.trim()) return p.text;
  return p.type === 'remove' ? ' ¶ ' : ` ¶${p.text}`;
}

function pushPart(out: Part[], type: Part['type'], text: string) {
  const last = out[out.length - 1];
  if (last && last.type === type) last.text += text;
  else out.push({ type, text });
}

function wordDiff(before: string, after: string): Part[] | null {
  const a = tokenize(before);
  const b = tokenize(after);
  const n = a.length;
  const m = b.length;
  if (n * m > MAX_WORD_DIFF_CELLS) return null;
  const w = m + 1;
  const dp = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i * w + j] = a[i] === b[j] ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
    }
  }
  const out: Part[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      pushPart(out, 'equal', a[i]!);
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) {
      pushPart(out, 'remove', a[i]!);
      i += 1;
    } else {
      pushPart(out, 'add', b[j]!);
      j += 1;
    }
  }
  while (i < n) pushPart(out, 'remove', a[i++]!);
  while (j < m) pushPart(out, 'add', b[j++]!);
  return out;
}

function toBlocks(lines: Line[]): Block[] {
  const blocks: Block[] = [];
  let removed: string[] = [];
  let added: string[] = [];
  const flush = () => {
    if (!removed.length && !added.length) return;
    const before = removed.join('\n\n');
    const after = added.join('\n\n');
    const parts = (removed.length && added.length && wordDiff(before, after)) || [
      ...(before ? [{ type: 'remove' as const, text: before }] : []),
      ...(before && after ? [{ type: 'equal' as const, text: '\n\n' }] : []),
      ...(after ? [{ type: 'add' as const, text: after }] : []),
    ];
    blocks.push({ kind: 'change', parts });
    removed = [];
    added = [];
  };
  for (const l of lines) {
    if (l.type === 'remove') removed.push(l.text);
    else if (l.type === 'add') added.push(l.text);
    else {
      flush();
      blocks.push(l.type === 'skip' ? { kind: 'skip' } : { kind: 'equal', text: l.text });
    }
  }
  flush();
  return blocks;
}

function FieldChanges({ field }: { field: RevisionDiffField }) {
  const blocks = toBlocks(field.lines);
  return (
    <div>
      <p className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.12em] text-ink-3">
        {FIELD_LABELS[field.field] ?? field.field}
        {field.field === 'content' && (
          <span className="normal-case tracking-normal">
            −{field.deletions} +{field.additions} paragraphs
          </span>
        )}
      </p>
      <div className="thin-scroll mt-1.5 max-h-[32rem] space-y-3 overflow-auto rounded-lg bg-bg p-3 text-[13px] leading-relaxed ring-1 ring-line">
        {blocks.map((b, i) =>
          b.kind === 'skip' ? (
            <p key={i} className="select-none text-center text-[12px] text-ink-3">
              ⋯ unchanged ⋯
            </p>
          ) : b.kind === 'equal' ? (
            <p key={i} className="whitespace-pre-wrap break-words text-ink-3">
              {b.text}
            </p>
          ) : (
            <p key={i} className="whitespace-pre-wrap break-words border-l-2 border-line-strong pl-2.5 text-ink-2">
              {b.parts.map((p, k) => (
                <Fragment key={k}>
                  {p.type === 'equal' ? (
                    p.text
                  ) : (
                    <span
                      className={clsx(
                        'rounded-[3px]',
                        p.type === 'add' ? 'bg-[#7ee2b5]/15 text-[#7ee2b5]' : 'bg-[#ff8f93]/15 text-[#ff8f93] line-through decoration-[#ff8f93]/60',
                      )}
                    >
                      {partText(p)}
                    </span>
                  )}
                </Fragment>
              ))}
            </p>
          ),
        )}
      </div>
    </div>
  );
}

export function RevisionChanges({ fields }: { fields: RevisionDiffField[] }) {
  if (!fields.length) return <p className="text-[12.5px] text-ink-3">No field differences recorded.</p>;
  return (
    <div className="space-y-4">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-3">
        <span>
          <span className="rounded-[3px] bg-[#ff8f93]/15 px-1 text-[#ff8f93] line-through">removed</span> ·{' '}
          <span className="rounded-[3px] bg-[#7ee2b5]/15 px-1 text-[#7ee2b5]">added</span>
        </span>
        <span>Grey paragraphs are unchanged context.</span>
      </p>
      {fields.map((f) => (
        <FieldChanges key={f.field} field={f} />
      ))}
    </div>
  );
}

/** The full text of the snapshot, collapsed by default so it doesn't bury the changes. */
export function RevisionSnapshot({ html }: { html: string }) {
  return (
    <details className="group rounded-lg ring-1 ring-line">
      <summary className="cursor-pointer select-none px-3 py-2 text-[12.5px] text-ink-2 hover:text-ink">
        Show the full post as it was before this save
      </summary>
      <div className="prose thin-scroll max-h-[32rem] overflow-auto border-t border-line p-3" dangerouslySetInnerHTML={{ __html: html }} />
    </details>
  );
}
