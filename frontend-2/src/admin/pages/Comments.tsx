/**
 * Comments: review, approve, hide and delete reader comments.
 *
 * Query string: ?status=all|approved|pending|hidden, ?postId=1,2, ?userId=3,
 * ?search=, ?page=, ?limit=, and ?commentId= to scroll to and highlight one
 * comment (the moderation queue and the dashboard link here that way).
 */
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import clsx from 'clsx';
import { Check, ChevronDown, Download, Eye, EyeOff, MessageSquare, Trash2, X } from 'lucide-react';
import { adminGet, adminSend, downloadFile, pageInfo, qs } from '../api';
import { useAdmin } from '../AdminApp';
import { paths } from '../../lib/router';
import {
  Avatar,
  Badge,
  Button,
  EmptyState,
  ErrorState,
  formatDateTime,
  LoadingBlock,
  PageHeader,
  SearchInput,
  Spinner,
  Tabs,
  useAsync,
  useConfirm,
} from '../../ui/kit';
import type { AdminComment } from '../parts-a/types';
import { MultiPicker } from '../parts-a/MultiPicker';
import { avatarSrc, decode, errMsg, FilterField, flag, ListFooter, toNum, useQueryState } from '../parts-a/util';

type Status = 'all' | 'approved' | 'pending' | 'hidden';
const STATUSES: { value: Status; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'approved', label: 'Approved' },
  { value: 'pending', label: 'Pending' },
  { value: 'hidden', label: 'Hidden' },
];

interface CommentsResponse {
  comments: AdminComment[];
  pagination?: Record<string, unknown>;
}

function authorName(c: AdminComment): string {
  return decode(c.username) || 'Deleted user';
}

function DeletionBadge({ c }: { c: AdminComment }) {
  if (c.deleted_by_moderator_at) return <Badge tone="danger">Removed by moderator</Badge>;
  if (c.deleted_by_user_at) return <Badge>Deleted by user</Badge>;
  return null;
}

/** Replies to one comment, loaded when opened (GET /api/admin/comments/:id/replies). */
function Replies({ id }: { id: number }) {
  const { data, error, reload } = useAsync(async () => (await adminGet<{ replies?: AdminComment[] }>(`/api/admin/comments/${id}/replies`)).replies ?? [], [id]);
  if (error) return <ErrorState message={error} onRetry={reload} className="py-6" />;
  if (!data) return <LoadingBlock rows={2} className="mt-3" />;
  if (!data.length) return <p className="mt-3 text-[13px] text-ink-3">No replies.</p>;
  return (
    <ul className="mt-3 space-y-2 border-l border-line-strong pl-4">
      {data.map((r) => (
        <li key={r.id} className="rounded-xl bg-surface-2/60 px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
            <span className="min-w-0 max-w-full break-all font-medium text-ink">@{authorName(r)}</span>
            <span className="text-ink-3">{formatDateTime(r.created_at)}</span>
            {!flag(r.is_approved) && <Badge tone="warning">Pending</Badge>}
            {flag(r.is_hidden) && <Badge tone="danger">Hidden</Badge>}
            <DeletionBadge c={r} />
            <span className="font-mono text-[11px] text-ink-3">#{r.id}</span>
          </div>
          <p className="mt-1 whitespace-pre-wrap break-words text-[13.5px] text-ink-2">
            {decode(r.content).trim() || <span className="italic text-ink-3">The text was removed.</span>}
          </p>
        </li>
      ))}
    </ul>
  );
}

