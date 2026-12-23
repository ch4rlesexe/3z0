/**
 * Home. Hero entrance timeline (choreograph skill — first-visit marketing
 * moment, so 100–150ms steps are allowed; gaps shrink so it reads as a wave):
 *
 * | Element      | Role       | Starts | Duration | Motion                 |
 * | "Ideas,"     | Lead       | 0ms    | 750ms    | fade + 22px rise + blur|
 * | "wired"      | Lead       | 90ms   | 750ms    | same, one word later   |
 * | "together."  | Lead       | 170ms  | 750ms    | same, shrinking gap    |
 * | Board canvas | Decoration | 0ms    | 1200ms   | fade only              |
 * | Pill         | Decoration | 0ms    | 500ms    | fade only              |
 * | Subcopy      | Support    | 110ms  | 600ms    | fade + 12px rise       |
 * | CTAs         | Support    | 190ms  | 600ms    | fade + 10px rise       |
 * | Trace under  | Decoration | 700ms  | 700ms    | draws left to right,   |
 * |  "wired"     |            |        |          | ring pops at 1300ms    |
 * | "wired" glint| Decoration | 1500ms | 1400ms   | one light sweep, once  |
 * | Hint         | Decoration | 1400ms | 800ms    | fade only (discovered) |
 * | Signal tags  | Content    | 2600ms | every    | a signal runs to a node|
 * |              |            |        | ~4.6s    | and a post's tag lands |
 *
 * Feed: the first six cards stagger in on first load only (≈40ms, shrinking).
 * Changing category/sort never staggers — it's a frequent action.
 *
 * Layout: everything below the hero sits in one container, the same one the
 * nav and footer use, so every section shares the same left and right edge.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import NumberFlow from '@number-flow/react';
import clsx from 'clsx';
import { ArrowDown, MousePointer2, PenLine } from 'lucide-react';
import type { Post } from '../lib/types';
import { useStore } from '../lib/store';
import { pluralize } from '../lib/format';
import { CATEGORIES } from '../lib/mock';
import { CircuitField, type FieldApi } from '../components/CircuitField';
import { FeaturedCard, PostCard, TrendingList } from '../components/PostCard';
import { ClipTabs, EASE_OUT, Reveal } from '../components/controls';
import { Link, paths } from '../lib/router';

const v = (vars: Record<string, string>) => vars as CSSProperties;

/* ─── Signal tags ────────────────────────────────────────────────────────
   The board carries the newest posts. Every few seconds a bright signal runs
   to a node on the open right side of the hero; when its head lands, that
   post's tag appears at the node, stays about three seconds, and fades.
   Hovering a tag holds it, so it can be clicked.
   The same links are in the strip below the hero and in the feed, so tags are
   a pointer shortcut: hidden from assistive tech and the tab order. Wide
   screens only (narrower, the headline needs the room) and never with
   reduced motion, where nothing on the board moves.
─────────────────────────────────────────────────────────────────────── */
interface SignalTagState {
  post: Post;
  x: number;
  y: number;
  left: boolean;
  id: number;
}

function useSignalTags(api: { current: FieldApi | null }, posts: Post[]) {
  const reduce = useReducedMotion();
  const [tag, setTag] = useState<SignalTagState | null>(null);
  const holding = useRef(false);
  const hideTimer = useRef(0);

  const hideAfter = useCallback((ms: number) => {
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (!holding.current) setTag(null);
    }, ms);
  }, []);

  useEffect(() => {
    if (reduce || posts.length === 0) return;
    const wide = window.matchMedia('(min-width: 1100px)');
    let timer = 0;
    let i = 0;
    let alive = true;
    const next = (ms: number) => {
      timer = window.setTimeout(tick, ms);
    };
    function tick() {
      if (!alive) return;
      if (!wide.matches || document.hidden || holding.current) return next(1500);
      const post = posts[i % posts.length]!;
      const sent = api.current?.deliver((node, size) => {
        if (!alive) return;
        // Near the right edge the tag opens leftwards from its node instead
        // (the board only picks nodes where one of the two directions fits).
        setTag({ post, x: node.x, y: node.y, left: node.x + 390 > size.w, id: performance.now() });
        hideAfter(3400);
      });
      if (sent) i++;
      next(sent ? 4600 : 1500);
    }
    // First delivery once the headline, its trace and the glint have landed.
    next(2600);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      window.clearTimeout(hideTimer.current);
    };
  }, [api, posts, reduce, hideAfter]);

  const hold = {
    onPointerEnter: () => {
      holding.current = true;
      window.clearTimeout(hideTimer.current);
    },
    onPointerLeave: () => {
      holding.current = false;
      hideAfter(1200);
    },
  };
  return { tag, hold };
}

