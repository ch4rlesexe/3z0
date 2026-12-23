/**
 * Site analytics: one GET /api/admin/analytics?include_dashboard=1 call per
 * period feeds every section (the server ignores `type`, so switching
 * sections never refetches). Refresh adds refresh=1, which drops the
 * server's cached dashboard first.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Eye, FileText, Heart, MessageSquare, RefreshCw, UserCheck, Users } from 'lucide-react';
import { adminGet, qs } from '../api';
import { Link, paths } from '../../lib/router';
import {
  Button,
  Card,
  DataTable,
  EmptyState,
  ErrorState,
  LoadingBlock,
  Notice,
  PageHeader,
  Spinner,
  StatTile,
  Tabs,
  formatDateTime,
  useAsync,
  type Column,
} from '../../ui/kit';
import { BarChart, BarList, ChartPanel, DonutChart, LineChart, SERIES } from '../parts-b/charts';
import {
  PERIODS,
  PeriodSelect,
  decodeEntities,
  densify,
  errorText,
  fmtDayLong,
  fmtDayShort,
  fmtInt,
  fmtNum,
  fmtPct,
  fmtSeconds,
  num,
  obj,
  rows,
  toDayKey,
  txt,
  useQueryState,
  type Raw,
} from '../parts-b/shared';

type TabKey = 'overview' | 'realtime' | 'traffic' | 'geographic' | 'devices' | 'engagement';
const TABS: { value: TabKey; label: string }[] = [
  { value: 'overview', label: 'Overview' },
  { value: 'realtime', label: 'Last 24 hours' },
  { value: 'traffic', label: 'Traffic' },
  { value: 'geographic', label: 'Locations' },
  { value: 'devices', label: 'Devices' },
  { value: 'engagement', label: 'Engagement' },
];
const DEFAULTS = { period: '30', tab: 'overview' } as const;

const nums = (v: unknown): number[] => (Array.isArray(v) ? v.map(num) : []);

/** Same-site URLs as a path; others as host + path. */
function shortUrl(u: string): string {
  if (!u) return '';
  try {
    const x = new URL(u, window.location.origin);
    if (x.origin === window.location.origin) return `${x.pathname}${x.search}`;
    return `${x.host}${x.pathname === '/' ? '' : x.pathname}`;
  } catch {
    return u;
  }
}

export default function AnalyticsPage() {
  const [q, setQ] = useQueryState(DEFAULTS);
  const period = PERIODS.some((p) => p.value === q.period) ? q.period : '30';
  const tab = (TABS.some((t) => t.value === q.tab) ? q.tab : 'overview') as TabKey;
  const days = Number(period);
  const periodRef = useRef(period);
  periodRef.current = period;

  const res = useAsync(() => adminGet<Raw>(`/api/admin/analytics${qs({ period, include_dashboard: 1 })}`), [period]);
  const [refreshing, setRefreshing] = useState(false);
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  useEffect(() => {
    if (res.data) setLoadedAt(new Date());
  }, [res.data]);

  const refresh = async () => {
    const asked = period;
    setRefreshing(true);
    try {
      const d = await adminGet<Raw>(`/api/admin/analytics${qs({ period: asked, include_dashboard: 1, refresh: 1 })}`);
      if (periodRef.current === asked) res.setData(d);
      toast.success('Analytics refreshed');
    } catch (e) {
      toast.error(errorText(e, 'Could not refresh analytics.'));
    } finally {
      setRefreshing(false);
    }
  };

  const d = res.data;
  const dash = d && d.dashboard && typeof d.dashboard === 'object' ? (d.dashboard as Raw) : null;

  let body: ReactNode;
  if (!d && res.loading) body = <AnalyticsSkeleton />;
  else if (!d) body = <ErrorState message={res.error ?? 'Could not load analytics.'} onRetry={res.reload} className="mt-6" />;
  else if (tab === 'overview') body = <Overview d={d} days={days} />;
  else if (!dash)
    body = (
      <Notice tone="warning" className="mt-6">
        The server didn't send the detailed figures this section needs. Try refreshing.
      </Notice>
    );
  else if (tab === 'realtime') body = <Realtime dash={dash} />;
  else if (tab === 'traffic') body = <Traffic dash={dash} days={days} />;
  else if (tab === 'geographic') body = <Geographic dash={dash} />;
  else if (tab === 'devices') body = <Devices dash={dash} />;
  else body = <Engagement dash={dash} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analytics"
        description="Readers, traffic and engagement across the site."
        actions={
          <>
            <PeriodSelect value={period} onChange={(v) => setQ({ period: v })} />
            <Button icon={<RefreshCw className="size-4" />} busy={refreshing} onClick={refresh} disabled={!d && res.loading}>
              Refresh
            </Button>
          </>
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs label="Analytics sections" value={tab} onChange={(v) => setQ({ tab: v })} items={TABS} />
        <p className="flex items-center gap-2 text-[12.5px] text-ink-3" aria-live="polite">
          {res.loading && d ? (
            <>
              <Spinner className="size-3.5" label="Updating" /> Updating…
            </>
          ) : loadedAt ? (
            <>Updated {loadedAt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}. Figures can be up to 2 minutes old.</>
          ) : null}
        </p>
      </div>
      {d && res.error && (
        <Notice tone="danger">
          Couldn't load the new period: {res.error}{' '}
          <button type="button" onClick={res.reload} className="underline underline-offset-2">
            Try again
          </button>
        </Notice>
      )}
      {body}
    </div>
  );
}

function AnalyticsSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading analytics">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="h-[92px] animate-pulse rounded-2xl bg-surface" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="h-72 animate-pulse rounded-2xl bg-surface" />
        <div className="h-72 animate-pulse rounded-2xl bg-surface" />
      </div>
      <LoadingBlock rows={4} />
    </div>
  );
}

function Tiles({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">{children}</div>;
}

/** A compact stat tile that fits six across. */
function SmallTile({ label, value, icon, hint }: { label: string; value: ReactNode; icon?: ReactNode; hint?: ReactNode }) {
  return (
    <Card padded={false} className="p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="truncate font-mono text-[11px] uppercase tracking-[0.14em] text-ink-3">{label}</p>
        {icon && <span className="text-signal [&_svg]:size-4">{icon}</span>}
      </div>
      <p className="mt-2 truncate text-[24px] font-medium leading-none tracking-tight text-ink tabular">{value}</p>
      {hint && <p className="mt-1.5 truncate text-[12px] text-ink-3">{hint}</p>}
    </Card>
  );
}

/* ─── Overview ─────────────────────────────────────────────────────── */

function Overview({ d, days }: { d: Raw; days: number }) {
  const sum = obj(d.summary);
  const [allPosts, setAllPosts] = useState(false);

  const growth = useMemo(() => {
    const g = obj(obj(d.charts).growth);
    const labels = Array.isArray(g.labels) ? g.labels : [];
    const posts = nums(g.posts);
    const users = nums(g.users);
    return densify(
      labels.map((l, i) => ({ key: toDayKey(l), values: [posts[i] ?? 0, users[i] ?? 0] })),
      days,
      2,
    );
  }, [d, days]);

  const views = useMemo(() => {
    const pv = obj(obj(d.charts).pageViews);
    const labels = Array.isArray(pv.labels) ? pv.labels : [];
    const v = nums(pv.views);
    return densify(labels.map((l, i) => ({ key: toDayKey(l), values: [v[i] ?? 0] })), days, 1);
  }, [d, days]);

  const categories = useMemo(
    () =>
      rows(d.topCategories).map((r) => ({
        label: decodeEntities(txt(r.category ?? r.Category ?? r.name)) || '(No category)',
        value: num(r.post_count ?? r.postcount ?? r.Post_Count ?? r.count),
      })),
    [d],
  );
  const posts = rows(d.topPosts);
  const activity = rows(d.recentActivity);
  const totalViews = views.series[0]!.reduce((a, b) => a + b, 0);

  return (
    <div className="space-y-6">
      <Tiles>
        <SmallTile label="Posts" value={fmtInt(num(sum.totalPosts))} icon={<FileText className="size-5" />} hint="All statuses" />
        <SmallTile label="Users" value={fmtInt(num(sum.totalUsers))} icon={<Users className="size-5" />} />
        <SmallTile label="Comments" value={fmtInt(num(sum.totalComments))} icon={<MessageSquare className="size-5" />} hint="All statuses" />
        <SmallTile label="Reactions" value={fmtInt(num(sum.totalReactions))} icon={<Heart className="size-5" />} />
        <SmallTile label="Views today" value={fmtInt(num(sum.todayViews))} icon={<Eye className="size-5" />} hint="UTC day" />
        <SmallTile label="Visitors today" value={fmtInt(num(sum.todayVisitors))} icon={<UserCheck className="size-5" />} hint="Signed-in readers" />
      </Tiles>

      <div className="grid gap-4 lg:grid-cols-2">
        <ChartPanel
          title="New posts and users"
          hint="Created per day."
          table={{
            head: ['Day', 'Posts', 'Users'],
            rows: growth.labels.map((l, i) => [fmtDayLong(l), fmtInt(growth.series[0]![i]!), fmtInt(growth.series[1]![i]!)]),
          }}
        >
          <LineChart
            ariaLabel="New posts and users per day"
            labels={growth.labels}
            series={[
              { name: 'Posts', values: growth.series[0]! },
              { name: 'Users', values: growth.series[1]! },
            ]}
            tickLabel={fmtDayShort}
            tipTitle={fmtDayLong}
          />
        </ChartPanel>
        <ChartPanel
          title="Page views"
          hint={`${fmtInt(totalViews)} views in this period.`}
          table={{ head: ['Day', 'Views'], rows: views.labels.map((l, i) => [fmtDayLong(l), fmtInt(views.series[0]![i]!)]) }}
        >
          {views.labels.length > 62 ? (
            <LineChart
              ariaLabel="Page views per day"
              labels={views.labels}
              series={[{ name: 'Views', values: views.series[0]! }]}
              area
              tickLabel={fmtDayShort}
              tipTitle={fmtDayLong}
            />
          ) : (
            <BarChart
              ariaLabel="Page views per day"
              name="Views"
              labels={views.labels}
              values={views.series[0]!}
              tickLabel={fmtDayShort}
              tipTitle={fmtDayLong}
            />
          )}
        </ChartPanel>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.25fr_1fr]">
        <Card>
          <h2 className="mb-1 text-[16px] font-medium tracking-tight text-ink">Most viewed posts</h2>
          <p className="mb-4 text-[13px] text-ink-3">Published posts, all time.</p>
          {posts.length === 0 ? (
            <EmptyState title="No published posts yet." className="py-8" />
          ) : (
            <>
              <ol className="divide-y divide-line">
                {(allPosts ? posts : posts.slice(0, 10)).map((p, i) => {
                  const slug = txt(p.slug);
                  const title = decodeEntities(txt(p.title)) || 'Untitled';
                  return (
                    <li key={`${slug}-${i}`} className="flex items-start gap-3 py-2.5">
                      <span className="w-6 shrink-0 pt-0.5 text-right font-mono text-[12px] text-ink-3">{i + 1}</span>
                      <div className="min-w-0 flex-1">
                        {slug ? (
                          <Link to={paths.post(slug)} className="block truncate text-[14px] text-ink hover:text-signal">
                            {title}
                          </Link>
                        ) : (
                          <p className="truncate text-[14px] text-ink">{title}</p>
                        )}
                        <p className="truncate text-[12.5px] text-ink-3">
                          {[txt(p.author) && `@${decodeEntities(txt(p.author))}`, txt(p.category) && decodeEntities(txt(p.category))]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                      <span className="shrink-0 tabular text-[13px] text-ink-2">{fmtInt(num(p.view_count))} views</span>
                    </li>
                  );
                })}
              </ol>
              {posts.length > 10 && (
                <Button size="sm" variant="ghost" className="mt-2" onClick={() => setAllPosts((v) => !v)} aria-expanded={allPosts}>
                  {allPosts ? 'Show top 10' : `Show all ${posts.length}`}
                </Button>
              )}
            </>
          )}
        </Card>
        <ChartPanel
          title="Posts by category"
          hint="Posts in every status; categories without posts count as 0."
          table={{ head: ['Category', 'Posts'], rows: categories.map((c) => [c.label, fmtInt(c.value)]) }}
        >
          <DonutChart ariaLabel="Posts by category" items={categories} totalLabel="posts" empty="No categorised posts yet." />
        </ChartPanel>
      </div>

      <Card>
        <h2 className="mb-4 text-[16px] font-medium tracking-tight text-ink">Recent activity</h2>
        {activity.length === 0 ? (
          <EmptyState title="No recent posts or comments." className="py-8" />
        ) : (
          <ul className="divide-y divide-line">
            {activity.map((a, i) => {
              const isPost = txt(a.type) === 'post';
              const Icon = isPost ? FileText : MessageSquare;
              const author = txt(a.author);
              return (
                <li key={`${txt(a.type)}-${txt(a.id)}-${i}`} className="flex items-start gap-3 py-3">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface-2 text-ink-3">
                    <Icon className="size-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14px] text-ink">{decodeEntities(txt(a.title)) || (isPost ? 'Untitled post' : 'Empty comment')}</p>
                    <p className="text-[12.5px] text-ink-3">
                      {isPost ? 'New post' : 'New comment'}
                      {author ? ` by @${decodeEntities(author)}` : ''}
                    </p>
                  </div>
                  <time className="shrink-0 text-[12.5px] text-ink-3" dateTime={txt(a.created_at)}>
                    {formatDateTime(a.created_at)}
                  </time>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}

/* ─── Last 24 hours ────────────────────────────────────────────────── */

function Realtime({ dash }: { dash: Raw }) {
  const rt = obj(dash.realtimeStats);
  const byHour = useMemo(() => {
    const m = new Map<number, Raw>();
    for (const r of rows(dash.realtimeTraffic)) m.set(num(r.hour), r);
    return m;
  }, [dash]);
  const hours = Array.from({ length: 24 }, (_, h) => h);
  const views = hours.map((h) => num(byHour.get(h)?.views));
  const sessions = hours.map((h) => num(byHour.get(h)?.sessions));
  const labels = hours.map((h) => `${h}:00`);
  const any = views.some((v) => v > 0);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatTile label="Views" value={fmtInt(num(rt.views_24h))} icon={<Eye className="size-5" />} hint="Last 24 hours" />
        <StatTile label="Sessions" value={fmtInt(num(rt.sessions_24h))} icon={<UserCheck className="size-5" />} hint="Last 24 hours" />
        <StatTile label="Signed-in readers" value={fmtInt(num(rt.users_24h))} icon={<Users className="size-5" />} hint="Last 24 hours" />
      </div>
      <ChartPanel
        title="Views by hour"
        hint="Clock hours in the database's time zone, over the last 24 hours."
        table={{ head: ['Hour', 'Views', 'Sessions'], rows: hours.map((h) => [labels[h]!, fmtInt(views[h]!), fmtInt(sessions[h]!)]) }}
      >
        {any ? (
          <BarChart
            ariaLabel="Page views by hour of day"
            name="Views"
            labels={labels}
            values={views}
            extra={(i) => [{ name: 'Sessions', value: fmtInt(sessions[i] ?? 0) }]}
          />
        ) : (
          <EmptyState title="No page views in the last 24 hours." className="py-10" />
        )}
      </ChartPanel>
    </div>
  );
}

/* ─── Traffic ──────────────────────────────────────────────────────── */

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function Traffic({ dash, days }: { dash: Raw; days: number }) {
  const daily = useMemo(
    () =>
      densify(
        rows(dash.pageViewsData).map((r) => ({
          key: toDayKey(r.date),
          values: [num(r.views), num(r.sessions), num(r.unique_users)],
        })),
        days,
        3,
      ),
    [dash, days],
  );
  const weekday = useMemo(() => {
    const out = [0, 0, 0, 0, 0, 0, 0];
    daily.labels.forEach((k, i) => {
      const [y, m, dd] = k.split('-').map(Number);
      const wd = (new Date(y!, m! - 1, dd!).getDay() + 6) % 7;
      out[wd]! += daily.series[0]![i]!;
    });
    return out;
  }, [daily]);
  const pages = rows(dash.topPages);
  const refs = rows(dash.topReferrers);

  const pageCols: Column<Raw>[] = [
    {
      key: 'url',
      header: 'Page',
      cell: (r) => (
        <span title={txt(r.page_url)} className="block max-w-[22rem] truncate font-mono text-[12.5px]">
          {shortUrl(txt(r.page_url)) || '—'}
        </span>
      ),
    },
    { key: 'views', header: 'Views', cell: (r) => fmtInt(num(r.views)), className: 'tabular text-right', headerClassName: 'text-right' },
    { key: 'sessions', header: 'Sessions', cell: (r) => fmtInt(num(r.sessions)), className: 'tabular text-right', headerClassName: 'text-right', hideBelow: 'sm' },
    { key: 'time', header: 'Avg time', cell: (r) => fmtSeconds(num(r.avg_duration)), className: 'tabular text-right', headerClassName: 'text-right', hideBelow: 'md' },
    { key: 'bounce', header: 'Under 10s', cell: (r) => fmtPct(num(r.bounce_rate)), className: 'tabular text-right', headerClassName: 'text-right', hideBelow: 'md' },
  ];
  const refCols: Column<Raw>[] = [
    {
      key: 'ref',
      header: 'Referrer',
      cell: (r) => (
        <span title={txt(r.referrer)} className="block max-w-[22rem] truncate">
          {shortUrl(txt(r.referrer)) || 'Direct'}
        </span>
      ),
    },
    { key: 'visits', header: 'Visits', cell: (r) => fmtInt(num(r.visits)), className: 'tabular text-right', headerClassName: 'text-right' },
    { key: 'users', header: 'Readers', cell: (r) => fmtInt(num(r.users)), className: 'tabular text-right', headerClassName: 'text-right', hideBelow: 'sm' },
    { key: 'avg', header: 'Avg time', cell: (r) => fmtSeconds(num(r.avg_session)), className: 'tabular text-right', headerClassName: 'text-right', hideBelow: 'md' },
  ];

  return (
    <div className="space-y-6">
      <ChartPanel
        title="Traffic over time"
        hint="Views, sessions and signed-in readers per day."
        table={{
          head: ['Day', 'Views', 'Sessions', 'Readers'],
          rows: daily.labels.map((l, i) => [fmtDayLong(l), fmtInt(daily.series[0]![i]!), fmtInt(daily.series[1]![i]!), fmtInt(daily.series[2]![i]!)]),
        }}
      >
        <LineChart
          ariaLabel="Views, sessions and signed-in readers per day"
          labels={daily.labels}
          series={[
            { name: 'Views', values: daily.series[0]! },
            { name: 'Sessions', values: daily.series[1]! },
            { name: 'Signed-in readers', values: daily.series[2]! },
          ]}
          tickLabel={fmtDayShort}
          tipTitle={fmtDayLong}
          height={260}
        />
      </ChartPanel>
      <div className="grid gap-4 lg:grid-cols-[1fr_1.6fr]">
        <ChartPanel
          title="Views by weekday"
          hint="Totals for the period."
          table={{ head: ['Day', 'Views'], rows: WEEKDAYS.map((w, i) => [w, fmtInt(weekday[i]!)]) }}
        >
          <BarChart ariaLabel="Page views by day of the week" name="Views" labels={WEEKDAYS} values={weekday} showAllLabels color={SERIES[2]} />
        </ChartPanel>
        <section className="min-w-0">
          <h2 className="mb-3 text-[16px] font-medium tracking-tight text-ink">Top pages</h2>
          <DataTable rows={pages} columns={pageCols} rowKey={(r) => txt(r.page_url)} empty={<EmptyState title="No page views in this period." />} dense />
        </section>
      </div>
      <section className="min-w-0">
        <h2 className="mb-1 text-[16px] font-medium tracking-tight text-ink">Top referrers</h2>
        <p className="mb-3 text-[13px] text-ink-3">Sites that sent readers here. Direct visits aren't listed.</p>
        <DataTable rows={refs} columns={refCols} rowKey={(r) => txt(r.referrer)} empty={<EmptyState title="No referred visits in this period." />} dense />
      </section>
    </div>
  );
}

/* ─── Locations ────────────────────────────────────────────────────── */

function Geographic({ dash }: { dash: Raw }) {
  const geo = rows(dash.geographicData);
  const countries = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of geo) {
      const c = txt(r.country) || 'Unknown';
      m.set(c, (m.get(c) ?? 0) + num(r.views));
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [geo]);

  const cols: Column<Raw>[] = [
    { key: 'country', header: 'Country', cell: (r) => txt(r.country) || '—' },
    { key: 'region', header: 'Region', cell: (r) => txt(r.region) || '—', hideBelow: 'sm' },
    { key: 'city', header: 'City', cell: (r) => txt(r.city) || '—' },
    { key: 'views', header: 'Views', cell: (r) => fmtInt(num(r.views)), className: 'tabular text-right', headerClassName: 'text-right' },
    { key: 'sessions', header: 'Sessions', cell: (r) => fmtInt(num(r.sessions)), className: 'tabular text-right', headerClassName: 'text-right', hideBelow: 'sm' },
  ];

  if (geo.length === 0) {
    return (
      <Card>
        <EmptyState title="No location data for this period.">Views are placed by the reader's IP address; views without a country aren't counted.</EmptyState>
      </Card>
    );
  }
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_1.6fr]">
      <ChartPanel
        title="Views by country"
        hint="From the 20 busiest locations."
        table={{ head: ['Country', 'Views'], rows: countries.map(([c, v]) => [c, fmtInt(v)]) }}
      >
        <BarList ariaLabel="Views by country" items={countries.map(([c, v]) => ({ key: c, label: c, value: v }))} />
      </ChartPanel>
      <section className="min-w-0">
        <h2 className="mb-3 text-[16px] font-medium tracking-tight text-ink">Busiest locations</h2>
        <DataTable rows={geo} columns={cols} rowKey={(r) => `${txt(r.country)}|${txt(r.region)}|${txt(r.city)}`} dense />
      </section>
    </div>
  );
}

/* ─── Devices ──────────────────────────────────────────────────────── */

const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

function sumBy(list: Raw[], key: string): [string, number][] {
  const m = new Map<string, number>();
  for (const r of list) {
    const k = cap(txt(r[key]).trim()) || 'Unknown';
    m.set(k, (m.get(k) ?? 0) + num(r.views));
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

function Devices({ dash }: { dash: Raw }) {
  const list = rows(dash.deviceStats);
  const types = useMemo(() => sumBy(list, 'device_type'), [list]);
  const browsers = useMemo(() => sumBy(list, 'browser').slice(0, 10), [list]);
  const systems = useMemo(() => sumBy(list, 'os').slice(0, 10), [list]);

  if (list.length === 0) {
    return (
      <Card>
        <EmptyState title="No device data for this period." />
      </Card>
    );
  }
  const cols: Column<Raw>[] = [
    { key: 'device', header: 'Device', cell: (r) => cap(txt(r.device_type)) || 'Unknown' },
    { key: 'browser', header: 'Browser', cell: (r) => txt(r.browser) || 'Unknown' },
    { key: 'os', header: 'System', cell: (r) => txt(r.os) || 'Unknown', hideBelow: 'sm' },
    { key: 'views', header: 'Views', cell: (r) => fmtInt(num(r.views)), className: 'tabular text-right', headerClassName: 'text-right' },
    { key: 'sessions', header: 'Sessions', cell: (r) => fmtInt(num(r.sessions)), className: 'tabular text-right', headerClassName: 'text-right', hideBelow: 'sm' },
  ];
  return (
    <div className="space-y-6">
      <p className="text-[13px] text-ink-3">Totals are built from the 50 most common device, browser and system combinations.</p>
      <div className="grid gap-4 lg:grid-cols-3">
        <ChartPanel title="Device types" table={{ head: ['Device', 'Views'], rows: types.map(([k, v]) => [k, fmtInt(v)]) }}>
          <DonutChart ariaLabel="Views by device type" items={types.map(([label, value]) => ({ label, value }))} totalLabel="views" max={5} />
        </ChartPanel>
        <ChartPanel title="Browsers" table={{ head: ['Browser', 'Views'], rows: browsers.map(([k, v]) => [k, fmtInt(v)]) }}>
          <BarList ariaLabel="Views by browser" items={browsers.map(([k, v]) => ({ key: k, label: k, value: v }))} color={SERIES[1]} />
        </ChartPanel>
        <ChartPanel title="Operating systems" table={{ head: ['System', 'Views'], rows: systems.map(([k, v]) => [k, fmtInt(v)]) }}>
          <BarList ariaLabel="Views by operating system" items={systems.map(([k, v]) => ({ key: k, label: k, value: v }))} color={SERIES[2]} />
        </ChartPanel>
      </div>
      <section className="min-w-0">
        <h2 className="mb-3 text-[16px] font-medium tracking-tight text-ink">Top combinations</h2>
        <DataTable
          rows={list.slice(0, 15)}
          columns={cols}
          rowKey={(r) => `${txt(r.device_type)}|${txt(r.browser)}|${txt(r.os)}`}
          dense
        />
      </section>
    </div>
  );
}

/* ─── Engagement ───────────────────────────────────────────────────── */

const DURATION_BUCKETS = ['0-1 min', '1-5 min', '5-15 min', '15-30 min', '30+ min'];
const PAGE_BUCKETS = ['1 page', '2-3 pages', '4-5 pages', '6-10 pages', '10+ pages'];

function bucket(list: Raw[], key: string, order: string[]): number[] {
  const m = new Map(list.map((r) => [txt(r[key]), num(r.sessions)]));
  return order.map((k) => m.get(k) ?? 0);
}

function Engagement({ dash }: { dash: Raw }) {
  const eng = obj(dash.engagementStats);
  const durations = bucket(rows(dash.sessionDurations), 'duration_range', DURATION_BUCKETS);
  const pages = bucket(rows(dash.pagesPerSession), 'page_range', PAGE_BUCKETS);
  const bounce = rows(dash.bounceRateTrends)
    .map((r) => ({ key: toDayKey(r.date), v: num(r.bounce_rate) }))
    .filter((r): r is { key: string; v: number } => !!r.key);
  const retention = rows(dash.userRetention).map((r) => ({ days: num(r.days_visited), users: num(r.users) }));
  const events = rows(dash.eventStats).slice(0, 15);
  const searches = rows(dash.searchStats);

  const eventCols: Column<Raw>[] = [
    { key: 'type', header: 'Event', cell: (r) => <span className="font-mono text-[12.5px]">{txt(r.event_type) || '—'}</span> },
    { key: 'count', header: 'Events', cell: (r) => fmtInt(num(r.count)), className: 'tabular text-right', headerClassName: 'text-right' },
    { key: 'users', header: 'Readers', cell: (r) => fmtInt(num(r.unique_users)), className: 'tabular text-right', headerClassName: 'text-right' },
  ];
  const searchCols: Column<Raw>[] = [
    { key: 'q', header: 'Search', cell: (r) => <span className="block max-w-[18rem] truncate">{txt(r.query) || '—'}</span> },
    { key: 'n', header: 'Searches', cell: (r) => fmtInt(num(r.searches)), className: 'tabular text-right', headerClassName: 'text-right' },
    { key: 'res', header: 'Avg results', cell: (r) => fmtNum(num(r.avg_results)), className: 'tabular text-right', headerClassName: 'text-right', hideBelow: 'sm' },
    { key: 'clicks', header: 'Clicks', cell: (r) => fmtInt(num(r.clicks)), className: 'tabular text-right', headerClassName: 'text-right', hideBelow: 'sm' },
    { key: 'ctr', header: 'Click rate', cell: (r) => fmtPct(num(r.ctr)), className: 'tabular text-right', headerClassName: 'text-right' },
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatTile label="Avg session" value={fmtSeconds(num(eng.avg_session_duration))} hint={`${fmtInt(num(eng.total_sessions))} sessions`} />
        <StatTile label="Pages per session" value={fmtNum(num(eng.avg_pages_per_session))} />
        <StatTile label="Bounce rate" value={fmtPct(num(dash.bounceRate))} hint="Sessions with one page" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartPanel
          title="Session length"
          hint="Sessions with recorded reading time."
          table={{ head: ['Length', 'Sessions'], rows: DURATION_BUCKETS.map((b, i) => [b, fmtInt(durations[i]!)]) }}
        >
          <BarChart ariaLabel="Sessions by length" name="Sessions" labels={DURATION_BUCKETS} values={durations} color={SERIES[2]} showAllLabels />
        </ChartPanel>
        <ChartPanel
          title="Pages per session"
          table={{ head: ['Pages', 'Sessions'], rows: PAGE_BUCKETS.map((b, i) => [b, fmtInt(pages[i]!)]) }}
        >
          <BarChart ariaLabel="Sessions by pages viewed" name="Sessions" labels={PAGE_BUCKETS} values={pages} color={SERIES[6]} showAllLabels />
        </ChartPanel>
        <ChartPanel
          title="Bounce rate by day"
          hint="Share of sessions that viewed one page. Days without sessions are skipped."
          table={{ head: ['Day', 'Bounce rate'], rows: bounce.map((b) => [fmtDayLong(b.key), fmtPct(b.v)]) }}
        >
          {bounce.length === 0 ? (
            <EmptyState title="No sessions in this period." className="py-10" />
          ) : (
            <LineChart
              ariaLabel="Bounce rate per day"
              labels={bounce.map((b) => b.key)}
              series={[{ name: 'Bounce rate', values: bounce.map((b) => b.v) }]}
              format={(v) => `${fmtNum(v, 0)}%`}
              integer={false}
              area
              tickLabel={fmtDayShort}
              tipTitle={fmtDayLong}
            />
          )}
        </ChartPanel>
        <ChartPanel
          title="Returning readers"
          hint="Signed-in readers by the number of days they visited."
          table={{ head: ['Days visited', 'Readers'], rows: retention.map((r) => [String(r.days), fmtInt(r.users)]) }}
        >
          {retention.length === 0 ? (
            <EmptyState title="No signed-in visits in this period." className="py-10" />
          ) : (
            <BarChart
              ariaLabel="Signed-in readers by days visited"
              name="Readers"
              labels={retention.map((r) => String(r.days))}
              values={retention.map((r) => r.users)}
              tipTitle={(l) => `${l} ${l === '1' ? 'day' : 'days'}`}
              color={SERIES[4]}
              showAllLabels
            />
          )}
        </ChartPanel>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="min-w-0">
          <h2 className="mb-3 text-[16px] font-medium tracking-tight text-ink">Events</h2>
          <DataTable rows={events} columns={eventCols} rowKey={(r) => txt(r.event_type)} empty={<EmptyState title="No events in this period." />} dense />
        </section>
        <section className="min-w-0">
          <h2 className="mb-3 text-[16px] font-medium tracking-tight text-ink">Searches</h2>
          <DataTable rows={searches} columns={searchCols} rowKey={(r) => txt(r.query)} empty={<EmptyState title="No searches in this period." />} dense />
        </section>
      </div>
    </div>
  );
}
