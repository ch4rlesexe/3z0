/**
 * The comment and wall-message format the old site used: plain text with a
 * small markdown subset, rendered as React nodes (never as HTML).
 *
 *   **bold**  *italic*  `code`  [text](https://…)  @username
 *
 * Links open in a new tab with rel="nofollow noopener noreferrer". Only
 * http, https and mailto links become anchors; anything else stays text.
 */
import { Fragment, type ReactNode } from 'react';
import { Link, paths } from './router';

const MENTION = /(^|[^\w@])@([A-Za-z0-9_][A-Za-z0-9_.-]{0,29})/g;

/** Usernames mentioned in a message, lower-cased and de-duplicated (sent as `mentions[]`). */
export function extractMentions(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(MENTION)) out.add(m[2]!.replace(/[.-]+$/, '').toLowerCase());
  return [...out].filter(Boolean).slice(0, 20);
}

type Token =
  | { t: 'text'; v: string }
  | { t: 'code'; v: string }
  | { t: 'bold'; v: string }
  | { t: 'italic'; v: string }
  | { t: 'link'; text: string; href: string };

// Order matters: code first (its contents are literal), then links, bold, italic.
const INLINE = /`([^`\n]{1,500})`|\[([^\]\n]{1,200})\]\(((?:https?:\/\/|mailto:)[^)\s]{1,800})\)|\*\*([^*\n]{1,500})\*\*|\*([^*\n]{1,500})\*/g;

function tokenize(line: string): Token[] {
  const out: Token[] = [];
  let last = 0;
  for (const m of line.matchAll(INLINE)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ t: 'text', v: line.slice(last, at) });
    if (m[1] != null) out.push({ t: 'code', v: m[1] });
    else if (m[2] != null && m[3] != null) out.push({ t: 'link', text: m[2], href: m[3] });
    else if (m[4] != null) out.push({ t: 'bold', v: m[4] });
    else if (m[5] != null) out.push({ t: 'italic', v: m[5] });
    last = at + m[0].length;
  }
  if (last < line.length) out.push({ t: 'text', v: line.slice(last) });
  return out;
}

/** Plain text with @mentions turned into profile links. */
function withMentions(text: string, key: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(MENTION)) {
    const lead = m[1] ?? '';
    const name = m[2]!.replace(/[.-]+$/, '');
    const start = (m.index ?? 0) + lead.length;
    if (start > last) nodes.push(text.slice(last, start));
    nodes.push(
      <Link
        key={`${key}-m${i++}`}
        to={paths.profile(name.toLowerCase())}
        className="font-medium text-brand-bright hover:underline"
      >
        @{name}
      </Link>,
    );
    last = start + 1 + name.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function safeHref(href: string): string | null {
  try {
    const u = new URL(href);
    return u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'mailto:' ? u.href : null;
  } catch {
    return null;
  }
}

function renderLine(line: string, key: string): ReactNode[] {
  return tokenize(line).map((tok, i) => {
    const k = `${key}-${i}`;
    switch (tok.t) {
      case 'code':
        return (
          <code key={k} className="rounded-md bg-surface-3 px-1.5 py-0.5 font-mono text-[0.88em] text-ink">
            {tok.v}
          </code>
        );
      case 'bold':
        return (
          <strong key={k} className="font-semibold text-ink">
            {withMentions(tok.v, k)}
          </strong>
        );
      case 'italic':
        return <em key={k}>{withMentions(tok.v, k)}</em>;
      case 'link': {
        const href = safeHref(tok.href);
        if (!href) return <Fragment key={k}>{`[${tok.text}](${tok.href})`}</Fragment>;
        return (
          <a
            key={k}
            href={href}
            target="_blank"
            rel="nofollow noopener noreferrer"
            className="text-brand-bright underline decoration-brand/40 underline-offset-2 hover:decoration-brand-bright"
          >
            {tok.text}
          </a>
        );
      }
      default:
        return <Fragment key={k}>{withMentions(tok.v, k)}</Fragment>;
    }
  });
}

/** Render a comment or wall message. Keeps line breaks. */
export function RichText({ text, className }: { text: string; className?: string }) {
  const lines = text.split('\n');
  return (
    <div className={className} style={{ overflowWrap: 'anywhere' }}>
      {lines.map((line, i) => (
        <Fragment key={i}>
          {renderLine(line, String(i))}
          {i < lines.length - 1 && <br />}
        </Fragment>
      ))}
    </div>
  );
}
