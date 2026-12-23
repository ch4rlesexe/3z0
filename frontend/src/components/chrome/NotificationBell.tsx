/**
 * The bell: unread badge (polled every 30 s, "9+" above nine), the five most
 * recent notifications, mark read / mark all read, co-author invitations, and
 * "View all" → /notifications. Same endpoints as the old notifications.js.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Popover } from '@base-ui/react/popover';
import { toast } from 'sonner';
import { Bell, BellOff, CheckCheck } from 'lucide-react';
import clsx from 'clsx';
import { ApiError, fetchSession } from '../../lib/api';
import {
  badgeText,
  inviteState,
  invitationId,
  listNotifications,
  markAllRead,
  markRead,
  notificationUrl,
  refreshUnread,
  useUnread,
  type NotifyItem,
} from '../../lib/api-notify';
import { timeAgo } from '../../lib/format';
import { Link, paths } from '../../lib/router';
import { useStore } from '../../lib/store';
import { formatDateTime } from '../../ui/kit';
import { InviteControls, NotifyAvatar } from './notify-ui';

const SHOWN = 5;
const POLL_MS = 30_000;

type ListState =
  | { status: 'idle' | 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; items: NotifyItem[]; total: number };

/** The polled session check: a 401 here means the session ended elsewhere. */
async function confirmSignedOut() {
  const user = await fetchSession();
  if (user) return;
  const s = useStore.getState();
  if (!s.me) return;
  s.setMe(null);
  toast('You’ve been signed out', {
    description: 'Your session ended. Sign in again to pick up where you left off.',
    action: { label: 'Sign in', onClick: () => useStore.getState().setSignInOpen(true) },
  });
}