function SignalTag({ tag, hold }: { tag: SignalTagState; hold: ReturnType<typeof useSignalTags>['hold'] }) {
  return (
    <motion.div
      className="absolute"
      style={{ left: tag.x, top: tag.y }}
      initial={{ opacity: 0, x: tag.left ? 8 : -8, filter: 'blur(4px)' }}
      animate={{ opacity: 1, x: 0, filter: 'blur(0px)' }}
      exit={{ opacity: 0, filter: 'blur(2px)', transition: { duration: 0.2, ease: EASE_OUT } }}
      transition={{ duration: 0.34, ease: EASE_OUT }}
    >
      <div className={clsx('absolute top-0 flex -translate-y-1/2 items-center', tag.left ? 'right-0 flex-row-reverse' : 'left-0')}>
        {/* A short lead from the node's ring to the label. */}
        <span className={clsx('h-px w-6 bg-signal/60', tag.left ? 'mr-[7px]' : 'ml-[7px]')} />
        <Link
          to={paths.post(tag.post.slug)}
          tabIndex={-1}
          {...hold}
          className="pressable pointer-events-auto flex max-w-[340px] items-center gap-2 whitespace-nowrap rounded-full bg-bg/90 py-1.5 pl-3 pr-3.5 text-[13px] shadow-[var(--shadow-pop)] ring-1 ring-line-strong transition-[box-shadow] duration-150 hover:ring-signal/50"
        >
          <span className="shrink-0 text-signal">{tag.post.category}</span>
          <span className="truncate font-medium text-ink">{tag.post.title}</span>
        </Link>
      </div>
    </motion.div>
  );
}

