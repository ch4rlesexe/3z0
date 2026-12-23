/**
 * The archive's filters, shared by the /blog page and its data layer.
 *
 * The URL is the source of truth, and it speaks the old site's dialect:
 * /blog?search=…&categories=A,B&tag=…&date_range=30d&sort=most_views, plus
 * the single ?category=… older links used. A link into the old blog page
 * works here unchanged, and every filtered view is a shareable URL.
 *
 * In live mode the server filters (GET /api/posts takes these same
 * parameters). In demo mode they run here, with the server's semantics:
 * categories match any of, a tag matches by substring, and a date range
 * counts back in days from now.
 */
import type { Post } from './types';
import { deskOf, fileOf } from './files';

export const SORTS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'relevance', label: 'Most relevant' },
  { value: 'most_reactions', label: 'Most reactions' },
  { value: 'most_views', label: 'Most views' },
  { value: 'most_comments', label: 'Most comments' },
  { value: 'oldest', label: 'Oldest first' },
] as const;
export type Sort = (typeof SORTS)[number]['value'];

export const RANGES = [
  { value: 'all', label: 'Any time', days: 0 },
  { value: '7d', label: 'Last 7 days', days: 7 },
  { value: '30d', label: 'Last 30 days', days: 30 },
  { value: '90d', label: 'Last 90 days', days: 90 },
  { value: '1y', label: 'Last year', days: 365 },
] as const;
export type Range = (typeof RANGES)[number]['value'];

export interface Filters {
  text: string;
  desks: string[];
  tag: string;
  range: Range;
  sort: Sort;
}

export interface Facet {
  name: string;
  count: number;
}

export interface Facets {
  desks: Facet[];
  tags: Facet[];
}

export const NO_FILTERS: Filters = { text: '', desks: [], tag: '', range: 'all', sort: 'newest' };

const isSort = (v: string | null): v is Sort => SORTS.some((s) => s.value === v);
const isRange = (v: string | null): v is Range => RANGES.some((r) => r.value === v);

/** A post's categories. The API joins several with commas ("Networking,Cybersecurity"). */
export function categoriesOf(category: string): string[] {
  return category
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean);
}

