import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Eye, Link2, MessageCircle, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import NumberFlow from '@number-flow/react';
import clsx from 'clsx';
import type { Post } from '../lib/types';
import { getPost, sanitize } from '../lib/api';
import { useStore } from '../lib/store';
import { useFollow, useReactions } from '../lib/hooks';
import { compactNumber, fullDate } from '../lib/format';
import { Link, paths } from '../lib/router';
import { Avatar } from '../components/Art';
import { BookmarkButton, FollowButton, Pill } from '../components/controls';
import { Cover, PostCard } from '../components/PostCard';
import { vtName } from '../lib/vt';
import { ReactionBar } from '../components/ReactionBar';
import { Comments } from '../components/Comments';
import { NotFound } from './NotFound';

/* Reading progress: driven straight from scroll, linear, written to the
   element's transform (no state, no easing — it tracks the finger). */
function ReadingProgress({ target }: { target: React.RefObject<HTMLElement | null> }) {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    const update = () => {
      raf = 0;
      const el = target.current;
      const b = bar.current;
      if (!el || !b) return;
      const r = el.getBoundingClientRect();
      const total = r.height - window.innerHeight * 0.6;
      const p = total > 0 ? Math.min(1, Math.max(0, -r.top / total)) : 0;
      b.style.transform = `scaleX(${p})`;
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [target]);
  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-40 h-[2px]" aria-hidden="true">
      <div ref={bar} className="h-full origin-left scale-x-0 bg-brand-bright" />
    </div>
  );
}

/* Table of contents built from the rendered h2s; the marker slides. */
function Toc({ container, html }: { container: React.RefObject<HTMLElement | null>; html: string }) {
  const [items, setItems] = useState<{ id: string; text: string }[]>([]);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLOListElement>(null);
  const [marker, setMarker] = useState({ y: 0, h: 0 });

  // A passive effect, not a layout effect: this component renders before the
  // article body, so during its layout effect the body's ref isn't attached
  // yet and the headings would never be found.
  useEffect(() => {
    const root = container.current;
    if (!root) return;
    const hs = [...root.querySelectorAll('h2')];
    const used = new Set<string>();
    setItems(
      hs.map((h) => {
        let id = (h.textContent || 'section').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'section';
        while (used.has(id)) id += '-x';
        used.add(id);
        h.id = id;
        return { id, text: h.textContent || '' };
      }),
    );
  }, [container, html]);

  useEffect(() => {
    const root = container.current;
    if (!root || !items.length) return;
    const hs = items.map((i) => document.getElementById(i.id)).filter(Boolean) as HTMLElement[];
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) setActive(hs.indexOf(e.target as HTMLElement));
        }
      },
      { rootMargin: '-15% 0px -70% 0px' },
    );
    hs.forEach((h) => io.observe(h));
    return () => io.disconnect();
  }, [items, container]);

  useLayoutEffect(() => {
    const li = listRef.current?.children[active] as HTMLElement | undefined;
    if (li) setMarker({ y: li.offsetTop, h: li.offsetHeight });
  }, [active, items]);

  if (items.length < 2) return null;
  return (
    <nav aria-label="On this page" className="sticky top-24">
      <div className="mb-3 text-[13px] font-medium text-ink-2">On this page</div>
      <div className="relative">
        <span className="absolute left-0 top-0 h-full w-px bg-line" aria-hidden="true" />
        <span
          aria-hidden="true"
          className="absolute left-0 top-0 w-px bg-brand-bright transition-[transform,height] duration-200 ease-out"
          style={{ transform: `translateY(${marker.y}px)`, height: marker.h }}
        />
        <ol ref={listRef} className="space-y-0.5">
          {items.map((it, i) => (
            <li key={it.id}>
              <a
                href={`#${it.id}`}
                onClick={(e) => {
                  e.preventDefault();
                  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
                  document.getElementById(it.id)?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' });
                }}
                className={clsx(
                  'block py-1.5 pl-4 text-[13.5px] leading-snug transition-colors duration-150',
                  i === active ? 'text-ink' : 'text-ink-3 hover:text-ink-2',
                )}
              >
                {it.text}
              </a>
            </li>
          ))}
        </ol>
      </div>
    </nav>
  );
}

