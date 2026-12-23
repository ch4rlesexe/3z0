/**
 * Global chrome: navigation bar, notifications popover, theme toggle,
 * ⌘K command menu, compose drawer, footer.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from 'react';
import { flushSync } from 'react-dom';
import { Popover } from '@base-ui/react/popover';
import { Command } from 'cmdk';
import { Drawer } from 'vaul';
import { toast } from 'sonner';
import NumberFlow from '@number-flow/react';
import {
  AtSign,
  Bell,
  CornerDownLeft,
  FileText,
  Heart,
  Home,
  Link2,
  LogOut,
  MessageCircle,
  Moon,
  PenLine,
  Search,
  Sun,
  UserPlus,
  Users,
} from 'lucide-react';
import clsx from 'clsx';
import { Link, paths, useRouter } from '../lib/router';
import { fetchNotifications, logout, markAllNotificationsRead, markNotificationRead } from '../lib/api';
import { useStore, type Theme } from '../lib/store';
import { USERS } from '../lib/mock';
import { CATEGORIES } from '../lib/mock';
import type { Notification, Post } from '../lib/types';
import { timeAgo } from '../lib/format';
import { Avatar, LogoMark } from './Art';
import { Kbd, SwapLabel } from './controls';

const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.userAgent);
const MOD = isMac ? '⌘' : 'Ctrl';

/* ─── Theme toggle: circular reveal from the click point ─────────────── */
export function useThemeToggle() {
  const theme = useStore((s) => s.theme);
  const setTheme = useStore((s) => s.setTheme);
  return (e?: { clientX: number; clientY: number } | null) => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark';
    const root = document.documentElement;
    const apply = () => {
      root.dataset.theme = next;
      setTheme(next);
    };
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!document.startViewTransition || reduce) {
      apply();
      return;
    }
    const x = e?.clientX ?? window.innerWidth - 40;
    const y = e?.clientY ?? 32;
    const r = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    // Named elements would otherwise crossfade on their own, outside the circle.
    root.classList.add('theme-reveal');
    const t = document.startViewTransition(() => flushSync(apply));
    t.ready
      .then(() => {
        root.animate(
          { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
          { duration: 520, easing: 'cubic-bezier(0.77, 0, 0.175, 1)', pseudoElement: '::view-transition-new(root)' },
        );
      })
      .catch(() => {});
    // Belt and braces: if the transition stalls (backgrounded tab), don't
    // leave named elements disabled — that would break route morphs.
    const clear = () => root.classList.remove('theme-reveal');
    const safety = window.setTimeout(clear, 1200);
    t.finished.finally(() => {
      window.clearTimeout(safety);
      clear();
    });
  };
}

function ThemeToggle() {
  const theme = useStore((s) => s.theme);
  const toggle = useThemeToggle();
  return (
    <button
      type="button"
      onClick={(e: ReactMouseEvent) => toggle(e.detail === 0 ? null : e)}
      aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
      className="pressable grid size-9 place-items-center rounded-full text-ink-2 transition-colors duration-150 hover:bg-surface-2 hover:text-ink"
    >
      <SwapLabel id={theme}>{theme === 'dark' ? <Moon className="size-[18px]" /> : <Sun className="size-[18px]" />}</SwapLabel>
    </button>
  );
}

/* ─── Notifications (Base UI popover, origin-aware) ──────────────────── */
const KIND_ICON: Record<Notification['kind'], typeof Heart> = {
  reaction: Heart,
  comment: MessageCircle,
  follow: UserPlus,
  mention: AtSign,
};

