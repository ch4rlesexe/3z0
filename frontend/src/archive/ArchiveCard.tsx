/**
 * The archive's two views of a file: a card (grid) and a row (list). Both
 * carry what the old blog cards carried (desk, title, excerpt, tags,
 * reactions, comments, views, date, author) in the file-card language of
 * the landing page: the designation, the generated visual, the brackets.
 *
 * The title link covers the whole card; tags and the author sit above it,
 * so they stay clickable. A tag filters the archive instead of navigating.
 */
import clsx from 'clsx';
import { Eye, Heart, MessageSquare } from 'lucide-react';
import type { Post } from '../lib/types';
import { fileDate, fileOf } from '../lib/files';
import { categoriesOf, reactionTotal } from '../lib/archive';
import { compactNumber, pluralize } from '../lib/format';
import { Link, paths } from '../lib/router';
import { FileVisual } from '../landing/FileVisual';
import { Brackets, track } from '../landing/Featured';

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The search term, marked wherever it appears in the text. */
export function Highlight({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (q.length < 2) return <>{text}</>;
  const parts = text.split(new RegExp(`(${escapeRe(q)})`, 'ig'));
  if (parts.length === 1) return <>{text}</>;
  return (
    <>
      {parts.map((part, i) =>
        i % 2 ? (
          <mark key={i} className="rounded-[2px] bg-signal/20 text-ink [box-decoration-break:clone]">
            {part}
          </mark>
        ) : (
          part
        ),
      )}
    </>
  );
}

export function TagButton({
  tag,
  active,
  onToggle,
  count,
}: {
  tag: string;
  active: boolean;
  onToggle: (tag: string) => void;
  count?: number;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={() => onToggle(tag)}
      title={active ? `Remove the #${tag} filter` : `Show articles tagged #${tag}`}
      className={clsx(
        'relative z-20 inline-flex h-6 max-w-full items-center gap-1.5 rounded-[5px] px-2 font-mono text-[11px] ring-1 transition-[color,background-color,box-shadow] duration-150',
        active ? 'bg-signal/15 text-signal ring-signal/45' : 'text-ink-3 ring-line hover:text-ink hover:ring-line-strong',
      )}
    >
      <span className="sr-only">Tag </span>
      <span className="truncate">#{tag}</span>
      {count != null && (
        <>
          <span aria-hidden="true" className={clsx('text-[10px]', active ? 'text-signal/70' : 'text-ink-3/70')}>
            {count}
          </span>
          <span className="sr-only">, {count} {pluralize(count, 'article')}</span>
        </>
      )}
    </button>
  );
}

function Stats({ post, className }: { post: Post; className?: string }) {
  const items = [
    { Icon: Heart, n: reactionTotal(post), one: 'reaction' },
    { Icon: MessageSquare, n: post.commentCount, one: 'comment' },
    { Icon: Eye, n: post.views, one: 'view' },
  ];
  return (
    <span className={clsx('flex items-center gap-3.5 font-mono text-[11px] text-ink-3', className)}>
      {items.map(({ Icon, n, one }) => (
        <span key={one} className="inline-flex items-center gap-1.5" title={`${n.toLocaleString()} ${pluralize(n, one)}`}>
          <Icon className="size-3.5" aria-hidden="true" />
          {compactNumber(n)}
          <span className="sr-only"> {pluralize(n, one)}</span>
        </span>
      ))}
    </span>
  );
}

export interface FileProps {
  post: Post;
  /** The search, to mark in the title and excerpt. */
  query: string;
  activeTag: string;
  onTag: (tag: string) => void;
}

const isActive = (tag: string, active: string) => !!active && tag.toLowerCase() === active.toLowerCase();

function TitleLink({ post, query, className }: { post: Post; query: string; className?: string }) {
  return (
    <Link
      to={paths.post(post.slug)}
      className={clsx('outline-none after:absolute after:inset-0 after:z-10 after:rounded-[inherit] focus-visible:after:ring-2 focus-visible:after:ring-brand-bright', className)}
    >
      <Highlight text={post.title} query={query} />
    </Link>
  );
}

export function ArchiveCard({ post, query, activeTag, onTag }: FileProps) {
  const f = fileOf(post);
  const desk = categoriesOf(post.category)[0] ?? post.category;
  return (
    <article onPointerMove={track} className="file-card group relative flex h-full flex-col overflow-hidden rounded-md bg-surface/60 ring-1 ring-line">
      <Brackets />
      <FileVisual post={post} className="aspect-[16/9]" />
      {/* Not `relative`: the title link's stretched ::after must anchor to the
          article so the cover image is inside the click target too. */}
      <div className="flex flex-1 flex-col p-5 sm:p-6">
        <div className="flex items-center gap-3 font-mono text-[10.5px] uppercase tracking-[0.14em] text-ink-3">
          <span className="shrink-0 whitespace-nowrap text-signal">{f.id}</span>
          {f.isNew && <span className="shrink-0 rounded-[3px] bg-signal/12 px-1.5 py-0.5 text-signal ring-1 ring-signal/30">New</span>}
          <span className="ml-auto min-w-0 truncate" title={desk}>
            {desk}
          </span>
        </div>
        <h3 className="display mt-4 text-[1.65rem] leading-[1.1] text-ink">
          <TitleLink post={post} query={query} />
        </h3>
        <p className="mt-2.5 line-clamp-3 text-[14.5px] leading-relaxed text-ink-2">
          <Highlight text={post.excerpt} query={query} />
        </p>
        {post.tags.length > 0 && (
          <ul className="relative z-20 mt-4 flex flex-wrap gap-1.5" aria-label="Tags">
            {post.tags.slice(0, 3).map((t) => (
              <li key={t} className="max-w-full">
                <TagButton tag={t} active={isActive(t, activeTag)} onToggle={onTag} />
              </li>
            ))}
          </ul>
        )}
        <div className="mt-auto pt-5">
          <div className="space-y-2.5 border-t border-line pt-4">
            {/* Positioned as a row: the card overlay (z-10) sits below this whole
                subtree, so the author links — not just their own z-index — win. */}
            <div className="relative z-20 flex items-baseline gap-3">
              <span className="min-w-0 truncate text-[13.5px] text-ink-2">
                <Link
                  to={paths.profile(post.author.username)}
                  className="relative z-20 transition-colors duration-150 hover:text-ink"
                >
                  {post.author.displayName}
                </Link>
                {post.coauthors && post.coauthors.length > 0 && (
                  <span className="text-ink-3">
                    {' '}
                    with{' '}
                    {post.coauthors.map((c, i) => (
                      <span key={c.username}>
                        {i > 0 && ', '}
                        <Link
                          to={paths.profile(c.username)}
                          className="relative z-20 transition-colors duration-150 hover:text-ink"
                        >
                          {c.displayName}
                        </Link>
                      </span>
                    ))}
                  </span>
                )}
              </span>
              <time dateTime={post.publishedAt} className="ml-auto shrink-0 font-mono text-[10.5px] uppercase tracking-[0.12em] text-ink-3">
                {fileDate(post.publishedAt)}
              </time>
            </div>
            <div className="flex items-center gap-3">
              <Stats post={post} />
              <span className="ml-auto font-mono text-[10.5px] uppercase tracking-[0.12em] text-ink-3">{post.readMinutes} min read</span>
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}

export function ArchiveRow({ post, query, activeTag, onTag }: FileProps) {
  const f = fileOf(post);
  const desk = categoriesOf(post.category)[0] ?? post.category;
  return (
    <article className="index-row group relative border-b border-line">
      <div className="grid grid-cols-1 gap-x-6 gap-y-2 py-5 md:grid-cols-[8.5rem_minmax(0,1fr)_9.5rem]">
        <div className="flex items-center gap-2 font-mono text-[11.5px] tracking-[0.06em] text-signal md:flex-col md:items-start md:gap-1.5 md:pt-1">
          {f.id}
          {f.isNew && <span className="text-[10px] uppercase tracking-[0.14em] text-ink-2">New</span>}
        </div>
        <div className="min-w-0">
          <h3 className="text-[17px] font-medium leading-snug text-ink">
            <TitleLink post={post} query={query} className="index-title block" />
          </h3>
          <p className="mt-1 line-clamp-2 text-[14px] leading-relaxed text-ink-3 md:line-clamp-1">
            <Highlight text={post.excerpt} query={query} />
          </p>
          <div className="relative z-20 mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
            <Link
              to={paths.profile(post.author.username)}
              className="relative z-20 text-[13px] text-ink-2 transition-colors duration-150 hover:text-ink"
            >
              {post.author.displayName}
            </Link>
            {post.coauthors && post.coauthors.length > 0 && (
              <span className="text-[13px] text-ink-3">
                with{' '}
                {post.coauthors.map((c, i) => (
                  <span key={c.username}>
                    {i > 0 && ', '}
                    <Link
                      to={paths.profile(c.username)}
                      className="relative z-20 text-ink-2 transition-colors duration-150 hover:text-ink"
                    >
                      {c.displayName}
                    </Link>
                  </span>
                ))}
              </span>
            )}
            {post.tags.slice(0, 3).map((t) => (
              <TagButton key={t} tag={t} active={isActive(t, activeTag)} onToggle={onTag} />
            ))}
          </div>
        </div>
        {/* Wide: a right-hand column. Narrow: one line under the text. */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 md:flex-col md:items-end md:gap-2 md:pt-1 md:text-right">
          <time dateTime={post.publishedAt} className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-ink-3">
            {fileDate(post.publishedAt)}
          </time>
          <span className="text-[13px] text-ink-2 max-md:order-first">{desk}</span>
          <Stats post={post} />
        </div>
      </div>
    </article>
  );
}

export function CardSkeleton() {
  return (
    <div className="overflow-hidden rounded-md bg-surface/60 ring-1 ring-line" aria-hidden="true">
      <div className="aspect-[16/9] animate-pulse bg-surface-2" />
      <div className="space-y-3 p-6">
        <div className="h-3 w-32 animate-pulse rounded bg-surface-2" />
        <div className="h-7 w-4/5 animate-pulse rounded bg-surface-2" />
        <div className="h-4 w-full animate-pulse rounded bg-surface-2" />
        <div className="h-4 w-2/3 animate-pulse rounded bg-surface-2" />
      </div>
    </div>
  );
}

export function RowSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-2 border-b border-line py-6 md:grid-cols-[8.5rem_minmax(0,1fr)_9.5rem] md:gap-6" aria-hidden="true">
      <div className="h-3 w-24 animate-pulse rounded bg-surface-2" />
      <div className="space-y-2.5">
        <div className="h-5 w-3/4 animate-pulse rounded bg-surface-2" />
        <div className="h-4 w-full animate-pulse rounded bg-surface-2" />
      </div>
      <div className="h-3 w-20 animate-pulse rounded bg-surface-2 md:ml-auto" />
    </div>
  );
}
