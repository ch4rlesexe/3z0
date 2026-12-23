/**
 * "Keep reading": the related posts the detail endpoint picks (same desk
 * first, then shared tags, then recent). Cards match the archive's file
 * tiles; when the full post is already in the loaded list we use that, so the
 * card can show its read time.
 */
import clsx from 'clsx';
import type { Post, RelatedPost } from '../../lib/types';
import { REACTIONS } from '../../lib/types';
import { hashString } from '../../lib/rng';
import { fileDate, fileOf } from '../../lib/files';
import { Link, paths } from '../../lib/router';
import { FileVisual } from '../../landing/FileVisual';
import { Brackets, TileFile, track } from '../../landing/Featured';

/** FileVisual and fileOf need a Post; a related post has everything they read. */
function asPost(r: RelatedPost): Post {
  return {
    id: r.id,
    slug: r.slug,
    title: r.title,
    excerpt: r.excerpt,
    contentHtml: '',
    category: r.category,
    tags: [],
    publishedAt: r.publishedAt,
    readMinutes: 0,
    views: 0,
    reactions: Object.fromEntries(REACTIONS.map((x) => [x.type, 0])) as Post['reactions'],
    commentCount: 0,
    author: { username: '', displayName: '' },
    coverSeed: hashString(r.slug),
    coverUrl: r.coverUrl,
  };
}

function RelatedCard({ item }: { item: RelatedPost }) {
  const post = asPost(item);
  const f = fileOf(post);
  const desk = item.category.split(',')[0]?.trim() || item.category;
  return (
    <article
      data-card={item.slug}
      onPointerMove={track}
      className="file-card group relative flex h-full flex-col overflow-hidden rounded-md bg-surface/60 ring-1 ring-line"
    >
      <Brackets />
      <FileVisual post={post} className="aspect-[16/10]" />
      {/* Not `relative`: the title link's stretched ::after anchors to the article, cover image included. */}
      <div className="flex flex-1 flex-col p-6">
        <div className="flex items-center gap-3 font-mono text-[10.5px] uppercase tracking-[0.14em] text-ink-3">
          <span className="text-signal">{f.id}</span>
          <span className="ml-auto hidden sm:inline">
            L{f.layer} / {f.layerName}
          </span>
        </div>
        <h3 className="display mt-4 text-[1.75rem] leading-[1.08] text-ink">
          <Link
            to={paths.post(item.slug)}
            className="outline-none after:absolute after:inset-0 after:z-10 after:rounded-[inherit] focus-visible:after:ring-2 focus-visible:after:ring-brand-bright"
          >
            {item.title}
          </Link>
        </h3>
        {item.excerpt && <p className="mt-3 line-clamp-2 text-[14.5px] leading-relaxed text-ink-2">{item.excerpt}</p>}
        <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 pt-5 font-mono text-[10.5px] uppercase tracking-[0.12em] text-ink-3">
          {item.publishedAt && <time dateTime={item.publishedAt}>{fileDate(item.publishedAt)}</time>}
          <span className="text-ink-2">{desk}</span>
        </div>
      </div>
    </article>
  );
}

export function RelatedPosts({ post, posts, className }: { post: Post; posts: Post[] | null; className?: string }) {
  // The detail endpoint's picks; before it answers (or in demo mode), the loaded list, same desk first.
  const picks: (RelatedPost | Post)[] = post.related
    ? post.related.filter((r) => r.slug !== post.slug).slice(0, 3)
    : (posts ?? [])
        .filter((p) => p.slug !== post.slug)
        .sort((a, b) => Number(b.category === post.category) - Number(a.category === post.category))
        .slice(0, 3);
  if (picks.length === 0) return null;
  return (
    <section className={clsx('mx-auto max-w-6xl px-4 sm:px-6', className)} aria-labelledby="related-title">
      <h2 id="related-title" className="display text-[2.2rem] text-ink">
        Keep reading
      </h2>
      <ul className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {picks.map((p) => {
          const full = 'contentHtml' in p ? p : posts?.find((x) => x.slug === p.slug);
          return <li key={p.slug}>{full ? <TileFile post={full} /> : <RelatedCard item={p as RelatedPost} />}</li>;
        })}
      </ul>
    </section>
  );
}
