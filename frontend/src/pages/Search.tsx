/**
 * /search?q=&tab=all|posts|users — one box for articles and people.
 *
 * The URL holds the query and the tab (written in place as you type, so a
 * search can be shared and survives a reload). Articles come from the same
 * list API as the archive, people from /api/users/search (two characters or
 * more). Both are fetched once per query, so switching tabs is instant.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowRight, BadgeCheck, Search as SearchIcon, SearchX, UserRound, X } from 'lucide-react';
import clsx from 'clsx';
import { SITE_NAME } from '../lib/site';
import type { Author, Post } from '../lib/types';
import { MIN_PEOPLE_QUERY, searchPeople, searchPosts } from '../lib/api-site';
import { ApiError } from '../lib/api';
import { trackSearch } from '../lib/analytics';
import { pluralize } from '../lib/format';
import { Link, paths, useRouter } from '../lib/router';
import { useStore } from '../lib/store';
import { POSTS, USERS } from '../lib/mock';
import { ArchiveRow, Highlight, RowSkeleton } from '../archive/ArchiveCard';
import { Avatar, Button, EmptyState, ErrorState, Eyebrow, Notice, Tabs } from '../ui/kit';

type Tab = 'all' | 'posts' | 'users';

const PAGE = 20;
const ALL_POSTS = 10;
const ALL_PEOPLE = 6;
const PEOPLE_MAX = 50;

const PLACEHOLDER: Record<Tab, string> = {
  all: 'Search articles and people',
  posts: 'Search articles by title, topic or tag',
  users: 'Search people by name or username',
};

const parseTab = (v: string | null): Tab => (v === 'posts' || v === 'users' ? v : 'all');
const queryString = (q: string, tab: Tab) => paths.search(q || undefined, tab).slice('/search'.length);

interface Results {
  q: string;
  posts: Post[];
  total: number;
  hasNext: boolean;
  page: number;
  postsError: boolean;
  people: Author[];
  peopleLimit: number;
  peopleError: boolean;
  peopleNeedsSignIn: boolean;
}

/* Demo mode (no API): search the sample data with the same rules. */
function demoResults(q: string): Results {
  const n = q.toLowerCase();
  const posts = (import.meta.env.DEV ? POSTS : []).filter((p) => [p.title, p.excerpt, p.category, ...p.tags].some((s) => s.toLowerCase().includes(n)));
  const people =
    q.length >= MIN_PEOPLE_QUERY
      ? Object.values(import.meta.env.DEV ? USERS : {}).filter((u) => u.username.toLowerCase().includes(n) || u.displayName.toLowerCase().includes(n))
      : [];
  return { q, posts, total: posts.length, hasNext: false, page: 1, postsError: false, people, peopleLimit: PAGE, peopleError: false, peopleNeedsSignIn: false };
}

function PersonCard({ user, query, onResultClick }: { user: Author; query: string; onResultClick?: () => void }) {
  const bio = user.bio?.trim() ? (user.bio.trim().length > 100 ? `${user.bio.trim().slice(0, 100).trimEnd()}…` : user.bio.trim()) : '';
  return (
    <li>
      <Link
        to={paths.profile(user.username)}
        onClick={onResultClick}
        className="group flex items-center gap-3.5 rounded-2xl bg-surface/60 p-4 ring-1 ring-line transition-[background-color,box-shadow] duration-150 hover:bg-surface hover:ring-line-strong"
      >
        <Avatar src={user.avatarUrl} name={user.displayName || user.username} size={44} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 truncate text-[15px] font-medium text-ink">
            <span className="truncate">
              <Highlight text={user.displayName || user.username} query={query} />
            </span>
            {user.isVerified && <BadgeCheck className="size-4 shrink-0 text-signal" aria-label="Verified" />}
          </span>
          <span className="block truncate font-mono text-[12px] text-ink-3">
            @<Highlight text={user.username} query={query} />
          </span>
          {bio && <span className="mt-1 block text-[13px] leading-snug text-ink-3">{bio}</span>}
        </span>
        <ArrowRight
          className="ml-auto size-4 shrink-0 text-ink-3 transition-[transform,color] duration-200 group-hover:translate-x-0.5 group-hover:text-signal"
          aria-hidden="true"
        />
      </Link>
    </li>
  );
}

