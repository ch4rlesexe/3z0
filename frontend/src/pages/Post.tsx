import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Eye, Link2, MessageCircle, Sparkles } from 'lucide-react';
import NumberFlow from '@number-flow/react';
import clsx from 'clsx';
import { SITE_NAME } from '../lib/site';
import type { Post } from '../lib/types';
import { getPost, sanitize } from '../lib/api';
import { useStore } from '../lib/store';
import { useFollow, useReactions } from '../lib/hooks';
import { compactNumber, fullDate } from '../lib/format';
import { Link, paths } from '../lib/router';
import { Avatar } from '../components/Art';
import { BookmarkButton, FollowButton } from '../components/controls';
import { FileVisual } from '../landing/FileVisual';
import { fileOf } from '../lib/files';
import { vtName } from '../lib/vt';
import { ReactionBar } from '../components/ReactionBar';
import { Comments } from '../components/Comments';
import { Lightbox, type LightboxImage } from '../components/post/Lightbox';
import { RelatedPosts } from '../components/post/Related';
import { ShareRow, copyPostLink } from '../components/post/Share';
import { ManagePost, canManagePost } from '../components/post/Manage';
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
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setMissing(false);
    setFailed(false);
    getPost(slug)
      .then((r) => {
        if (!alive) return;
        if (r.data) setPost(r.data);
        else setMissing(true); // also when the list still had it: it was just unpublished
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, attempt]);

  if (missing) return <NotFound />;
  if (failed && !post?.hasBody) {
    return (
      <div className="mx-auto max-w-xl px-5 pt-16" role="alert">
        <h1 className="display text-4xl text-ink">This article didn’t load.</h1>
        <p className="mt-4 text-ink-2">Check your connection and try again.</p>
        <button
          type="button"
          onClick={() => setAttempt((n) => n + 1)}
          className="pressable mt-6 h-11 rounded-full bg-ink px-5 text-[15px] font-medium text-bg"
        >
          Try again
        </button>
      </div>
    );
  }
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

