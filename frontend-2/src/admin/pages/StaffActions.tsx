/**
 * Staff actions: everything staff did through the panel and the terminal
 * (GET /api/admin/staff-actions). Filters and page live in the URL; the
 * action list is fixed so every type is filterable, not only those on the
 * first page.
 */
import { useState } from 'react';
import { Info, X } from 'lucide-react';
import { adminGet, pageInfo, qs } from '../api';
import {
  Button,
  DataTable,
  EmptyState,
  IconButton,
  Modal,
  PageHeader,
  Pagination,
  Select,
  formatDateTime,
  useAsync,
  type Column,
} from '../../ui/kit';
import {
  ActionBadge,
  Clip,
  DetailList,
  decodeEntities,
  num,
  pageParam,
  personLabel,
  rows,
  txt,
  useQueryState,
  type Raw,
} from '../parts-b/shared';
import { IdFilter } from '../parts-b/filters';

const DEFAULTS = { type: '', staff: '', target: '', page: '1' } as const;
const LIMIT = 20;

/** Every action_type the server writes (utils/activityLogger.js callers). */
const STAFF_ACTION_GROUPS: [string, string[]][] = [
  [
    'Users',
    [
      'user_updated',
      'user_promoted_admin',
      'user_removed_admin',
      'user_deactivated',
      'user_reactivated',
      'user_archived',
      'user_unarchived',
      'user_banned',
      'user_unbanned',
      'user_deleted',
      'password_reset_admin',
      'email_verified',
      'user_profile_picture_uploaded',
      'mfa_disable_code_sent',
      'mfa_disabled_by_staff',
      'wall_locked',
      'wall_unlocked',
    ],
  ],
  ['Roles', ['role_updated', 'role_deleted', 'role_permissions_updated', 'user_role_added', 'user_role_removed']],
  ['Moderation', ['warning', 'temp_ban', 'ban', 'unban', 'mute', 'unmute', 'clear_warnings', 'hide_user_content']],
  [
    'Comments',
    [
      'comment_approved',
      'comment_rejected',
      'comment_unapproved',
      'comment_hidden',
      'comment_shown',
      'comment_deleted_by_moderator',
      'comments_locked',
      'comments_unlocked',
      'comments_bulk_approve',
      'comments_bulk_reject',
      'comments_bulk_delete',
      'wall_comment_hidden',
      'wall_comment_shown',
      'wall_comment_deleted_by_moderator',
      'wall_message_hidden',
      'wall_message_shown',
    ],
  ],
  ['Posts', ['post_created', 'post_updated', 'post_edited', 'post_disabled', 'post_enabled', 'post_archived', 'post_unarchived', 'post_deleted']],
  [
    'Tickets and contributors',
    [
      'contact_request_assigned',
      'contact_request_responded',
      'contact_request_status',
      'contributor_code_created',
      'contributor_application_approved',
      'contributor_application_rejected',
    ],
  ],
  [
    'Terminal',
    [
      'warning_terminal',
      'clear_warnings_terminal',
      'hide_user_content_terminal',
      'user_banned_terminal',
      'user_unbanned_terminal',
      'temp_ban_terminal',
      'user_role_added_terminal',
      'user_role_removed_terminal',
      'post_published_terminal',
      'post_unpublished_terminal',
      'comment_approved_terminal',
      'comment_hidden_terminal',
      'settings_updated_terminal',
      'contact_request_assigned_terminal',
      'contact_request_status_terminal',
      'contact_request_responded_terminal',
      'user_deleted_terminal',
      'maintenance_toggle_terminal',
      'ip_lockdown_toggle_terminal',
      'announcement_terminal',
      'purge_analytics_terminal',
      'password_reset_terminal',
    ],
  ],
];
const KNOWN = new Set(STAFF_ACTION_GROUPS.flatMap(([, list]) => list));

