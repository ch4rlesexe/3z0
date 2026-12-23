/**
 * User activity: how readers use the site (GET /api/admin/user-activity).
 * The server returns the same summary/trends/most-active payload for
 * every `type`, so Overview, Collective and Timeline are three views of
 * it, as in the old panel. Individual adds the per-user views the old
 * selector promised: GET /api/admin/users/:id/activity-log and
 * /api/admin/users/:id/session-time for a searched user.
 */
import { useState } from 'react';
import { Clock, Eye, FileText, Heart, MessageSquare, Search, Users } from 'lucide-react';
import { adminGet, qs } from '../api';
import {
  Avatar,
  DataTable,
  EmptyState,
  ErrorState,
  LoadingBlock,
  Notice,
  PageHeader,
  Pagination,
  SearchInput,
  Select,
  StatTile,
  formatDateTime,
  useAsync,
  useDebounced,
  type Column,
} from '../../ui/kit';
import { BarChart, BarList, ChartPanel, LineChart } from '../parts-b/charts';
import {
  PERIODS,
  PeriodSelect,
  ActionBadge,
  Clip,
  decodeEntities,
  densify,
  errorText,
  fmtDayLong,
  fmtDayShort,
  fmtInt,
  fmtMinutes,
  num,
  obj,
  pageParam,
  personLabel,
  rows,
  toDayKey,
  txt,
  useQueryState,
  type Raw,
} from '../parts-b/shared';
import { avatarSrc } from '../parts-a/util';

const DEFAULTS = { period: '30', type: 'overview', user: '', page: '1' } as const;
const TYPES = [
  { value: 'overview', label: 'Overview' },
  { value: 'individual', label: 'Individual user' },
  { value: 'collective', label: 'Collective activity' },
  { value: 'timeline', label: 'Activity timeline' },
];
const ACTIVITY_LIMIT = 20;

const nums = (v: unknown): number[] => (Array.isArray(v) ? v.map(num) : []);