function PostView({ post: initialPost, posts }: { post: Post; posts: Post[] | null }) {
  const articleRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const coverRef = useRef<HTMLDivElement>(null);
  // Local copy so Manage / Comments can flip the comment lock in place.
  const [post, setPost] = useState(initialPost);
  useEffect(() => setPost(initialPost), [initialPost]);
  const onLockedChange = useCallback((locked: boolean) => {
    setPost((p) => (p.commentsLocked === locked ? p : { ...p, commentsLocked: locked }));
  }, []);
  const me = useStore((s) => s.me);
  const rx = useReactions(post);
  const { following, toggle: toggleFollow } = useFollow(post.author.username);
  const bookmarked = useStore((s) => !!s.bookmarks[post.slug]);
  const toggleBookmark = useStore((s) => s.toggleBookmark);

  const html = useMemo(() => sanitize(post.contentHtml), [post.contentHtml]);
  const updatedAt = post.updatedAt;
  const showUpdated =
    !!updatedAt && Number.isFinite(Date.parse(updatedAt)) && Date.parse(updatedAt) - Date.parse(post.publishedAt) > 60_000;

  /* Lightbox: the cover image (when there is a real one) followed by every
     image in the article body, in reading order. Clicking — or pressing
     Enter/Space on — an image opens it full-screen. */
  const [lbImages, setLbImages] = useState<LightboxImage[]>([]);
  const [lbIndex, setLbIndex] = useState<number | null>(null);
  useEffect(() => {
    const coverEls = coverRef.current ? [...coverRef.current.querySelectorAll('img')] : [];
    const bodyEls = bodyRef.current ? [...bodyRef.current.querySelectorAll('img')] : [];
    const els = [...coverEls, ...bodyEls].filter((el, i, all) => all.indexOf(el) === i);
    setLbImages(
      els.map((el, i) => ({
        src: el.currentSrc || el.src,
        alt: el.alt || (i < coverEls.length ? post.title : ''),
      })),
    );
    setLbIndex(null);
    const cleanups = els.map((el, i) => {
      const open = (e: Event) => {
        e.preventDefault();
        setLbIndex(i);
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Enter' || e.key === ' ') open(e);
      };
      el.addEventListener('click', open);
      el.addEventListener('keydown', onKey);
      el.style.cursor = 'zoom-in';
      el.tabIndex = 0;
      el.setAttribute('role', 'button');
      el.setAttribute('aria-label', el.alt ? `View image full screen: ${el.alt}` : 'View image full screen');
      return () => {
        el.removeEventListener('click', open);
        el.removeEventListener('keydown', onKey);
        el.style.cursor = '';
        el.removeAttribute('tabindex');
        el.removeAttribute('role');
        el.removeAttribute('aria-label');
      };
    });
    return () => cleanups.forEach((fn) => fn());
  }, [html, post.coverUrl, post.title, post.slug]);

  return (
    <article ref={articleRef} className="pb-8">
      <ReadingProgress target={articleRef} />

      <div className={GRID}>
      <header className={clsx(HEAD, 'pt-10 sm:pt-14')}>
        <Link to={paths.articles()} className="pressable inline-flex items-center gap-1.5 rounded-full text-sm text-ink-3 transition-colors duration-150 hover:text-ink">
          <ArrowLeft className="size-4" /> All articles
        </Link>
        <div className="mt-8 flex flex-wrap items-center gap-2">
          {/* The file line: designation, layer and desk, as on the cards. */}
          <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-signal">{fileOf(post).id}</span>
          <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-ink-3">
            L{fileOf(post).layer} / {fileOf(post).layerName}
          </span>
          {/* Desk and tags open the archive, filtered to them. */}
          <Link
            to={paths.articles({ category: post.category.split(',')[0]?.trim() || post.category })}
            className="font-mono text-[11px] uppercase tracking-[0.16em] text-ink-2 underline-offset-4 transition-colors duration-150 hover:text-ink hover:underline"
          >
            {post.category.split(',')[0]?.trim() || post.category}
          </Link>
          {post.tags.map((t) => (
            <Link
              key={t}
              to={paths.articles({ tag: t })}
              className="font-mono text-[11px] text-ink-3 underline-offset-4 transition-colors duration-150 hover:text-signal hover:underline"
            >
              #{t}
            </Link>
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
          {post.coauthors && post.coauthors.length > 0 && (
            <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
              <span>with</span>
              {post.coauthors.map((c, i) => (
                <span key={c.username} className="inline-flex items-center gap-1.5">
                  {i > 0 && <span aria-hidden="true">,</span>}
                  <Link to={paths.profile(c.username)} className="font-medium text-ink-2 transition-colors duration-150 hover:text-ink hover:underline">
                    {c.displayName}
                  </Link>
                </span>
              ))}
            </span>
          )}
          <span className="hidden h-8 w-px bg-line sm:block" aria-hidden="true" />
          <time dateTime={post.publishedAt}>{fullDate(post.publishedAt)}</time>
          {showUpdated && updatedAt && (
            <span>
              Updated <time dateTime={updatedAt}>{fullDate(updatedAt)}</time>
            </span>
          )}
          <span>{post.readMinutes} min read</span>
          <span className="inline-flex items-center gap-1 tabular">
            <Eye className="size-4" /> {compactNumber(post.views)}
          </span>
        </div>
      </header>

      <div ref={coverRef} className={clsx(HEAD, 'mt-10')}>
        <FileVisual post={post} className="aspect-[16/9] rounded-md ring-1 ring-line sm:aspect-[21/9]" />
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
          {post.hasBody === false && (
            <div className="animate-pulse space-y-4" aria-busy="true" aria-label="Loading the article">
              {['w-full', 'w-11/12', 'w-full', 'w-3/4', 'w-full', 'w-5/6'].map((w, i) => (
                <div key={i} className={clsx('h-4 rounded bg-surface-2', w)} />
              ))}
            </div>
          )}

          <div className="mt-14 border-t border-line pt-8">
            <h2 className="mb-4 text-[15px] font-medium text-ink">How did this land?</h2>
            <ReactionBar rx={rx} />
          </div>

          <ShareRow post={post} className="mt-6" />

          <div className="mt-12 flex flex-col gap-5 rounded-md bg-surface p-6 ring-1 ring-line sm:flex-row sm:items-center">
            <Avatar user={post.author} size={56} />
            <div className="min-w-0 flex-1">
              <Link to={paths.profile(post.author.username)} className="text-lg font-medium text-ink hover:underline">
                {post.author.displayName}
              </Link>
              <p className="mt-1 text-[14.5px] leading-relaxed text-ink-2">{post.author.bio || `Writes on ${SITE_NAME} as @${post.author.username}.`}</p>
            </div>
            <FollowButton following={following} onToggle={toggleFollow} />
          </div>

          {canManagePost(post, me) && (
            <div className="mt-10">
              <ManagePost post={post} onLockedChange={onLockedChange} />
            </div>
          )}

          <div className="mt-16">
            <Comments post={post} onLockedChange={onLockedChange} />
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
                onClick={() => void copyPostLink(post)}
                aria-label="Copy link"
                className="pressable grid size-9 place-items-center rounded-full text-ink-3 transition-colors duration-150 hover:text-ink"
              >
                <Link2 className="size-[18px]" />
              </button>
            </div>
          </div>
        </aside>
      </div>

      <RelatedPosts post={post} posts={posts} className="mt-24" />

      <Lightbox images={lbImages} index={lbIndex} onIndexChange={setLbIndex} onClose={() => setLbIndex(null)} />
    </article>
  );
}
