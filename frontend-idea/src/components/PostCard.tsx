import { useEffect, useRef, type PointerEvent } from 'react';
import { ArrowUpRight, Eye, MessageCircle, Sparkles } from 'lucide-react';
import clsx from 'clsx';
import type { Post } from '../lib/types';
import { Link, paths } from '../lib/router';
import { useStore } from '../lib/store';
import { compactNumber, timeAgo } from '../lib/format';
import { Avatar, CoverArt, FadeImg } from './Art';
import { vtName } from '../lib/vt';
import { BookmarkButton, Pill } from './controls';


export function Cover({ post, className, vt = true }: { post: Post; className?: string; vt?: boolean }) {
  return (
    <div
      className={clsx('relative overflow-hidden bg-[#06121c]', className)}
      style={vt ? { viewTransitionName: vtName('cover', post.slug) } : undefined}
    >
      {post.coverUrl ? (
        <FadeImg src={post.coverUrl} className="size-full object-cover" />
      ) : (
        <CoverArt seed={post.coverSeed} className="size-full" />
      )}
    </div>
  );
}

function totalReactions(p: Post) {
  return Object.values(p.reactions).reduce((a, b) => a + b, 0);
}

function useBookmark(slug: string) {
  const active = useStore((s) => !!s.bookmarks[slug]);
  const toggle = useStore((s) => s.toggleBookmark);
  return [active, () => toggle(slug)] as const;
}

/* ─── Grid card ────────────────────────────────────────────────────── */
export function PostCard({ post, vt = true }: { post: Post; vt?: boolean }) {
  const [bookmarked, toggleBookmark] = useBookmark(post.slug);
  return (
    <article className="group relative flex h-full flex-col overflow-hidden rounded-2xl bg-surface ring-1 ring-line transition-[box-shadow] duration-200 hover:ring-line-strong has-[a:active]:scale-[0.99] has-[a:active]:transition-transform">
      <div className="relative">
        <Cover post={post} vt={vt} className="aspect-[5/3] [&_svg]:transition-transform [&_svg]:duration-500 [&_svg]:ease-out group-hover:[&_svg]:scale-[1.03]" />
        <Pill className="absolute left-3 top-3 border-white/10 bg-black/55 text-white/85">{post.category}</Pill>
        <BookmarkButton
          active={bookmarked}
          onToggle={toggleBookmark}
          className="absolute right-2.5 top-2.5 z-10 bg-black/45 !text-white/90 hover:bg-black/60"
        />
      </div>
      <div className="flex flex-1 flex-col p-5">
        <h3 className="display text-[1.6rem] leading-[1.12] text-ink" style={vt ? { viewTransitionName: vtName('title', post.slug) } : undefined}>
          <Link to={paths.post(post.slug)} className="outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-2 focus-visible:after:ring-brand-bright">
            {post.title}
          </Link>
        </h3>
        <p className="mt-2 line-clamp-2 text-[14.5px] leading-relaxed text-ink-2">{post.excerpt}</p>
        <div className="mt-auto flex items-center gap-2 pt-5 text-[13px] text-ink-3">
          <Avatar user={post.author} size={22} />
          <span className="truncate text-ink-2">{post.author.displayName}</span>
          <span aria-hidden="true">·</span>
          <time dateTime={post.publishedAt} className="shrink-0">{timeAgo(post.publishedAt)}</time>
          <span className="ml-auto flex shrink-0 items-center gap-3 tabular">
            <span className="inline-flex items-center gap-1" title="Reactions">
              <Sparkles className="size-3.5" /> {compactNumber(totalReactions(post))}
            </span>
            <span className="inline-flex items-center gap-1" title="Comments">
              <MessageCircle className="size-3.5" /> {compactNumber(post.commentCount)}
            </span>
          </span>
        </div>
      </div>
    </article>
  );
}