export default function CommentsPage() {
  const { can } = useAdmin();
  const confirm = useConfirm();
  const q = useQueryState();
  const rawStatus = q.get('status', 'all');
  const status: Status = (STATUSES.some((s) => s.value === rawStatus) ? rawStatus : 'all') as Status;
  const postIds = q.getList('postId');
  const userIds = q.getList('userId');
  const search = q.get('search');
  const page = q.getInt('page', 1);
  const limit = q.getInt('limit', 20, [10, 20, 50, 100]);
  const highlight = q.get('commentId');

  const canApprove = can('comments.approve');
  const canEdit = can('comments.edit');
  const canDelete = can('comments.delete');
  const canBulk = canApprove || canDelete;

  const list = useAsync(
    () =>
      adminGet<CommentsResponse>(
        `/api/admin/comments${qs({ page, limit, status: status === 'all' ? '' : status, postId: postIds, userId: userIds, search })}`,
      ),
    [page, limit, status, postIds.join(','), userIds.join(','), search],
  );
  const rows = list.data?.comments ?? [];
  const info = pageInfo(list.data?.pagination);

  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [lit, setLit] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);

  // A new result set starts with nothing selected.
  const queryKey = [page, limit, status, postIds.join(','), userIds.join(','), search].join('|');
  useEffect(() => setSelected(new Set()), [queryKey]);

  // ?commentId=: bring it into view and light it up for a moment.
  useEffect(() => {
    if (!highlight || !rows.length) return;
    const id = Number(highlight);
    if (!rows.some((c) => c.id === id)) return;
    const el = document.getElementById(`admin-comment-${id}`);
    el?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
    setLit(id);
    const t = window.setTimeout(() => setLit(null), 3000);
    q.set({ commentId: null });
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlight, rows]);

  const filter = (patch: Record<string, string>) => q.set({ ...patch, page: null });
  const patchRow = (id: number, patch: Partial<AdminComment>) =>
    list.setData((prev) => ({ ...prev!, comments: (prev?.comments ?? []).map((c) => (c.id === id ? { ...c, ...patch } : c)) }));

  const approve = async (c: AdminComment, isApproved: boolean) => {
    setBusy(`a${c.id}`);
    try {
      const r = await adminSend<{ message?: string }>('PUT', `/api/admin/comments/${c.id}/approve`, { isApproved });
      toast.success(r.message || (isApproved ? 'Comment approved.' : 'Comment rejected.'));
      patchRow(c.id, { is_approved: isApproved });
    } catch (e) {
      toast.error(errMsg(e, 'Could not update the comment.'));
    } finally {
      setBusy(null);
    }
  };

  const setHidden = async (c: AdminComment, is_hidden: boolean) => {
    setBusy(`h${c.id}`);
    try {
      const r = await adminSend<{ message?: string }>('PATCH', `/api/admin/comments/${c.id}/visibility`, { is_hidden });
      toast.success(r.message || (is_hidden ? 'Comment hidden.' : 'Comment shown.'));
      patchRow(c.id, { is_hidden });
    } catch (e) {
      toast.error(errMsg(e, 'Could not change visibility.'));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (c: AdminComment) => {
    const r = await confirm({
      title: 'Delete this comment?',
      body: 'It’s replaced by “Removed by moderator” on the post. Replies stay.',
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!r.ok) return;
    setBusy(`d${c.id}`);
    try {
      const res = await adminSend<{ message?: string }>('DELETE', `/api/admin/comments/${c.id}`);
      toast.success(res.message || 'Comment deleted.');
      patchRow(c.id, { deleted_by_moderator_at: new Date().toISOString(), content: '' });
    } catch (e) {
      toast.error(errMsg(e, 'Could not delete the comment.'));
    } finally {
      setBusy(null);
    }
  };

  const bulk = async (action: 'approve' | 'reject' | 'delete') => {
    const ids = [...selected];
    if (!ids.length) return;
    if (action === 'delete') {
      const r = await confirm({
        title: `Delete ${ids.length} ${ids.length === 1 ? 'comment' : 'comments'} for good?`,
        body: 'Bulk delete erases them from the database, with no “Removed by moderator” placeholder. This can’t be undone. To keep a placeholder, delete comments one at a time.',
        confirmLabel: 'Delete permanently',
        tone: 'danger',
      });
      if (!r.ok) return;
    }
    setBusy(`bulk-${action}`);
    try {
      const r = await adminSend<{ message?: string }>('POST', '/api/admin/comments/bulk', { action, commentIds: ids });
      toast.success(r.message || 'Done.');
      setSelected(new Set());
      list.reload();
    } catch (e) {
      toast.error(errMsg(e, 'The bulk action failed.'));
    } finally {
      setBusy(null);
    }
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      await downloadFile('/api/admin/export/comments', 'comments-export.csv');
      toast.success('Export downloaded.');
    } catch (e) {
      toast.error(errMsg(e, 'Export failed.'));
    } finally {
      setExporting(false);
    }
  };

  const toggle = (id: number) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const allOn = rows.length > 0 && rows.every((c) => selected.has(c.id));
  const anyFilter = status !== 'all' || postIds.length > 0 || userIds.length > 0 || !!search;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Community"
        title="Comments"
        description="Approve, hide and remove what readers write under posts."
        actions={
          can('comments.view') && (
            <Button icon={<Download className="size-4" />} busy={exporting} onClick={exportCsv}>
              Export CSV
            </Button>
          )
        }
      />

      <Tabs value={status} onChange={(v) => filter({ status: v === 'all' ? '' : v })} items={STATUSES} label="Comment status" />

      <div className="grid gap-3 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <FilterField label="Search">
          <SearchInput value={search} onChange={(v) => filter({ search: v.trim() })} debounceMs={400} placeholder="Text, author or post title" />
        </FilterField>
        <FilterField label="Posts">
          <MultiPicker kind="posts" label="Posts" value={postIds} onChange={(ids) => filter({ postId: ids.join(',') })} />
        </FilterField>
        <FilterField label="Authors">
          <MultiPicker kind="users" label="Authors" value={userIds} onChange={(ids) => filter({ userId: ids.join(',') })} />
        </FilterField>
      </div>

      {/* Bulk actions */}
      {canBulk && rows.length > 0 && (
        <div
          className={clsx(
            'sticky top-[72px] z-30 flex flex-wrap items-center gap-2 rounded-2xl px-4 py-2.5 ring-1 backdrop-blur-xl transition-colors duration-150',
            selected.size ? 'bg-surface-2/95 ring-brand/40' : 'bg-surface/80 ring-line',
          )}
        >
          <label className="mr-auto flex cursor-pointer items-center gap-2.5 text-[13.5px] text-ink-2">
            <input
              type="checkbox"
              checked={allOn}
              onChange={() => setSelected(allOn ? new Set() : new Set(rows.map((c) => c.id)))}
              className="size-4 cursor-pointer accent-[var(--brand-bright)]"
            />
            {selected.size ? <span className="text-ink">{selected.size} selected</span> : 'Select all on this page'}
          </label>
          {selected.size > 0 && (
            <>
              {canApprove && (
                <>
                  <Button size="sm" icon={<Check className="size-4" />} busy={busy === 'bulk-approve'} disabled={!!busy} onClick={() => bulk('approve')}>
                    Approve
                  </Button>
                  <Button size="sm" icon={<X className="size-4" />} busy={busy === 'bulk-reject'} disabled={!!busy} onClick={() => bulk('reject')}>
                    Reject
                  </Button>
                </>
              )}
              {canDelete && (
                <Button size="sm" variant="danger" icon={<Trash2 className="size-4" />} busy={busy === 'bulk-delete'} disabled={!!busy} onClick={() => bulk('delete')}>
                  Delete
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                Clear
              </Button>
            </>
          )}
        </div>
      )}

      {list.error && !list.data ? (
        <div className="rounded-2xl bg-surface ring-1 ring-line">
          <ErrorState message={list.error} onRetry={list.reload} />
        </div>
      ) : !list.data ? (
        <LoadingBlock rows={6} />
      ) : rows.length === 0 ? (
        <div className="rounded-2xl bg-surface ring-1 ring-line">
          <EmptyState icon={<MessageSquare className="size-5" />} title="No comments found">
            {anyFilter ? 'Nothing matches these filters.' : 'Nobody has commented yet.'}
          </EmptyState>
        </div>
      ) : (
        <ul className={clsx('space-y-3 transition-opacity', list.loading && 'opacity-60')} aria-busy={list.loading || undefined}>
          {rows.map((c) => {
            const approved = flag(c.is_approved);
            const hidden = flag(c.is_hidden);
            const deleted = !!c.deleted_by_moderator_at;
            const replies = toNum(c.reply_count);
            const name = authorName(c);
            const isOpen = open.has(c.id);
            return (
              <li
                key={c.id}
                id={`admin-comment-${c.id}`}
                className={clsx(
                  'scroll-mt-32 rounded-2xl bg-surface p-4 ring-1 transition-[box-shadow,background-color] duration-500 sm:p-5',
                  lit === c.id ? 'bg-brand/10 ring-2 ring-brand-bright' : selected.has(c.id) ? 'ring-brand/40' : 'ring-line',
                )}
              >
                <div className="flex items-start gap-3">
                  {canBulk && (
                    <input
                      type="checkbox"
                      aria-label={`Select comment by @${name}`}
                      checked={selected.has(c.id)}
                      onChange={() => toggle(c.id)}
                      className="mt-2.5 size-4 shrink-0 cursor-pointer accent-[var(--brand-bright)]"
                    />
                  )}
                  <Avatar src={avatarSrc(c.profile_picture)} name={name} size={36} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="min-w-0 max-w-full break-all font-medium text-ink">@{name}</span>
                      <time dateTime={c.created_at} className="text-[12.5px] text-ink-3">
                        {formatDateTime(c.created_at)}
                      </time>
                      <span className="flex flex-wrap gap-1">
                        <Badge tone={approved ? 'success' : 'warning'}>{approved ? 'Approved' : 'Pending'}</Badge>
                        {hidden && <Badge tone="danger">Hidden</Badge>}
                        <DeletionBadge c={c} />
                        {c.parent_id ? <Badge>Reply</Badge> : null}
                      </span>
                    </div>
                    {decode(c.content).trim() ? (
                      <p className="mt-2 whitespace-pre-wrap break-words text-[14.5px] leading-relaxed text-ink-2">{decode(c.content)}</p>
                    ) : (
                      <p className="mt-2 text-[14px] italic text-ink-3">The text was removed.</p>
                    )}
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-ink-3">
                      <span className="min-w-0">
                        On{' '}
                        {c.post_slug ? (
                          <a href={paths.post(c.post_slug)} target="_blank" rel="noopener" className="text-ink-2 underline-offset-2 hover:text-signal hover:underline">
                            {decode(c.post_title) || 'Untitled'}
                          </a>
                        ) : (
                          <span>{decode(c.post_title) || 'a deleted post'}</span>
                        )}
                      </span>
                      {replies > 0 && (
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          onClick={() =>
                            setOpen((prev) => {
                              const next = new Set(prev);
                              if (next.has(c.id)) next.delete(c.id);
                              else next.add(c.id);
                              return next;
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-full text-ink-2 hover:text-ink"
                        >
                          {replies} {replies === 1 ? 'reply' : 'replies'}
                          <ChevronDown className={clsx('size-3.5 transition-transform duration-200', isOpen && 'rotate-180')} aria-hidden="true" />
                        </button>
                      )}
                      <span className="font-mono text-[11px]">#{c.id}</span>
                    </div>
                    {isOpen && <Replies id={c.id} />}

                    {(canApprove || canEdit || (canDelete && !deleted)) && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {canApprove && (
                          <Button
                            size="sm"
                            variant={approved ? 'secondary' : 'brand'}
                            icon={approved ? <X className="size-4" /> : <Check className="size-4" />}
                            busy={busy === `a${c.id}`}
                            disabled={!!busy && busy !== `a${c.id}`}
                            onClick={() => approve(c, !approved)}
                          >
                            {approved ? 'Reject' : 'Approve'}
                          </Button>
                        )}
                        {canEdit && (
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={hidden ? <Eye className="size-4" /> : <EyeOff className="size-4" />}
                            busy={busy === `h${c.id}`}
                            disabled={!!busy && busy !== `h${c.id}`}
                            onClick={() => setHidden(c, !hidden)}
                          >
                            {hidden ? 'Show' : 'Hide'}
                          </Button>
                        )}
                        {canDelete && !deleted && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-[#ff8f93] hover:text-[#ffb1b4]"
                            icon={<Trash2 className="size-4" />}
                            busy={busy === `d${c.id}`}
                            disabled={!!busy && busy !== `d${c.id}`}
                            onClick={() => remove(c)}
                          >
                            Delete
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {list.error && list.data && (
        <p role="alert" className="text-[13px] text-[#ff8f93]">
          Couldn’t refresh: {list.error}
        </p>
      )}
      {list.loading && list.data && <Spinner className="mx-auto block" label="Refreshing" />}

      <ListFooter
        page={info.page}
        pages={info.totalPages}
        total={info.total}
        limit={limit}
        onPage={(p) => q.set({ page: p > 1 ? p : null })}
        onLimit={(n) => q.set({ limit: n === 20 ? null : n, page: null })}
      />
    </div>
  );
}