export function PostPage({ slug, posts }: { slug: string; posts: Post[] | null }) {
  // Render from the list immediately so the view transition has the cover
  // and title to morph into; then refresh from the detail endpoint.
  const fromList = posts?.find((p) => p.slug === slug) ?? null;
  const [post, setPost] = useState<Post | null>(fromList);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let alive = true;
    setMissing(false);
    getPost(slug).then((r) => {
      if (!alive) return;
      if (r.data) setPost(r.data);
      else if (!fromList) setMissing(true);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  if (missing) return <NotFound />;
  if (!post) {
    return (
      <div className={clsx(GRID, 'animate-pulse pt-14')} aria-busy="true">
        <div className={HEAD}>
          <div className="h-4 w-24 rounded bg-surface-2" />
          <div className="mt-8 h-16 w-full rounded bg-surface-2" />
          <div className="mt-4 h-16 w-2/3 rounded bg-surface-2" />
        </div>
      </div>
    );
  }
  return <PostView post={post} posts={posts} />;
}

/* One left edge for the whole article. On wide screens the page is three
   columns (contents, reading column, actions); the header and cover start at
   the reading column and run on into the actions column, so title, cover and
   body all hang from the same line. Narrower, everything is one centred
   column of the same width. */
const GRID = 'mx-auto grid max-w-6xl grid-cols-1 gap-x-10 px-4 sm:px-6 xl:grid-cols-[200px_minmax(0,1fr)_200px]';
const COLUMN = 'mx-auto w-full min-w-0 max-w-[640px] xl:col-start-2 xl:mx-0 xl:max-w-none';
const HEAD = clsx(COLUMN, 'xl:col-span-2');

function PostView({ post, posts }: { post: Post; posts: Post[] | null }) {
  const articleRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const rx = useReactions(post);
  const { following, toggle: toggleFollow } = useFollow(post.author.username);
  const bookmarked = useStore((s) => !!s.bookmarks[post.slug]);
  const toggleBookmark = useStore((s) => s.toggleBookmark);

  const html = useMemo(() => sanitize(post.contentHtml), [post.contentHtml]);
  const related = useMemo(
    () =>
      (posts ?? [])
        .filter((p) => p.slug !== post.slug)
        .sort((a, b) => Number(b.category === post.category) - Number(a.category === post.category))
        .slice(0, 3),
    [posts, post.slug, post.category],
  );

  const share = () =>
    navigator.clipboard?.writeText(window.location.href).then(
      () => toast.success('Link copied'),
      () => toast.error('Could not copy the link'),
    );

  return (
    <article ref={articleRef} className="pb-8">
      <ReadingProgress target={articleRef} />

      <div className={GRID}>
      <header className={clsx(HEAD, 'pt-10 sm:pt-14')}>
        <Link to={paths.home()} className="pressable inline-flex items-center gap-1.5 rounded-full text-sm text-ink-3 transition-colors duration-150 hover:text-ink">
          <ArrowLeft className="size-4" /> All posts
        </Link>
        <div className="mt-8 flex flex-wrap items-center gap-2">
          <Pill className="border-brand-bright/30 text-signal">{post.category}</Pill>
          {post.tags.slice(0, 3).map((t) => (
            <Pill key={t}>#{t}</Pill>
          ))}
        </div>
        <h1
          className="display mt-6 max-w-[18ch] text-[clamp(2.6rem,6.4vw,4.75rem)] leading-[1.03] text-ink"
          style={{ viewTransitionName: vtName('title', post.slug) }}
        >
          {post.title}
        </h1>
        <p className="mt-5 max-w-[60ch] text-lg leading-relaxed text-ink-2 sm:text-xl">{post.excerpt}</p>
        <div className="mt-8 flex flex-wrap items-center gap-x-4 gap-y-3 text-sm text-ink-3">
          <Link to={paths.profile(post.author.username)} className="group flex items-center gap-2.5">
            <Avatar user={post.author} size={36} />
            <span>
              <span className="block font-medium text-ink group-hover:underline">{post.author.displayName}</span>
              <span className="block text-[13px]">{post.author.role ?? `@${post.author.username}`}</span>
            </span>
          </Link>
          <span className="hidden h-8 w-px bg-line sm:block" aria-hidden="true" />
          <time dateTime={post.publishedAt}>{fullDate(post.publishedAt)}</time>
          <span>{post.readMinutes} min read</span>
          <span className="inline-flex items-center gap-1 tabular">
            <Eye className="size-4" /> {compactNumber(post.views)}
          </span>
        </div>
      </header>

      <div className={clsx(HEAD, 'mt-10')}>
        <Cover post={post} className="aspect-[16/9] rounded-3xl ring-1 ring-line sm:aspect-[21/9]" />
      </div>
      </div>

      {/* grid-cols-1 = minmax(0,1fr): without it a long <pre> line sets the
          implicit track's min-content width and the page scrolls sideways on phones. */}
      <div className={clsx(GRID, 'mt-14 gap-y-10')}>
        <aside className="hidden xl:block">
          <Toc container={bodyRef} html={html} />
        </aside>

        <div className={COLUMN}>
          <div ref={bodyRef} className="prose" dangerouslySetInnerHTML={{ __html: html }} />

          <div className="mt-14 border-t border-line pt-8">
            <h2 className="mb-4 text-[15px] font-medium text-ink">How did this land?</h2>
            <ReactionBar rx={rx} />
          </div>

          <div className="mt-12 flex flex-col gap-5 rounded-3xl bg-surface p-6 ring-1 ring-line sm:flex-row sm:items-center">
            <Avatar user={post.author} size={56} />
            <div className="min-w-0 flex-1">
              <Link to={paths.profile(post.author.username)} className="text-lg font-medium text-ink hover:underline">
                {post.author.displayName}
              </Link>
              <p className="mt-1 text-[14.5px] leading-relaxed text-ink-2">{post.author.bio || `Writes on 3Z0 as @${post.author.username}.`}</p>
            </div>
            <FollowButton following={following} onToggle={toggleFollow} />
          </div>

          <div className="mt-16">
            <Comments post={post} />
          </div>
        </div>

        <aside className="hidden xl:block" aria-label="Post actions">
          <div className="sticky top-24 flex flex-col items-start gap-1">
            <a href="#comments" className="pressable inline-flex items-center gap-2 rounded-full px-2 py-1.5 text-sm text-ink-2 transition-colors duration-150 hover:text-ink">
              <Sparkles className="size-4" /> <NumberFlow value={rx.total} className="tabular" />
            </a>
            <a href="#comments" className="pressable inline-flex items-center gap-2 rounded-full px-2 py-1.5 text-sm text-ink-2 transition-colors duration-150 hover:text-ink">
              <MessageCircle className="size-4" /> <span className="tabular">{compactNumber(post.commentCount)}</span>
            </a>
            <div className="flex items-center gap-1">
              <BookmarkButton active={bookmarked} onToggle={() => toggleBookmark(post.slug)} className="-ml-1" />
              <button
                type="button"
                onClick={share}
                aria-label="Copy link"
                className="pressable grid size-9 place-items-center rounded-full text-ink-3 transition-colors duration-150 hover:text-ink"
              >
                <Link2 className="size-[18px]" />
              </button>
            </div>
          </div>
        </aside>
      </div>

      {related.length > 0 && (
        <section className="mx-auto mt-24 max-w-6xl px-4 sm:px-6" aria-labelledby="related-title">
          <h2 id="related-title" className="display text-[2.2rem] text-ink">
            Keep reading
          </h2>
          <ul className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {related.map((p) => (
              <li key={p.slug}>
                <PostCard post={p} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </article>
  );
}
