/**
 * Dashboard: the panel's front page.
 *
 * One GET /api/admin/dashboard feeds the stat tiles, the quick-stats bar
 * and the recent posts / users / comments / activity lists; recent staff
 * actions come separately from GET /api/admin/punishment-history?limit=10,
 * as in the old panel. The command terminal (POST
 * /api/admin/terminal/execute) only appears with admin.terminal, which is
 * what the server requires for it.
 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import clsx from 'clsx';
import { Eye, FileText, Gavel, Heart, MessageSquare, RefreshCw, Send, TerminalSquare, Users } from 'lucide-react';
import { adminGet, adminSend, qs } from '../api';
import { adminHref, useAdmin } from '../AdminApp';
import { Link } from '../../lib/router';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  IconButton,
  LoadingBlock,
  PageHeader,
  StatTile,
  formatDateTime,
  statusTone,
  useAsync,
} from '../../ui/kit';
import { decode, errMsg, flag, humanize, toNum, truncate } from '../parts-a/util';
import type { Punishment } from '../parts-a/types';

interface DashStats {
  totalUsers?: number | string;
  totalPosts?: number | string;
  totalComments?: number | string;
  totalViews?: number | string;
  totalPostViews?: number | string;
  publishedPosts?: number | string;
  draftPosts?: number | string;
  verifiedUsers?: number | string;
  adminUsers?: number | string;
  bannedUsers?: number | string;
  activeUsers?: number | string;
  hiddenComments?: number | string;
  totalReactions?: number | string;
  uniqueViewers?: number | string;
  uniqueSessions?: number | string;
}

interface QuickStats {
  pendingCommentsCount?: number | string;
  newUsersToday?: number | string;
  openContactRequestsCount?: number | string;
}

interface RecentPost {
  id: number;
  title?: string | null;
  author?: string | null;
  status?: string | null;
  view_count?: number | string;
  created_at?: string;
}

interface RecentComment {
  id: number;
  content?: string | null;
  author?: string | null;
  post_title?: string | null;
  is_approved?: unknown;
  created_at?: string;
}

interface RecentUser {
  id: number;
  username?: string | null;
  email?: string | null;
  email_verified?: unknown;
  is_admin?: unknown;
  created_at?: string;
}

interface RecentActivity {
  type?: string | null;
  id: number;
  content?: string | null;
  author?: string | null;
  status?: string | null;
  created_at?: string;
}

interface DashboardData {
  stats?: DashStats;
  quickStats?: QuickStats;
  recentPosts?: RecentPost[];
  recentComments?: RecentComment[];
  recentUsers?: RecentUser[];
  recentActivity?: RecentActivity[];
}

const fmt = (v: unknown) => toNum(v).toLocaleString();

export default function DashboardPage() {
  const { can } = useAdmin();
  const dash = useAsync(() => adminGet<DashboardData>('/api/admin/dashboard'), []);
  const staff = useAsync(async () => (await adminGet<{ punishments?: Punishment[] }>(`/api/admin/punishment-history${qs({ limit: 10 })}`)).punishments ?? [], []);

  const d = dash.data;
  const stats = d?.stats ?? {};
  const quick = d?.quickStats ?? {};
  const showQuick = toNum(quick.pendingCommentsCount) > 0 || toNum(quick.newUsersToday) > 0 || toNum(quick.openContactRequestsCount) > 0;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Overview"
        title="Dashboard"
        description="What's happening across the site."
        actions={
          <Button
            icon={<RefreshCw className="size-4" />}
            busy={dash.loading || staff.loading}
            onClick={() => {
              dash.reload();
              staff.reload();
            }}
          >
            Refresh
          </Button>
        }
      />

      {dash.error && !d ? (
        <div className="rounded-2xl bg-surface ring-1 ring-line">
          <ErrorState message={dash.error} onRetry={dash.reload} />
        </div>
      ) : !d ? (
        <LoadingBlock rows={6} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            <StatTile label="Total users" value={fmt(stats.totalUsers)} icon={<Users className="size-5" />} hint={`${fmt(stats.activeUsers)} active`} />
            <StatTile
              label="Total posts"
              value={fmt(stats.totalPosts)}
              icon={<FileText className="size-5" />}
              hint={`${fmt(stats.publishedPosts)} published · ${fmt(stats.draftPosts)} drafts`}
            />
            <StatTile label="Total comments" value={fmt(stats.totalComments)} icon={<MessageSquare className="size-5" />} hint={`${fmt(stats.hiddenComments)} hidden`} />
            <StatTile label="Total site traffic" value={fmt(stats.totalViews)} icon={<Eye className="size-5" />} hint={`${fmt(stats.uniqueSessions)} sessions`} />
            <StatTile
              className="col-span-2 md:col-span-1"
              label="Total post views"
              value={fmt(stats.totalPostViews)}
              icon={<Heart className="size-5" />}
              hint={`${fmt(stats.totalReactions)} reactions`}
            />
          </div>

          {showQuick && (
            <Card className="flex flex-wrap items-center gap-x-6 gap-y-2" padded={false}>
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3.5 text-[13.5px] text-ink-2">
                <span>
                  <Link to={adminHref('comments', { status: 'pending' })} className="font-medium text-signal hover:underline">
                    {fmt(quick.pendingCommentsCount)}
                  </Link>{' '}
                  pending comments
                </span>
                <span>
                  <Link to={adminHref('users')} className="font-medium text-signal hover:underline">
                    {fmt(quick.newUsersToday)}
                  </Link>{' '}
                  new users today
                </span>
                <span>
                  <Link to={adminHref('contact-requests')} className="font-medium text-signal hover:underline">
                    {fmt(quick.openContactRequestsCount)}
                  </Link>{' '}
                  open tickets
                </span>
              </div>
            </Card>
          )}
          {dash.error && (
            <p role="alert" className="text-[13px] text-[#ff8f93]">
              Couldn’t refresh: {dash.error}
            </p>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="Recent activity" href={adminHref('posts')}>
              {(d.recentActivity ?? []).length === 0 ? (
                <EmptyNote>No recent activity.</EmptyNote>
              ) : (
                <ul className="divide-y divide-line">
                  {(d.recentActivity ?? []).map((a, i) => {
                    const isPost = a.type === 'post';
                    return (
                      <Row
                        key={`${a.type}-${a.id}-${i}`}
                        title={isPost ? 'New post' : 'New comment'}
                        body={truncate(decode(a.content), 80) || undefined}
                        meta={a.author ? `By @${decode(a.author)}` : undefined}
                        time={a.created_at}
                        badge={a.status ? <Badge tone={statusTone(a.status)}>{decode(a.status)}</Badge> : undefined}
                      />
                    );
                  })}
                </ul>
              )}
            </Panel>

            <Panel title="Recent posts" href={adminHref('posts')}>
              {(d.recentPosts ?? []).length === 0 ? (
                <EmptyNote>No posts yet.</EmptyNote>
              ) : (
                <ul className="divide-y divide-line">
                  {(d.recentPosts ?? []).map((p) => (
                    <Row
                      key={p.id}
                      title={
                        <Link to={adminHref('posts', { edit: p.id })} className="hover:text-signal hover:underline">
                          {decode(p.title) || 'Untitled'}
                        </Link>
                      }
                      meta={p.author ? `By @${decode(p.author)}` : undefined}
                      time={p.created_at}
                      badge={
                        <span className="flex items-center gap-1.5">
                          {p.status && <Badge tone={statusTone(p.status)}>{decode(p.status)}</Badge>}
                          <span className="text-[12px] tabular text-ink-3">{fmt(p.view_count)} views</span>
                        </span>
                      }
                    />
                  ))}
                </ul>
              )}
            </Panel>

            <Panel title="Recent users" href={adminHref('users')}>
              {(d.recentUsers ?? []).length === 0 ? (
                <EmptyNote>No users yet.</EmptyNote>
              ) : (
                <ul className="divide-y divide-line">
                  {(d.recentUsers ?? []).map((u) => (
                    <Row
                      key={u.id}
                      title={
                        <Link to={adminHref('users', { search: decode(u.username) })} className="hover:text-signal hover:underline">
                          @{decode(u.username) || 'unknown'}
                        </Link>
                      }
                      body={decode(u.email) || undefined}
                      meta={u.created_at ? `Joined ${formatDateTime(u.created_at)}` : undefined}
                      badge={
                        <span className="flex gap-1">
                          <Badge tone={flag(u.email_verified) ? 'success' : 'warning'}>{flag(u.email_verified) ? 'Verified' : 'Unverified'}</Badge>
                          {flag(u.is_admin) && <Badge tone="brand">Admin</Badge>}
                        </span>
                      }
                    />
                  ))}
                </ul>
              )}
            </Panel>

            <Panel title="Recent comments" href={adminHref('comments')}>
              {(d.recentComments ?? []).length === 0 ? (
                <EmptyNote>No comments yet.</EmptyNote>
              ) : (
                <ul className="divide-y divide-line">
                  {(d.recentComments ?? []).map((c) => (
                    <Row
                      key={c.id}
                      title={
                        <Link to={adminHref('comments', { commentId: c.id })} className="hover:text-signal hover:underline">
                          {truncate(decode(c.content), 100) || '—'}
                        </Link>
                      }
                      meta={`By @${decode(c.author) || 'unknown'} on ${decode(c.post_title) || 'Unknown post'}`}
                      time={c.created_at}
                      badge={<Badge tone={flag(c.is_approved) ? 'success' : 'warning'}>{flag(c.is_approved) ? 'Approved' : 'Pending'}</Badge>}
                    />
                  ))}
                </ul>
              )}
            </Panel>

            <Panel title="Recent staff actions" href={adminHref('punishment-history')}>
              {staff.error && !staff.data ? (
                <EmptyNote>Couldn’t load staff actions.</EmptyNote>
              ) : !staff.data ? (
                <LoadingBlock rows={3} />
              ) : staff.data.length === 0 ? (
                <EmptyNote>No recent staff actions.</EmptyNote>
              ) : (
                <ul className="divide-y divide-line">
                  {staff.data.map((a) => (
                    <Row
                      key={a.id}
                      title={humanize(a.action_type) || 'Unknown action'}
                      body={decode(a.reason) || (a.user_username ? `Target: @${decode(a.user_username)}` : undefined)}
                      meta={`By @${decode(a.admin_username) || 'Admin'}${a.created_at ? ` · ${formatDateTime(a.created_at)}` : ''}`}
                      badge={
                        <Badge tone="brand">
                          <Gavel className="size-3" /> Staff
                        </Badge>
                      }
                    />
                  ))}
                </ul>
              )}
            </Panel>

            {can('admin.terminal') && <TerminalPanel />}
          </div>
        </>
      )}
    </div>
  );
}

function Panel({ title, href, children }: { title: string; href: string; children: ReactNode }) {
  return (
    <Card className="min-w-0">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 className="text-[16px] font-medium tracking-tight text-ink">{title}</h2>
        <Link to={href} className="shrink-0 text-[13px] text-ink-3 underline-offset-2 hover:text-signal hover:underline">
          View all
        </Link>
      </div>
      {children}
    </Card>
  );
}

function EmptyNote({ children }: { children: ReactNode }) {
  return <EmptyState title={children} className="py-8" />;
}

function Row({
  title,
  body,
  meta,
  time,
  badge,
}: {
  title: ReactNode;
  body?: string;
  meta?: ReactNode;
  time?: string;
  badge?: ReactNode;
}) {
  return (
    <li className="flex items-start justify-between gap-3 py-3">
      <div className="min-w-0">
        <p className="truncate text-[14px] text-ink">{title}</p>
        {body && <p className="mt-0.5 truncate text-[13px] text-ink-2">{body}</p>}
        {meta && <p className="mt-0.5 truncate text-[12.5px] text-ink-3">{meta}</p>}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        {badge}
        {time && (
          <time dateTime={time} className="text-[12px] text-ink-3">
            {formatDateTime(time)}
          </time>
        )}
      </div>
    </li>
  );
}

/* ─── Command terminal (old dashboard widget) ──────────────────────── */