export default function UserActivityPage() {
  const [q, setQ] = useQueryState(DEFAULTS);
  const period = PERIODS.some((p) => p.value === q.period) ? q.period : '30';
  const type = TYPES.some((t) => t.value === q.type) ? q.type : 'overview';
  const days = Number(period);

  const res = useAsync(
    () => adminGet<Raw>(`/api/admin/user-activity${qs({ period, type })}`),
    [period, type],
  );
  const summary = obj(res.data?.summary);
  const charts = obj(res.data?.charts);
  const trends = obj(charts.trends);
  const mostActive = rows(charts.mostActive);

  const trendLabels = Array.isArray(trends.labels) ? trends.labels.map((l) => txt(l)) : [];
  const dense = densify(
    trendLabels.map((l, i) => ({
      key: toDayKey(l),
      values: [num(nums(trends.posts)[i]), num(nums(trends.comments)[i]), num(nums(trends.reactions)[i])],
    })),
    days,
    3,
  );

  return (
    <div className="space-y-6">
      <PageHeader title="User activity" description="Who is posting, commenting, reacting and reading — and for how long." />

      <div className="flex flex-wrap items-end gap-3">
        <div>
          <span className="mb-1.5 block text-[13px] text-ink-2">Period</span>
          <PeriodSelect value={period} onChange={(v) => setQ({ period: v })} />
        </div>
        <Select
          label="View"
          value={type}
          onChange={(e) => setQ({ type: e.target.value })}
          options={TYPES}
          wrapperClassName="w-full sm:w-56"
          className="h-10 text-sm"
        />
      </div>

      {res.error && !res.data ? (
        <div className="rounded-2xl bg-surface ring-1 ring-line">
          <ErrorState message={res.error} onRetry={res.reload} />
        </div>
      ) : !res.data ? (
        <LoadingBlock rows={6} />
      ) : type === 'individual' ? (
        <IndividualUser selectedId={q.user} onSelect={(id) => setQ({ user: id, page: null })} page={pageParam(q.page)} onPage={(p) => setQ({ page: p })} />
      ) : (
        <div className={`space-y-6 transition-opacity ${res.loading ? 'opacity-60' : ''}`} aria-busy={res.loading || undefined}>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <StatTile label="Total users" value={fmtInt(num(summary.totalUsers))} icon={<Users className="size-5" />} />
            <StatTile label="Active authors" value={fmtInt(num(summary.activeAuthors))} icon={<FileText className="size-5" />} />
            <StatTile label="Active commenters" value={fmtInt(num(summary.activeCommenters))} icon={<MessageSquare className="size-5" />} />
            <StatTile label="Active reactors" value={fmtInt(num(summary.activeReactors))} icon={<Heart className="size-5" />} />
            <StatTile label="Active viewers" value={fmtInt(num(summary.activeViewers))} icon={<Eye className="size-5" />} />
            <StatTile label="Total time spent" value={fmtMinutes(num(summary.totalTimeSpent))} icon={<Clock className="size-5" />} />
          </div>

          {type === 'overview' && (
            <div className="grid items-start gap-6 xl:grid-cols-2">
              <ChartPanel
                title="Most active users"
                hint="Score: 10 per post, 5 per comment, 2 per reaction."
                table={{
                  head: ['User', 'Score', 'Posts', 'Comments', 'Reactions'],
                  rows: mostActive.map((u) => [
                    personLabel(u.username, null, u.id),
                    fmtInt(num(u.activity_score)),
                    fmtInt(num(u.posts_count)),
                    fmtInt(num(u.comments_count)),
                    fmtInt(num(u.reactions_count)),
                  ]),
                }}
              >
                {mostActive.length === 0 ? (
                  <EmptyState title="No activity in this period." className="py-10" />
                ) : (
                  <ol className="space-y-3">
                    {mostActive.map((u) => (
                      <li key={txt(u.id)} className="flex items-center gap-3">
                        <Avatar src={avatarSrc(u.profile_picture)} name={decodeEntities(txt(u.username)) || 'User'} size={32} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm text-ink">@{decodeEntities(txt(u.username))}</p>
                          <p className="text-[12px] text-ink-3">
                            {fmtInt(num(u.posts_count))} posts · {fmtInt(num(u.comments_count))} comments · {fmtInt(num(u.reactions_count))} reactions
                          </p>
                        </div>
                        <span className="shrink-0 text-sm tabular text-ink-2">{fmtInt(num(u.activity_score))} pts</span>
                      </li>
                    ))}
                  </ol>
                )}
              </ChartPanel>

              <ChartPanel
                title="Activity trends"
                hint="Distinct users posting, commenting and reacting per day."
                table={{
                  head: ['Day', 'Posts', 'Comments', 'Reactions'],
                  rows: dense.labels.map((l, i) => [fmtDayLong(l), fmtInt(dense.series[0]?.[i] ?? 0), fmtInt(dense.series[1]?.[i] ?? 0), fmtInt(dense.series[2]?.[i] ?? 0)]),
                }}
              >
                <LineChart
                  labels={dense.labels}
                  series={[
                    { name: 'Posts', values: dense.series[0] ?? [] },
                    { name: 'Comments', values: dense.series[1] ?? [] },
                    { name: 'Reactions', values: dense.series[2] ?? [] },
                  ]}
                  tickLabel={fmtDayShort}
                  tipTitle={fmtDayLong}
                  ariaLabel="Activity trends"
                />
              </ChartPanel>
            </div>
          )}

          {type === 'collective' && (
            <ChartPanel
              title="Most active users"
              hint="Everyone ranked by activity score for this period (top 10)."
              table={{
                head: ['User', 'Score', 'Posts', 'Comments', 'Reactions'],
                rows: mostActive.map((u) => [
                  personLabel(u.username, null, u.id),
                  fmtInt(num(u.activity_score)),
                  fmtInt(num(u.posts_count)),
                  fmtInt(num(u.comments_count)),
                  fmtInt(num(u.reactions_count)),
                ]),
              }}
            >
              <BarList
                ariaLabel="Most active users by score"
                items={mostActive.map((u) => ({
                  key: txt(u.id),
                  label: `@${decodeEntities(txt(u.username))}`,
                  value: num(u.activity_score),
                  sub: `${fmtInt(num(u.posts_count))} posts · ${fmtInt(num(u.comments_count))} comments · ${fmtInt(num(u.reactions_count))} reactions`,
                }))}
                format={(v) => `${fmtInt(v)} pts`}
                empty="No activity in this period."
              />
            </ChartPanel>
          )}

          {type === 'timeline' && (
            <ChartPanel
              title="Activity timeline"
              hint="Distinct users posting, commenting and reacting per day."
              table={{
                head: ['Day', 'Posts', 'Comments', 'Reactions'],
                rows: dense.labels.map((l, i) => [fmtDayLong(l), fmtInt(dense.series[0]?.[i] ?? 0), fmtInt(dense.series[1]?.[i] ?? 0), fmtInt(dense.series[2]?.[i] ?? 0)]),
              }}
            >
              <LineChart
                labels={dense.labels}
                series={[
                  { name: 'Posts', values: dense.series[0] ?? [] },
                  { name: 'Comments', values: dense.series[1] ?? [] },
                  { name: 'Reactions', values: dense.series[2] ?? [] },
                ]}
                tickLabel={fmtDayShort}
                tipTitle={fmtDayLong}
                ariaLabel="Activity timeline"
              />
            </ChartPanel>
          )}
        </div>
      )}
      {res.error && res.data && (
        <p role="alert" className="text-[13px] text-[#ff8f93]">
          Couldn’t refresh: {res.error}
        </p>
      )}
    </div>
  );
}

