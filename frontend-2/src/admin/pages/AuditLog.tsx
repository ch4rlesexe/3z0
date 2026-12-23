/**
 * Audit log: logins (success and failure), settings changes and role
 * changes (GET /api/admin/audit-log). The old page built its action
 * filter from the actions on the first loaded page; this one keeps
 * collecting them as pages load. Filters and page live in the URL.
 */
import { useEffect, useState } from 'react';
import { Info, X } from 'lucide-react';
import { adminGet, pageInfo, qs } from '../api';
import {
  Button,
  DataTable,
  EmptyState,
  IconButton,
  Modal,
  Notice,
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
  JsonBlock,
  decodeEntities,
  jsonSummary,
  pageParam,
  personLabel,
  rows,
  txt,
  useQueryState,
  type Raw,
} from '../parts-b/shared';
import { IdFilter } from '../parts-b/filters';

const DEFAULTS = { action: '', user: '', page: '1' } as const;
const LIMIT = 50;

export default function AuditLogPage() {
  const [q, setQ] = useQueryState(DEFAULTS);
  const page = pageParam(q.page);
  const [open, setOpen] = useState<Raw | null>(null);
  const [seenActions, setSeenActions] = useState<string[]>([]);

  const res = useAsync(
    () => adminGet<Raw>(`/api/admin/audit-log${qs({ page, limit: LIMIT, action: q.action, userId: q.user })}`),
    [page, q.action, q.user],
  );
  const list = rows(res.data?.items);
  const info = pageInfo(res.data?.pagination as Raw | undefined);
  const filtered = !!(q.action || q.user);

  // Like the old page, the filter learns action names from loaded rows.
  useEffect(() => {
    if (!list.length) return;
    setSeenActions((prev) => {
      const next = new Set(prev);
      for (const r of list) {
        const a = txt(r.action);
        if (a) next.add(a);
      }
      return next.size === prev.length ? prev : [...next].sort();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [res.data]);

  const actionOptions = [
    { value: '', label: 'All actions' },
    ...[...new Set([...(q.action ? [q.action] : []), ...seenActions])].sort().map((a) => ({ value: a, label: a })),
  ];

  const columns: Column<Raw>[] = [
    { key: 'when', header: 'Date', cell: (r) => <span className="whitespace-nowrap text-ink-2">{formatDateTime(r.created_at)}</span> },
    { key: 'user', header: 'User', cell: (r) => personLabel(r.username, null, r.user_id) },
    { key: 'action', header: 'Action', cell: (r) => <ActionBadge type={txt(r.action)} /> },
    {
      key: 'entity',
      header: 'Entity',
      hideBelow: 'sm',
      cell: (r) => {
        const t = txt(r.entity_type);
        const id = txt(r.entity_id);
        return t || id ? <span className="text-ink-2">{[t, id ? `#${id}` : ''].filter(Boolean).join(' ')}</span> : <span className="text-ink-3">—</span>;
      },
    },
    { key: 'details', header: 'Details', hideBelow: 'md', cell: (r) => <Clip text={decodeEntities(jsonSummary(r.details))} className="max-w-[20rem]" /> },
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
      <PageHeader title="Audit log" description="Security and admin actions: logins, settings changes, and role changes." />

      <div className="flex flex-wrap items-end gap-3">
        <Select
          label="Action"
          value={q.action}
          onChange={(e) => setQ({ action: e.target.value, page: null })}
          options={actionOptions}
          wrapperClassName="w-full sm:w-72"
          className="h-10 text-sm"
        />
        <IdFilter label="User ID" value={q.user} onChange={(v) => setQ({ user: v, page: null })} />
        {filtered && (
          <Button variant="ghost" size="sm" icon={<X className="size-4" />} className="mb-1" onClick={() => setQ({ action: null, user: null, page: null })}>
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
          <EmptyState title={filtered ? 'No entries match these filters.' : 'No entries yet.'}>
            {!filtered ? 'Events (e.g. login success, login failure, settings updates) will appear here.' : undefined}
          </EmptyState>
        }
      />
      {!res.error && <Pagination page={info.page} pages={info.totalPages} total={info.total} onChange={(p) => setQ({ page: p })} />}

      <Modal open={!!open} onOpenChange={(o) => !o && setOpen(null)} title="Audit entry" size="md">
        {open && (
          <DetailList
            items={[
              ['When', formatDateTime(open.created_at)],
              ['Action', <ActionBadge type={txt(open.action)} />],
              ['User', personLabel(open.username, null, open.user_id)],
              ['Entity', [txt(open.entity_type), txt(open.entity_id) ? `#${txt(open.entity_id)}` : ''].filter(Boolean).join(' ') || null],
              ['IP address', txt(open.ip_address) ? <span className="font-mono text-[13px]">{txt(open.ip_address)}</span> : null],
              ['Browser', txt(open.user_agent) ? <span className="text-[13px] text-ink-2">{txt(open.user_agent)}</span> : null],
              ['Details', <JsonBlock value={open.details} />],
            ]}
          />
        )}
      </Modal>

      {list.length === 0 && !res.loading && !res.error && !filtered && (
        <Notice>If the list stays empty, no events have been logged yet — log in or change a setting to see entries.</Notice>
      )}
    </div>
  );
}