/* ─── Featured: spotlight follows the pointer ──────────────────────────
   The glow is a fixed-size element moved with `transform` (compositor only,
   no repaint of a big gradient per mouse move), eased toward the pointer with
   frame-rate-independent smoothing so it trails like it has mass. The loop
   runs only while the glow is still catching up. No React state involved.
─────────────────────────────────────────────────────────────────────── */
export function FeaturedCard({ post }: { post: Post }) {
  const ref = useRef<HTMLElement>(null);
  const glow = useRef<HTMLDivElement>(null);
  const target = useRef({ x: 0, y: 0 });
  const pos = useRef({ x: 0, y: 0, ready: false });
  const raf = useRef(0);
  const last = useRef(0);
  const [bookmarked, toggleBookmark] = useBookmark(post.slug);

  const tick = (now: number) => {
    const el = glow.current;
    if (!el) return;
    const dt = Math.min(0.05, (now - (last.current || now)) / 1000);
    last.current = now;
    const k = 1 - Math.exp(-dt * 9);
    const p = pos.current;
    p.x += (target.current.x - p.x) * k;
    p.y += (target.current.y - p.y) * k;
    el.style.transform = `translate3d(${p.x}px, ${p.y}px, 0) translate(-50%, -50%)`;
    if (Math.abs(target.current.x - p.x) + Math.abs(target.current.y - p.y) > 0.4) {
      raf.current = requestAnimationFrame(tick);
    } else {
      raf.current = 0;
      last.current = 0;
    }
  };

  const onMove = (e: PointerEvent) => {
    const el = ref.current;
    if (!el || e.pointerType === 'touch') return;
    const r = el.getBoundingClientRect();
    target.current = { x: e.clientX - r.left, y: e.clientY - r.top };
    // First touch of the card: start under the pointer instead of sliding in from the corner.
    if (!pos.current.ready) pos.current = { ...target.current, ready: true };
    if (!raf.current) raf.current = requestAnimationFrame(tick);
  };

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  return (
    <article
      ref={ref}
      onPointerMove={onMove}
      className="group relative grid overflow-hidden rounded-3xl bg-surface ring-1 ring-line transition-[box-shadow] duration-200 hover:ring-line-strong md:grid-cols-[1.15fr_1fr]"
    >
      <div
        ref={glow}
        aria-hidden="true"
        className="pointer-events-none absolute left-0 top-0 z-10 size-[560px] rounded-full opacity-0 transition-opacity duration-300 group-hover:opacity-100"
        style={{
          background: 'radial-gradient(closest-side, color-mix(in srgb, var(--brand-bright) 16%, transparent), transparent)',
          willChange: 'transform',
        }}
      />
      <div className="relative">
        <Cover post={post} className="aspect-[16/10] h-full md:aspect-auto md:min-h-[380px]" />
        <BookmarkButton
          active={bookmarked}
          onToggle={toggleBookmark}
          className="absolute right-3 top-3 z-20 bg-black/45 !text-white/90 hover:bg-black/60"
        />
      </div>
      <div className="relative flex flex-col p-7 md:p-9">
        <div className="flex items-center gap-2">
          <Pill className="border-brand-bright/30 text-signal">Featured</Pill>
          <Pill>{post.category}</Pill>
        </div>
        <h2
          className="display mt-5 text-[2.4rem] leading-[1.05] text-ink md:text-[2.9rem]"
          style={{ viewTransitionName: vtName('title', post.slug) }}
        >
          <Link to={paths.post(post.slug)} className="outline-none after:absolute after:inset-0 after:z-10 focus-visible:after:ring-2 focus-visible:after:ring-brand-bright">
            {post.title}
          </Link>
        </h2>
        <p className="mt-4 max-w-[52ch] text-[15.5px] leading-relaxed text-ink-2">{post.excerpt}</p>
        <div className="mt-auto flex items-center gap-3 pt-8 text-sm text-ink-3">
          <Avatar user={post.author} size={32} />
          <div className="min-w-0">
            <div className="truncate text-ink">{post.author.displayName}</div>
            <div className="text-[13px]">
              {timeAgo(post.publishedAt)} · {post.readMinutes} min read
            </div>
          </div>
          <span className="ml-auto inline-flex items-center gap-1.5 font-medium text-ink transition-transform duration-200 ease-out group-hover:translate-x-0.5">
            Read <ArrowUpRight className="size-4" />
          </span>
        </div>
      </div>
    </article>
  );
}

/* ─── Trending: ranked list ────────────────────────────────────────── */
export function TrendingList({ posts }: { posts: Post[] }) {
  return (
    <ol className="divide-y divide-line">
      {posts.map((p, i) => (
        <li key={p.slug} className="group relative flex gap-4 py-4 first:pt-0 last:pb-0">
          <span
            aria-hidden="true"
            className="display w-5 shrink-0 text-[1.75rem] leading-[0.9] text-ink-3 transition-colors duration-150 group-hover:text-signal"
          >
            {i + 1}
          </span>
          <div className="min-w-0">
            <Link
              to={paths.post(p.slug)}
              className="line-clamp-2 font-medium leading-snug text-ink outline-none after:absolute after:inset-0 focus-visible:after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-brand-bright"
            >
              {p.title}
            </Link>
            <div className="mt-1.5 flex items-center gap-2 text-[13px] text-ink-3">
              <span className="truncate">{p.author.displayName}</span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex shrink-0 items-center gap-1 tabular">
                <Eye className="size-3.5" /> {compactNumber(p.views)}
              </span>
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}