interface TermLine {
  text: string;
  kind: 'system' | 'success' | 'error' | 'input';
}

function TerminalPanel() {
  const [lines, setLines] = useState<TermLine[]>([{ text: 'Type /help to see available commands.', kind: 'system' }]);
  const [input, setInput] = useState('');
  const [running, setRunning] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const history = useRef<string[]>([]);
  const historyIndex = useRef(-1);
  const outputRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = outputRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines, running]);

  const push = (newLines: TermLine[]) => setLines((prev) => [...prev, ...newLines]);

  // The old dashboard's debug button: exercises POST /api/auth/refresh
  // directly (401 when the session is no longer valid).
  const testRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const res = await fetch('/api/auth/refresh', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      });
      if (res.ok) toast.success('Token refresh successful!');
      else toast.error('Token refresh failed!');
    } catch (err) {
      toast.error(`Token refresh error: ${errMsg(err, 'Could not reach the server.')}`);
    } finally {
      setRefreshing(false);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const command = input.trim();
    if (!command || running) return;
    push([{ text: `$ ${command}`, kind: 'input' }]);
    history.current.push(command);
    historyIndex.current = history.current.length;
    setInput('');
    setRunning(true);
    try {
      const r = await adminSend<{ success?: boolean; message?: string }>('POST', '/api/admin/terminal/execute', { command });
      const message = r.message || 'No response message.';
      push(
        message
          .split('\n')
          .filter((l) => l.trim())
          .map((text) => ({ text, kind: r.success ? ('success' as const) : ('error' as const) })),
      );
    } catch (err) {
      push([{ text: errMsg(err, 'Failed to execute command. Please try again.'), kind: 'error' }]);
    } finally {
      setRunning(false);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const h = history.current;
    if (!h.length) return;
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      historyIndex.current = Math.max(0, historyIndex.current - 1);
      setInput(h[historyIndex.current] ?? '');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIndex.current < h.length - 1) {
        historyIndex.current += 1;
        setInput(h[historyIndex.current] ?? '');
      } else {
        historyIndex.current = h.length;
        setInput('');
      }
    }
  };

  return (
    <Card className="min-w-0">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <TerminalSquare className="size-4 text-signal" aria-hidden="true" />
          <h2 className="text-[16px] font-medium tracking-tight text-ink">Admin command terminal</h2>
        </div>
        <Button size="sm" variant="ghost" icon={<RefreshCw className="size-3.5" />} busy={refreshing} onClick={() => void testRefresh()}>
          Test Refresh
        </Button>
      </div>
      <div
        ref={outputRef}
        className="thin-scroll h-56 overflow-y-auto rounded-xl bg-bg p-3 font-mono text-[12.5px] leading-relaxed ring-1 ring-line"
        aria-live="polite"
        aria-label="Terminal output"
      >
        {lines.map((l, i) => (
          <p
            key={i}
            className={clsx(
              'whitespace-pre-wrap break-words',
              l.kind === 'success' && 'text-[#7ee2b5]',
              l.kind === 'error' && 'text-[#ff8f93]',
              l.kind === 'input' && 'text-ink',
              l.kind === 'system' && 'text-ink-3',
            )}
          >
            {l.text}
          </p>
        ))}
        {running && <p className="text-ink-3">Running…</p>}
      </div>
      <form onSubmit={submit} className="mt-3 flex items-center gap-2">
        <span className="font-mono text-sm text-signal" aria-hidden="true">
          $
        </span>
        <label htmlFor="dashboard-terminal-input" className="sr-only">
          Terminal command
        </label>
        <input
          id="dashboard-terminal-input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="/addrole username role (reason)"
          autoComplete="off"
          spellCheck={false}
          className="h-10 min-w-0 flex-1 rounded-xl bg-surface-2 px-3 font-mono text-[13px] text-ink outline-none ring-1 ring-line placeholder:text-ink-3 focus:ring-2 focus:ring-brand-bright"
        />
        <IconButton label="Run command" type="submit" disabled={running || !input.trim()} className="size-10 rounded-xl bg-ink text-bg hover:bg-white hover:text-bg">
          <Send className="size-4" />
        </IconButton>
      </form>
      <p className="mt-2 text-[12.5px] text-ink-3">Commands are logged as staff actions. Use responsibly.</p>
    </Card>
  );
}
