/**
 * Scene 5, Explore: the index. Every article as a row in a file listing: its
 * designation, title, desk, date and reading time. Filter by desk, search
 * across titles, excerpts, tags, authors and file IDs, sort by date or reads.
 * The landing page shows the newest few; /articles shows all of them.
 */
import { useDeferredValue, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import clsx from 'clsx';
import { ArrowUpRight, Search, X } from 'lucide-react';
import type { Post } from '../lib/types';
import { categoriesOf, sameDesk } from '../lib/archive';
import { fileDate, fileOf } from '../lib/files';
import { compactNumber } from '../lib/format';
import { Link, paths, useRouter } from '../lib/router';

type Sort = 'newest' | 'read';

export function FileIndex({
  posts,
  limit,
  id = 'index',
  title = 'The index',
  tag = '06 / Explore',
  as: Heading = 'h2',
}: {
  posts: Post[] | null;
  limit?: number;
  id?: string;
  title?: string;
  tag?: string;
  as?: 'h1' | 'h2';
}) {
  const { navigate } = useRouter();
  const [desk, setDesk] = useState('All');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('newest');
  const q = useDeferredValue(query.trim().toLowerCase());
  const reduce = useReducedMotion();

  const desks = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of posts ?? []) {
      for (const c of categoriesOf(p.category)) counts.set(c, (counts.get(c) ?? 0) + 1);
    }
    const names = [...counts.keys()].sort((a, b) => a.localeCompare(b));
    return [{ name: 'All', count: posts?.length ?? 0 }, ...names.map((c) => ({ name: c, count: counts.get(c)! }))];
  }, [posts]);

  const rows = useMemo(() => {
    const list = (posts ?? []).filter((p) => {
      if (desk !== 'All' && !categoriesOf(p.category).some((c) => sameDesk(c, desk))) return false;
      if (!q) return true;
      const f = fileOf(p);
      return [p.title, p.excerpt, p.category, p.author.displayName, p.author.username, f.id, ...p.tags].some((s) => s.toLowerCase().includes(q));
    });
    list.sort((a, b) => (sort === 'read' ? b.views - a.views : +new Date(b.publishedAt) - +new Date(a.publishedAt)));
    return list;
  }, [posts, desk, q, sort]);

  const shown = limit ? rows.slice(0, limit) : rows;
  const filtered = desk !== 'All' || !!q;

  return (
    <section id={id} aria-labelledby={`${id}-title`} className="relative">
      <div className="mx-auto max-w-6xl px-5 sm:px-6">
        <div className="flex flex-wrap items-end gap-x-8 gap-y-4">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-signal">{tag}</p>
            <Heading id={`${id}-title`} className="display mt-4 text-[clamp(2.6rem,5vw,4.4rem)] leading-[1.02] text-ink">
              {title}
            </Heading>
          </div>
          <p className="max-w-[40ch] pb-2 text-[15px] leading-relaxed text-ink-2 md:ml-auto">
            Every file, newest first. Filter by desk, or search titles, tags, authors and file IDs.
          </p>
        </div>

        {/* Controls */}
        <div className="mt-10 flex flex-col gap-4 lg:flex-row lg:items-center">
          <label className="group relative flex h-11 min-w-0 items-center gap-2.5 rounded-md bg-surface/70 px-3.5 ring-1 ring-line transition-shadow focus-within:ring-brand-bright/60 lg:w-80">
            <Search className="size-4 shrink-0 text-ink-3" aria-hidden="true" />
            <span className="font-mono text-[13px] text-signal" aria-hidden="true">
              &gt;
            </span>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  navigate(paths.search(query.trim() || undefined));
                }
              }}
              placeholder="search the index"
              aria-label="Search the index"
              className="min-w-0 flex-1 bg-transparent font-mono text-[14px] text-ink outline-none placeholder:text-ink-3"
            />
            {query && (
              <button type="button" onClick={() => setQuery('')} aria-label="Clear search" className="grid size-6 place-items-center rounded text-ink-3 hover:text-ink">
                <X className="size-3.5" />
              </button>
            )}
          </label>
          <div className="relative -mx-1 flex gap-1.5 overflow-x-auto px-1 [scrollbar-width:none]" role="group" aria-label="Filter by desk">
            {desks.map((d) => (
              <button
                key={d.name}
                type="button"
                aria-pressed={desk === d.name}
                onClick={() => setDesk(d.name)}
                className={clsx(
                  'pressable inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-3 text-[13px] ring-1 transition-colors duration-150',
                  desk === d.name ? 'bg-ink text-bg ring-ink' : 'text-ink-2 ring-line hover:text-ink hover:ring-line-strong',
                )}
              >
                {d.name}
                <span className={clsx('font-mono text-[10.5px]', desk === d.name ? 'text-bg/60' : 'text-ink-3')}>{d.count}</span>
              </button>
            ))}
          </div>
          <div className="flex shrink-0 items-center gap-1 lg:ml-auto" role="group" aria-label="Sort">
            {(['newest', 'read'] as const).map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={sort === s}
                onClick={() => setSort(s)}
                className={clsx('h-9 rounded-md px-3 font-mono text-[11px] uppercase tracking-[0.14em] transition-colors', sort === s ? 'text-ink' : 'text-ink-3 hover:text-ink-2')}
              >
                {s === 'newest' ? 'Newest' : 'Most read'}
              </button>
            ))}
          </div>
        </div>

        {/* Listing */}
        <div className="mt-6 border-t border-line">
          <div
            className="hidden grid-cols-[9.5rem_minmax(0,1fr)_11rem_7.5rem_4.5rem_1.5rem] gap-6 border-b border-line py-3 font-mono text-[10px] uppercase tracking-[0.16em] text-ink-3 md:grid"
            aria-hidden="true"
          >
            <span>File</span>
            <span>Title</span>
            <span>Desk</span>
            <span>Filed</span>
            <span className="text-right">Read</span>
            <span />
          </div>
          {!posts ? (
            <div className="space-y-px py-2" aria-busy="true" aria-label="Loading the index">
              {Array.from({ length: 5 }, (_, i) => (
                <div key={i} className="h-16 animate-pulse bg-surface/60" />
              ))}
            </div>
          ) : shown.length === 0 ? (
            <div className="py-16 text-center">
              <p className="text-ink-2">No files match{q ? ` “${query.trim()}”` : ''}{desk !== 'All' ? ` in ${desk}` : ''}.</p>
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setDesk('All');
                }}
                className="pressable mt-4 h-9 rounded-md px-4 text-sm text-ink ring-1 ring-line-strong hover:bg-surface-2"
              >
                Clear filters
              </button>
            </div>
          ) : (
            <ul>
              <AnimatePresence initial={false} mode="popLayout">
                {shown.map((p) => {
                  const f = fileOf(p);
                  return (
                    <motion.li
                      key={p.slug}
                      layout={!reduce}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0, transition: { duration: 0.12 } }}
                      transition={{ duration: 0.2, layout: { duration: 0.25, ease: [0.23, 1, 0.32, 1] } }}
                      className="index-row group relative border-b border-line"
                    >
                      <div className="grid grid-cols-1 gap-x-6 gap-y-1.5 py-5 md:grid-cols-[9.5rem_minmax(0,1fr)_11rem_7.5rem_4.5rem_1.5rem] md:items-baseline">
                        <span className="font-mono text-[11.5px] tracking-[0.06em] text-signal">
                          {f.id}
                          {f.isNew && <span className="ml-2 text-[10px] uppercase tracking-[0.14em] text-ink-2 md:hidden">New</span>}
                        </span>
                        <span className="min-w-0">
                          <Link
                            to={paths.post(p.slug)}
                            className="index-title block text-[17px] font-medium leading-snug text-ink outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand-bright"
                          >
                            {p.title}
                          </Link>
                          <span className="mt-1 block truncate text-[13.5px] text-ink-3">{p.excerpt}</span>
                          <span className="relative z-20 mt-1 block truncate text-[12.5px] text-ink-3">
                            {/* Above the row's stretched link (z-10): author opens the profile. */}
                            <Link to={paths.profile(p.author.username)} className="relative z-20 transition-colors duration-150 hover:text-ink">
                              {p.author.displayName}
                            </Link>
                            {p.coauthors && p.coauthors.length > 0 && (
                              <span>
                                {' '}
                                with{' '}
                                {p.coauthors.map((c, i) => (
                                  <span key={c.username}>
                                    {i > 0 && ', '}
                                    <Link to={paths.profile(c.username)} className="relative z-20 transition-colors duration-150 hover:text-ink">
                                      {c.displayName}
                                    </Link>
                                  </span>
                                ))}
                              </span>
                            )}
                          </span>
                        </span>
                        <span className="text-[13px] text-ink-2 max-md:hidden">{p.category}</span>
                        <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-ink-3 max-md:hidden">{fileDate(p.publishedAt)}</span>
                        <span className="text-right font-mono text-[11px] text-ink-3 max-md:hidden">{p.readMinutes} min</span>
                        <ArrowUpRight className="size-4 text-ink-3 transition-[transform,color] duration-200 group-hover:translate-x-0.5 group-hover:text-signal max-md:hidden" aria-hidden="true" />
                        <span className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-ink-3 md:hidden">
                          {p.category} · {fileDate(p.publishedAt)} · {p.readMinutes} min · {compactNumber(p.views)} reads
                        </span>
                      </div>
                    </motion.li>
                  );
                })}
              </AnimatePresence>
            </ul>
          )}
        </div>

        {limit && posts && (
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <Link
              to={paths.articles({ category: desk !== 'All' ? desk : undefined, search: query.trim() || undefined })}
              className="pressable inline-flex h-11 items-center gap-2 rounded-md bg-ink px-5 text-[15px] font-medium text-bg"
            >
              {filtered ? 'Open these in the archive' : 'Browse all articles'}{' '}
              <span className="font-mono text-[12px] text-bg/60">{rows.length}</span>
            </Link>
            {filtered && rows.length > shown.length && (
              <span className="text-[13px] text-ink-3">
                Showing {shown.length} of {rows.length} matches
              </span>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