function Notifications() {
  const items = useStore((s) => s.notifications);
  const storeMarkAll = useStore((s) => s.markAllRead);
  const storeMarkRead = useStore((s) => s.markRead);
  const setNotifications = useStore((s) => s.setNotifications);
  const live = useStore((s) => s.source === 'live');
  const meId = useStore((s) => s.me?.userId);
  const { navigate } = useRouter();
  const [open, setOpen] = useState(false);
  const unread = items.filter((n) => !n.read).length;

  // Live mode: the bell shows the signed-in user's real notifications, refreshed
  // while the tab is visible.
  useEffect(() => {
    if (!live || !meId) return;
    let alive = true;
    const load = () =>
      fetchNotifications()
        .then((n) => alive && setNotifications(n))
        .catch(() => undefined);
    load();
    const t = window.setInterval(() => document.visibilityState === 'visible' && load(), 60_000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [live, meId, setNotifications]);

  const markAllRead = () => {
    storeMarkAll();
    if (live) markAllNotificationsRead().catch(() => undefined);
  };
  const markRead = (id: string) => {
    storeMarkRead(id);
    if (live) markNotificationRead(id).catch(() => undefined);
  };

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        className="pressable relative grid size-9 place-items-center rounded-full text-ink-2 transition-colors duration-150 hover:bg-surface-2 hover:text-ink data-[popup-open]:bg-surface-2 data-[popup-open]:text-ink"
      >
        <Bell className="size-[18px]" />
        {unread > 0 && <span className="absolute right-2 top-2 size-2 rounded-full bg-signal ring-2 ring-bg" />}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={10} align="end" className="z-50">
          <Popover.Popup className="popup w-[min(380px,calc(100vw-24px))] overflow-hidden rounded-2xl bg-surface shadow-[var(--shadow-pop)] outline-none">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <Popover.Title className="text-sm font-semibold text-ink">
                Notifications{' '}
                <span className="ml-1 font-normal text-ink-3">
                  <NumberFlow value={unread} className="tabular" /> new
                </span>
              </Popover.Title>
              <button
                type="button"
                disabled={!unread}
                onClick={markAllRead}
                className="pressable rounded-full px-2.5 py-1 text-[13px] text-ink-2 transition-colors duration-150 hover:bg-surface-2 hover:text-ink disabled:pointer-events-none disabled:text-ink-3"
              >
                <SwapLabel id={unread ? 'mark' : 'done'}>{unread ? 'Mark all read' : 'All caught up'}</SwapLabel>
              </button>
            </div>
            <ul className="thin-scroll max-h-[min(420px,70dvh)] overflow-y-auto py-1.5">
              {items.map((n) => {
                const Icon = KIND_ICON[n.kind];
                return (
                  <li key={n.id}>
                    <button
                      type="button"
                      onClick={() => {
                        markRead(n.id);
                        setOpen(false);
                        if (n.target) navigate(paths.post(n.target));
                        else if (n.actor.username !== 'system') navigate(paths.profile(n.actor.username));
                      }}
                      className="flex w-full items-start gap-3 px-4 py-2.5 text-left transition-colors duration-150 hover:bg-surface-2"
                    >
                      <span className="relative">
                        <Avatar user={n.actor} size={34} />
                        <span className="absolute -bottom-1 -right-1 grid size-[18px] place-items-center rounded-full bg-surface-3 text-ink-2 ring-2 ring-surface">
                          <Icon className="size-2.5" />
                        </span>
                      </span>
                      <span className="min-w-0 flex-1 text-[13.5px] leading-snug">
                        <span className="font-medium text-ink">{n.actor.displayName}</span>{' '}
                        <span className="text-ink-2">{n.text}</span>
                        <span className="mt-0.5 block text-xs text-ink-3">{timeAgo(n.createdAt)}</span>
                      </span>
                      <span
                        aria-hidden="true"
                        className={clsx(
                          'mt-1.5 size-2 shrink-0 rounded-full bg-signal transition-opacity duration-200',
                          n.read && 'opacity-0',
                        )}
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/* ─── Account (live mode) ──────────────────────────────────────────── */
function AccountMenu() {
  const me = useStore((s) => s.me);
  const setMe = useStore((s) => s.setMe);
  const setSignInOpen = useStore((s) => s.setSignInOpen);
  const { navigate } = useRouter();
  const [open, setOpen] = useState(false);

  if (!me) {
    return (
      <button
        type="button"
        onClick={() => setSignInOpen(true)}
        className="pressable enter-fade inline-flex h-9 items-center rounded-full px-3.5 text-sm font-medium text-ink-2 ring-1 ring-line-strong transition-colors duration-150 hover:bg-surface-2 hover:text-ink"
        style={{ '--dur': '200ms' } as CSSProperties}
      >
        Sign in
      </button>
    );
  }

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        aria-label={`Account menu for ${me.displayName}`}
        className="pressable enter-fade rounded-full outline-none"
        style={{ '--dur': '200ms' } as CSSProperties}
      >
        <Avatar user={me} size={34} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={10} align="end" className="z-50">
          <Popover.Popup className="popup w-[min(260px,calc(100vw-24px))] overflow-hidden rounded-2xl bg-surface p-1.5 shadow-[var(--shadow-pop)] outline-none">
            <div className="flex items-center gap-3 px-3 py-2.5">
              <Avatar user={me} size={36} />
              <div className="min-w-0">
                <Popover.Title className="truncate text-sm font-medium text-ink">{me.displayName}</Popover.Title>
                <div className="truncate font-mono text-xs text-ink-3">@{me.username}</div>
              </div>
            </div>
            <div className="my-1 h-px bg-line" />
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                navigate(paths.profile(me.username));
              }}
              className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-ink-2 transition-colors duration-150 hover:bg-surface-2 hover:text-ink"
            >
              <Users className="size-4" /> Your profile
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                logout()
                  .catch(() => undefined)
                  .finally(() => {
                    setMe(null);
                    toast('Signed out');
                  });
              }}
              className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-ink-2 transition-colors duration-150 hover:bg-surface-2 hover:text-ink"
            >
              <LogOut className="size-4" /> Sign out
            </button>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/* ─── Nav ──────────────────────────────────────────────────────────── */
export function Nav() {
  const setCommandOpen = useStore((s) => s.setCommandOpen);
  const setComposeOpen = useStore((s) => s.setComposeOpen);
  const live = useStore((s) => s.source === 'live');
  const me = useStore((s) => s.me);
  const sessionChecked = useStore((s) => s.sessionChecked);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <header
      className={clsx(
        'sticky top-0 z-30 border-b transition-[background-color,border-color] duration-200',
        scrolled ? 'border-line bg-bg/75 backdrop-blur-xl' : 'border-transparent',
      )}
      style={{ viewTransitionName: 'site-nav' }}
    >
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-2 px-4 sm:px-6">
        <Link to={paths.home()} className="pressable mr-2 flex items-center gap-2 rounded-lg" aria-label="3Z0 home">
          <LogoMark draw className="size-7 text-brand-bright" />
          <span className="text-[15px] font-semibold tracking-tight">3Z0</span>
        </Link>
        <button
          type="button"
          onClick={() => setCommandOpen(true)}
          className="pressable ml-auto flex h-9 min-w-0 items-center gap-2 rounded-full bg-surface-2/70 pl-3 pr-1.5 text-sm text-ink-3 ring-1 ring-line transition-colors duration-150 hover:text-ink-2 hover:ring-line-strong sm:ml-4 sm:w-72"
        >
          <Search className="size-4 shrink-0" />
          <span className="hidden truncate sm:inline">Search posts and writers</span>
          <span className="ml-auto hidden sm:inline-flex">
            <Kbd>{MOD} K</Kbd>
          </span>
        </button>
        <div className="flex items-center gap-1 sm:ml-auto">
          <button
            type="button"
            onClick={() => setComposeOpen(true)}
            className="pressable inline-flex h-9 items-center gap-1.5 rounded-full bg-ink px-3.5 text-sm font-medium text-bg"
          >
            <PenLine className="size-4" />
            <span className="hidden sm:inline">Write</span>
          </button>
          {(!live || me) && <Notifications />}
          <ThemeToggle />
          {live && sessionChecked && <AccountMenu />}
        </div>
      </div>
    </header>
  );
}

/* ─── ⌘K command menu ──────────────────────────────────────────────────
   No open/close animation: it's keyboard-triggered and used constantly
   (emil-design-eng: "Raycast has no open/close animation").
─────────────────────────────────────────────────────────────────────── */
export function CommandMenu({ posts }: { posts: Post[] }) {
  const open = useStore((s) => s.commandOpen);
  const setOpen = useStore((s) => s.setCommandOpen);
  const setComposeOpen = useStore((s) => s.setComposeOpen);
  const theme = useStore((s) => s.theme);
  const toggleTheme = useThemeToggle();
  const { navigate } = useRouter();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest('input,textarea,select,[contenteditable="true"]');
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(!useStore.getState().commandOpen);
      } else if (e.key === '/' && !typing && !useStore.getState().commandOpen) {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setOpen]);

  const writers = useMemo(() => {
    const seen = new Map<string, Post['author']>();
    for (const p of posts) seen.set(p.author.username, p.author);
    return [...seen.values()];
  }, [posts]);

  const run = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  const item =
    'flex cursor-default items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-ink-2 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-ink-3';

  return (
    <Command.Dialog
      open={open}
      onOpenChange={setOpen}
      label="Search 3Z0"
      loop
      overlayClassName="fixed inset-0 z-50 bg-black/55"
      contentClassName="fixed left-1/2 top-[12vh] z-50 w-[min(640px,calc(100vw-24px))] -translate-x-1/2 overflow-hidden rounded-2xl bg-surface shadow-[var(--shadow-pop)] outline-none"
    >
      <div className="flex items-center gap-3 border-b border-line px-4">
        <Search className="size-4 text-ink-3" />
        <Command.Input
          placeholder="Search posts, writers, actions…"
          className="h-14 w-full bg-transparent text-[16px] text-ink outline-none placeholder:text-ink-3"
        />
        <Kbd>Esc</Kbd>
      </div>
      <Command.List className="thin-scroll max-h-[min(460px,60dvh)] overflow-y-auto p-2">
        <Command.Empty className="px-3 py-10 text-center text-sm text-ink-3">Nothing on the board matches that.</Command.Empty>
        <Command.Group heading="Posts">
          {posts.map((p) => (
            <Command.Item
              key={p.slug}
              value={`${p.title} ${p.category} ${p.author.displayName} ${p.tags.join(' ')}`}
              onSelect={() => run(() => navigate(paths.post(p.slug)))}
              className={item}
            >
              <FileText />
              <span className="min-w-0 flex-1 truncate text-ink">{p.title}</span>
              <span className="hidden shrink-0 font-mono text-[11px] uppercase tracking-wide text-ink-3 sm:inline">
                {p.category} · {p.readMinutes}m
              </span>
            </Command.Item>
          ))}
        </Command.Group>
        <Command.Group heading="Writers">
          {writers.map((u) => (
            <Command.Item
              key={u.username}
              value={`writer ${u.displayName} ${u.username}`}
              onSelect={() => run(() => navigate(paths.profile(u.username)))}
              className={item}
            >
              <Avatar user={u} size={20} />
              <span className="text-ink">{u.displayName}</span>
              <span className="font-mono text-xs text-ink-3">@{u.username}</span>
            </Command.Item>
          ))}
        </Command.Group>
        <Command.Group heading="Actions">
          <Command.Item value="write new post compose" onSelect={() => run(() => setComposeOpen(true))} className={item}>
            <PenLine /> Write a post
          </Command.Item>
          <Command.Item value="theme dark light toggle appearance" onSelect={() => run(() => toggleTheme(null))} className={item}>
            {theme === 'dark' ? <Sun /> : <Moon />} Switch to {theme === 'dark' ? 'light' : 'dark'} theme
          </Command.Item>
          <Command.Item value="home feed" onSelect={() => run(() => navigate(paths.home()))} className={item}>
            <Home /> Go to the feed
          </Command.Item>
          <Command.Item value="writers people browse" onSelect={() => run(() => navigate(paths.profile('sam')))} className={item}>
            <Users /> Meet the editor
          </Command.Item>
          <Command.Item
            value="copy link share url"
            onSelect={() =>
              run(() => {
                navigator.clipboard?.writeText(window.location.href).then(
                  () => toast.success('Link copied'),
                  () => toast.error('Could not copy the link'),
                );
              })
            }
            className={item}
          >
            <Link2 /> Copy link to this page
          </Command.Item>
        </Command.Group>
      </Command.List>
      <div className="flex items-center gap-4 border-t border-line px-4 py-2.5 text-xs text-ink-3">
        <span className="inline-flex items-center gap-1.5">
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd> navigate
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Kbd>
            <CornerDownLeft className="inline size-3" />
          </Kbd>{' '}
          open
        </span>
        <span className="ml-auto inline-flex items-center gap-1.5">
          <Kbd>/</Kbd> anywhere
        </span>
      </div>
    </Command.Dialog>
  );
}

/* ─── Compose drawer (Vaul) ────────────────────────────────────────── */
const DRAFT_KEY = '3z0-idea-draft';

function loadDraft(): { title: string; body: string; category: string } {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (raw) return { title: '', body: '', category: 'Engineering', ...JSON.parse(raw) };
  } catch {
    /* no draft */
  }
  return { title: '', body: '', category: 'Engineering' };
}

