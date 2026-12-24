/**
 * /blog: the archive. Every article, with the old blog page's filters
 * (search, categories, date range, tag, sort, load more).
 *
 *   search      the big box up top; "/" from anywhere on the page
 *   desks       a shelf of tiles, the main way in, each with a live count
 *   toolbar     published, tag, sort, cards or list; and a sentence saying
 *               exactly what is showing
 *   results     three across on wide screens, rearranging as filters change
 *
 * The URL holds the state, in the old page's parameters, so old links work
 * and every view can be shared. No scroll-driven anything here: this page's
 * job is finding things fast.
 */
import { Fragment, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import clsx from 'clsx';
import { ArrowUp, Loader2, PenLine, Search, X } from 'lucide-react';
import type { Post } from '../lib/types';
import { useRouter } from '../lib/router';
import { useStore } from '../lib/store';
import { goWrite, useCanWrite, writingLabel } from '../lib/writing';
import { pluralize } from '../lib/format';
import { activeCount, effectiveSort, parseFilters, rangeLabel, toSearch, type Filters, type Sort } from '../lib/archive';
import { PAGE, useArchive, type Archive } from '../archive/useArchive';
import { DeskShelf } from '../archive/DeskShelf';
import { DateMenu, SortMenu, TagPicker, ViewToggle, type View } from '../archive/Toolbar';
import { ArchiveCard, ArchiveRow, CardSkeleton, RowSkeleton } from '../archive/ArchiveCard';
import { EASE_OUT, Kbd } from '../components/controls';
import { SITE_NAME } from '../lib/site';

const VIEW_KEY = '3z0-archive-view';

function readView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

export function Articles({ posts }: { posts: Post[] | null }) {
  const { search, replaceSearch, navigate } = useRouter();
  const source = useStore((s) => s.source);
  const canWrite = useCanWrite();
  const reduce = !!useReducedMotion();
  const filters = useMemo(() => parseFilters(search), [search]);

  /* ── The search box ───────────────────────────────────────────────
     Typed text is local; the URL gets it once typing pauses. `committed`
     is the last text this page wrote, so a URL change that didn't come
     from typing (Clear, back, a link) can be told apart and win.        */
  const [draft, setDraft] = useState(filters.text);
  const draftRef = useRef(draft);
  const committed = useRef(filters.text);
  const timer = useRef(0);

  useEffect(() => {
    if (filters.text !== committed.current) {
      committed.current = filters.text;
      draftRef.current = filters.text;
      setDraft(filters.text);
    }
  }, [filters.text]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const update = useCallback(
    (patch: Partial<Filters>) => {
      window.clearTimeout(timer.current);
      // Start from the URL as it is now, not this render's copy: a debounced write may have landed since.
      const next = { ...parseFilters(window.location.search), text: draftRef.current.trim().slice(0, 120), ...patch };
      if (patch.text !== undefined) {
        draftRef.current = patch.text;
        setDraft(patch.text);
      }
      committed.current = next.text;
      replaceSearch(toSearch(next));
    },
    [replaceSearch],
  );

  const type = (value: string) => {
    draftRef.current = value;
    setDraft(value);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => update({}), source === 'live' ? 350 : 250);
  };

  // Demo mode filters as you type; live mode waits for the URL (one request per pause).
  const typed = useDeferredValue(draft);
  const effective = useMemo<Filters>(
    () => (source === 'demo' ? { ...filters, text: typed.trim().slice(0, 120) } : filters),
    [source, filters, typed],
  );
  const archive = useArchive(effective, source, posts);
  const filtering = activeCount(effective) > 0;
  const clearAll = () => update({ text: '', desks: [], tag: '', range: 'all' });
  const onTag = useCallback(
    (tag: string) => update({ tag: effective.tag.toLowerCase() === tag.toLowerCase() ? '' : tag }),
    [update, effective.tag],
  );

  /* ── Layout preference ─────────────────────────────────────────── */
  const [view, setViewState] = useState<View>(readView);
  const setView = (v: View) => {
    setViewState(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* private mode: the choice lasts for this visit */
    }
  };

  /* ── A change made from deep in the list (a card's tag) brings the summary into view ── */
  const toolbarRef = useRef<HTMLDivElement>(null);
  const effKey = toSearch(effective);
  const prevKey = useRef(effKey);
  useEffect(() => {
    if (prevKey.current === effKey) return;
    prevKey.current = effKey;
    const el = toolbarRef.current;
    if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
  }, [effKey, reduce]);

  /* ── Mid-list, a pill leads back up to the filters ─────────────── */
  const shelfRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState(false);
  useEffect(() => {
    let raf = 0;
    const check = () => {
      raf = 0;
      const top = shelfRef.current?.getBoundingClientRect();
      const end = endRef.current?.getBoundingClientRect();
      setPill(!!top && !!end && top.bottom < 0 && end.top > window.innerHeight * 0.8);
    };
    const on = () => {
      if (!raf) raf = requestAnimationFrame(check);
    };
    check();
    window.addEventListener('scroll', on, { passive: true });
    window.addEventListener('resize', on);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', on);
      window.removeEventListener('resize', on);
    };
  }, []);

  const { total, status } = archive;
  const shown = archive.posts.length;
  const nextBatch = Math.min(PAGE, Math.max(0, total - shown));

  return (
    <div className="mx-auto max-w-6xl px-5 sm:px-6">
      {/* ── Header ─────────────────────────────────────────────────── */}
      <header className="pt-10 sm:pt-16">
        <div className="flex flex-wrap items-end gap-x-12 gap-y-5">
          <h1 className="display text-[clamp(3.1rem,8vw,6.25rem)] leading-[0.95] text-ink">All articles</h1>
          <p className="max-w-[40ch] pb-1.5 text-[15.5px] leading-relaxed text-ink-2 lg:ml-auto">
            Research notes, write-ups and build logs from the {SITE_NAME} community. Pick a desk, narrow by date or tag, or search for anything.
          </p>
        </div>

        <div
          role="search"
          className="group mt-9 flex h-14 items-center gap-3 rounded-lg bg-surface/70 px-4 ring-1 ring-line transition-shadow duration-150 focus-within:ring-2 focus-within:ring-brand-bright/60 sm:mt-11 sm:h-16 sm:px-5"
        >
          <Search className="size-5 shrink-0 text-ink-3 transition-colors duration-150 group-focus-within:text-signal" aria-hidden="true" />
          <label htmlFor="archive-search" className="sr-only">
            Search articles
          </label>
          <input
            id="archive-search"
            data-page-search=""
            type="search"
            value={draft}
            onChange={(e) => type(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                update({});
              } else if (e.key === 'Escape' && draft) {
                e.preventDefault();
                update({ text: '' });
              }
            }}
            placeholder="Search articles"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="search"
            className="min-w-0 flex-1 bg-transparent text-[16px] text-ink outline-none placeholder:text-ink-3 sm:text-[17px] [&::-webkit-search-cancel-button]:appearance-none"
          />
          {draft ? (
            <button
              type="button"
              onClick={() => update({ text: '' })}
              aria-label="Clear search"
              className="pressable grid size-8 shrink-0 place-items-center rounded-md text-ink-3 transition-colors duration-150 hover:bg-surface-2 hover:text-ink"
            >
              <X className="size-4" />
            </button>
          ) : (
            <span className="hidden shrink-0 sm:inline-flex" aria-hidden="true">
              <Kbd>/</Kbd>
            </span>
          )}
        </div>
      </header>

      {/* ── Desks ──────────────────────────────────────────────────── */}
      <div ref={shelfRef} className="mt-6 sm:mt-8">
        <DeskShelf desks={archive.desks} selected={effective.desks} counts={archive.counts} onChange={(desks) => update({ desks })} />
      </div>

      {/* ── What's showing, and the rest of the controls ───────────── */}
      <div ref={toolbarRef} className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-3 sm:mt-5">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 max-md:w-full">
          <p role="status" aria-live="polite" className="min-w-0 text-[14px] leading-relaxed text-ink-2 [&_b]:font-medium [&_b]:text-ink">
            <Summary archive={archive} filters={effective} />
          </p>
          {filtering && status !== 'loading' && (
            <button
              type="button"
              onClick={clearAll}
              className="text-[13px] text-ink-3 underline-offset-4 transition-colors duration-150 hover:text-ink hover:underline"
            >
              Clear filters
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 md:ml-auto">
          <DateMenu value={effective.range} counts={archive.counts} onChange={(range) => update({ range })} />
          <TagPicker tag={effective.tag} counts={archive.counts} onChange={(tag) => update({ tag })} />
          <SortMenu value={effectiveSort(effective)} searching={!!effective.text} onChange={(sort: Sort) => update({ sort })} />
          <ViewToggle view={view} onChange={setView} />
        </div>
      </div>

      {/* ── Results ────────────────────────────────────────────────── */}
      <section aria-label="Results" className={clsx('mt-6 transition-opacity duration-200', archive.stale && 'opacity-50')} aria-busy={archive.stale || status === 'loading'}>
        {status === 'loading' ? (
          view === 'grid' ? (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {Array.from({ length: 6 }, (_, i) => (
                <CardSkeleton key={i} />
              ))}
            </div>
          ) : (
            <div className="border-t border-line">
              {Array.from({ length: 5 }, (_, i) => (
                <RowSkeleton key={i} />
              ))}
            </div>
          )
        ) : status === 'error' ? (
          <Notice title="The archive didn’t load.">
            <p>The server didn’t answer. Try again in a moment.</p>
            <button type="button" onClick={archive.retry} className={BUTTON}>
              Try again
            </button>
          </Notice>
        ) : shown === 0 ? (
          filtering ? (
            <Notice title="No articles match.">
              <p>Try another desk or a wider date range, or clear the filters.</p>
              <button type="button" onClick={clearAll} className={BUTTON}>
                Clear filters
              </button>
            </Notice>
          ) : (
            <Notice title="Nothing published yet.">
              <p>The first write-up will appear here.</p>
              <button type="button" onClick={() => goWrite(canWrite, navigate)} className={BUTTON}>
                <PenLine className="size-4" aria-hidden="true" /> {writingLabel(canWrite)}
              </button>
            </Notice>
          )
        ) : (
          // Keyed by view: switching cards and list swaps the whole list at once, without animating every item.
          <ul key={view} className={clsx('relative', view === 'grid' ? 'grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3' : 'border-t border-line')}>
            <AnimatePresence initial={false} mode="popLayout">
              {archive.posts.map((p) => (
                <motion.li
                  key={p.slug}
                  layout={!reduce}
                  initial={reduce ? false : { opacity: 0, scale: 0.97 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={reduce ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, scale: 0.97, transition: { duration: 0.14 } }}
                  transition={{ duration: 0.26, ease: EASE_OUT, layout: { duration: 0.38, ease: EASE_OUT } }}
                >
                  {view === 'grid' ? (
                    <ArchiveCard post={p} query={effective.text} activeTag={effective.tag} onTag={onTag} />
                  ) : (
                    <ArchiveRow post={p} query={effective.text} activeTag={effective.tag} onTag={onTag} />
                  )}
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        )}

        {archive.hasMore && (
          <div className="mt-10 flex flex-col items-center gap-3">
            <button type="button" onClick={archive.loadMore} disabled={archive.loadingMore} className={clsx(BUTTON, 'mt-0 h-11 px-5 text-[15px]')}>
              {archive.loadingMore && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              {archive.loadingMore ? 'Loading…' : `Load ${nextBatch} more`}
            </button>
            <p className="text-[13px] text-ink-3">
              Showing {shown} of {total}
            </p>
          </div>
        )}
        <div ref={endRef} aria-hidden="true" />
      </section>

      <button
        type="button"
        onClick={() => shelfRef.current?.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' })}
        tabIndex={pill ? 0 : -1}
        aria-hidden={!pill}
        className={clsx(
          'pressable fixed bottom-5 left-1/2 z-30 inline-flex h-11 -translate-x-1/2 items-center gap-2 rounded-full bg-ink pl-4 pr-5 text-[14px] font-medium text-bg shadow-[var(--shadow-pop)] transition-[opacity,translate] duration-300 ease-[var(--ease-out)]',
          pill ? 'opacity-100' : 'pointer-events-none translate-y-3 opacity-0 motion-reduce:translate-y-0',
        )}
      >
        <ArrowUp className="size-4" aria-hidden="true" />
        Filters
        {filtering && (
          <span className="grid h-5 min-w-5 place-items-center rounded-full bg-signal px-1 font-mono text-[11px] text-bg">{activeCount(effective)}</span>
        )}
      </button>
    </div>
  );
}

/** One sentence that says exactly what is on screen: "6 articles in Networking, from the last 30 days". */
function Summary({ archive, filters: f }: { archive: Archive; filters: Filters }) {
  const { status, total } = archive;
  const shown = archive.posts.length;
  if (status === 'loading') return <>Loading articles…</>;
  if (status === 'error') return <>Articles didn’t load</>;
  const noun = pluralize(total, 'article');
  const lead =
    shown < total ? (
      <>
        Showing <b>{shown}</b> of <b>{total}</b> {noun}
      </>
    ) : (
      <>
        <b>{total}</b> {noun}
      </>
    );
  const parts: ReactNode[] = [];
  if (f.desks.length === 1) parts.push(<>in <b>{f.desks[0]}</b></>);
  else if (f.desks.length === 2)
    parts.push(
      <>
        in <b>{f.desks[0]}</b> and <b>{f.desks[1]}</b>
      </>,
    );
  else if (f.desks.length > 2) parts.push(<>in <b>{f.desks.length} desks</b></>);
  if (f.range !== 'all') parts.push(<>from the <b>{rangeLabel(f.range).toLowerCase()}</b></>);
  if (f.tag) parts.push(<>tagged <b>#{f.tag}</b></>);
  if (f.text) parts.push(<>matching <b>“{f.text}”</b></>);
  return (
    <>
      {lead}
      {parts.map((p, i) => (
        <Fragment key={i}>
          {i === 0 ? ' ' : ', '}
          {p}
        </Fragment>
      ))}
    </>
  );
}

const BUTTON =
  'pressable mt-5 inline-flex h-10 items-center gap-2 rounded-md px-4 text-[14px] font-medium text-ink ring-1 ring-line-strong transition-colors duration-150 hover:bg-surface-2 disabled:opacity-60';

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-md px-6 py-16 text-center ring-1 ring-line">
      <p className="display text-[2rem] leading-tight text-ink">{title}</p>
      <div className="mx-auto mt-2 max-w-[44ch] text-[14.5px] leading-relaxed text-ink-3">{children}</div>
    </div>
  );
}