export function NotificationBell() {
  const meKey = useStore((s) => s.me?.userId ?? s.me?.username ?? null);
  const count = useUnread((s) => s.count);
  const version = useUnread((s) => s.version);
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<ListState>({ status: 'idle' });
  const [marking, setMarking] = useState(false);
  const reqId = useRef(0);

  // Unread count: now, every 30 s while the tab is visible, and on return to the tab.
  useEffect(() => {
    if (!meKey) return;
    let alive = true;
    const poll = (force = false) => {
      if (!force && document.visibilityState !== 'visible') return;
      refreshUnread().catch((e) => {
        if (alive && e instanceof ApiError && e.status === 401) void confirmSignedOut();
      });
    };
    poll(true);
    const timer = window.setInterval(poll, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') poll();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [meKey]);

  const load = useCallback(async () => {
    const id = ++reqId.current;
    setList((cur) => (cur.status === 'ready' ? cur : { status: 'loading' }));
    try {
      const page = await listNotifications({ page: 1, limit: SHOWN });
      if (id !== reqId.current) return;
      setList({ status: 'ready', items: page.items, total: page.total });
    } catch (e) {
      if (id !== reqId.current) return;
      setList({ status: 'error', message: e instanceof ApiError && e.status !== 0 ? e.message : 'Couldn’t load notifications.' });
    }
  }, []);

  // Fresh list whenever it opens, and when something changed elsewhere (the page) while open.
  useEffect(() => {
    if (open) void load();
  }, [open, version, load]);

  const patchItem = (next: NotifyItem) =>
    setList((cur) => (cur.status === 'ready' ? { ...cur, items: cur.items.map((x) => (x.id === next.id ? next : x)) } : cur));

  const openItem = (n: NotifyItem) => {
    setOpen(false);
    if (n.read) return;
    patchItem({ ...n, read: true });
    useUnread.getState().adjust(-1);
    // Fire and forget, so navigation isn't held up.
    markRead(n.id)
      .then(() => useUnread.getState().bump())
      .catch(() => void refreshUnread().catch(() => undefined));
  };

  const readAll = async () => {
    if (marking) return;
    setMarking(true);
    const before = list;
    setList((cur) => (cur.status === 'ready' ? { ...cur, items: cur.items.map((x) => ({ ...x, read: true })) } : cur));
    const prevCount = useUnread.getState().count;
    useUnread.getState().setCount(0);
    try {
      await markAllRead();
      useUnread.getState().bump();
    } catch (e) {
      setList(before);
      useUnread.getState().setCount(prevCount);
      toast.error(e instanceof ApiError ? e.message : 'Couldn’t mark notifications as read.');
    } finally {
      setMarking(false);
    }
  };

  const unread = count ?? 0;
  const items = list.status === 'ready' ? list.items : [];
  const anyUnread = unread > 0 || items.some((n) => !n.read);

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        className="pressable relative grid size-9 place-items-center rounded-full text-ink-2 outline-none transition-colors duration-150 hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-brand-bright data-[popup-open]:bg-surface-2 data-[popup-open]:text-ink"
      >
        <Bell className="size-[18px]" aria-hidden="true" />
        {unread > 0 && (
          <span
            aria-hidden="true"
            className="tabular absolute -right-0.5 -top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-brand px-1 text-[10.5px] font-semibold leading-none text-white ring-2 ring-bg"
          >
            {badgeText(unread)}
          </span>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={10} align="end" className="z-50">
          <Popover.Popup className="popup flex max-h-[min(560px,80dvh)] w-[min(380px,calc(100vw-24px))] flex-col overflow-hidden rounded-2xl bg-surface shadow-[var(--shadow-pop)] outline-none">
            <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
              <Popover.Title className="text-sm font-semibold text-ink">
                Notifications
                {unread > 0 && <span className="ml-1.5 font-normal text-ink-3">{unread} new</span>}
              </Popover.Title>
              <button
                type="button"
                disabled={!anyUnread || marking}
                onClick={() => void readAll()}
                className="pressable inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[13px] text-ink-2 transition-colors duration-150 hover:bg-surface-2 hover:text-ink disabled:pointer-events-none disabled:text-ink-3"
              >
                <CheckCheck className="size-3.5" aria-hidden="true" />
                {anyUnread ? 'Mark all read' : 'All caught up'}
              </button>
            </div>

            <div className="thin-scroll min-h-0 flex-1 overflow-y-auto">
              {(list.status === 'loading' || list.status === 'idle') && (
                <ul className="space-y-1 p-2" aria-busy="true" aria-label="Loading notifications">
                  {Array.from({ length: 3 }, (_, i) => (
                    <li key={i} className="flex animate-pulse items-start gap-3 px-2 py-2.5">
                      <span className="size-9 shrink-0 rounded-full bg-surface-2" />
                      <span className="flex-1 space-y-2 pt-1">
                        <span className="block h-3 w-3/4 rounded bg-surface-2" />
                        <span className="block h-3 w-1/2 rounded bg-surface-2" />
                      </span>
                    </li>
                  ))}
                </ul>
              )}

              {list.status === 'error' && (
                <div role="alert" className="px-5 py-8 text-center">
                  <p className="text-sm text-ink-2">{list.message}</p>
                  <button
                    type="button"
                    onClick={() => void load()}
                    className="pressable mt-3 rounded-full px-3 py-1.5 text-[13px] text-ink-2 ring-1 ring-line-strong hover:bg-surface-2 hover:text-ink"
                  >
                    Try again
                  </button>
                </div>
              )}

              {list.status === 'ready' && items.length === 0 && (
                <div className="flex flex-col items-center px-6 py-10 text-center">
                  <span className="grid size-10 place-items-center rounded-2xl bg-surface-2 text-ink-3">
                    <BellOff className="size-[18px]" aria-hidden="true" />
                  </span>
                  <p className="mt-3 text-sm text-ink">No notifications yet</p>
                  <p className="mt-1 text-[13px] text-ink-3">You’re all caught up.</p>
                </div>
              )}

              {items.length > 0 && (
                <ul className="py-1.5">
                  {items.map((n) => (
                    <BellItem key={n.id} n={n} onOpen={openItem} onResolved={patchItem} />
                  ))}
                </ul>
              )}

              {list.status === 'ready' && list.total > SHOWN && (
                <p className="px-4 pb-3 text-center text-[12.5px] text-ink-3">
                  And {list.total - SHOWN} more {list.total - SHOWN === 1 ? 'notification' : 'notifications'}
                </p>
              )}
            </div>

            <div className="border-t border-line p-1.5">
              <Link
                to={paths.notifications()}
                onClick={() => setOpen(false)}
                className="flex w-full items-center justify-center rounded-lg px-3 py-2 text-[13.5px] font-medium text-ink-2 transition-colors duration-150 hover:bg-surface-2 hover:text-ink"
              >
                View all notifications
              </Link>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function BellItem({
  n,
  onOpen,
  onResolved,
}: {
  n: NotifyItem;
  onOpen: (n: NotifyItem) => void;
  onResolved: (n: NotifyItem) => void;
}) {
  // A pending invitation is answered in place, not opened.
  const pendingInvite = invitationId(n) != null && inviteState(n) === 'pending';
  const url = pendingInvite ? null : notificationUrl(n);
  const title = n.title || n.message || 'Notification';
  return (
    <li className="relative flex items-start gap-3 px-4 py-2.5 transition-colors duration-150 hover:bg-surface-2 focus-within:bg-surface-2">
      <NotifyAvatar n={n} size={34} />
      <div className="min-w-0 flex-1 text-[13.5px] leading-snug">
        {url ? (
          <Link
            to={url}
            onClick={() => onOpen(n)}
            className="font-medium text-ink outline-none after:absolute after:inset-0 after:content-['']"
          >
            {title}
          </Link>
        ) : (
          <span className="font-medium text-ink">{title}</span>
        )}
        {n.message && n.title && <span className="mt-0.5 block text-ink-2">{n.message}</span>}
        <time dateTime={n.createdAt} title={formatDateTime(n.createdAt)} className="mt-0.5 block text-xs text-ink-3">
          {timeAgo(n.createdAt)}
        </time>
        {n.type === 'coauthor_invite' && <InviteControls n={n} onResolved={onResolved} />}
      </div>
      <span
        aria-label={n.read ? undefined : 'Unread'}
        role={n.read ? undefined : 'img'}
        className={clsx('mt-1.5 size-2 shrink-0 rounded-full bg-signal transition-opacity duration-200', n.read && 'opacity-0')}
      />
    </li>
  );
}
