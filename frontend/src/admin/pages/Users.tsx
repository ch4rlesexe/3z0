/**
 * Users: find accounts, edit them, lock their wall, moderate, read their
 * history. Filters and the page live in the query string; ?edit=<id> opens
 * the editor directly.
 */
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Download, Gavel, History, Lock, LockOpen, Pencil } from 'lucide-react';
import { adminGet, adminSend, downloadFile, pageInfo, qs } from '../api';
import { useAdmin } from '../AdminApp';
import { useStore } from '../../lib/store';
import {
  Avatar,
  Badge,
  Button,
  DataTable,
  EmptyState,
  formatDate,
  IconButton,
  PageHeader,
  SearchInput,
  useAsync,
  useConfirm,
  type Column,
} from '../../ui/kit';
import type { AdminUser, Role } from '../parts-a/types';
import { UserEditModal } from '../parts-a/UserEditModal';
import { UserModerationModal } from '../parts-a/UserModerationModal';
import { UserHistoryModal } from '../parts-a/UserHistoryModal';
import { avatarSrc, decode, errMsg, FilterField, FilterSelect, flag, inFuture, ListFooter, RoleBadge, toNum, useQueryState } from '../parts-a/util';

const STATUS = [
  { value: '', label: 'Any status' },
  { value: 'active', label: 'Active' },
  { value: 'banned', label: 'Banned' },
  { value: 'deactivated', label: 'Deactivated' },
  { value: 'archived', label: 'Archived' },
];
const VERIFIED = [
  { value: '', label: 'Any' },
  { value: 'verified', label: 'Verified' },
  { value: 'unverified', label: 'Unverified' },
];
const SORTS = [
  { value: 'newest', label: 'Newest' },
  { value: 'oldest', label: 'Oldest' },
  { value: 'most_followers', label: 'Most followers' },
  { value: 'most_following', label: 'Most following' },
  { value: 'most_posts', label: 'Most posts' },
];

interface UsersResponse {
  users: AdminUser[];
  pagination?: Record<string, unknown>;
}

function UserBadges({ u }: { u: AdminUser }) {
  const out = [];
  if (flag(u.is_archived)) out.push(<Badge key="a">Archived</Badge>);
  if (flag(u.is_banned)) {
    if (!u.ban_expires_at) out.push(<Badge key="b" tone="danger">Banned</Badge>);
    else if (inFuture(u.ban_expires_at)) out.push(<Badge key="b" tone="danger">Temp ban</Badge>);
    else out.push(<Badge key="b">Ban expired</Badge>);
  }
  if (flag(u.is_deactivated) && !flag(u.is_archived)) out.push(<Badge key="d" tone="warning">Deactivated</Badge>);
  if (flag(u.is_muted) && (!u.mute_expires_at || inFuture(u.mute_expires_at))) out.push(<Badge key="m" tone="warning">Muted</Badge>);
  return out.length ? <span className="flex flex-wrap gap-1">{out}</span> : null;
}