function Hero({ posts }: { posts: Post[] | null }) {
  const theme = useStore((s) => s.theme);
  const setComposeOpen = useStore((s) => s.setComposeOpen);
  const reduce = useReducedMotion();
  const field = useRef<FieldApi | null>(null);
  const latest = useMemo(
    () => [...(posts ?? [])].sort((a, b) => +new Date(b.publishedAt) - +new Date(a.publishedAt)).slice(0, 6),
    [posts],
  );
  const { tag, hold } = useSignalTags(field, latest);
  return (
    <section data-circuit-host className="relative isolate -mt-16 overflow-hidden pt-16">
      {/* The board drifts up and softens as you scroll away (CSS scroll timeline, no JS). */}
      <div className="hero-board absolute inset-0 -z-10">
        <CircuitField theme={theme} apiRef={field} className="enter-fade absolute inset-0 size-full" />
      </div>
      {/* Tags ride the same scroll drift as the board so they stay on their nodes. */}
      <div aria-hidden="true" className="hero-tags pointer-events-none absolute inset-0 z-10 hidden min-[1100px]:block">
        <AnimatePresence>{tag && <SignalTag key={tag.id} tag={tag} hold={hold} />}</AnimatePresence>
      </div>
      <div
        aria-hidden="true"
        className="absolute inset-x-0 bottom-0 -z-10 h-40"
        style={{ background: 'linear-gradient(to bottom, transparent, color-mix(in srgb, var(--bg) 60%, transparent) 55%, var(--bg))' }}
      />
      <div className="hero-content mx-auto flex min-h-[min(820px,86svh)] max-w-6xl flex-col justify-center px-4 pb-20 pt-16 sm:px-6">
        {/* One word at a time, shrinking gaps (a wave, not a queue). The trace under
            "wired" draws in after the words land and ends in a ring node, like the logo. */}
        <h1 className="display max-w-[13ch] text-[clamp(3.2rem,9.5vw,7.6rem)] leading-[1.02] text-ink [text-wrap:wrap]">
          <span className="word enter" style={v({ '--rise': '22px', '--blur': '10px', '--dur': '750ms' })}>
            Ideas,
          </span>{' '}
          <span className="word enter" style={v({ '--rise': '22px', '--blur': '10px', '--dur': '750ms', '--delay': '90ms' })}>
            <em className="sweep relative text-signal">
              wired
              <svg
                viewBox="0 0 190 24"
                className="pointer-events-none absolute left-0 top-full -mt-[0.04em] h-[0.3em] w-auto overflow-visible text-signal"
                fill="none"
                aria-hidden="true"
              >
                <path className="underline-draw" d="M2 18 H120 L138 6 H178" pathLength={1} stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                <circle className="underline-node" cx="185" cy="6" r="4.5" stroke="currentColor" strokeWidth="1.5" />
              </svg>
            </em>
          </span>{' '}
          <span className="word enter" style={v({ '--rise': '22px', '--blur': '10px', '--dur': '750ms', '--delay': '170ms' })}>
            together.
          </span>
        </h1>
        <p className="enter mt-6 max-w-[46ch] text-lg leading-relaxed text-ink-2 sm:text-xl" style={v({ '--delay': '110ms' })}>
          A community journal for people who build things. Tutorials, breakdowns, and the tools behind them.
        </p>
        <div className="enter mt-9 flex flex-wrap gap-3" style={v({ '--delay': '190ms', '--rise': '10px' })}>
          <a
            href="#feed"
            onClick={(e) => {
              e.preventDefault();
              document.getElementById('feed')?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' });
            }}
            className="pressable inline-flex h-11 items-center gap-2 rounded-full bg-ink px-5 text-[15px] font-medium text-bg"
          >
            Start reading <ArrowDown className="size-4" />
          </a>
          <button
            type="button"
            onClick={() => setComposeOpen(true)}
            className="pressable inline-flex h-11 items-center gap-2 rounded-full bg-bg/70 px-5 text-[15px] font-medium text-ink ring-1 ring-line-strong transition-colors duration-150 hover:bg-surface-2"
          >
            <PenLine className="size-4" /> Write a post
          </button>
        </div>
        <p
          className="enter-fade mt-16 hidden items-center gap-2 text-[13px] text-ink-3 [@media(hover:hover)]:flex"
          style={v({ '--delay': '1400ms', '--dur': '800ms' })}
        >
          <MousePointer2 className="size-3.5" /> Move to light the board. Click anywhere to send a signal.
        </p>
      </div>
    </section>
  );
}

/**
 * "Latest posts": a slow strip of recent posts. The track holds two identical
 * halves and slides by exactly half its width, so the loop never visibly jumps.
 * It moves with `transform` only (compositor), pauses on hover, and the second
 * half is hidden from assistive tech and the tab order so nothing is read twice.
 */
