/**
 * Tickets (contact requests): an inbox and the open ticket side by side.
 * Below 1024px one shows at a time, with a back button to the inbox.
 *
 * Query string: ?status=open|closed|all (open by default), ?category=,
 * ?assignment=mine|unassigned|assigned, ?search=, ?page=, ?limit=, ?id=.
 * Every route needs contact.manage; approving a contributor also needs
 * contributors.manage.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { toast } from 'sonner';
import clsx from 'clsx';
import { ArrowLeft, Check, Inbox, Lock, Mail, RotateCcw, Send, ShieldAlert, UserPlus, X } from 'lucide-react';
import { adminGet, adminSend, pageInfo, qs } from '../api';
import { useAdmin } from '../AdminApp';
import { getContactCategories } from '../../lib/api';
import { timeAgo } from '../../lib/format';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  formatDateTime,
  IconButton,
  LoadingBlock,
  PageHeader,
  SearchInput,
  Spinner,
  useAsync,
  useConfirm,
} from '../../ui/kit';
import { decode, errMsg, FilterField, FilterSelect, toNum, useQueryState } from '../parts-a/util';

interface Ticket {
  id: number;
  name?: string | null;
  email?: string | null;
  subject?: string | null;
  message?: string | null;
  category?: string | null;
  status: string;
  created_at: string;
  assigned_to?: number | null;
  assigned_to_username?: string | null;
  assigned_to_display_name?: string | null;
  response_count?: number | string;
}

interface Reply {
  id: number;
  message: string;
  created_at: string;
  is_from_requester?: unknown;
  responded_by_username?: string | null;
  responded_by_display_name?: string | null;
}

interface Staff {
  id: number;
  username: string;
  display_name?: string | null;
}

type Quick = 'open' | 'unassigned' | 'mine' | 'all';
const QUICK: { key: Quick; label: string; status: string; assignment: string }[] = [
  { key: 'open', label: 'Open', status: '', assignment: '' },
  { key: 'unassigned', label: 'Unassigned', status: '', assignment: 'unassigned' },
  { key: 'mine', label: 'Assigned to me', status: '', assignment: 'mine' },
  { key: 'all', label: 'All', status: 'all', assignment: '' },
];

const isDesktop = () => window.matchMedia('(min-width: 1024px)').matches;

export default function TicketsPage() {
  const { can } = useAdmin();
  if (!can('contact.manage')) {
    return (
      <div className="space-y-6">
        <PageHeader eyebrow="Support" title="Tickets" />
        <div className="rounded-2xl bg-surface ring-1 ring-line">
          <EmptyState icon={<ShieldAlert className="size-5" />} title="You can’t open tickets">
            Reading and answering tickets needs the contact.manage permission.
          </EmptyState>
        </div>
      </div>
    );
  }
  return <TicketsInbox />;
}

function TicketsInbox() {
  const q = useQueryState();
  // Stored as '' for the default (open); 'all' and 'closed' are explicit.
  const statusParam = q.get('status');
  const status = statusParam === 'all' || statusParam === 'closed' ? statusParam : 'open';
  const category = q.get('category');
  const assignment = q.get('assignment');
  const search = q.get('search');
  const page = q.getInt('page', 1);
  const limit = q.getInt('limit', 20, [10, 20, 50]);
  const selectedId = q.getInt('id', 0) || null;

  const [tick, setTick] = useState(0);
  const refreshAll = () => setTick((n) => n + 1);

  const categories = useAsync(() => getContactCategories(), []);
  const staff = useAsync(async () => (await adminGet<{ staff?: Staff[] }>('/api/admin/contact-requests-staff/list')).staff ?? [], []);

  const stats = useAsync(async () => {
    const count = async (p: Record<string, string>) => {
      const d = await adminGet<{ pagination?: Record<string, unknown> }>(`/api/admin/contact-requests${qs({ page: 1, limit: 1, ...p })}`);
      return pageInfo(d.pagination).total;
    };
    const [open, unassigned, mine, all] = await Promise.all([
      count({ status: 'open' }),
      count({ status: 'open', assignment: 'unassigned' }),
      count({ status: 'open', assignment: 'mine' }),
      count({}),
    ]);
    return { open, unassigned, mine, all } as Record<Quick, number>;
  }, [tick]);

  const list = useAsync(
    () =>
      adminGet<{ requests: Ticket[]; pagination?: Record<string, unknown> }>(
        `/api/admin/contact-requests${qs({ page, limit, status: status === 'all' ? '' : status, category, assignment, search })}`,
      ),
    [page, limit, status, category, assignment, search, tick],
  );
  const rows = list.data?.requests ?? [];
  const info = pageInfo(list.data?.pagination);

  // On a wide screen, open the first ticket rather than an empty pane.
  useEffect(() => {
    if (!selectedId && rows.length && isDesktop()) q.set({ id: rows[0]!.id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.data]);

  const quick: Quick | null =
    status === 'open' && !assignment ? 'open' : status === 'open' && assignment === 'unassigned' ? 'unassigned' : status === 'open' && assignment === 'mine' ? 'mine' : status === 'all' && !assignment ? 'all' : null;

  const filter = (patch: Record<string, string | null>) => {
    q.set({ ...patch, page: null });
    setTick((n) => n + 1);
  };
  const catLabel = (id?: string | null) => (id ? (categories.data?.find((c) => c.id === id)?.label ?? id) : '');
  const start = info.total ? (info.page - 1) * limit + 1 : 0;
  const end = Math.min(info.total, info.page * limit);

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Support" title="Tickets" description="Messages from the contact form, contributor applications included." />

      {/* Quick filters with live counts */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label="Quick filters">
        {QUICK.map((f) => {
          const on = quick === f.key;
          return (
            <button
              key={f.key}
              type="button"
              aria-pressed={on}
              onClick={() => filter({ status: f.status, assignment: f.assignment })}
              className={clsx(
                'pressable flex flex-col items-start rounded-2xl px-4 py-3 text-left ring-1 transition-colors duration-150',
                on ? 'bg-brand/12 ring-brand-bright/60' : 'bg-surface ring-line hover:bg-surface-2',
              )}
            >
              <span className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-ink-3">{f.label}</span>
              <span className="mt-1 text-[24px] font-medium leading-none text-ink tabular">
                {stats.data ? stats.data[f.key].toLocaleString() : stats.error ? '—' : <Spinner className="size-4" />}
              </span>
            </button>
          );
        })}
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
        {/* Inbox */}
        <section aria-label="Inbox" className={clsx('min-w-0 space-y-3', selectedId && 'max-lg:hidden')}>
          <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
            <FilterSelect
              label="Topic"
              value={category}
              onChange={(v) => filter({ category: v })}
              options={[{ value: '', label: 'All topics' }, ...(categories.data ?? []).map((c) => ({ value: c.id, label: c.label }))]}
            />
            <FilterSelect
              label="Status"
              value={status}
              onChange={(v) => filter({ status: v === 'open' ? '' : v })}
              options={[
                { value: 'open', label: 'Open' },
                { value: 'closed', label: 'Closed' },
                { value: 'all', label: 'All' },
              ]}
            />
            <FilterSelect
              label="Assignment"
              value={assignment}
              onChange={(v) => filter({ assignment: v })}
              options={[
                { value: '', label: 'Anyone' },
                { value: 'mine', label: 'Me' },
                { value: 'unassigned', label: 'Unassigned' },
                { value: 'assigned', label: 'Assigned' },
              ]}
            />
          </div>
          <FilterField label="Search">
            <SearchInput value={search} onChange={(v) => filter({ search: v.trim() })} debounceMs={400} placeholder="Name, email, subject or message" />
          </FilterField>

          <div className="overflow-hidden rounded-2xl bg-surface ring-1 ring-line">
            {list.error && !list.data ? (
              <ErrorState message={list.error} onRetry={list.reload} />
            ) : !list.data ? (
              <LoadingBlock rows={6} className="p-3" />
            ) : rows.length === 0 ? (
              <EmptyState icon={<Inbox className="size-5" />} title="No tickets">
                {quick === 'open' ? 'Nothing waiting. Nice.' : 'Nothing matches these filters.'}
              </EmptyState>
            ) : (
              <ul className={clsx('divide-y divide-line transition-opacity', list.loading && 'opacity-60')}>
                {rows.map((t) => {
                  const on = t.id === selectedId;
                  const replies = toNum(t.response_count);
                  const needsReply = t.status === 'open' && replies === 0;
                  const assignee = decode(t.assigned_to_display_name || t.assigned_to_username);
                  return (
                    <li key={t.id}>
                      <button
                        type="button"
                        aria-current={on ? 'true' : undefined}
                        onClick={() => q.set({ id: t.id })}
                        className={clsx(
                          'block w-full px-4 py-3 text-left transition-colors duration-100 focus-visible:bg-surface-2 focus-visible:outline-none',
                          on ? 'bg-surface-2 shadow-[inset_2px_0_0_var(--brand-bright)]' : 'hover:bg-surface-2/60',
                          t.status === 'closed' && !on && 'opacity-70',
                        )}
                      >
                        <span className="flex items-baseline justify-between gap-3">
                          <span className={clsx('truncate text-[14px]', needsReply ? 'font-medium text-ink' : 'text-ink-2')}>
                            {needsReply && <span className="mr-1.5 inline-block size-1.5 rounded-full bg-brand-bright align-middle" aria-label="Needs a reply" />}
                            {decode(t.name) || decode(t.email) || 'Anonymous'}
                          </span>
                          <time dateTime={t.created_at} className="shrink-0 font-mono text-[11px] text-ink-3">
                            {timeAgo(t.created_at)}
                          </time>
                        </span>
                        <span className="mt-0.5 block truncate text-[13.5px] text-ink">{decode(t.subject) || '(no subject)'}</span>
                        <span className="mt-1.5 flex flex-wrap gap-1">
                          {t.category && <Badge tone={t.category === 'contributor' ? 'brand' : 'neutral'}>{catLabel(t.category)}</Badge>}
                          <Badge tone={t.status === 'open' ? 'success' : 'neutral'}>{t.status === 'open' ? 'Open' : 'Closed'}</Badge>
                          <Badge>{assignee ? `→ ${assignee}` : 'Unassigned'}</Badge>
                          {replies > 0 && <Badge>{replies} {replies === 1 ? 'reply' : 'replies'}</Badge>}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {list.data && info.total > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-ink-3">
              <span className="font-mono text-[11px] tabular">
                {start}–{end} of {info.total}
              </span>
              <div className="flex items-center gap-1">
                <select
                  aria-label="Tickets per page"
                  value={limit}
                  onChange={(e) => q.set({ limit: Number(e.target.value) === 20 ? null : e.target.value, page: null })}
                  className="h-8 cursor-pointer rounded-lg bg-surface-2 px-2 text-[13px] text-ink outline-none ring-1 ring-line focus:ring-2 focus:ring-brand-bright"
                >
                  {[10, 20, 50].map((n) => (
                    <option key={n} value={n}>
                      {n} per page
                    </option>
                  ))}
                </select>
                <IconButton label="Previous page" disabled={!info.hasPrev} onClick={() => q.set({ page: page - 1 > 1 ? page - 1 : null })}>
                  <ArrowLeft className="size-4" />
                </IconButton>
                <IconButton label="Next page" disabled={!info.hasNext} onClick={() => q.set({ page: page + 1 })}>
                  <ArrowLeft className="size-4 rotate-180" />
                </IconButton>
              </div>
            </div>
          )}
        </section>

        {/* Detail */}
        <section aria-label="Ticket" className={clsx('min-w-0', !selectedId && 'max-lg:hidden')}>
          {selectedId ? (
            <TicketDetail
              key={selectedId}
              id={selectedId}
              staff={staff.data ?? []}
              catLabel={catLabel}
              onBack={() => q.set({ id: null })}
              onChanged={refreshAll}
            />
          ) : (
            <div className="grid h-full min-h-[320px] place-items-center rounded-2xl bg-surface ring-1 ring-line">
              <EmptyState icon={<Mail className="size-5" />} title="Pick a ticket">
                Choose a ticket from the inbox to read and answer it.
              </EmptyState>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function TicketDetail({
  id,
  staff,
  catLabel,
  onBack,
  onChanged,
}: {
  id: number;
  staff: Staff[];
  catLabel: (id?: string | null) => string;
  onBack: () => void;
  onChanged: () => void;
}) {
  const { can } = useAdmin();
  const confirm = useConfirm();
  const { data, error, reload } = useAsync(() => adminGet<{ request: Ticket; responses?: Reply[] }>(`/api/admin/contact-requests/${id}`), [id]);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const thread = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);

  // Show the newest message, and on a wide screen put the cursor in the reply box.
  useEffect(() => {
    if (!data) return;
    if (thread.current) thread.current.scrollTop = thread.current.scrollHeight;
  }, [data]);
  useEffect(() => {
    if (data && isDesktop()) composer.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!data]);

  const act = async (key: string, fn: () => Promise<{ message?: string }>, fallback: string, after?: (r: Record<string, unknown>) => void) => {
    setBusy(key);
    try {
      const r = await fn();
      toast.success(r.message || fallback);
      after?.(r as Record<string, unknown>);
      reload();
      onChanged();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const back = (
    <Button size="sm" variant="ghost" icon={<ArrowLeft className="size-4" />} onClick={onBack} className="lg:hidden">
      Inbox
    </Button>
  );

  if (error && !data)
    return (
      <div className="space-y-3">
        {back}
        <div className="rounded-2xl bg-surface ring-1 ring-line">
          <ErrorState message={error} onRetry={reload} />
        </div>
      </div>
    );
  if (!data)
    return (
      <div className="space-y-3">
        {back}
        <div className="rounded-2xl bg-surface p-5 ring-1 ring-line">
          <LoadingBlock rows={6} />
        </div>
      </div>
    );

  const t = data.request;
  const replies = data.responses ?? [];
  const open = t.status === 'open';
  const isApplication = t.category === 'contributor';

  const send = () => {
    const message = reply.trim();
    if (!message) {
      toast.error('Write a reply first.');
      return;
    }
    void act('reply', () => adminSend('POST', `/api/admin/contact-requests/${id}/respond`, { message }), 'Reply sent.', () => setReply(''));
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      send();
    }
  };

  const assign = (v: string) =>
    act('assign', () => adminSend('PATCH', `/api/admin/contact-requests/${id}/assign`, { assignedTo: v ? Number(v) : null }), v ? 'Assigned.' : 'Unassigned.');

  const approve = async () => {
    const r = await confirm({
      title: 'Approve this contributor?',
      body: 'If they have an account they get the contributor role; if not, they’re emailed a one-time invite code. The ticket is answered and closed.',
      confirmLabel: 'Approve',
    });
    if (!r.ok) return;
    void act('approve', () => adminSend('POST', `/api/admin/contact-requests/${id}/approve-contributor`, {}), 'Approved.', (res) => {
      if (res.invite_code) toast.message('Invite code created', { description: `${String(res.invite_code)} (also emailed to the applicant)` });
    });
  };

  const decline = async () => {
    const r = await confirm({
      title: 'Decline this application?',
      body: 'The applicant gets a reply and the ticket is closed.',
      confirmLabel: 'Decline',
      tone: 'danger',
      input: { label: 'Message to the applicant (optional; a polite default is sent if empty)', multiline: true },
    });
    if (!r.ok) return;
    const message = r.value.trim();
    void act('decline', () => adminSend('POST', `/api/admin/contact-requests/${id}/reject-contributor`, message ? { message } : {}), 'Application declined.');
  };

  return (
    <div className="space-y-3">
      {back}
      <article className="flex min-h-[520px] flex-col overflow-hidden rounded-2xl bg-surface ring-1 ring-line lg:max-h-[calc(100dvh-140px)]">
        {/* Header */}
        <header className="space-y-3 border-b border-line p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-[11px] text-ink-3">#{t.id}</span>
            <Badge tone={open ? 'success' : 'neutral'}>{open ? 'Open' : 'Closed'}</Badge>
            {t.category && <Badge tone={isApplication ? 'brand' : 'neutral'}>{catLabel(t.category)}</Badge>}
          </div>
          <h2 className="break-words text-[20px] font-medium leading-snug tracking-tight text-ink">{decode(t.subject) || '(no subject)'}</h2>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-2">
            <span>{decode(t.name) || 'Anonymous'}</span>
            {t.email && (
              <a href={`mailto:${t.email}`} className="text-signal underline-offset-2 hover:underline">
                {t.email}
              </a>
            )}
            <span className="text-ink-3">· {formatDateTime(t.created_at)}</span>
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex min-w-[200px] flex-1 flex-col gap-1">
              <span className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-ink-3">Assigned to</span>
              <select
                value={t.assigned_to != null ? String(t.assigned_to) : ''}
                onChange={(e) => void assign(e.target.value)}
                disabled={busy === 'assign'}
                className="h-9 w-full cursor-pointer rounded-xl bg-surface-2 px-3 text-sm text-ink outline-none ring-1 ring-line focus:ring-2 focus:ring-brand-bright disabled:opacity-60"
              >
                <option value="">Unassigned</option>
                {staff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {decode(s.display_name || s.username)}
                  </option>
                ))}
                {t.assigned_to != null && !staff.some((s) => s.id === t.assigned_to) && (
                  <option value={String(t.assigned_to)}>{decode(t.assigned_to_display_name || t.assigned_to_username) || `User #${t.assigned_to}`}</option>
                )}
              </select>
            </label>
            {open ? (
              <Button
                size="sm"
                icon={<Lock className="size-4" />}
                busy={busy === 'status'}
                onClick={() => act('status', () => adminSend('PATCH', `/api/admin/contact-requests/${id}/status`, { status: 'closed' }), 'Ticket closed.')}
              >
                Close ticket
              </Button>
            ) : (
              <Button
                size="sm"
                icon={<RotateCcw className="size-4" />}
                busy={busy === 'status'}
                onClick={() => act('status', () => adminSend('PATCH', `/api/admin/contact-requests/${id}/status`, { status: 'open' }), 'Ticket reopened.')}
              >
                Reopen
              </Button>
            )}
          </div>
        </header>

        {/* Contributor decision */}
        {isApplication && open && (
          <div className="flex flex-wrap items-center gap-3 border-b border-line bg-brand/8 px-4 py-3 sm:px-5">
            <UserPlus className="size-4 shrink-0 text-signal" aria-hidden="true" />
            <p className="min-w-0 flex-1 text-[13.5px] text-ink-2">Contributor application. Decide, and the applicant is told.</p>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="brand"
                icon={<Check className="size-4" />}
                busy={busy === 'approve'}
                disabled={!can('contributors.manage')}
                title={can('contributors.manage') ? undefined : 'Needs the contributors.manage permission'}
                onClick={approve}
              >
                Approve
              </Button>
              <Button size="sm" variant="danger" icon={<X className="size-4" />} busy={busy === 'decline'} onClick={decline}>
                Decline
              </Button>
            </div>
            {!can('contributors.manage') && <p className="w-full text-[12.5px] text-ink-3">Approving needs the contributors.manage permission.</p>}
          </div>
        )}

        {/* Thread */}
        <div ref={thread} className="thin-scroll min-h-0 flex-1 space-y-3 overflow-y-auto p-4 sm:p-5" aria-label="Conversation">
          <Bubble from={decode(t.name) || 'Requester'} at={t.created_at} requester text={decode(t.message)} />
          {replies.length === 0 ? (
            <p className="py-2 text-center text-[13px] text-ink-3">No replies yet. Send the first one below.</p>
          ) : (
            replies.map((r) => {
              const requester = r.is_from_requester === true || r.is_from_requester === 1 || r.is_from_requester === '1';
              return (
                <Bubble
                  key={r.id}
                  from={requester ? decode(t.name) || 'Requester' : decode(r.responded_by_display_name || r.responded_by_username) || 'Staff'}
                  at={r.created_at}
                  requester={requester}
                  text={decode(r.message)}
                />
              );
            })
          )}
        </div>

        {/* Composer */}
        <div className="border-t border-line p-4 sm:p-5">
          <label htmlFor={`reply-${id}`} className="sr-only">
            Reply
          </label>
          <textarea
            id={`reply-${id}`}
            ref={composer}
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            onKeyDown={onKey}
            rows={3}
            placeholder={open ? 'Write a reply. It’s emailed to the requester.' : 'This ticket is closed. A reply still reaches the requester.'}
            className="w-full resize-y rounded-xl bg-surface-2 px-3.5 py-2.5 text-[15px] leading-relaxed text-ink outline-none ring-1 ring-line placeholder:text-ink-3 focus:ring-2 focus:ring-brand-bright"
          />
          <div className="mt-2 flex items-center justify-between gap-3">
            <span className="hidden text-[12px] text-ink-3 sm:inline">
              <kbd className="font-mono">Ctrl</kbd> + <kbd className="font-mono">Enter</kbd> to send
            </span>
            <Button variant="primary" size="sm" icon={<Send className="size-4" />} busy={busy === 'reply'} disabled={!reply.trim()} onClick={send} className="ml-auto">
              Send reply
            </Button>
          </div>
        </div>
      </article>
    </div>
  );
}

function Bubble({ from, at, text, requester }: { from: string; at: string; text: string; requester?: boolean }) {
  return (
    <div className={clsx('flex', requester ? 'justify-start' : 'justify-end')}>
      <div
        className={clsx(
          'max-w-[min(560px,92%)] rounded-2xl px-4 py-3 ring-1',
          requester ? 'rounded-tl-md bg-surface-2 ring-line' : 'rounded-tr-md bg-brand/14 ring-brand/30',
        )}
      >
        <p className="flex flex-wrap items-baseline gap-x-2 text-[12px]">
          <span className={clsx('font-medium', requester ? 'text-ink' : 'text-signal')}>{from}</span>
          <time dateTime={at} className="text-ink-3">
            {formatDateTime(at)}
          </time>
        </p>
        <p className="mt-1 whitespace-pre-wrap break-words text-[14.5px] leading-relaxed text-ink-2">{text || '—'}</p>
      </div>
    </div>
  );
}
