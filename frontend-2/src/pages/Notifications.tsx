/**
 * /notifications — the full inbox: every notification (30 to a page by
 * default, selectable below), type and read-status filters, mark read /
 * mark all read, delete, the co-author invitation controls, and the
 * reader's support tickets below.
 * There is no notification-preferences endpoint in api-notify, so no
 * settings are invented here — filters are the controls the API supports.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { BellOff, Check, CheckCheck, LogIn, Plus, RefreshCw, Trash2 } from 'lucide-react';
import clsx from 'clsx';
import { ApiError } from '../lib/api';
import {
  deleteNotification,
  fetchMyTickets,
  invitationId,
  inviteState,
  listNotifications,
  markAllRead,
  markRead,
  notificationUrl,
  refreshUnread,
  useUnread,
  type NotifyItem,
  type ReadFilter,
  type Ticket,
} from '../lib/api-notify';
import { timeAgo } from '../lib/format';
import { Link, paths } from '../lib/router';
import { useStore } from '../lib/store';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Eyebrow,
  IconButton,
  LoadingBlock,
  Pagination,
  Select,
  Tabs,
  formatDateTime,
  statusTone,
  useConfirm,
} from '../ui/kit';
import { InviteControls, NotifyAvatar, TYPE_FILTERS, TypeBadge } from '../components/chrome/notify-ui';

const PAGE_SIZES = [10, 20, 30, 50, 100];
const DEFAULT_PAGE_SIZE = 30;

export function NotificationsPage() {
  const me = useStore((s) => s.me);
  const checked = useStore((s) => s.sessionChecked);
  const setSignInOpen = useStore((s) => s.setSignInOpen);

  if (!checked) {
    return (
      <div className="mx-auto max-w-3xl px-5 pb-24 pt-10 sm:px-6 sm:pt-16" aria-busy="true" aria-label="Loading notifications">
        <div className="h-3 w-24 animate-pulse rounded bg-surface-2" />
        <div className="mt-4 h-12 w-2/3 animate-pulse rounded bg-surface-2" />
        <LoadingBlock rows={5} className="mt-10" />
      </div>
    );
  }

  if (!me) {
    return (
      <div className="mx-auto max-w-xl px-5 pt-16">
        <Eyebrow>Inbox</Eyebrow>
        <h1 className="display mt-3 text-4xl text-ink">Sign in to see notifications.</h1>
        <p className="mt-3 text-[15px] leading-relaxed text-ink-2">
          Reactions, replies, follows, invitations and support updates for your account live here.
        </p>
        <Button variant="primary" size="lg" icon={<LogIn className="size-4" aria-hidden="true" />} onClick={() => setSignInOpen(true)} className="mt-6">
          Sign in
        </Button>
      </div>
    );
  }

  return <NotificationsBody />;
}

function NotificationsBody() {
  const confirm = useConfirm();
  const setMe = useStore((s) => s.setMe);
  const version = useUnread((s) => s.version);
  const unreadCount = useUnread((s) => s.count);

  const [items, setItems] = useState<NotifyItem[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [typeFilter, setTypeFilter] = useState('');
  const [readFilter, setReadFilter] = useState<ReadFilter>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [marking, setMarking] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const reqId = useRef(0);

  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const [ticketsError, setTicketsError] = useState(false);
  const [ticketsTick, setTicketsTick] = useState(0);

  const load = useCallback(async () => {
    const id = ++reqId.current;
    setLoading(true);
    setError(null);
    try {
      const result = await listNotifications({ page, limit: pageSize, type: typeFilter, readStatus: readFilter });
      if (id !== reqId.current) return;
      setItems(result.items);
      setPages(result.pages);
      setTotal(result.total);
    } catch (e) {
      if (id !== reqId.current) return;
      if (e instanceof ApiError && e.status === 401) {
        // The session ended elsewhere; the gate above takes over.
        setMe(null);
        return;
      }
      setError(e instanceof ApiError && e.status !== 0 ? e.message : 'Couldn’t load notifications. Check your connection and try again.');
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, [page, pageSize, readFilter, setMe, typeFilter]);

  // The version bump (bell, invitation answers, this page) reloads the list.
  useEffect(() => {
    void load();
  }, [load, tick, version]);

  useEffect(() => {
    void refreshUnread().catch(() => undefined);
  }, []);

  useEffect(() => {
    let alive = true;
    setTicketsError(false);
    fetchMyTickets()
      .then((t) => {
        if (alive) setTickets(t);
      })
      .catch(() => {
        if (alive) {
          setTickets([]);
          setTicketsError(true);
        }
      });
    return () => {
      alive = false;
    };
  }, [ticketsTick]);

  const patchItem = useCallback((next: NotifyItem) => {
    setItems((cur) => cur.map((x) => (x.id === next.id ? next : x)));
  }, []);

  const markItemRead = useCallback(
    (n: NotifyItem) => {
      if (n.read) return;
      patchItem({ ...n, read: true });
      useUnread.getState().adjust(-1);
      // Fire and forget, so navigation isn't held up.
      markRead(n.id)
        .then(() => useUnread.getState().bump())
        .catch(() => void refreshUnread().catch(() => undefined));
    },
    [patchItem],
  );

  // Opening a row marks it read; the row's own Link does the navigating.
  // A pending invitation is answered in place, not opened.
  const openItem = (n: NotifyItem) => {
    if (invitationId(n) != null && inviteState(n) === 'pending') return;
    markItemRead(n);
  };

  const readAll = async () => {
    if (marking) return;
    setMarking(true);
    const before = items;
    const prevCount = useUnread.getState().count;
    setItems((cur) => cur.map((x) => ({ ...x, read: true })));
    useUnread.getState().setCount(0);
    try {
      await markAllRead();
      useUnread.getState().bump();
      toast.success('All notifications marked as read');
    } catch (e) {
      setItems(before);
      useUnread.getState().setCount(prevCount);
      toast.error(e instanceof ApiError ? e.message : 'Couldn’t mark notifications as read.');
    } finally {
      setMarking(false);
    }
  };

  const remove = async (n: NotifyItem) => {
    if (deletingId) return;
    const { ok } = await confirm({
      title: 'Delete this notification?',
      body: 'This notification will be removed from your inbox. This can’t be undone.',
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!ok) return;
    setDeletingId(n.id);
    const before = items;
    setItems((cur) => cur.filter((x) => x.id !== n.id));
    setTotal((t) => Math.max(0, t - 1));
    if (!n.read) useUnread.getState().adjust(-1);
    try {
      await deleteNotification(n.id);
      useUnread.getState().bump();
    } catch (e) {
      setItems(before);
      setTotal(total);
      if (!n.read) useUnread.getState().adjust(1);
      toast.error(e instanceof ApiError ? e.message : 'Couldn’t delete that notification.');
    } finally {
      setDeletingId(null);
    }
  };

  const changeType = (value: string) => {
    setTypeFilter(value);
    setPage(1);
  };
  const changeRead = (value: ReadFilter) => {
    setReadFilter(value);
    setPage(1);
  };
  const changePageSize = (value: number) => {
    setPageSize(value);
    setPage(1);
  };
  const clearFilters = () => {
    setTypeFilter('');
    setReadFilter('');
    setPage(1);
  };

  const filtersOn = typeFilter !== '' || readFilter !== '';
  const shownUnread = items.filter((n) => !n.read).length;
  const anyUnread = (unreadCount ?? 0) > 0 || shownUnread > 0;

  return (
    <div className="mx-auto max-w-3xl px-5 pb-24 pt-10 sm:px-6 sm:pt-16">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Eyebrow>Inbox</Eyebrow>
          <h1 className="display mt-3 text-5xl text-ink">Notifications</h1>
          <p className="mt-2 text-[14px] text-ink-3" aria-live="polite">
            {loading && items.length === 0
              ? 'Loading…'
              : `${total.toLocaleString()} ${total === 1 ? 'notification' : 'notifications'}${
                  unreadCount != null ? ` · ${unreadCount} unread` : shownUnread ? ` · ${shownUnread} unread on this page` : ''
                }`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" icon={<RefreshCw className="size-3.5" aria-hidden="true" />} onClick={() => setTick((n) => n + 1)} busy={loading}>
            Refresh
          </Button>
          <Button
            size="sm"
            variant="primary"
            icon={<CheckCheck className="size-3.5" aria-hidden="true" />}
            onClick={() => void readAll()}
            busy={marking}
            disabled={!anyUnread}
          >
            Mark all read
          </Button>
        </div>
      </header>

      <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs<ReadFilter>
          value={readFilter}
          onChange={changeRead}
          label="Read status"
          items={[
            { value: '', label: 'All' },
            { value: 'unread', label: 'Unread', count: unreadCount ?? undefined },
            { value: 'read', label: 'Read' },
          ]}
        />
        <Select
          aria-label="Notification type"
          value={typeFilter}
          onChange={(e) => changeType(e.target.value)}
          options={TYPE_FILTERS}
          wrapperClassName="w-full shrink-0 sm:w-60"
          className="h-10 text-sm"
        />
      </div>

      <section aria-label="Notifications" className="mt-6">
        {error ? (
          <ErrorState className="rounded-2xl bg-surface/40 ring-1 ring-line" message={error} onRetry={() => setTick((n) => n + 1)} />
        ) : loading && items.length === 0 ? (
          <div className="overflow-hidden rounded-2xl bg-surface/40 ring-1 ring-line" aria-busy="true" aria-label="Loading notifications">
            <ul className="divide-y divide-line">
              {Array.from({ length: 5 }, (_, i) => (
                <li key={i} className="flex animate-pulse items-start gap-3.5 px-4 py-4 sm:px-5">
                  <span className="size-10 shrink-0 rounded-full bg-surface-2" />
                  <span className="flex-1 space-y-2 pt-1">
                    <span className="block h-3.5 w-2/3 rounded bg-surface-2" />
                    <span className="block h-3 w-1/3 rounded bg-surface-2" />
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            className="rounded-2xl bg-surface/40 ring-1 ring-line"
            icon={<BellOff className="size-5" aria-hidden="true" />}
            title={filtersOn ? 'No notifications match these filters' : 'No notifications yet'}
            action={
              filtersOn ? (
                <Button size="sm" onClick={clearFilters}>
                  Clear filters
                </Button>
              ) : undefined
            }
          >
            {filtersOn ? 'Try a different type or status.' : 'You’re all caught up — new activity will show up here.'}
          </EmptyState>
        ) : (
          <div className={clsx('overflow-hidden rounded-2xl bg-surface/40 ring-1 ring-line transition-opacity duration-150', loading && 'opacity-60')}>
            <ul className="divide-y divide-line">
              {items.map((n) => (
                <NotificationRow
                  key={n.id}
                  n={n}
                  deleting={deletingId === n.id}
                  onOpen={openItem}
                  onMarkRead={markItemRead}
                  onResolved={patchItem}
                  onDelete={(item) => void remove(item)}
                />
              ))}
            </ul>
          </div>
        )}

        {!error && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
            <Select
              aria-label="Notifications per page"
              label="Per page"
              value={String(pageSize)}
              onChange={(e) => changePageSize(Number(e.target.value))}
              options={PAGE_SIZES.map((n) => ({ value: String(n), label: String(n) }))}
              wrapperClassName="w-28 shrink-0"
              className="h-9 text-sm"
            />
            {pages > 1 && <Pagination page={page} pages={pages} total={total} onChange={setPage} className="flex-1 sm:flex-none" />}
          </div>
        )}
      </section>

      <section aria-labelledby="tickets-title" className="mt-14">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="tickets-title" className="text-[17px] font-medium tracking-tight text-ink">
              Support tickets
            </h2>
            <p className="mt-1 text-[13.5px] text-ink-3">Conversations you opened from the contact form.</p>
          </div>
          <Link
            to={paths.contact()}
            className="pressable inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium text-ink-2 ring-1 ring-line-strong transition-colors duration-150 hover:bg-surface-2 hover:text-ink"
          >
            <Plus className="size-3.5" aria-hidden="true" /> New ticket
          </Link>
        </div>

        <div className="mt-4 overflow-hidden rounded-2xl bg-surface/40 ring-1 ring-line">
          {tickets === null ? (
            <div className="px-4 py-4 sm:px-5">
              <LoadingBlock rows={2} />
            </div>
          ) : ticketsError ? (
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5">
              <p className="text-sm text-ink-2">Tickets couldn’t be loaded.</p>
              <Button size="sm" onClick={() => setTicketsTick((n) => n + 1)}>
                Try again
              </Button>
            </div>
          ) : tickets.length === 0 ? (
            <p className="px-4 py-5 text-sm text-ink-3 sm:px-5">No support tickets yet.</p>
          ) : (
            <ul className="divide-y divide-line">
              {tickets.map((t) => (
                <li key={t.id}>
                  <Link
                    to={t.token ? paths.thread(t.token) : paths.account('messages')}
                    className="flex items-center gap-3 px-4 py-3.5 transition-colors duration-150 hover:bg-surface-2 sm:px-5"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14.5px] font-medium text-ink">{t.subject}</span>
                      <time dateTime={t.createdAt} className="mt-0.5 block text-xs text-ink-3">
                        {formatDateTime(t.createdAt)}
                      </time>
                    </span>
                    <Badge tone={statusTone(t.status)}>{t.status}</Badge>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}

function NotificationRow({
  n,
  deleting,
  onOpen,
  onMarkRead,
  onResolved,
  onDelete,
}: {
  n: NotifyItem;
  deleting: boolean;
  onOpen: (n: NotifyItem) => void;
  onMarkRead: (n: NotifyItem) => void;
  onResolved: (n: NotifyItem) => void;
  onDelete: (n: NotifyItem) => void;
}) {
  const pendingInvite = invitationId(n) != null && inviteState(n) === 'pending';
  const url = pendingInvite ? null : notificationUrl(n);
  const title = n.title || n.message || 'Notification';
  const sender = n.fromDisplayName || n.fromUsername;

  return (
    <li
      className={clsx(
        'relative flex items-start gap-3.5 px-4 py-4 transition-colors duration-150 hover:bg-surface-2/70 focus-within:bg-surface-2/70 sm:px-5',
        !n.read && 'bg-brand/[0.04]',
      )}
    >
      <NotifyAvatar n={n} size={40} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
          {url ? (
            <Link to={url} onClick={() => onOpen(n)} className="text-[15px] font-medium text-ink outline-none after:absolute after:inset-0 after:content-['']">
              {title}
            </Link>
          ) : (
            <span className="text-[15px] font-medium text-ink">{title}</span>
          )}
          <TypeBadge type={n.type} />
        </div>
        {n.message && n.title && <p className="mt-1 text-[14px] leading-relaxed text-ink-2">{n.message}</p>}
        <p className="mt-1.5 text-xs text-ink-3">
          <time dateTime={n.createdAt} title={formatDateTime(n.createdAt)}>
            {timeAgo(n.createdAt)}
          </time>
          {sender && (
            <>
              {' · '}
              {sender}
              {n.fromUsername && n.fromDisplayName ? ` (@${n.fromUsername})` : null}
            </>
          )}
          {!n.read && ' · Unread'}
        </p>
        {n.type === 'coauthor_invite' && <InviteControls n={n} onResolved={onResolved} />}
      </div>
      <span aria-hidden="true" className={clsx('mt-2 size-2 shrink-0 rounded-full bg-signal transition-opacity duration-200', n.read && 'opacity-0')} />
      {!n.read && (
        <IconButton label={`Mark as read: ${title}`} className="relative z-10 mt-0.5" onClick={() => onMarkRead(n)}>
          <Check className="size-4" aria-hidden="true" />
        </IconButton>
      )}
      <IconButton label={`Delete notification: ${title}`} className="relative z-10 -mr-1.5 mt-0.5" disabled={deleting} onClick={() => onDelete(n)}>
        <Trash2 className="size-4" aria-hidden="true" />
      </IconButton>
    </li>
  );
}