function Ticker({ posts }: { posts: Post[] }) {
  const items = posts.slice(0, 8);
  if (items.length < 3) return null;
  const half = (copy: boolean) => (
    <ul className="flex shrink-0 items-center gap-8 pr-8" aria-hidden={copy || undefined}>
      {items.map((p) => (
        <li key={p.slug} className="flex items-center gap-8">
          <Link
            to={paths.post(p.slug)}
            tabIndex={copy ? -1 : undefined}
            className="group/t flex items-baseline gap-2 whitespace-nowrap text-[14px]"
          >
            <span className="text-signal">{p.category}</span>
            <span className="text-ink-2 transition-colors duration-150 group-hover/t:text-ink">{p.title}</span>
          </Link>
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full ring-1 ring-signal/50" />
        </li>
      ))}
    </ul>
  );
  return (
    <div role="region" className="ticker relative overflow-hidden border-y border-line py-3.5" aria-label="Latest posts">
      <div className="ticker-track flex w-max">
        {half(false)}
        {half(true)}
      </div>
      <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 w-16" style={{ background: 'linear-gradient(to right, var(--bg), transparent)' }} />
      <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-16" style={{ background: 'linear-gradient(to left, var(--bg), transparent)' }} />
    </div>
  );
}

/**
 * The community's pulse, said as one sentence instead of four stat tiles.
 * Totals are over the posts that loaded, so the copy makes no claim about a
 * time window. The numbers roll up once, when the sentence scrolls into view.
 */
function Pulse({ posts }: { posts: Post[] }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e?.isIntersecting) {
          setSeen(true);
          io.disconnect();
        }
      },
      { rootMargin: '-80px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const views = posts.reduce((a, p) => a + p.views, 0);
  const reactions = posts.reduce((a, p) => a + Object.values(p.reactions).reduce((x, y) => x + y, 0), 0);
  const comments = posts.reduce((a, p) => a + p.commentCount, 0);
  const writers = new Set(posts.map((p) => p.author.username)).size;
  // NumberFlow pads itself by 0.25em above and below for its rolling mask; the
  // negative margin keeps that padding from opening up the sentence's leading.
  const n = (value: number) => <NumberFlow value={seen ? value : 0} className="tabular text-ink [margin-block:-0.25em]" />;
  return (
    <p ref={ref} className="display mt-14 max-w-[28ch] text-[clamp(2rem,4.4vw,3.25rem)] leading-[1.12] text-ink-3">
      {n(views)} {pluralize(views, 'read')}, {n(reactions)} {pluralize(reactions, 'reaction')} and {n(comments)}{' '}
      {pluralize(comments, 'comment')} across {n(posts.length)} {pluralize(posts.length, 'post')} from {n(writers)}{' '}
      {pluralize(writers, 'writer')}.
    </p>
  );
}

function SkeletonGrid() {
  return (
    <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true" aria-label="Loading posts">
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="overflow-hidden rounded-2xl bg-surface ring-1 ring-line">
          <div className="aspect-[5/3] animate-pulse bg-surface-2" />
          <div className="space-y-3 p-5">
            <div className="h-6 w-4/5 animate-pulse rounded bg-surface-2" />
            <div className="h-3 w-full animate-pulse rounded bg-surface-2" />
            <div className="h-3 w-2/3 animate-pulse rounded bg-surface-2" />
          </div>
        </div>
      ))}
    </div>
  );
}

type Sort = 'latest' | 'top';