/* ─── Individual user ──────────────────────────────────────────────── */

function IndividualUser({
  selectedId,
  onSelect,
  page,
  onPage,
}: {
  selectedId: string;
  onSelect: (id: string) => void;
  page: number;
  onPage: (p: number) => void;
}) {
  const [search, setSearch] = useState('');
  const needle = useDebounced(search.trim(), 400);

  const results = useAsync(async () => {
    if (needle.length < 2) return [] as Raw[];
    const d = await adminGet<Raw>(`/api/admin/users${qs({ search: needle, limit: 20, sort: 'newest' })}`);
    return rows(d.users);
  }, [needle]);

  const log = useAsync(async () => {
    if (!/^\d+$/.test(selectedId)) return null;
    return adminGet<Raw>(`/api/admin/users/${selectedId}/activity-log${qs({ page, limit: ACTIVITY_LIMIT })}`);
  }, [selectedId, page]);

  const sessions = useAsync(async () => {
    if (!/^\d+$/.test(selectedId)) return [] as Raw[];
    const d = await adminGet<Raw>(`/api/admin/users/${selectedId}/session-time`);
    return rows(d.sessionData);
  }, [selectedId]);

  const activities = rows(log.data?.activities);
  const pag = obj(log.data?.pagination);
  const totalPages = Math.max(1, num(pag.totalPages) || 1);
  const total = num(pag.totalActivities ?? pag.total);

  const columns: Column<Raw>[] = [
    { key: 'when', header: 'When', cell: (r) => <span className="whitespace-nowrap text-ink-2">{formatDateTime(r.created_at)}</span> },
    { key: 'type', header: 'Activity', cell: (r) => <ActionBadge type={txt(r.activity_type)} /> },
    { key: 'desc', header: 'Description', cell: (r) => <Clip text={decodeEntities(txt(r.description))} />, hideBelow: 'sm' },
    {
      key: 'ip',
      header: 'IP',
      hideBelow: 'lg',
      cell: (r) => (txt(r.ip_address) ? <span className="font-mono text-[12.5px] text-ink-2">{txt(r.ip_address)}</span> : <span className="text-ink-3">—</span>),
    },
  ];

  const sessionLabels = sessions.data?.map((s) => toDayKey(s.date) ?? txt(s.date)) ?? [];
  const sessionValues = sessions.data?.map((s) => num(s.total_minutes)) ?? [];

  return (
    <div className="space-y-6">
      <div className="max-w-xl">
        <span className="mb-1.5 block text-[13px] text-ink-2">Find a user</span>
        <SearchInput value={search} onChange={setSearch} placeholder="Search users by name, username or email" debounceMs={0} />
        {needle.length >= 2 && (
          <div className="mt-2 overflow-hidden rounded-xl bg-surface ring-1 ring-line">
            {results.loading ? (
              <p className="px-4 py-3 text-sm text-ink-3">Searching…</p>
            ) : results.error ? (
              <p role="alert" className="px-4 py-3 text-sm text-[#ff8f93]">
                {errorText(results.error, 'Search failed.')}
              </p>
            ) : (results.data ?? []).length === 0 ? (
              <p className="px-4 py-3 text-sm text-ink-3">No users match.</p>
            ) : (
              <ul>
                {(results.data ?? []).map((u) => {
                  const id = txt(u.id);
                  const name = decodeEntities(txt(u.username));
                  return (
                    <li key={id}>
                      <button
                        type="button"
                        onClick={() => onSelect(id)}
                        aria-pressed={selectedId === id}
                        className={`flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm transition-colors hover:bg-surface-2 ${selectedId === id ? 'bg-surface-2 text-ink' : 'text-ink-2'}`}
                      >
                        <Avatar src={avatarSrc(u.profile_picture)} name={name || 'User'} size={28} />
                        <span className="min-w-0 flex-1 truncate">
                          @{name}
                          {txt(u.display_name) && <span className="text-ink-3"> · {decodeEntities(txt(u.display_name))}</span>}
                        </span>
                        <span className="font-mono text-[11px] text-ink-3">#{id}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>

      {!/^\d+$/.test(selectedId) ? (
        <div className="rounded-2xl bg-surface ring-1 ring-line">
          <EmptyState icon={<Search className="size-5" />} title="Pick a user">
            Search above, then choose someone to see their activity log and time on site.
          </EmptyState>
        </div>
      ) : (
        <>
          <ChartPanel
            title="Time on site"
            hint="Minutes per day over the last 30 days, from session tracking."
            table={{
              head: ['Day', 'Time', 'Sessions'],
              rows: (sessions.data ?? []).map((s) => [fmtDayLong(toDayKey(s.date) ?? txt(s.date)), fmtMinutes(num(s.total_minutes)), fmtInt(num(s.session_count))]),
            }}
          >
            {sessions.error ? (
              <ErrorState message={sessions.error} onRetry={sessions.reload} className="py-8" />
            ) : !sessions.data ? (
              <LoadingBlock rows={3} />
            ) : sessionValues.length === 0 ? (
              <EmptyState title="No sessions recorded for this user." className="py-10" />
            ) : (
              <BarChart
                labels={sessionLabels}
                values={sessionValues}
                name="Time on site"
                format={(v) => fmtMinutes(v)}
                tickLabel={(l) => fmtDayShort(l)}
                tipTitle={(l) => fmtDayLong(l)}
                integer={false}
                ariaLabel="Session time per day"
              />
            )}
          </ChartPanel>

          <section className="space-y-4">
            <h2 className="text-[16px] font-medium tracking-tight text-ink">Activity log</h2>
            <DataTable
              rows={activities}
              columns={columns}
              rowKey={(r) => txt(r.id)}
              loading={log.loading}
              error={log.error ?? undefined}
              onRetry={log.reload}
              empty={<EmptyState title="No activity recorded for this user." />}
            />
            {!log.error && (
              <Pagination page={Math.min(page, totalPages)} pages={totalPages} total={total} onChange={onPage} />
            )}
          </section>

          <Notice tone="neutral">The period picker above doesn’t change this view — the log is newest-first and session time covers the last 30 days.</Notice>
        </>
      )}
    </div>
  );
}
