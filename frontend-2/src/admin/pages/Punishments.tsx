/**
 * Punishment history: bans, warnings, mutes and deactivations
 * (GET /api/admin/punishment-history). Filters and page live in the URL.
 */
import { useState } from 'react';
import { Info, X } from 'lucide-react';
import { adminGet, pageInfo, qs } from '../api';
import { Link, paths } from '../../lib/router';
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  IconButton,
  Modal,
  PageHeader,
  Pagination,
  Select,
  formatDate,
  formatDateTime,
  useAsync,
  type Column,
} from '../../ui/kit';
import {
  ActionBadge,
  Clip,
  DetailList,
  JsonBlock,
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

const DEFAULTS = { type: '', user: '', page: '1' } as const;
const LIMIT = 20;

/** Every action_type written to punishment_history. */
const TYPES: { value: string; label: string }[] = [
  { value: '', label: 'All types' },
  { value: 'warning', label: 'Warning' },
  { value: 'temp_ban', label: 'Temporary ban' },
  { value: 'ban', label: 'Ban' },
  { value: 'unban', label: 'Unban' },
  { value: 'mute', label: 'Mute' },
  { value: 'unmute', label: 'Unmute' },
  { value: 'deactivate', label: 'Deactivation' },
  { value: 'temp_deactivate', label: 'Temporary deactivation' },
  { value: 'reactivate', label: 'Reactivation' },
];

function UserLink({ username, displayName, id }: { username: unknown; displayName: unknown; id: unknown }) {
  const u = txt(username);
  const label = personLabel(username, displayName, id);
  if (!u) return <span>{label}</span>;
  return (
    <Link to={paths.profile(decodeEntities(u))} className="hover:text-signal" onClick={(e) => e.stopPropagation()}>
      {label}
    </Link>
  );
}

function Expiry({ value }: { value: unknown }) {
  if (!value) return <span className="text-ink-3">—</span>;
  const t = new Date(String(value)).getTime();
  const past = Number.isFinite(t) && t < Date.now();
  return (
    <span className="whitespace-nowrap">
      {formatDate(value)} {past && <Badge className="ml-1">ended</Badge>}
    </span>
  );
}

export default function PunishmentsPage() {
  const [q, setQ] = useQueryState(DEFAULTS);
  const page = pageParam(q.page);
  const [open, setOpen] = useState<Raw | null>(null);

  const res = useAsync(
    () => adminGet<Raw>(`/api/admin/punishment-history${qs({ page, limit: LIMIT, actionType: q.type, userId: q.user })}`),
    [page, q.type, q.user],
  );
  const list = rows(res.data?.punishments);
  const info = pageInfo(res.data?.pagination as Raw | undefined, 'totalPunishments');
  const filtered = !!(q.type || q.user);

  const columns: Column<Raw>[] = [
    { key: 'when', header: 'When', cell: (r) => <span className="whitespace-nowrap text-ink-2">{formatDateTime(r.created_at)}</span> },
    { key: 'user', header: 'User', cell: (r) => <UserLink username={r.user_username} displayName={r.user_display_name} id={r.user_id} /> },
    { key: 'action', header: 'Action', cell: (r) => <ActionBadge type={txt(r.action_type)} /> },
    { key: 'staff', header: 'Staff', cell: (r) => personLabel(r.admin_username, r.admin_display_name, r.admin_id), hideBelow: 'sm' },
    { key: 'reason', header: 'Reason', cell: (r) => <Clip text={decodeEntities(txt(r.reason))} className="max-w-[18rem]" />, hideBelow: 'md' },
    { key: 'expires', header: 'Ends', cell: (r) => <Expiry value={r.expires_at} />, hideBelow: 'lg' },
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
      <PageHeader title="Punishments" description="Bans, warnings, mutes and deactivations, newest first." />

      <div className="flex flex-wrap items-end gap-3">
        <Select
          label="Type"
          value={TYPES.some((t) => t.value === q.type) ? q.type : ''}
          onChange={(e) => setQ({ type: e.target.value, page: null })}
          options={TYPES}
          wrapperClassName="w-full sm:w-60"
          className="h-10 text-sm"
        />
        <IdFilter label="User ID" value={q.user} onChange={(v) => setQ({ user: v, page: null })} />
        {filtered && (
          <Button variant="ghost" size="sm" icon={<X className="size-4" />} className="mb-1" onClick={() => setQ({ type: null, user: null, page: null })}>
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
        empty={<EmptyState title={filtered ? 'No records match these filters.' : 'No punishments recorded.'} />}
      />
      {!res.error && <Pagination page={info.page} pages={info.totalPages} total={info.total} onChange={(p) => setQ({ page: p })} />}

      <Modal open={!!open} onOpenChange={(o) => !o && setOpen(null)} title="Punishment record" size="md">
        {open && (
          <DetailList
            items={[
              ['When', formatDateTime(open.created_at)],
              ['Action', <ActionBadge type={txt(open.action_type)} />],
              ['User', <UserLink username={open.user_username} displayName={open.user_display_name} id={open.user_id} />],
              ['Staff', personLabel(open.admin_username, open.admin_display_name, open.admin_id)],
              ['Reason', txt(open.reason) ? <span className="whitespace-pre-wrap">{decodeEntities(txt(open.reason))}</span> : null],
              ['Duration', open.duration_hours != null && num(open.duration_hours) > 0 ? `${num(open.duration_hours)} hours` : null],
              ['Ends', open.expires_at ? formatDateTime(open.expires_at) : null],
              ['Details', <JsonBlock value={open.metadata} />],
            ]}
          />
        )}
      </Modal>
    </div>
  );
}
