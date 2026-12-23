/**
 * Wall comments: messages people leave on each other's profile walls.
 * Query string: ?filter=all|visible|hidden, ?userId= (wall owners, comma
 * list), ?search=, ?page=, ?limit=.
 */
import { useState } from 'react';
import { toast } from 'sonner';
import clsx from 'clsx';
import { Eye, EyeOff, MessagesSquare, Trash2 } from 'lucide-react';
import { adminGet, adminSend, pageInfo, qs } from '../api';
import { useAdmin } from '../AdminApp';
import { paths } from '../../lib/router';
import { Avatar, Badge, Button, EmptyState, ErrorState, formatDateTime, LoadingBlock, PageHeader, SearchInput, Tabs, useAsync, useConfirm } from '../../ui/kit';
import { MultiPicker } from '../parts-a/MultiPicker';
import { avatarSrc, decode, errMsg, FilterField, flag, ListFooter, toNum, useQueryState } from '../parts-a/util';

type Filter = 'all' | 'visible' | 'hidden';
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'visible', label: 'Visible' },
  { value: 'hidden', label: 'Hidden' },
];

interface WallComment {
  id: number;
  user_id: number;
  author_id: number;
  parent_id?: number | null;
  message: string;
  is_hidden?: unknown;
  created_at: string;
  deleted_by_user_at?: string | null;
  deleted_by_moderator_at?: string | null;
  username?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  profile_picture?: string | null;
  wall_owner_name?: string | null;
  reply_count?: number | string;
}