export function ComposeDrawer() {
  const open = useStore((s) => s.composeOpen);
  const setOpen = useStore((s) => s.setComposeOpen);
  const [draft, setDraft] = useState(loadDraft);
  const [saved, setSaved] = useState(true);
  const [publishing, setPublishing] = useState(false);
  const saveTimer = useRef<number | undefined>(undefined);
  const words = draft.body.trim() ? draft.body.trim().split(/\s+/).length : 0;
  const canPublish = draft.title.trim().length > 2 && words >= 5 && !publishing;

  const update = (patch: Partial<typeof draft>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    setSaved(false);
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify(next));
      } catch {
        /* drafts are a convenience */
      }
      setSaved(true);
    }, 600);
  };

  const publish = () => {
    if (!canPublish) return;
    setPublishing(true);
    const done = new Promise<void>((resolve) => setTimeout(resolve, 1100));
    toast.promise(done, {
      loading: 'Publishing…',
      success: `“${draft.title.trim()}” published (demo only, nothing was sent)`,
      error: 'Publishing failed',
    });
    done.then(() => {
      setPublishing(false);
      setOpen(false);
      setDraft({ title: '', body: '', category: draft.category });
      try {
        localStorage.removeItem(DRAFT_KEY);
      } catch {
        /* ignore */
      }
    });
  };

  return (
    <Drawer.Root open={open} onOpenChange={setOpen} repositionInputs={false}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-40 bg-black/55" />
        <Drawer.Content
          aria-describedby={undefined}
          className="fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[94dvh] max-w-3xl flex-col rounded-t-[28px] bg-surface pb-[env(safe-area-inset-bottom)] shadow-[var(--shadow-pop)] outline-none"
        >
          <div className="mx-auto mt-3 h-1.5 w-12 shrink-0 rounded-full bg-line-strong" aria-hidden="true" />
          <Drawer.Title className="sr-only">Write a post</Drawer.Title>
          <div className="flex items-center gap-2 px-6 pt-4 sm:px-10">
            <div className="flex flex-wrap gap-1.5">
              {CATEGORIES.filter((c) => c !== 'All').map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={draft.category === c}
                  onClick={() => update({ category: c })}
                  className={clsx(
                    'pressable rounded-full px-3 py-1 text-[13px] transition-colors duration-150',
                    draft.category === c ? 'bg-ink text-bg' : 'text-ink-3 ring-1 ring-line hover:text-ink-2',
                  )}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-6 pb-4 sm:px-10">
            <input
              value={draft.title}
              onChange={(e) => update({ title: e.target.value })}
              placeholder="A title worth clicking"
              aria-label="Title"
              maxLength={100}
              className="display mt-6 w-full bg-transparent text-[2.4rem] text-ink outline-none placeholder:text-ink-3 sm:text-[3rem]"
            />
            <textarea
              value={draft.body}
              onChange={(e) => update({ body: e.target.value })}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') publish();
              }}
              placeholder="Start with the second sentence. The first one is usually throat-clearing."
              aria-label="Post body"
              rows={9}
              className="mt-4 min-h-[220px] w-full flex-1 resize-none bg-transparent text-[17px] leading-relaxed text-ink-2 outline-none placeholder:text-ink-3"
            />
          </div>
          <div className="flex items-center gap-3 border-t border-line px-6 py-4 text-[13px] text-ink-3 sm:px-10">
            <span className="tabular">
              <NumberFlow value={words} /> {words === 1 ? 'word' : 'words'}
            </span>
            <span aria-hidden="true">·</span>
            <span aria-live="polite">
              <SwapLabel id={saved ? 'saved' : 'saving'}>{saved ? 'Draft saved' : 'Saving…'}</SwapLabel>
            </span>
            <span className="ml-auto hidden items-center gap-1 sm:inline-flex">
              <Kbd>{MOD}</Kbd>
              <Kbd>Enter</Kbd>
            </span>
            <button
              type="button"
              disabled={!canPublish}
              onClick={publish}
              className="pressable h-10 rounded-full bg-brand px-5 text-sm font-medium text-white transition-opacity duration-150 disabled:opacity-40"
            >
              <SwapLabel id={publishing ? 'p' : 'idle'}>{publishing ? 'Publishing…' : 'Publish'}</SwapLabel>
            </button>
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