function PeopleSkeleton({ n = 3 }: { n?: number }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <li key={i} className="flex items-center gap-3.5 rounded-2xl bg-surface/60 p-4 ring-1 ring-line">
          <span className="size-11 shrink-0 animate-pulse rounded-full bg-surface-2" />
          <span className="flex-1 space-y-2">
            <span className="block h-3.5 w-2/3 animate-pulse rounded bg-surface-2" />
            <span className="block h-3 w-1/3 animate-pulse rounded bg-surface-2" />
          </span>
        </li>
      ))}
    </ul>
  );
}

function SectionHead({ id, title, count, action }: { id: string; title: string; count?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <h2 id={id} className="text-[17px] font-medium tracking-tight text-ink">
        {title}
      </h2>
      {count != null && <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-ink-3">{count}</span>}
      {action && <span className="ml-auto">{action}</span>}
    </div>
  );
}

function MoreButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1 text-[13.5px] text-ink-2 transition-colors duration-150 hover:text-ink"
    >
      {children} <ArrowRight className="size-3.5" aria-hidden="true" />
    </button>
  );
}

export function SearchPage() {
  const { search, replaceSearch, navigate } = useRouter();
  const live = useStore((s) => s.source !== 'demo');
  const me = useStore((s) => s.me);
  const setSignInOpen = useStore((s) => s.setSignInOpen);
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const urlQ = (params.get('q') ?? '').trim().slice(0, 120);
  const tab = parseTab(params.get('tab'));

  const [draft, setDraft] = useState(urlQ);
  const [results, setResults] = useState<Results | null>(null);
  const [loading, setLoading] = useState(false);
  const [moreBusy, setMoreBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const written = useRef(urlQ);
  const request = useRef(0);

  // Back/forward (or a link) changed the query: show it in the box.
  useEffect(() => {
    if (urlQ !== written.current) {
      written.current = urlQ;
      setDraft(urlQ);
    }
  }, [urlQ]);

  const commit = useCallback(
    (text: string, nextTab: Tab = tab) => {
      const q = text.trim().slice(0, 120);
      written.current = q;
      replaceSearch(queryString(q, nextTab));
    },
    [replaceSearch, tab],
  );

  // Typing settles for 300 ms, then the URL (and the search) follows.
  useEffect(() => {
    if (draft.trim().slice(0, 120) === urlQ) return;
    const t = window.setTimeout(() => commit(draft), 300);
    return () => window.clearTimeout(t);
  }, [draft, urlQ, commit]);

  useEffect(() => {
    document.title = urlQ ? `“${urlQ}” · Search · ${SITE_NAME}` : `Search · ${SITE_NAME}`;
  }, [urlQ]);

  // One fetch per query, for every tab.
  useEffect(() => {
    const q = urlQ;
    const id = ++request.current;
    if (!q) {
      setResults(null);
      setLoading(false);
      return;
    }
    if (!live) {
      const demo = demoResults(q);
      setResults(demo);
      trackSearch(q, demo.total + demo.people.length);
      setLoading(false);
      return;
    }
    setLoading(true);
    void Promise.allSettled([searchPosts(q, PAGE, 1), searchPeople(q, PAGE)]).then(([p, u]) => {
      if (id !== request.current) return;
      const people = u.status === 'fulfilled' ? u.value : [];
      const total = p.status === 'fulfilled' ? p.value.total : 0;
      const peopleNeedsSignIn =
        u.status === 'rejected' && u.reason instanceof ApiError && u.reason.status === 401 && !useStore.getState().me;
      setResults({
        q,
        posts: p.status === 'fulfilled' ? p.value.posts : [],
        total,
        hasNext: p.status === 'fulfilled' ? p.value.hasNext : false,
        page: 1,
        postsError: p.status === 'rejected',
        people,
        peopleLimit: PAGE,
        peopleError: u.status === 'rejected',
        peopleNeedsSignIn,
      });
      trackSearch(q, total + people.length);
      setLoading(false);
    });
  }, [urlQ, live, tick]);

  const morePosts = async () => {
    if (!results || moreBusy) return;
    const id = request.current;
    setMoreBusy(true);
    try {
      const next = await searchPosts(results.q, PAGE, results.page + 1);
      if (id !== request.current) return;
      setResults((r) => {
        if (!r) return r;
        const seen = new Set(r.posts.map((p) => p.id));
        return { ...r, posts: [...r.posts, ...next.posts.filter((p) => !seen.has(p.id))], hasNext: next.hasNext, page: r.page + 1 };
      });
    } catch {
      if (id === request.current) setResults((r) => (r ? { ...r, hasNext: true } : r));
    } finally {
      setMoreBusy(false);
    }
  };

  const morePeople = async () => {
    if (!results || moreBusy) return;
    const id = request.current;
    setMoreBusy(true);
    try {
      const people = await searchPeople(results.q, PEOPLE_MAX);
      if (id !== request.current) return;
      setResults((r) => (r ? { ...r, people, peopleLimit: PEOPLE_MAX } : r));
    } catch {
      /* keep what is shown */
    } finally {
      setMoreBusy(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    commit(draft);
  };

  const setTab = (t: Tab) => commit(draft, t);
  const clear = () => {
    setDraft('');
    commit('');
    input.current?.focus();
  };
  const onTag = (tag: string) => navigate(paths.articles({ tag }));

  const q = urlQ;
  // While a new query loads, the previous results stay on screen, dimmed.
  const busy = loading || (!!results && results.q !== q);
  const r = q ? results : null;
  const shortForPeople = q.length > 0 && q.length < MIN_PEOPLE_QUERY;
  const peopleCount = r ? (r.people.length >= r.peopleLimit ? `${r.people.length}+` : String(r.people.length)) : undefined;

  const tabs: { value: Tab; label: ReactNode; count?: number }[] = [
    { value: 'all', label: 'All' },
    { value: 'posts', label: 'Posts', count: r && !r.postsError ? r.total : undefined },
    { value: 'users', label: 'People', count: r && !r.peopleError && !shortForPeople ? r.people.length : undefined },
  ];

  let status = '';
  if (q && r) {
    const parts: string[] = [];
    if (!r.postsError) parts.push(`${r.total.toLocaleString()} ${pluralize(r.total, 'post')}`);
    if (!r.peopleError && !shortForPeople) parts.push(`${peopleCount} ${pluralize(r.people.length, 'person', 'people')}`);
    status = parts.length ? `${parts.join(' and ')} for “${q}”` : '';
  }

  const onResultClick = () => {
    if (r) trackSearch(q, r.total + r.people.length, true);
  };

  const peopleSignInPrompt = r?.peopleNeedsSignIn && !me && (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface/60 p-4 ring-1 ring-line">
      <p className="text-[14.5px] text-ink-2">Sign in to search people.</p>
      <Button size="md" onClick={() => setSignInOpen(true)}>
        Sign in
      </Button>
    </div>
  );

  const postsList = (posts: Post[]) => (
    <div
      className="border-t border-line"
      onClickCapture={(e) => {
        if (e.target instanceof Element && e.target.closest('a')) onResultClick();
      }}
    >
      {posts.map((p) => (
        <ArchiveRow key={p.id || p.slug} post={p} query={q} activeTag="" onTag={onTag} />
      ))}
    </div>
  );

  const postsSkeleton = (n: number) => (
    <div className="border-t border-line" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <RowSkeleton key={i} />
      ))}
    </div>
  );

  const nothing = r && r.posts.length === 0 && r.people.length === 0 && !r.postsError && !r.peopleError;

  let body: ReactNode = null;
  if (!q) {
    body = (
      <EmptyState
        className="mt-6 rounded-2xl bg-surface/40 ring-1 ring-line"
        icon={<SearchIcon className="size-5" />}
        title="What are you looking for?"
        action={
          <Link
            to={paths.articles()}
            className="pressable inline-flex h-10 items-center gap-2 rounded-full px-4 text-sm font-medium text-ink-2 ring-1 ring-line-strong transition-colors hover:bg-surface-2 hover:text-ink"
          >
            Browse the archive <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        }
      >
        Search articles by title, topic or tag, and people by name or username.
      </EmptyState>
    );
  } else if (busy && !r) {
    body = (
      <div className="space-y-12" aria-busy="true">
        {tab !== 'posts' && !shortForPeople && <PeopleSkeleton n={tab === 'users' ? 6 : 3} />}
        {tab !== 'users' && postsSkeleton(4)}
      </div>
    );
  } else if (r && r.postsError && r.peopleError && !r.peopleNeedsSignIn) {
    body = <ErrorState message="Search failed. Check your connection and try again." onRetry={() => setTick((n) => n + 1)} />;
  } else if (nothing && tab === 'all') {
    body = (
      <EmptyState
        className="mt-6"
        icon={<SearchX className="size-5" />}
        title={`No results for “${q}”`}
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Button size="md" onClick={clear}>
              Clear search
            </Button>
            <Link
              to={paths.articles()}
              className="pressable inline-flex h-10 items-center rounded-full px-4 text-sm font-medium text-ink-2 ring-1 ring-line-strong transition-colors hover:bg-surface-2 hover:text-ink"
            >
              Browse the archive
            </Link>
          </div>
        }
      >
        Check the spelling, or try fewer or more general words.
        {shortForPeople && ' People search needs at least 2 characters.'}
      </EmptyState>
    );
  } else if (r && tab === 'all') {
    const shownPeople = r.people.slice(0, ALL_PEOPLE);
    const shownPosts = r.posts.slice(0, ALL_POSTS);
    body = (
      <div className="space-y-14">
        {r.peopleNeedsSignIn ? (
          peopleSignInPrompt
        ) : r.peopleError ? (
          <Notice tone="warning">People could not be searched right now. Articles are below.</Notice>
        ) : (
          shownPeople.length > 0 && (
            <section aria-labelledby="people-title">
              <SectionHead
                id="people-title"
                title="People"
                count={peopleCount}
                action={r.people.length > ALL_PEOPLE ? <MoreButton onClick={() => setTab('users')}>See all people</MoreButton> : undefined}
              />
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {shownPeople.map((u) => (
                  <PersonCard key={u.username} user={u} query={q} onResultClick={onResultClick} />
                ))}
              </ul>
            </section>
          )
        )}
        <section aria-labelledby="posts-title">
          <SectionHead
            id="posts-title"
            title="Posts"
            count={r.postsError ? undefined : `${r.total.toLocaleString()} ${pluralize(r.total, 'result')}`}
            action={r.total > ALL_POSTS ? <MoreButton onClick={() => setTab('posts')}>See all posts</MoreButton> : undefined}
          />
          {r.postsError ? (
            <ErrorState message="Posts could not be searched right now." onRetry={() => setTick((n) => n + 1)} />
          ) : shownPosts.length ? (
            postsList(shownPosts)
          ) : (
            <p className="border-t border-line py-8 text-[14.5px] text-ink-3">No posts match “{q}”.</p>
          )}
        </section>
      </div>
    );
  } else if (r && tab === 'posts') {
    body = r.postsError ? (
      <ErrorState message="Posts could not be searched right now." onRetry={() => setTick((n) => n + 1)} />
    ) : r.posts.length === 0 ? (
      <EmptyState icon={<SearchX className="size-5" />} title={`No posts match “${q}”`}>
        Check the spelling, or try a broader word. You can also filter by desk, tag and date in the archive.
      </EmptyState>
    ) : (
      <section aria-labelledby="posts-title">
        <SectionHead
          id="posts-title"
          title="Posts"
          count={`${r.total.toLocaleString()} ${pluralize(r.total, 'result')}`}
          action={
            <Link
              to={paths.articles({ search: q })}
              className="inline-flex items-center gap-1 text-[13.5px] text-ink-2 transition-colors duration-150 hover:text-ink"
            >
              Filter in the archive <ArrowRight className="size-3.5" aria-hidden="true" />
            </Link>
          }
        />
        {postsList(r.posts)}
        {r.hasNext && (
          <div className="mt-8 flex justify-center">
            <Button onClick={() => void morePosts()} busy={moreBusy}>
              Show more posts
            </Button>
          </div>
        )}
      </section>
    );
  } else if (r && tab === 'users') {
    body = shortForPeople ? (
      <EmptyState icon={<UserRound className="size-5" />} title="Keep typing">
        People search needs at least 2 characters.
      </EmptyState>
    ) : r.peopleNeedsSignIn && !me ? (
      <section aria-labelledby="people-title">
        <SectionHead id="people-title" title="People" />
        {peopleSignInPrompt}
      </section>
    ) : r.peopleError ? (
      <ErrorState message="People could not be searched right now." onRetry={() => setTick((n) => n + 1)} />
    ) : r.people.length === 0 ? (
      <EmptyState icon={<UserRound className="size-5" />} title={`No people match “${q}”`}>
        Try part of their username or display name.
      </EmptyState>
    ) : (
      <section aria-labelledby="people-title">
        <SectionHead id="people-title" title="People" count={peopleCount} />
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {r.people.map((u) => (
            <PersonCard key={u.username} user={u} query={q} onResultClick={onResultClick} />
          ))}
        </ul>
        {r.people.length >= r.peopleLimit && r.peopleLimit < PEOPLE_MAX && (
          <div className="mt-8 flex justify-center">
            <Button onClick={() => void morePeople()} busy={moreBusy}>
              Show more people
            </Button>
          </div>
        )}
      </section>
    );
  }

  return (
    <div className="mx-auto max-w-5xl px-5 pb-24 pt-10 sm:px-6 sm:pt-16">
      <Eyebrow>Search</Eyebrow>
      <h1 className="display mt-4 text-[clamp(2.5rem,6vw,4.2rem)] leading-[1.02] text-ink">Search {SITE_NAME}</h1>

      <form role="search" onSubmit={onSubmit} className="mt-8">
        <label
          htmlFor="searchInput"
          className="group flex h-14 items-center gap-3 rounded-2xl bg-surface/70 px-4 ring-1 ring-line transition-shadow duration-150 focus-within:ring-2 focus-within:ring-brand-bright"
        >
          <SearchIcon className="size-5 shrink-0 text-ink-3" aria-hidden="true" />
          <span className="sr-only">{PLACEHOLDER[tab]}</span>
          <input
            ref={input}
            id="searchInput"
            data-page-search
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
            autoFocus
            maxLength={120}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={PLACEHOLDER[tab]}
            className="min-w-0 flex-1 bg-transparent text-[17px] text-ink outline-none placeholder:text-ink-3 [&::-webkit-search-cancel-button]:hidden"
          />
          {draft && (
            <button
              type="button"
              onClick={clear}
              aria-label="Clear search"
              className="grid size-8 shrink-0 place-items-center rounded-full text-ink-3 transition-colors hover:bg-surface-2 hover:text-ink"
            >
              <X className="size-4" />
            </button>
          )}
        </label>
      </form>

      <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-3">
        <Tabs<Tab> value={tab} onChange={setTab} items={tabs} label="Search results" />
        <p className={clsx('text-[13px] text-ink-3 transition-opacity duration-150', busy && 'opacity-60')} aria-live="polite">
          {busy && q ? 'Searching…' : status}
        </p>
      </div>

      <div className={clsx('mt-10 transition-opacity duration-150', busy && r && 'opacity-60')}>{body}</div>
    </div>
  );
}
