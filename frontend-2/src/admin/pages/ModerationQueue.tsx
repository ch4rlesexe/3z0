/**
 * Moderation queue: comments waiting for approval
 * (GET /api/admin/moderation-queue). Approve and reject go through the
 * same endpoint as the comments page (PUT /api/admin/comments/:id/approve);
 * "Review" still deep-links into that page, as the old queue did.
 */
import { useState } from 'react';
import { toast } from 'sonner';
import { Check, ClipboardCheck, ExternalLink, RefreshCw, X } from 'lucide-react';
import { adminGet, adminSend } from '../api';
import { adminHref, useAdmin } from '../AdminApp';
import { Link } from '../../lib/router';
import { Badge, Button, EmptyState, ErrorState, LoadingBlock, PageHeader, Spinner, formatDateTime, useAsync } from '../../ui/kit';
import { decodeEntities, errorText, num, rows, txt, type Raw } from '../parts-b/shared';

export default function ModerationQueuePage() {
  const { can } = useAdmin();
  const canApprove = can('comments.approve');
  const [busy, setBusy] = useState<string | null>(null);

  const res = useAsync(async () => {
    const d = await adminGet<Raw>('/api/admin/moderation-queue');
    return { items: rows(d.pendingComments), count: num(d.pendingCommentsCount) };
  }, []);
  const items = res.data?.items ?? [];
  const count = res.data?.count ?? items.length;

  const act = async (r: Raw, isApproved: boolean) => {
    const id = txt(r.id);
    setBusy(`${isApproved ? 'a' : 'r'}${id}`);
    try {
      const out = await adminSend<Raw>('PUT', `/api/admin/comments/${id}/approve`, { isApproved });
      toast.success(txt(out.message) || (isApproved ? 'Comment approved.' : 'Comment rejected.'));
      res.setData((prev) =>
        prev
          ? { items: prev.items.filter((x) => txt(x.id) !== id), count: Math.max(0, prev.count - 1) }
          : { items: [], count: 0 },
      );
    } catch (e) {
      toast.error(errorText(e, 'Could not update the comment.'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Community"
        title="Moderation queue"
        description="Comments held for review, newest first."
        actions={
          <>
            <Button icon={<RefreshCw className="size-4" />} busy={res.loading} onClick={res.reload}>
              Refresh
            </Button>
            <Link
              to={adminHref('comments')}
              className="pressable inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-full bg-ink px-4 text-sm font-medium text-bg transition-colors duration-150 hover:bg-white"
            >
              Manage all comments
            </Link>
          </>
        }
      />

      {res.data && (
        <p className="text-sm text-ink-2" aria-live="polite">
          <Badge tone={count > 0 ? 'warning' : 'success'}>{count}</Badge>{' '}
          <span className="ml-1">{count === 1 ? 'comment' : 'comments'} pending approval</span>
        </p>
      )}

      {res.error && !res.data ? (
        <div className="rounded-2xl bg-surface ring-1 ring-line">
          <ErrorState message={res.error} onRetry={res.reload} />
        </div>
      ) : !res.data ? (
        <LoadingBlock rows={5} />
      ) : items.length === 0 ? (
        <div className="rounded-2xl bg-surface ring-1 ring-line">
          <EmptyState icon={<ClipboardCheck className="size-5" />} title="No pending comments">
            Everything submitted so far has been reviewed.
          </EmptyState>
        </div>
      ) : (
        <ul className={`space-y-3 transition-opacity ${res.loading ? 'opacity-60' : ''}`} aria-busy={res.loading || undefined}>
          {items.map((c) => {
            const id = txt(c.id);
            const author = decodeEntities(txt(c.username)) || 'Anonymous';
            const content = decodeEntities(txt(c.content));
            return (
              <li key={id} className="rounded-2xl bg-surface p-4 ring-1 ring-line sm:p-5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
                  <span className="font-medium text-ink">@{author}</span>
                  <span className="text-ink-3">on post: {decodeEntities(txt(c.post_title)) || '—'}</span>
                  <time dateTime={txt(c.created_at)} className="text-ink-3">
                    {formatDateTime(c.created_at)}
                  </time>
                  <Badge tone="warning">Pending</Badge>
                  <span className="font-mono text-[11px] text-ink-3">#{id}</span>
                </div>
                <p className="mt-2 whitespace-pre-wrap break-words text-[14.5px] leading-relaxed text-ink-2">{content}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {canApprove && (
                    <>
                      <Button
                        size="sm"
                        variant="brand"
                        icon={<Check className="size-4" />}
                        busy={busy === `a${id}`}
                        disabled={!!busy && busy !== `a${id}`}
                        onClick={() => act(c, true)}
                      >
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        icon={<X className="size-4" />}
                        busy={busy === `r${id}`}
                        disabled={!!busy && busy !== `r${id}`}
                        onClick={() => act(c, false)}
                      >
                        Reject
                      </Button>
                    </>
                  )}
                  <Link
                    to={adminHref('comments', { status: 'pending', commentId: id, postId: txt(c.post_id) })}
                    className="pressable inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[13px] font-medium text-ink-2 transition-colors duration-150 hover:bg-surface-2 hover:text-ink"
                  >
                    <ExternalLink className="size-3.5" /> Review
                  </Link>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {res.error && res.data && (
        <p role="alert" className="text-[13px] text-[#ff8f93]">
          Couldn’t refresh: {res.error}
        </p>
      )}
      {res.loading && res.data && <Spinner className="mx-auto block" label="Refreshing" />}
      {!canApprove && res.data && items.length > 0 && (
        <p className="text-[13px] text-ink-3">Approving or rejecting needs the comments.approve permission — use Review to open a comment in context.</p>
      )}
    </div>
  );
}
