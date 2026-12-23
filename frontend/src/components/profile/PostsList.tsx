/**
 * Everything the user has published (GET /api/users/:u/posts). The route
 * returns the whole list at once, so "Show more" pages through it locally.
 */
import { useState } from 'react';
import { Eye, FileText, PenLine } from 'lucide-react';
import type { ProfilePost } from '../../lib/api-profile';
import { compactNumber, fullDate, pluralize } from '../../lib/format';
import { Link, paths, useRouter } from '../../lib/router';
import { goWrite, useCanWrite, writingLabel } from '../../lib/writing';
import { Button, EmptyState, ErrorState } from '../../ui/kit';

const STEP = 10;

export function PostsList({
  posts,
  error,
  onRetry,
  isOwner,
  ownerName,
}: {
  posts: ProfilePost[] | undefined;
  error: string | null;
  onRetry: () => void;
  isOwner: boolean;
  ownerName: string;
}) {
  const [limit, setLimit] = useState(STEP);
  const canWrite = useCanWrite();
  const { navigate } = useRouter();

  if (!posts && error) return <ErrorState message={error} onRetry={onRetry} />;
  if (!posts) {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Loading posts">
        {[0, 1, 2].map((i) => (
          <div key={i} className="animate-pulse rounded-2xl bg-surface p-5 ring-1 ring-line" style={{ opacity: 1 - i * 0.2 }}>
            <div className="h-5 w-2/3 rounded bg-surface-2" />
            <div className="mt-3 h-3 w-full rounded bg-surface-2" />
            <div className="mt-2 h-3 w-1/3 rounded bg-surface-2" />
          </div>
        ))}
      </div>
    );
  }
  if (posts.length === 0) {
    return (
      <EmptyState
        icon={<FileText className="size-5" />}
        title={isOwner ? 'You haven’t published anything yet.' : 'No posts yet'}
        className="rounded-2xl border border-dashed border-line-strong"
        action={
          isOwner ? (
            <Button variant="primary" icon={<PenLine className="size-4" />} onClick={() => goWrite(canWrite, navigate)}>
              {canWrite ? 'Write your first post' : writingLabel(false)}
            </Button>
          ) : undefined
        }
      >
        {isOwner ? undefined : `${ownerName} hasn’t published a post yet.`}
      </EmptyState>
    );
  }

  const shown = posts.slice(0, limit);
  return (
    <div>
      <p className="mb-4 text-[13.5px] text-ink-3">
        {posts.length.toLocaleString()} published {pluralize(posts.length, 'post')}
      </p>
      <ol className="divide-y divide-line overflow-hidden rounded-2xl bg-surface/60 ring-1 ring-line">
        {shown.map((p) => (
          <li key={p.id || p.slug}>
            <Link
              to={paths.post(p.slug)}
              className="group block px-5 py-4 outline-none transition-colors duration-150 hover:bg-surface-2/70 focus-visible:bg-surface-2/70 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-bright sm:px-6"
            >
              <h3 className="display text-[1.45rem] leading-[1.15] text-ink">{p.title}</h3>
              {p.excerpt && <p className="mt-1.5 line-clamp-2 text-[14.5px] leading-relaxed text-ink-2">{p.excerpt}</p>}
              <p className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] uppercase tracking-[0.12em] text-ink-3">
                {p.createdAt && <time dateTime={p.createdAt}>{fullDate(p.createdAt)}</time>}
                <span className="inline-flex items-center gap-1">
                  <Eye className="size-3.5" aria-hidden="true" />
                  {compactNumber(p.views)} {pluralize(p.views, 'view')}
                </span>
              </p>
            </Link>
          </li>
        ))}
      </ol>
      {posts.length > limit && (
        <div className="mt-5 flex justify-center">
          <Button size="sm" onClick={() => setLimit((n) => n + STEP)}>
            Show more posts
            <span className="font-mono text-[11px] text-ink-3">{posts.length - limit} left</span>
          </Button>
        </div>
      )}
    </div>
  );
}