export const sameDesk = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function parseFilters(search: string): Filters {
  const p = new URLSearchParams(search);
  const list = p.get('categories') ?? p.get('category') ?? '';
  const sort = p.get('sort');
  const range = p.get('date_range');
  const desks: string[] = [];
  for (const d of categoriesOf(list)) if (d.toLowerCase() !== 'all' && !desks.some((x) => sameDesk(x, d))) desks.push(d);
  return {
    text: (p.get('search') ?? p.get('q') ?? '').trim().slice(0, 120),
    desks,
    tag: (p.get('tag') ?? '').trim().replace(/^#/, '').slice(0, 60),
    range: isRange(range) ? range : 'all',
    sort: isSort(sort) ? sort : 'newest',
  };
}

/** Back to a query string, defaults left out, parameters named as the old page named them. */
export function toSearch(f: Filters): string {
  const p = new URLSearchParams();
  if (f.desks.length) p.set('categories', f.desks.join(','));
  if (f.text.trim()) p.set('search', f.text.trim());
  if (f.sort !== 'newest') p.set('sort', f.sort);
  if (f.tag.trim()) p.set('tag', f.tag.trim());
  if (f.range !== 'all') p.set('date_range', f.range);
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** "Most relevant" only means something while searching; otherwise it is newest first. */
export function effectiveSort(f: Filters): Sort {
  return f.sort === 'relevance' && !f.text.trim() ? 'newest' : f.sort;
}

/** Filters that narrow the list (sorting doesn't count). */
export function activeCount(f: Filters): number {
  return f.desks.length + (f.tag ? 1 : 0) + (f.range !== 'all' ? 1 : 0) + (f.text ? 1 : 0);
}

export const rangeLabel = (r: Range) => RANGES.find((x) => x.value === r)!.label;

export function reactionTotal(p: Post): number {
  let n = 0;
  for (const v of Object.values(p.reactions)) n += v;
  return n;
}

/* ─── Demo mode: the same filters, run here ──────────────────────────── */

const plainText = new WeakMap<Post, string>();
function bodyOf(p: Post): string {
  let t = plainText.get(p);
  if (t === undefined) {
    t = p.contentHtml.replace(/<[^>]+>/g, ' ').toLowerCase();
    plainText.set(p, t);
  }
  return t;
}

/** How well a post matches a search. 0 means it doesn't. */
function relevance(p: Post, q: string): number {
  const has = (s: string) => s.toLowerCase().includes(q);
  let s = 0;
  if (has(p.title)) s += 6;
  if (has(fileOf(p).id)) s += 6;
  if (p.tags.some((t) => t.toLowerCase() === q)) s += 4;
  else if (p.tags.some(has)) s += 2;
  if (has(p.excerpt)) s += 2;
  if (has(p.category)) s += 1;
  if (has(p.author.displayName) || has(p.author.username)) s += 1;
  if (!s && bodyOf(p).includes(q)) s = 1;
  return s;
}

const DAY = 86_400_000;

export function applyFilters(posts: Post[], f: Filters, now = Date.now()): Post[] {
  const q = f.text.trim().toLowerCase();
  const tag = f.tag.trim().toLowerCase();
  const days = RANGES.find((r) => r.value === f.range)!.days;
  const since = days ? now - days * DAY : -Infinity;
  const hits: { p: Post; score: number; t: number }[] = [];
  for (const p of posts) {
    if (f.desks.length && !categoriesOf(p.category).some((c) => f.desks.some((d) => sameDesk(c, d)))) continue;
    if (tag && !p.tags.some((t) => t.toLowerCase().includes(tag))) continue;
    const t = new Date(p.publishedAt).getTime();
    if (t < since) continue;
    const score = q ? relevance(p, q) : 0;
    if (q && !score) continue;
    hits.push({ p, score, t });
  }
  const sort = effectiveSort(f);
  hits.sort((a, b) => {
    switch (sort) {
      case 'oldest':
        return a.t - b.t;
      case 'relevance':
        return b.score - a.score || b.t - a.t;
      case 'most_reactions':
        return reactionTotal(b.p) - reactionTotal(a.p) || b.t - a.t;
      case 'most_views':
        return b.p.views - a.p.views || b.t - a.t;
      case 'most_comments':
        return b.p.commentCount - a.p.commentCount || b.t - a.t;
      default:
        return b.t - a.t;
    }
  });
  return hits.map((h) => h.p);
}

/**
 * Counts that answer "what would I get if I picked this?": each desk counted
 * under every other filter, each date range under every other filter, and the
 * tags among the posts the other filters leave. `null` where a count isn't
 * known (live mode, when the server can't say).
 */
export interface FacetCounts {
  /** Matches with no desk picked. */
  all: number | null;
  /** Per desk, keyed by lower-cased name. */
  desks: Map<string, number> | null;
  ranges: Record<Range, number> | null;
  tags: Facet[];
  /** Whether `tags` are the tags of the current results, or across everything. */
  tagScope: 'results' | 'all';
}

export function facetCounts(posts: Post[], f: Filters, now = Date.now()): FacetCounts {
  const others = (patch: Partial<Filters>) => applyFilters(posts, { ...f, ...patch, sort: 'newest' }, now);
  const noDesk = others({ desks: [] });
  const desks = new Map<string, number>();
  for (const p of noDesk) for (const c of categoriesOf(p.category)) desks.set(c.toLowerCase(), (desks.get(c.toLowerCase()) ?? 0) + 1);
  const anyTime = others({ range: 'all' });
  const ranges = {} as Record<Range, number>;
  for (const r of RANGES) {
    const since = r.days ? now - r.days * DAY : -Infinity;
    ranges[r.value] = anyTime.filter((p) => new Date(p.publishedAt).getTime() >= since).length;
  }
  const narrowed = f.desks.length > 0 || !!f.text || f.range !== 'all';
  return { all: noDesk.length, desks, ranges, tags: facetsOf(others({ tag: '' })).tags, tagScope: narrowed ? 'results' : 'all' };
}

/** Desk and tag counts across a set of posts (demo mode, or a live fallback). */
export function facetsOf(posts: Post[]): Facets {
  const desks = new Map<string, number>();
  const tags = new Map<string, number>();
  for (const p of posts) {
    for (const c of categoriesOf(p.category)) desks.set(c, (desks.get(c) ?? 0) + 1);
    for (const t of new Set(p.tags)) tags.set(t, (tags.get(t) ?? 0) + 1);
  }
  return {
    desks: orderDesks([...desks].map(([name, count]) => ({ name, count }))),
    tags: [...tags]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
  };
}

/** Desks in the order of the stack: the surface first, the kernel last. */
export function orderDesks(list: Facet[]): Facet[] {
  return [...list].sort((a, b) => deskOf(a.name).layer - deskOf(b.name).layer || a.name.localeCompare(b.name));
}