export default function UsersPage() {
  const { can } = useAdmin();
  const confirm = useConfirm();
  const me = useStore((s) => s.me);
  const q = useQueryState();
  const role = q.get('role');
  const status = q.get('status');
  const verified = q.get('verified');
  const search = q.get('search');
  const sort = q.get('sort', 'newest');
  const page = q.getInt('page', 1);
  const limit = q.getInt('limit', 20, [10, 20, 50, 100]);

  const canManage = can('users.manage');
  const canEdit = canManage || can('users.manage_roles');
  const canBan = can('users.ban');

  const roles = useAsync(async () => (await adminGet<{ roles?: Role[] }>('/api/admin/roles')).roles ?? [], []);
  const list = useAsync(
    () => adminGet<UsersResponse>(`/api/admin/users${qs({ page, limit, role, status, verified, search, sort })}`),
    [page, limit, role, status, verified, search, sort],
  );

  const editId = q.getInt('edit', 0);
  const [moderate, setModerate] = useState<{ id: number; username: string } | null>(null);
  const [history, setHistory] = useState<{ id: number; username: string } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [locking, setLocking] = useState<number | null>(null);

  const filter = (patch: Record<string, string>) => q.set({ ...patch, page: null });
  const info = pageInfo(list.data?.pagination);
  const rows = list.data?.users ?? [];

  const exportCsv = async () => {
    setExporting(true);
    try {
      await downloadFile('/api/admin/export/users', 'users-export.csv');
      toast.success('Export downloaded.');
    } catch (e) {
      toast.error(errMsg(e, 'Export failed.'));
    } finally {
      setExporting(false);
    }
  };

  const toggleWall = async (u: AdminUser) => {
    const locked = !flag(u.wall_locked);
    const name = decode(u.username);
    const r = await confirm({
      title: locked ? 'Lock profile wall?' : 'Unlock profile wall?',
      body: locked ? `Nobody else can post on @${name}’s profile wall until it’s unlocked.` : `People can post on @${name}’s profile wall again.`,
      confirmLabel: locked ? 'Lock wall' : 'Unlock wall',
      tone: locked ? 'danger' : 'primary',
    });
    if (!r.ok) return;
    setLocking(u.id);
    try {
      const res = await adminSend<{ message?: string }>('PATCH', `/api/admin/users/${u.id}/wall-lock`, { locked });
      toast.success(res.message || (locked ? 'Wall locked.' : 'Wall unlocked.'));
      list.setData((prev) => ({ ...prev!, users: (prev?.users ?? []).map((x) => (x.id === u.id ? { ...x, wall_locked: locked } : x)) }));
    } catch (e) {
      toast.error(errMsg(e, 'Could not change the wall lock.'));
    } finally {
      setLocking(null);
    }
  };

  const columns = useMemo<Column<AdminUser>[]>(
    () => [
      {
        key: 'user',
        header: 'User',
        cell: (u) => {
          const archived = flag(u.is_archived);
          const handle = decode(archived ? u.archived_username || u.username : u.username);
          const full = decode(u.display_name) || decode([u.first_name, u.last_name].filter(Boolean).join(' '));
          return (
            <div className="flex min-w-[200px] items-center gap-3">
              <Avatar src={avatarSrc(u.profile_picture)} name={full || handle} size={36} />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate font-medium text-ink">@{handle}</span>
                  <UserBadges u={u} />
                </div>
                {full && <p className="truncate text-[12.5px] text-ink-3">{full}</p>}
                <p className="truncate text-[12.5px] text-ink-3 md:hidden">{decode(u.email)}</p>
              </div>
            </div>
          );
        },
      },
      { key: 'email', header: 'Email', hideBelow: 'md', cell: (u) => <span className="text-ink-2">{decode(u.email)}</span> },
      { key: 'posts', header: 'Posts', hideBelow: 'lg', className: 'tabular text-ink-2', cell: (u) => toNum(u.post_count) },
      {
        key: 'roles',
        header: 'Roles',
        hideBelow: 'md',
        cell: (u) =>
          u.roles?.length ? (
            <span className="flex max-w-[260px] flex-wrap gap-1">
              {u.roles.map((r) => (
                <RoleBadge key={r.id} name={decode(r.name)} color={r.color} />
              ))}
            </span>
          ) : (
            <span className="text-[12.5px] text-ink-3">No roles</span>
          ),
      },
      { key: 'joined', header: 'Joined', hideBelow: 'sm', className: 'whitespace-nowrap text-ink-2', cell: (u) => formatDate(u.created_at) },
      {
        key: 'actions',
        header: <span className="sr-only">Actions</span>,
        className: 'w-px',
        cell: (u) => {
          const name = decode(u.username);
          const self = !!me?.userId && me.userId === String(u.id);
          const locked = flag(u.wall_locked);
          return (
            <div className="flex items-center justify-end gap-0.5">
              {canEdit && (
                <IconButton label={`Edit @${name}`} onClick={() => q.set({ edit: u.id })}>
                  <Pencil className="size-4" />
                </IconButton>
              )}
              {canManage && (
                <IconButton
                  label={locked ? `Unlock @${name}’s wall` : `Lock @${name}’s wall`}
                  onClick={() => toggleWall(u)}
                  disabled={locking === u.id}
                  className={locked ? 'text-[#f8cd7c]' : undefined}
                >
                  {locked ? <Lock className="size-4" /> : <LockOpen className="size-4" />}
                </IconButton>
              )}
              {canBan && !self && (
                <IconButton label={`Moderate @${name}`} onClick={() => setModerate({ id: u.id, username: name })}>
                  <Gavel className="size-4" />
                </IconButton>
              )}
              <IconButton label={`History of @${name}`} onClick={() => setHistory({ id: u.id, username: name })}>
                <History className="size-4" />
              </IconButton>
            </div>
          );
        },
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canEdit, canManage, canBan, me?.userId, locking],
  );

  const anyFilter = !!(role || status || verified || search);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="People"
        title="Users"
        description="Edit accounts, manage roles, and moderate."
        actions={
          canManage && (
            <Button icon={<Download className="size-4" />} busy={exporting} onClick={exportCsv}>
              Export CSV
            </Button>
          )
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_repeat(4,minmax(0,1fr))]">
        <FilterField label="Search" className="sm:col-span-2 lg:col-span-1">
          <SearchInput
            value={search}
            onChange={(v) => filter({ search: v.trim() })}
            debounceMs={500}
            placeholder="Username, email or name"
          />
        </FilterField>
        <FilterSelect
          label="Role"
          value={role}
          onChange={(v) => filter({ role: v })}
          options={[{ value: '', label: 'Any role' }, ...(roles.data ?? []).map((r) => ({ value: String(r.id), label: decode(r.name) }))]}
        />
        <FilterSelect label="Status" value={status} onChange={(v) => filter({ status: v })} options={STATUS} />
        <FilterSelect label="Verification" value={verified} onChange={(v) => filter({ verified: v })} options={VERIFIED} />
        <FilterSelect label="Sort" value={sort} onChange={(v) => filter({ sort: v === 'newest' ? '' : v })} options={SORTS} />
      </div>

      <DataTable
        rows={rows}
        columns={columns}
        rowKey={(u) => String(u.id)}
        loading={list.loading}
        error={list.error && !list.data ? list.error : undefined}
        onRetry={list.reload}
        empty={
          <EmptyState title="No users found">
            {anyFilter ? 'Nothing matches these filters.' : undefined}
          </EmptyState>
        }
        className={list.loading && rows.length ? 'opacity-70 transition-opacity' : 'transition-opacity'}
      />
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

      <UserEditModal userId={editId || null} roles={roles.data ?? []} onClose={() => q.set({ edit: null })} onChanged={list.reload} />
      <UserModerationModal target={moderate} onClose={() => setModerate(null)} onChanged={list.reload} />
      <UserHistoryModal target={history} onClose={() => setHistory(null)} />
    </div>
  );
}
