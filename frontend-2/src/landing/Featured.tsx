/**
 * Scene 4 continued: the featured files. One lead file, then three others in
 * deliberately different shapes (a tile, a brief, a wide strip), so the
 * section reads like a publication's front page rather than a card grid.
 *
 * Every card carries the file ID that was pinned to its node in the stack
 * above. Hover: the visual drifts toward the pointer, a blue light follows it,
 * and the corner brackets close in. All of it is CSS driven by two custom
 * properties written on pointer move, so React never re-renders.
 */
import type { PointerEvent as ReactPointerEvent } from 'react';
import clsx from 'clsx';
import { ArrowUpRight } from 'lucide-react';
import type { Post } from '../lib/types';
import { fileDate, fileOf } from '../lib/files';
import { Link, paths } from '../lib/router';
import { FileVisual } from './FileVisual';

export function track(e: ReactPointerEvent<HTMLElement>) {
  if (e.pointerType === 'touch') return;
  const el = e.currentTarget;
  const r = el.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width;
  const y = (e.clientY - r.top) / r.height;
  el.style.setProperty('--mx', (x * 2 - 1).toFixed(3));
  el.style.setProperty('--my', (y * 2 - 1).toFixed(3));
  el.style.setProperty('--lx', `${(x * 100).toFixed(1)}%`);
  el.style.setProperty('--ly', `${(y * 100).toFixed(1)}%`);
}

export function Brackets() {
  return (
    <span aria-hidden="true" className="brackets">
      <span />
      <span />
      <span />
      <span />
    </span>
  );
}

function FileBar({ post, className }: { post: Post; className?: string }) {
  const f = fileOf(post);
  return (
    <div className={clsx('flex items-center gap-3 font-mono text-[10.5px] uppercase tracking-[0.14em] text-ink-3', className)}>
      <span data-card-id={post.slug} className="text-signal">
        {f.id}
      </span>
      {f.isNew && <span className="rounded-[3px] bg-signal/12 px-1.5 py-0.5 text-signal ring-1 ring-signal/30">New</span>}
      <span className="ml-auto hidden sm:inline">
        L{f.layer} / {f.layerName}
      </span>
    </div>
  );
}

