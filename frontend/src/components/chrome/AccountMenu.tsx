/**
 * The signed-in user's menu (profile, account, contributor workspace, staff
 * panel, sign out) and the guest's sign-in / sign-up buttons.
 */
import { Fragment, useCallback, type CSSProperties, type MouseEvent } from 'react';
import { Menu } from '@base-ui/react/menu';
import { toast } from 'sonner';
import { Bell, ChevronDown, LifeBuoy, LogOut, PenLine, Settings, Shield, UserRound } from 'lucide-react';
import { ApiError, logout } from '../../lib/api';
import { endUserSession } from '../../lib/analytics';
import { clearSessionState } from '../../lib/session-timeout';
import { useUnread } from '../../lib/api-notify';
import { isClientRoute, Link, paths, useAdminBase, useRouter, type Route } from '../../lib/router';
import { useStore } from '../../lib/store';
import { useCanWrite } from '../../lib/writing';
import { Avatar } from '../Art';
import { SIGNUP_OPEN } from '../../lib/site';

const PRIVATE_ROUTES = new Set<Route['name']>(['account', 'contributor', 'notifications', 'admin']);

/** Sign out: close the analytics session, end the server session, then show the signed-out site. */
export function useSignOut() {
  const setMe = useStore((s) => s.setMe);
  const { route, navigate } = useRouter();
  return useCallback(async () => {
    const prev = useStore.getState().me;
    endUserSession();
    // Signed-out first, so an already-expired session doesn't also pop the sign-in dialog.
    setMe(null);
    try {
      await logout();
    } catch (e) {
      // 401: the session had already ended. Anything else leaves it open, so don't claim otherwise.
      if (!(e instanceof ApiError && e.status === 401)) {
        setMe(prev);
        toast.error(
          e instanceof ApiError && e.status !== 0
            ? 'You’re still signed in: the server couldn’t end your session. Try again.'
            : 'You’re still signed in: the server can’t be reached. Check your connection and try again.',
        );
        return;
      }
    }
    clearSessionState();
    useUnread.getState().reset();
    if (PRIVATE_ROUTES.has(route.name)) navigate(paths.home());
    toast.success('Signed out');
  }, [setMe, route.name, navigate]);
}

/** The links every signed-in user gets, gated the way the old navbar gated them. */
export function useAccountLinks() {
  const me = useStore((s) => s.me);
  const canWrite = useCanWrite();
  useAdminBase(); // re-render once the staff panel's address is known
  const admin = me?.isAdmin ? paths.admin() : null;
  if (!me) return [];
  const links: { label: string; to: string; icon: typeof Bell }[] = [
    { label: 'Your profile', to: paths.profile(me.username), icon: UserRound },
    { label: 'Notifications', to: paths.notifications(), icon: Bell },
    { label: 'Account settings', to: paths.account(), icon: Settings },
    { label: 'Support tickets', to: paths.account('messages'), icon: LifeBuoy },
  ];
  if (canWrite) links.push({ label: 'Contributor workspace', to: paths.contributor(), icon: PenLine });
  if (admin) links.push({ label: 'Staff panel', to: admin, icon: Shield });
  return links;
}

const itemClass =
  'flex w-full cursor-default items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-ink-2 outline-none transition-colors duration-150 data-[highlighted]:bg-surface-2 data-[highlighted]:text-ink';

export function AccountMenu() {
  const me = useStore((s) => s.me);
  const setSignInOpen = useStore((s) => s.setSignInOpen);
  const { navigate } = useRouter();
  const links = useAccountLinks();
  const signOut = useSignOut();

  if (!me) {
    return (
      <div className="enter-fade flex items-center gap-1" style={{ '--dur': '200ms' } as CSSProperties}>
        <button
          type="button"
          onClick={() => setSignInOpen(true)}
          className="pressable inline-flex h-9 shrink-0 items-center whitespace-nowrap rounded-full px-3 text-sm font-medium text-ink-2 ring-1 min-[360px]:px-3.5 ring-line-strong transition-colors duration-150 hover:bg-surface-2 hover:text-ink"
        >
          Sign in
        </button>
        {SIGNUP_OPEN && (
          <Link
            to={paths.signup()}
            className="pressable hidden h-9 shrink-0 items-center whitespace-nowrap rounded-full bg-ink px-3.5 text-sm font-medium text-bg sm:inline-flex"
          >
            Sign up
          </Link>
        )}
      </div>
    );
  }

  // Client-side navigation for in-app links; modified clicks open new tabs as usual.
  const follow = (to: string) => (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !isClientRoute(to)) return;
    e.preventDefault();
    navigate(to);
  };

  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label={`Account menu for ${me.displayName}`}
        className="pressable enter-fade flex items-center gap-1 rounded-full p-0.5 pr-1.5 text-ink-3 outline-none transition-colors duration-150 hover:text-ink data-[popup-open]:text-ink focus-visible:ring-2 focus-visible:ring-brand-bright"
        style={{ '--dur': '200ms' } as CSSProperties}
      >
        <Avatar user={me} size={32} />
        <ChevronDown className="hidden size-3.5 sm:block" aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner sideOffset={10} align="end" className="z-50">
          <Menu.Popup className="popup w-[min(260px,calc(100vw-24px))] overflow-hidden rounded-2xl bg-surface p-1.5 shadow-[var(--shadow-pop)] outline-none">
            <div className="flex items-center gap-3 px-3 py-2.5">
              <Avatar user={me} size={36} />
              <div className="min-w-0">
                <div className="truncate text-sm font-medium text-ink">{me.displayName}</div>
                <div className="truncate font-mono text-xs text-ink-3">@{me.username}</div>
              </div>
            </div>
            <Menu.Separator className="my-1 h-px bg-line" />
            {links.map(({ label, to, icon: Icon }, i) => (
              <Fragment key={to}>
                {/* The workspace links sit apart from the personal ones, as before. */}
                {i > 0 && (label === 'Contributor workspace' || label === 'Staff panel') && links[i - 1]?.label !== 'Contributor workspace' && (
                  <Menu.Separator className="my-1 h-px bg-line" />
                )}
                <Menu.LinkItem href={to} onClick={follow(to)} closeOnClick className={itemClass}>
                  <Icon className="size-4" aria-hidden="true" /> {label}
                </Menu.LinkItem>
              </Fragment>
            ))}
            <Menu.Separator className="my-1 h-px bg-line" />
            <Menu.Item onClick={() => void signOut()} className={itemClass}>
              <LogOut className="size-4" aria-hidden="true" /> Sign out
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