export function Home({ posts }: { posts: Post[] | null }) {
  const [category, setCategory] = useState('All');
  const [sort, setSort] = useState<Sort>('latest');
  const setComposeOpen = useStore((s) => s.setComposeOpen);
  const reduce = useReducedMotion();
  const firstLoad = useRef(true);

  const featured = posts?.find((p) => p.featured) ?? posts?.[0];
  const trending = useMemo(() => [...(posts ?? [])].sort((a, b) => b.views - a.views).slice(0, 5), [posts]);
  const grid = useMemo(() => {
    // "All" leaves the featured post to its hero card; a category filter
    // includes it, since it may be the only post in that category.
    const list = (posts ?? []).filter((p) => (category === 'All' ? p !== featured : p.category === category));
    return sort === 'top'
      ? [...list].sort((a, b) => Object.values(b.reactions).reduce((x, y) => x + y, 0) - Object.values(a.reactions).reduce((x, y) => x + y, 0))
      : [...list].sort((a, b) => +new Date(b.publishedAt) - +new Date(a.publishedAt));
  }, [posts, featured, category, sort]);

  useEffect(() => {
    if (!posts) return;
    const t = setTimeout(() => (firstLoad.current = false), 600);
    return () => clearTimeout(t);
  }, [posts]);

  const categories = useMemo(() => {
    const present = new Set((posts ?? []).map((p) => p.category));
    const known = CATEGORIES.filter((c) => c === 'All' || present.has(c));
    const extra = [...present].filter((c) => !CATEGORIES.includes(c));
    return [...known, ...extra].map((c) => ({ value: c, label: c }));
  }, [posts]);

  // Shrinking stagger gaps for the first handful; the rest arrive with the last.
  const delays = [0, 0.045, 0.085, 0.12, 0.15, 0.175];

  return (
    <>
      <Hero posts={posts} />

      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        {posts && (
          <Reveal>
            <Ticker posts={posts} />
            <Pulse posts={posts} />
          </Reveal>
        )}

        <section className="mt-20 grid gap-10 lg:grid-cols-[minmax(0,1fr)_300px]" aria-label="Featured">
          <Reveal>
            {featured ? <FeaturedCard post={featured} /> : <div className="min-h-[380px] animate-pulse rounded-3xl bg-surface ring-1 ring-line" />}
          </Reveal>
          <Reveal delay={110}>
            <aside aria-labelledby="most-read-title">
              <h2 id="most-read-title" className="mb-5 text-[14px] font-medium text-ink-2">
                Most read
              </h2>
              <TrendingList posts={trending} />
            </aside>
          </Reveal>
        </section>

        <section id="feed" className="mt-28 scroll-mt-24" aria-labelledby="feed-title">
          <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
            <h2 id="feed-title" className="display text-[2.6rem] text-ink">
              From the board
            </h2>
            <ClipTabs
              className="ml-auto"
              label="Sort posts"
              value={sort}
              onChange={setSort}
              items={[
                { value: 'latest', label: 'Latest' },
                { value: 'top', label: 'Most reacted' },
              ]}
            />
          </div>
          <ClipTabs className="mt-5" label="Filter by category" value={category} onChange={setCategory} items={categories} />

          <div className="mt-8">
            {!posts ? (
              <SkeletonGrid />
            ) : grid.length === 0 ? (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="flex flex-col items-center rounded-2xl border border-dashed border-line-strong px-6 py-16 text-center"
              >
                <p className="text-ink-2">Nothing in {category} yet.</p>
                <button
                  type="button"
                  onClick={() => setComposeOpen(true)}
                  className="pressable mt-5 inline-flex h-10 items-center gap-2 rounded-full bg-ink px-4 text-sm font-medium text-bg"
                >
                  <PenLine className="size-4" /> Write the first one
                </button>
              </motion.div>
            ) : (
              <motion.ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                <AnimatePresence initial mode="popLayout">
                  {grid.map((p, i) => (
                    <motion.li
                      key={p.slug}
                      layout={!reduce}
                      initial={{ opacity: 0, y: reduce ? 0 : 14 }}
                      animate={{
                        opacity: 1,
                        y: 0,
                        transition: {
                          duration: firstLoad.current ? 0.5 : 0.25,
                          ease: EASE_OUT,
                          delay: firstLoad.current && !reduce ? (delays[i] ?? delays[delays.length - 1]!) : 0,
                        },
                      }}
                      exit={{ opacity: 0, scale: reduce ? 1 : 0.97, transition: { duration: 0.15, ease: EASE_OUT } }}
                      transition={{ layout: { duration: 0.3, ease: EASE_OUT } }}
                    >
                      {/* view-transition-name must be unique: the featured card already owns this post's. */}
                      <PostCard post={p} vt={p !== featured} />
                    </motion.li>
                  ))}
                </AnimatePresence>
              </motion.ul>
            )}
          </div>
        </section>
      </div>
    </>
  );
}