function Meta({ post }: { post: Post }) {
  return (
    <div className="relative z-20 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[10.5px] uppercase tracking-[0.12em] text-ink-3">
      <time dateTime={post.publishedAt}>{fileDate(post.publishedAt)}</time>
      <span>{post.readMinutes} min read</span>
      <span className="text-ink-2">{post.category}</span>
      <span>
        {/* Above the card's stretched link (z-10), so the author opens the profile, not the post. */}
        <Link to={paths.profile(post.author.username)} className="relative z-20 transition-colors duration-150 hover:text-ink">
          {post.author.displayName}
        </Link>
        {post.coauthors && post.coauthors.length > 0 && (
          <span className="text-ink-3">
            {' '}
            with{' '}
            {post.coauthors.map((c, i) => (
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
    </div>
  );
}

function TitleLink({ post, className }: { post: Post; className?: string }) {
  return (
    <Link
      to={paths.post(post.slug)}
      className={clsx('outline-none after:absolute after:inset-0 after:z-10 after:rounded-[inherit] focus-visible:after:ring-2 focus-visible:after:ring-brand-bright', className)}
    >
      {post.title}
    </Link>
  );
}

export function LeadFile({ post }: { post: Post }) {
  return (
    <article data-card={post.slug} onPointerMove={track} className="file-card group relative flex h-full flex-col overflow-hidden rounded-md bg-surface/60 ring-1 ring-line">
      <Brackets />
      <FileVisual post={post} className="aspect-[16/9] lg:aspect-auto lg:min-h-[340px] lg:flex-1" />
      {/* Not `relative`: the title link's stretched ::after anchors to the article, cover image included. */}
      <div className="p-6 sm:p-8">
        <FileBar post={post} />
        <h3 className="display mt-5 max-w-[22ch] text-[clamp(2rem,3.6vw,3.25rem)] leading-[1.04] text-ink">
          <TitleLink post={post} />
        </h3>
        <p className="mt-4 max-w-[60ch] text-[15.5px] leading-relaxed text-ink-2">{post.excerpt}</p>
        <div className="mt-6 flex flex-wrap items-center gap-4">
          <Meta post={post} />
          <span className="ml-auto hidden shrink-0 items-center gap-1 whitespace-nowrap text-sm font-medium text-ink transition-transform duration-200 group-hover:translate-x-0.5 sm:inline-flex">
            Open file <ArrowUpRight className="size-4" />
          </span>
        </div>
      </div>
    </article>
  );
}

export function TileFile({ post }: { post: Post }) {
  return (
    <article data-card={post.slug} onPointerMove={track} className="file-card group relative flex h-full flex-col overflow-hidden rounded-md bg-surface/60 ring-1 ring-line">
      <Brackets />
      <FileVisual post={post} className="aspect-[16/10]" />
      <div className="flex flex-1 flex-col p-6">
        <FileBar post={post} />
        <h3 className="display mt-4 text-[1.75rem] leading-[1.08] text-ink">
          <TitleLink post={post} />
        </h3>
        <div className="mt-auto pt-5">
          <Meta post={post} />
        </div>
      </div>
    </article>
  );
}

/* A brief: no picture, just the designation set large, like a file cover. */
function BriefFile({ post }: { post: Post }) {
  const f = fileOf(post);
  return (
    <article data-card={post.slug} onPointerMove={track} className="file-card group relative flex h-full flex-col overflow-hidden rounded-md bg-surface/60 p-6 ring-1 ring-line">
      <Brackets />
      <div className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-ink-3">
        Brief · L{f.layer} / {f.layerName}
      </div>
      <div data-card-id={post.slug} className="mt-4 font-mono text-[clamp(1.35rem,2vw,1.7rem)] uppercase leading-none tracking-[0.14em] text-signal">
        {f.id}
      </div>
      <div className="mt-1 font-mono text-[10px] tracking-[0.2em] text-ink-3">SIG {f.sig.toUpperCase()}</div>
      <h3 className="display mt-6 text-[1.65rem] leading-[1.1] text-ink">
        <TitleLink post={post} />
      </h3>
      <p className="mt-3 line-clamp-3 text-[14.5px] leading-relaxed text-ink-2">{post.excerpt}</p>
      <div className="mt-auto pt-5">
        <Meta post={post} />
      </div>
    </article>
  );
}

function StripFile({ post }: { post: Post }) {
  return (
    <article
      data-card={post.slug}
      onPointerMove={track}
      className="file-card group relative grid overflow-hidden rounded-md bg-surface/60 ring-1 ring-line md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]"
    >
      <Brackets />
      <div className="flex flex-col p-6 sm:p-8 md:order-1">
        <FileBar post={post} />
        <h3 className="display mt-5 max-w-[20ch] text-[clamp(1.8rem,2.8vw,2.5rem)] leading-[1.06] text-ink">
          <TitleLink post={post} />
        </h3>
        <p className="mt-4 max-w-[52ch] text-[15px] leading-relaxed text-ink-2">{post.excerpt}</p>
        <div className="mt-auto pt-6">
          <Meta post={post} />
        </div>
      </div>
      <FileVisual post={post} className="aspect-[16/9] md:order-2 md:aspect-auto md:min-h-[260px]" />
    </article>
  );
}

export function Featured({
  files,
  title = 'Recent files',
  tag = '04 / Intelligence',
  id = 'intelligence',
  viewAll,
}: {
  files: Post[];
  title?: string;
  tag?: string;
  id?: string;
  viewAll?: string;
}) {
  const [lead, tile, brief, strip] = files;
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="relative">
      <div className="mx-auto max-w-6xl px-5 sm:px-6">
        <div className="flex flex-wrap items-end gap-x-8 gap-y-4">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-signal">{tag}</p>
            <h2 id={`${id}-title`} className="display mt-4 text-[clamp(2.6rem,5vw,4.4rem)] leading-[1.02] text-ink">
              {title}
            </h2>
          </div>
          <p className="max-w-[40ch] pb-2 text-[15px] leading-relaxed text-ink-2 md:ml-auto">
            The latest investigations, filed as they were written up. Each one is tagged with the layer it reaches.
          </p>
          {viewAll && (
            <Link
              to={viewAll}
              className="pressable inline-flex h-10 items-center rounded-md px-4 text-sm font-medium text-ink ring-1 ring-line-strong transition-colors duration-150 hover:bg-surface-2"
            >
              View all
            </Link>
          )}
        </div>

        {lead ? (
          <div className="mt-12 grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="lg:col-span-8 lg:row-span-2">
              <LeadFile post={lead} />
            </div>
            {tile && (
              <div className="lg:col-span-4">
                <TileFile post={tile} />
              </div>
            )}
            {brief && (
              <div className="lg:col-span-4">
                <BriefFile post={brief} />
              </div>
            )}
            {strip && (
              <div className="lg:col-span-12">
                <StripFile post={strip} />
              </div>
            )}
          </div>
        ) : (
          <div className="mt-12 grid gap-5 lg:grid-cols-12" aria-busy="true" aria-label="Loading files">
            <div className="h-[520px] animate-pulse rounded-md bg-surface ring-1 ring-line lg:col-span-8" />
            <div className="h-[520px] animate-pulse rounded-md bg-surface ring-1 ring-line lg:col-span-4" />
          </div>
        )}
      </div>
    </section>
  );
}