/* ─── Footer ───────────────────────────────────────────────────────────
   The page's closing line: an invitation to write, answering the hero's
   "Write a post", then the small print. The mark draws itself once, the
   first time the footer scrolls into view.
─────────────────────────────────────────────────────────────────────── */
export function Footer() {
  const source = useStore((s) => s.source);
  const setComposeOpen = useStore((s) => s.setComposeOpen);
  const setCommandOpen = useStore((s) => s.setCommandOpen);
  const { route, navigate } = useRouter();
  const markRef = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);

  useEffect(() => {
    const el = markRef.current;
    if (!el || !('IntersectionObserver' in window)) {
      setSeen(true);
      return;
    }
    // Fires once the small print is in view, so the closing trace and the
    // mark draw while you are actually looking at them.
    const io = new IntersectionObserver(([e]) => {
      if (e?.isIntersecting) {
        setSeen(true);
        io.disconnect();
      }
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const toFeed = (e: ReactMouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const go = () => document.getElementById('feed')?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' });
    if (route.name === 'home') go();
    else {
      navigate(paths.home());
      window.setTimeout(go, 480);
    }
  };

  return (
    <footer className="mt-28 border-t border-line">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="grid gap-8 py-16 sm:py-20 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
          <div>
            <h2 className="display max-w-[14ch] text-[clamp(2.5rem,5.4vw,4.25rem)] leading-[1.03] text-ink">
              Built something? Write it up.
            </h2>
            <p className="mt-4 max-w-[46ch] text-lg leading-relaxed text-ink-2">
              Tutorials, breakdowns, build logs. The editor saves your draft as you type.
            </p>
          </div>
          <div className="relative w-fit md:mb-1">
            {/* A trace runs in from the left and lands on the button, drawn once
                when the footer comes into view (the hero underline's shape). */}
            <svg
              viewBox="0 0 240 24"
              fill="none"
              aria-hidden="true"
              className="pointer-events-none absolute right-full top-1/2 mr-3 hidden h-6 w-[240px] -translate-y-1/2 text-signal lg:block"
            >
              {seen && (
                <>
                  <circle className="trace-dot" cx="3" cy="20" r="2.2" fill="currentColor" />
                  <path
                    className="trace-draw"
                    d="M3 20 H150 L158 12 H238"
                    pathLength={1}
                    stroke="currentColor"
                    strokeWidth="1.25"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </>
              )}
            </svg>
            <button
              type="button"
              onClick={() => setComposeOpen(true)}
              className="pressable inline-flex h-11 items-center gap-2 rounded-full bg-ink px-5 text-[15px] font-medium text-bg"
            >
              <PenLine className="size-4" /> Write a post
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-4 border-t border-line py-6 text-[13px] text-ink-3 sm:flex-row sm:items-center">
          <div ref={markRef} className="flex items-center gap-2">
            {seen ? <LogoMark draw className="size-5 text-brand-bright" /> : <span className="size-5" aria-hidden="true" />}
            <span className="font-semibold tracking-tight text-ink">3Z0</span>
            <span>© {new Date().getFullYear()}</span>
          </div>
          <nav aria-label="Footer" className="flex flex-wrap items-center gap-x-5 gap-y-2 sm:ml-auto">
            <a href="/#feed" onClick={toFeed} className="transition-colors duration-150 hover:text-ink">
              Latest posts
            </a>
            <Link to={paths.post('community-guidelines-v2')} className="transition-colors duration-150 hover:text-ink">
              Guidelines
            </Link>
            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              className="inline-flex items-center gap-1.5 transition-colors duration-150 hover:text-ink"
            >
              Search
              <span className="hidden sm:inline-flex">
                <Kbd>{MOD} K</Kbd>
              </span>
            </button>
            <span
              className="inline-flex items-center gap-2"
              title={source === 'live' ? 'Posts come from the 3Z0 API.' : 'The 3Z0 server isn’t reachable, so these are built-in demo posts.'}
            >
              <span className={clsx('size-1.5 rounded-full', source === 'live' ? 'bg-signal' : 'bg-ink-3')} aria-hidden="true" />
              {source === 'live' ? 'Live posts' : 'Demo posts'}
            </span>
          </nav>
        </div>
      </div>
    </footer>
  );
}

export { USERS };