export default function WallCommentsPage() {
  const { can } = useAdmin();
  const confirm = useConfirm();
  const q = useQueryState();
  const raw = q.get('filter', 'all');
  const filterBy: Filter = (FILTERS.some((f) => f.value === raw) ? raw : 'all') as Filter;
  const owners = q.getList('userId');
  const search = q.get('search');
  const page = q.getInt('page', 1);
  const limit = q.getInt('limit', 20, [10, 20, 50, 100]);
  const canEdit = can('comments.edit');
  const canDelete = can('comments.delete');

  const list = useAsync(
    () =>
      adminGet<{ comments: WallComment[]; pagination?: Record<string, unknown> }>(
        `/api/admin/wall-comments${qs({ page, limit, filter: filterBy === 'all' ? '' : filterBy, userId: owners, search })}`,
      ),
    [page, limit, filterBy, owners.join(','), search],
  );
  const rows = list.data?.comments ?? [];
  const info = pageInfo(list.data?.pagination);
  const [busy, setBusy] = useState<string | null>(null);

  const filter = (patch: Record<string, string>) => q.set({ ...patch, page: null });
  const patchRow = (id: number, patch: Partial<WallComment>) =>
    list.setData((prev) => ({ ...prev!, comments: (prev?.comments ?? []).map((c) => (c.id === id ? { ...c, ...patch } : c)) }));

  const setHidden = async (c: WallComment, is_hidden: boolean) => {
    setBusy(`h${c.id}`);
    try {
      const r = await adminSend<{ message?: string }>('PATCH', `/api/admin/wall-comments/${c.id}/visibility`, { is_hidden });
      toast.success(r.message || (is_hidden ? 'Hidden.' : 'Visible again.'));
      patchRow(c.id, { is_hidden });
    } catch (e) {
      toast.error(errMsg(e, 'Could not change visibility.'));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (c: WallComment) => {
    const r = await confirm({
      title: 'Delete this wall comment?',
      body: 'Its text is erased and it shows as removed by a moderator.',
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!r.ok) return;
    setBusy(`d${c.id}`);
    try {
      const res = await adminSend<{ message?: string }>('DELETE', `/api/admin/wall-comments/${c.id}`);
      toast.success(res.message || 'Wall comment deleted.');
      patchRow(c.id, { deleted_by_moderator_at: new Date().toISOString(), message: '' });
    } catch (e) {
      toast.error(errMsg(e, 'Could not delete the wall comment.'));
    } finally {
      setBusy(null);
    }
  };

  const anyFilter = filterBy !== 'all' || owners.length > 0 || !!search;

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Community" title="Wall comments" description="Messages people leave on each other’s profiles." />

      <Tabs value={filterBy} onChange={(v) => filter({ filter: v === 'all' ? '' : v })} items={FILTERS} label="Visibility" />

      <div className="grid gap-3 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <FilterField label="Search">
          <SearchInput value={search} onChange={(v) => filter({ search: v.trim() })} debounceMs={400} placeholder="Message, author or wall owner" />
        </FilterField>
        <FilterField label="On the wall of">
          <MultiPicker kind="users" label="Wall owners" value={owners} onChange={(ids) => filter({ userId: ids.join(',') })} />
        </FilterField>
      </div>

      {list.error && !list.data ? (
        <div className="rounded-2xl bg-surface ring-1 ring-line">
          <ErrorState message={list.error} onRetry={list.reload} />
        </div>
      ) : !list.data ? (
        <LoadingBlock rows={6} />
      ) : rows.length === 0 ? (
        <div className="rounded-2xl bg-surface ring-1 ring-line">
          <EmptyState icon={<MessagesSquare className="size-5" />} title="No wall comments found">
            {anyFilter ? 'Nothing matches these filters.' : undefined}
          </EmptyState>
        </div>
      ) : (
        <ul className={clsx('space-y-3 transition-opacity', list.loading && 'opacity-60')} aria-busy={list.loading || undefined}>
          {rows.map((c) => {
            const hidden = flag(c.is_hidden);
            const name = decode(c.username) || 'Deleted user';
            const owner = decode(c.wall_owner_name);
            const replies = toNum(c.reply_count);
            const text = decode(c.message).trim();
            const deleted = !!c.deleted_by_moderator_at;
            return (
              <li key={c.id} className="rounded-2xl bg-surface p-4 ring-1 ring-line sm:p-5">
                <div className="flex items-start gap-3">
                  <Avatar src={avatarSrc(c.profile_picture)} name={name} size={36} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-medium text-ink">@{name}</span>
                      <time dateTime={c.created_at} className="text-[12.5px] text-ink-3">
                        {formatDateTime(c.created_at)}
                      </time>
                      <span className="flex flex-wrap gap-1">
                        <Badge tone={hidden ? 'danger' : 'success'}>{hidden ? 'Hidden' : 'Visible'}</Badge>
                        {c.deleted_by_moderator_at ? (
                          <Badge tone="danger">Removed by moderator</Badge>
                        ) : c.deleted_by_user_at ? (
                          <Badge>Deleted by user</Badge>
                        ) : null}
                        {c.parent_id ? <Badge>Reply</Badge> : null}
                      </span>
                    </div>
                    {text ? (
                      <p className="mt-2 whitespace-pre-wrap break-words text-[14.5px] leading-relaxed text-ink-2">{text}</p>
                    ) : (
                      <p className="mt-2 text-[14px] italic text-ink-3">The text was removed.</p>
                    )}
                    <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[12.5px] text-ink-3">
                      <span>
                        On{' '}
                        {owner ? (
                          <a href={paths.profile(owner)} target="_blank" rel="noopener" className="text-ink-2 underline-offset-2 hover:text-signal hover:underline">
                            @{owner}’s wall
                          </a>
                        ) : (
                          'a deleted profile'
                        )}
                      </span>
                      {replies > 0 && (
                        <span>
                          {replies} {replies === 1 ? 'reply' : 'replies'}
                        </span>
                      )}
                      <span className="font-mono text-[11px]">#{c.id}</span>
                    </p>
                    {(canEdit || (canDelete && !deleted)) && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {canEdit && (
                          <Button
                            size="sm"
                            variant={hidden ? 'brand' : 'secondary'}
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
