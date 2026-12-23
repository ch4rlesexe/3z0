/**
 * The staff panel: its own layout (sidebar + header) inside the same app.
 *
 * Access is decided by the server: the panel's pages are only served after
 * requireAdminAuth, and every /api/admin call checks permissions again. This
 * shell asks GET /api/admin/check-admin for the viewer's permission names and
 * hides what they can't use; it never grants anything.
 */
import { createContext, lazy, Suspense, useContext, useEffect, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import clsx from 'clsx';
import {
  BarChart3,
  ClipboardCheck,
  ExternalLink,
  FileText,
  Gavel,
  History,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  MessageSquare,
  MessagesSquare,
  PenTool,
  Settings,
  ShieldCheck,
  Tags,
  Terminal,
  Ticket,
  UserCog,
  Users,
  UsersRound,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { adminGet, ApiError } from './api';
import { logout } from '../lib/api';
import { useStore } from '../lib/store';
import { Link, paths, useRouter } from '../lib/router';
import { LogoMark } from '../components/Art';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { ErrorState, LoadingBlock } from '../ui/kit';

/* ─── Permissions ──────────────────────────────────────────────────── */

export interface AdminContextValue {
  permissions: Set<string>;
  /** True when the viewer has any of the given permissions (or is a superuser). */
  can: (...perms: string[]) => boolean;
  /** Sub-path after the page name, e.g. ["edit", "12"] for …/posts/edit/12. */
  rest: string[];
}

const AdminContext = createContext<AdminContextValue | null>(null);

export function useAdmin(): AdminContextValue {
  const v = useContext(AdminContext);
  if (!v) throw new Error('useAdmin outside the admin panel');
  return v;
}

/** Link to another panel page. `page` is the old file name without .html, e.g. "comments". */
export function adminHref(page: string, query?: Record<string, string | number | undefined>): string {
  const base = paths.admin(page) ?? '/';
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) if (v != null && v !== '') s.set(k, String(v));
  const q = s.toString();
  return q ? `${base}?${q}` : base;
}

/* ─── Pages ────────────────────────────────────────────────────────── */

interface PageDef {
  key: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  /** Hidden from the sidebar unless the viewer has one of these. */
  perms?: string[];
  load: () => Promise<{ default: ComponentType }>;
}

export const ADMIN_PAGES: PageDef[] = [
  { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, load: () => import('./pages/Dashboard') },
  { key: 'posts', label: 'Posts', icon: FileText, load: () => import('./pages/Posts') },
  { key: 'users', label: 'Users', icon: Users, load: () => import('./pages/Users') },
  { key: 'comments', label: 'Comments', icon: MessageSquare, load: () => import('./pages/Comments') },
  { key: 'wall-comments', label: 'Wall comments', icon: MessagesSquare, load: () => import('./pages/WallComments') },
  { key: 'contact-requests', label: 'Tickets', icon: Ticket, perms: ['contact.manage'], load: () => import('./pages/Tickets') },
  { key: 'analytics', label: 'Analytics', icon: BarChart3, load: () => import('./pages/Analytics') },
  { key: 'user-activity', label: 'User activity', icon: UsersRound, load: () => import('./pages/UserActivity') },
  { key: 'roles', label: 'Roles', icon: UserCog, load: () => import('./pages/Roles') },
  { key: 'moderation-queue', label: 'Moderation', icon: ClipboardCheck, load: () => import('./pages/ModerationQueue') },
  { key: 'staff-actions', label: 'Staff actions', icon: History, load: () => import('./pages/StaffActions') },
  { key: 'punishment-history', label: 'Punishments', icon: Gavel, load: () => import('./pages/Punishments') },
  { key: 'categories', label: 'Categories', icon: Tags, load: () => import('./pages/Categories') },
  { key: 'announcements', label: 'Announcements', icon: Megaphone, load: () => import('./pages/Announcements') },
  { key: 'audit-log', label: 'Audit log', icon: ShieldCheck, load: () => import('./pages/AuditLog') },
  { key: 'settings', label: 'Settings', icon: Settings, load: () => import('./pages/Settings') },
  { key: 'contributors', label: 'Contributor codes', icon: PenTool, perms: ['contributors.manage'], load: () => import('./pages/Contributors') },
  { key: 'terminal', label: 'Terminal', icon: Terminal, perms: ['admin.terminal'], load: () => import('./pages/Terminal') },
];

const lazyPages = new Map(ADMIN_PAGES.map((p) => [p.key, lazy(p.load)]));

/* ─── Shell ────────────────────────────────────────────────────────── */

type Check = { state: 'loading' } | { state: 'ok'; permissions: string[] } | { state: 'error'; message: string };

export function AdminApp({ page, rest }: { page: string; rest: string[] }) {
  const me = useStore((s) => s.me);
  const [check, setCheck] = useState<Check>({ state: 'loading' });
  const [navOpen, setNavOpen] = useState(false);
  const { navigate, path } = useRouter();

  // Who is this, and what may they do? Re-checked every minute like the old panel.
  useEffect(() => {
    let alive = true;
    let failures = 0;
    const run = async () => {
      try {
        const d = await adminGet<{ isAdmin?: boolean; permissions?: string[] }>('/api/admin/check-admin');
        if (!alive) return;
        failures = 0;
        if (!d.isAdmin) {
          window.location.replace('/?error=unauthorized');
          return;
        }
        setCheck({ state: 'ok', permissions: d.permissions ?? [] });
      } catch (e) {
        if (!alive) return;
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
          window.location.replace(paths.login(window.location.pathname + window.location.search));
          return;
        }
        failures += 1;
        setCheck((c) => (c.state === 'ok' ? c : { state: 'error', message: e instanceof Error ? e.message : 'Could not load the panel.' }));
      }
    };
    void run();
    const t = window.setInterval(run, 60_000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, []);

  useEffect(() => setNavOpen(false), [path]);

  const permissions = useMemo(() => new Set(check.state === 'ok' ? check.permissions : []), [check]);
  const ctx = useMemo<AdminContextValue>(
    () => ({
      permissions,
      can: (...perms) => permissions.has('admin.superuser') || perms.some((p) => permissions.has(p)),
      rest,
    }),
    [permissions, rest],
  );

  const def = ADMIN_PAGES.find((p) => p.key === page);
  const Page = def ? lazyPages.get(def.key) : undefined;
  const visible = ADMIN_PAGES.filter((p) => !p.perms || ctx.can(...p.perms));

  useEffect(() => {
    document.title = `${def?.label ?? 'Not found'} · 3Z0 Admin`;
  }, [def]);

  const signOut = async () => {
    try {
      await logout();
    } catch {
      /* the cookie is cleared server-side either way */
    }
    useStore.getState().setMe(null);
    toast.success('Signed out');
    navigate('/');
  };

  const sidebar = (
    <nav aria-label="Admin" className="flex h-full flex-col">
      <Link to={paths.admin() ?? '/'} className="flex items-center gap-2.5 px-5 pb-6 pt-6">
        <LogoMark className="size-7 text-brand-bright" />
        <span className="text-[15px] font-semibold text-ink">
          3Z0 <span className="font-normal text-ink-3">Admin</span>
        </span>
      </Link>
      <ul className="flex-1 space-y-0.5 overflow-y-auto px-3 pb-4">
        {visible.map((p) => {
          const Icon = p.icon;
          const active = p.key === page;
          return (
            <li key={p.key}>
              <Link
                to={paths.admin(p.key) ?? '/'}
                aria-current={active ? 'page' : undefined}
                className={clsx(
                  'flex items-center gap-3 rounded-xl px-3 py-2 text-[14px] transition-colors duration-150',
                  active ? 'bg-surface-2 text-ink shadow-[inset_2px_0_0_var(--brand-bright)]' : 'text-ink-2 hover:bg-surface-2/60 hover:text-ink',
                )}
              >
                <Icon className={clsx('size-4 shrink-0', active ? 'text-brand-bright' : 'text-ink-3')} />
                {p.label}
              </Link>
            </li>
          );
        })}
      </ul>
      <div className="border-t border-line px-3 py-3">
        <a
          href="/"
          target="_blank"
          rel="noopener"
          className="flex items-center gap-3 rounded-xl px-3 py-2 text-[14px] text-ink-2 hover:bg-surface-2/60 hover:text-ink"
        >
          <ExternalLink className="size-4 text-ink-3" /> View site
        </a>
      </div>
    </nav>
  );

  let body: ReactNode;
  if (check.state === 'loading') body = <LoadingBlock rows={6} className="mt-4" />;
  else if (check.state === 'error')
    body = <ErrorState message={check.message} onRetry={() => window.location.reload()} className="mt-6" />;
  else if (!def || !Page)
    body = <ErrorState message="This panel page doesn't exist." className="mt-6" />;
  else
    body = (
      <ErrorBoundary key={`${page}/${rest.join('/')}`}>
        <Suspense fallback={<LoadingBlock rows={6} className="mt-4" />}>
          <Page />
        </Suspense>
      </ErrorBoundary>
    );

  return (
    <AdminContext.Provider value={ctx}>
      <div className="min-h-dvh bg-bg lg:grid lg:grid-cols-[248px_1fr]">
        <aside className="sticky top-0 hidden h-dvh border-r border-line bg-surface/60 lg:block">{sidebar}</aside>

        {/* Mobile drawer */}
        {navOpen && (
          <div className="fixed inset-0 z-50 lg:hidden">
            <button aria-label="Close menu" className="absolute inset-0 bg-black/60" onClick={() => setNavOpen(false)} />
            <aside className="absolute inset-y-0 left-0 w-[min(280px,85vw)] border-r border-line bg-surface">
              <button
                aria-label="Close menu"
                onClick={() => setNavOpen(false)}
                className="pressable absolute right-3 top-5 grid size-8 place-items-center rounded-full text-ink-3 hover:bg-surface-2 hover:text-ink"
              >
                <X className="size-4" />
              </button>
              {sidebar}
            </aside>
          </div>
        )}

        <div className="min-w-0">
          <header className="sticky top-0 z-40 flex h-16 items-center gap-3 border-b border-line bg-bg/80 px-4 backdrop-blur-xl sm:px-6">
            <button
              aria-label="Open menu"
              onClick={() => setNavOpen(true)}
              className="pressable grid size-9 place-items-center rounded-full text-ink-2 hover:bg-surface-2 lg:hidden"
            >
              <Menu className="size-5" />
            </button>
            <p className="truncate font-mono text-[11px] uppercase tracking-[0.2em] text-ink-3">
              Admin <span className="text-ink-3/60">/</span> <span className="text-ink-2">{def?.label ?? 'Not found'}</span>
            </p>
            <div className="ml-auto flex shrink-0 items-center gap-2 whitespace-nowrap">
              {me && <span className="hidden text-sm text-ink-2 sm:inline">{me.displayName}</span>}
              <Link
                to="/"
                className="pressable hidden h-9 items-center rounded-full px-3.5 text-sm text-ink-2 ring-1 ring-line-strong hover:text-ink sm:inline-flex"
              >
                Back to site
              </Link>
              <button
                onClick={signOut}
                className="pressable inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-sm text-ink-2 hover:bg-surface-2 hover:text-ink"
              >
                <LogOut className="size-4" /> Sign out
              </button>
            </div>
          </header>
          <main id="main" className="mx-auto w-full max-w-[1240px] px-4 pb-24 pt-8 sm:px-6 lg:px-10">
            {body}
          </main>
        </div>
      </div>
    </AdminContext.Provider>
  );
}