export default function StaffActionsPage() {
  const [q, setQ] = useQueryState(DEFAULTS);
  const page = pageParam(q.page);
  const [open, setOpen] = useState<Raw | null>(null);

  const res = useAsync(
    () =>
      adminGet<Raw>(
        `/api/admin/staff-actions${qs({ page, limit: LIMIT, action_type: q.type, staff_id: q.staff, targetUserId: q.target })}`,
      ),
    [page, q.type, q.staff, q.target],
  );
  const list = rows(res.data?.actions);
  const info = pageInfo(res.data?.pagination as Raw | undefined, 'totalActions');
  const filtered = !!(q.type || q.staff || q.target);

  const columns: Column<Raw>[] = [
    {
      key: 'when',
      header: 'When',
      cell: (r) => <span className="whitespace-nowrap text-ink-2">{formatDateTime(r.created_at)}</span>,
    },
    { key: 'staff', header: 'Staff', cell: (r) => personLabel(r.staff_username, r.staff_display_name, r.staff_id) },
    { key: 'action', header: 'Action', cell: (r) => <ActionBadge type={txt(r.action_type)} /> },
    {
      key: 'target',
      header: 'Target',
      cell: (r) => (r.target_user_id != null ? personLabel(r.target_username, r.target_display_name, r.target_user_id) : <span className="text-ink-3">—</span>),
      hideBelow: 'sm',
    },
    { key: 'desc', header: 'Description', cell: (r) => <Clip text={decodeEntities(txt(r.description))} />, hideBelow: 'md' },
    {
      key: 'more',
      header: <span className="sr-only">Details</span>,
      cell: (r) => (
        <IconButton
          label="Show details"
          onClick={(e) => {
            e.stopPropagation();
            setOpen(r);
          }}
        >
          <Info className="size-4" />
        </IconButton>
      ),
      className: 'w-10 text-right',
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title="Staff actions" description="What staff changed, from the panel and the terminal." />

      <div className="flex flex-wrap items-end gap-3">
        <Select
          label="Action"
          value={q.type}
          onChange={(e) => setQ({ type: e.target.value, page: null })}
          wrapperClassName="w-full sm:w-72"
          className="h-10 text-sm"
        >
          <option value="">All actions</option>
          {q.type && !KNOWN.has(q.type) && <option value={q.type}>{q.type}</option>}
          {STAFF_ACTION_GROUPS.map(([group, list]) => (
            <optgroup key={group} label={group}>
              {list.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>
        <IdFilter label="Staff user ID" value={q.staff} onChange={(v) => setQ({ staff: v, page: null })} />
        <IdFilter label="Target user ID" value={q.target} onChange={(v) => setQ({ target: v, page: null })} />
        {filtered && (
          <Button variant="ghost" size="sm" icon={<X className="size-4" />} className="mb-1" onClick={() => setQ({ type: null, staff: null, target: null, page: null })}>
            Clear filters
          </Button>
        )}
      </div>

      <DataTable
        rows={list}
        columns={columns}
        rowKey={(r) => txt(r.id)}
        loading={res.loading}
        error={res.error}
        onRetry={res.reload}
        onRowClick={setOpen}
        empty={
          <EmptyState title={filtered ? 'No actions match these filters.' : 'No staff actions yet.'}>
            {page > 1 && list.length === 0 ? 'Try the first page.' : undefined}
          </EmptyState>
        }
      />
      {!res.error && (
        <Pagination page={info.page} pages={info.totalPages} total={info.total} onChange={(p) => setQ({ page: p })} />
      )}

      <Modal open={!!open} onOpenChange={(o) => !o && setOpen(null)} title="Staff action" size="md">
        {open && (
          <DetailList
            items={[
              ['When', formatDateTime(open.created_at)],
              ['Action', <ActionBadge type={txt(open.action_type)} />],
              ['Staff', personLabel(open.staff_username, open.staff_display_name, open.staff_id)],
              ['Target user', open.target_user_id != null ? personLabel(open.target_username, open.target_display_name, open.target_user_id) : null],
              ['Target ID', open.target_id != null ? txt(open.target_id) : null],
              ['Description', txt(open.description) ? decodeEntities(txt(open.description)) : null],
              ['Reason', txt(open.reason) ? decodeEntities(txt(open.reason)) : null],
              ['Duration', open.duration_hours != null && num(open.duration_hours) > 0 ? `${num(open.duration_hours)} hours` : null],
              ['Expires', open.expires_at ? formatDateTime(open.expires_at) : null],
              ['IP address', txt(open.ip_address) ? <span className="font-mono text-[13px]">{txt(open.ip_address)}</span> : null],
              ['Browser', txt(open.user_agent) ? <span className="text-[13px] text-ink-2">{txt(open.user_agent)}</span> : null],
            ]}
          />
        )}
      </Modal>
    </div>
  );
}
