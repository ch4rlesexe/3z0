const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto', style: 'short' });
const abs = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' });
const absYear = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' });
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const plural = new Intl.PluralRules('en');

/** Relative for the first week, then absolute — "340 days ago" helps nobody. */
export function timeAgo(iso: string, now = Date.now()): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const s = Math.round((t - now) / 1000);
  const a = Math.abs(s);
  if (a < 45) return 'just now';
  if (a < 3600) return rtf.format(Math.round(s / 60), 'minute');
  if (a < 86400) return rtf.format(Math.round(s / 3600), 'hour');
  if (a < 7 * 86400) return rtf.format(Math.round(s / 86400), 'day');
  const d = new Date(t);
  return d.getFullYear() === new Date(now).getFullYear() ? abs.format(d) : absYear.format(d);
}

export function fullDate(iso: string): string {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? absYear.format(d) : '';
}

export function compactNumber(n: number): string {
  return compact.format(n);
}

/** "1 comment" / "2 comments" via Intl.PluralRules, not a ternary on n === 1. */
export function pluralize(n: number, one: string, other = `${one}s`): string {
  return plural.select(n) === 'one' ? one : other;
}

export function readMinutesFromHtml(html: string): number {
  const words = html.replace(/<[^>]+>/g, ' ').trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 230));
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');
}

const entityParser = typeof DOMParser !== 'undefined' ? new DOMParser() : null;

/**
 * The 3Z0 API stores user text HTML-entity-encoded ("Tom &amp; Jerry").
 * We render it as React text (already escaped), so decode first. DOMParser
 * never executes scripts, and textContent can't yield markup.
 */
export function decodeEntities(s: string): string {
  if (!s || !s.includes('&') || !entityParser) return s;
  return entityParser.parseFromString(s, 'text/html').documentElement.textContent ?? s;
}
