/**
 * The archive's data. One hook, two sources:
 *
 *   demo  every post is already loaded, so filtering is synchronous and the
 *         list follows the search box as you type
 *   live  the server filters, sorts and pages (12 at a time). While a new
 *         query is on its way, the previous results stay up, dimmed.
 *
 * Pages loaded so far are kept per query for the visit, so coming back to
 * /blog from an article shows the same list, and the router can put the
 * scroll position back where it was.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { DataSource, Post } from '../lib/types';
import {
  activeCount,
  applyFilters,
  facetCounts,
  facetsOf,
  toSearch,
  type Facet,
  type FacetCounts,
  type Facets,
  type Filters,
} from '../lib/archive';
import { getArchiveFacets, queryArchive, type ArchivePage } from '../lib/api';

export const PAGE = 12;

const liveCache = new Map<string, ArchivePage>();
const demoPages = new Map<string, number>();
let liveFacets: Facets | null = null;
/** How many articles there are in all (live mode), once an unfiltered query has said so. */
let unfilteredTotal: number | null = null;

/** First pages in flight, per query: asking twice (StrictMode, a quick back-and-forth) costs one request. */
const inflight = new Map<string, Promise<ArchivePage>>();
function firstPage(key: string, filters: Filters): Promise<ArchivePage> {
  let p = inflight.get(key);
  if (!p) {
    p = queryArchive(filters, 1, PAGE).finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  return p;
}

export interface Archive {
  posts: Post[];
  total: number;
  /** loading: nothing to show yet. error: the query failed. */
  status: 'loading' | 'ready' | 'error';
  /** A newer query is on its way; the posts shown belong to the previous one. */
  stale: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  loadMore: () => void;
  retry: () => void;
  /** Every desk, with its total, in the stack's order. */
  desks: Facet[];
  /** What each option would show, given the other filters. */
  counts: FacetCounts;
}

interface LiveState {
  key: string;
  page: ArchivePage | null;
  status: 'loading' | 'ready' | 'error';
  loadingMore: boolean;
}

export function useArchive(filters: Filters, source: DataSource | null, posts: Post[] | null): Archive {
  const key = toSearch(filters);

  /* Demo: filter what's here. */
  const all = useMemo(
    () => (source === 'demo' && posts ? applyFilters(posts, filters) : null),
    // `key` is `filters`, serialised.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [source, posts, key],
  );
  const [pages, setPages] = useState(() => ({ key, n: demoPages.get(key) ?? 1 }));
  const n = pages.key === key ? pages.n : (demoPages.get(key) ?? 1);

  /* Live: ask the server. */
  const [live, setLive] = useState<LiveState>(() => {
    const hit = liveCache.get(key);
    return { key, page: hit ?? null, status: hit ? 'ready' : 'loading', loadingMore: false };
  });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (source !== 'live') return;
    const hit = liveCache.get(key);
    if (hit) {
      setLive({ key, page: hit, status: 'ready', loadingMore: false });
      return;
    }
    let stale = false;
    // Keep the previous page on screen (dimmed) until the new one arrives.
    setLive((s) => ({ ...s, key, status: 'loading', loadingMore: false }));
    firstPage(key, filters).then(
      (page) => {
        liveCache.set(key, page);
        if (activeCount(filters) === 0) unfilteredTotal = page.total;
        if (stale) return;
        setLive({ key, page, status: 'ready', loadingMore: false });
      },
      () => {
        if (!stale) setLive((s) => ({ ...s, key, status: 'error', loadingMore: false }));
      },
    );
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, key, attempt]);

  const busy = useRef(false);
  const loadMore = useCallback(() => {
    if (source === 'demo') {
      const next = n + 1;
      demoPages.set(key, next);
      setPages({ key, n: next });
      return;
    }
    const cur = liveCache.get(key);
    if (source !== 'live' || !cur || busy.current || cur.posts.length >= cur.total) return;
    busy.current = true;
    setLive((s) => (s.key === key ? { ...s, loadingMore: true } : s));
    queryArchive(filters, Math.floor(cur.posts.length / PAGE) + 1, PAGE)
      .then(
        (more) => {
          const seen = new Set(cur.posts.map((p) => p.id));
          const fresh = more.posts.filter((p) => !seen.has(p.id));
          // Nothing new came back (the list shifted underneath): stop offering more.
          const page = { posts: [...cur.posts, ...fresh], total: fresh.length ? more.total : cur.posts.length };
          liveCache.set(key, page);
          setLive((s) => (s.key === key ? { key, page, status: 'ready', loadingMore: false } : s));
        },
        () => {
          toast.error('Could not load more articles', { description: 'Check your connection and try again.' });
          setLive((s) => ({ ...s, loadingMore: false }));
        },
      )
      .finally(() => {
        busy.current = false;
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, key, n]);

  const retry = useCallback(() => setAttempt((a) => a + 1), []);

  /* Every desk and tag, with totals: the server's in live mode, counted here in demo mode. */
  const [serverFacets, setServerFacets] = useState(liveFacets);
  useEffect(() => {
    if (source !== 'live' || liveFacets) return;
    let gone = false;
    getArchiveFacets().then(
      (f) => {
        liveFacets = f;
        if (!gone) setServerFacets(f);
      },
      () => {},
    );
    return () => {
      gone = true;
    };
  }, [source]);
  const localFacets = useMemo(() => facetsOf(posts ?? []), [posts]);
  const totals: Facets =
    source === 'live' && serverFacets
      ? {
          desks: serverFacets.desks.length ? serverFacets.desks : localFacets.desks,
          tags: serverFacets.tags.length ? serverFacets.tags : localFacets.tags,
        }
      : localFacets;

  // Demo mode can count every option under the other filters.
  const faceted = useMemo(
    () => (source === 'demo' && posts ? facetCounts(posts, filters) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [source, posts, key],
  );

  const result = ((): Omit<Archive, 'desks' | 'counts' | 'loadMore' | 'retry'> => {
    if (source === 'demo' && all) {
      const shown = all.slice(0, n * PAGE);
      return { posts: shown, total: all.length, status: 'ready', stale: false, hasMore: shown.length < all.length, loadingMore: false };
    }
    if (source === 'live') {
      // A cached query shows at once, without waiting a frame for the effect.
      const hit = live.key !== key ? liveCache.get(key) : undefined;
      const page = hit ?? live.page;
      const pending = !hit && (live.key !== key || live.status === 'loading');
      if (!hit && live.key === key && live.status === 'error') {
        return { posts: [], total: 0, status: 'error', stale: false, hasMore: false, loadingMore: false };
      }
      if (!page) return { posts: [], total: 0, status: 'loading', stale: false, hasMore: false, loadingMore: false };
      return {
        posts: page.posts,
        total: page.total,
        status: 'ready',
        stale: pending,
        hasMore: !pending && page.posts.length < page.total,
        loadingMore: !hit && live.loadingMore,
      };
    }
    return { posts: [], total: 0, status: 'loading', stale: false, hasMore: false, loadingMore: false };
  })();

  // Live mode: the server only knows totals, and those are only the right
  // answer while nothing but desks is filtering. Otherwise counts stay hidden
  // rather than wrong. Tags come from the results on screen.
  const deskOnly = !filters.text && !filters.tag && filters.range === 'all';
  const counts: FacetCounts = faceted ?? {
    all: deskOnly ? unfilteredTotal : null,
    desks: deskOnly ? new Map(totals.desks.map((d) => [d.name.toLowerCase(), d.count])) : null,
    ranges: null,
    tags: activeCount(filters) === 0 ? totals.tags : facetsOf(result.posts).tags,
    tagScope: activeCount(filters) === 0 ? 'all' : 'results',
  };

  return { ...result, loadMore, retry, desks: totals.desks, counts };
}
