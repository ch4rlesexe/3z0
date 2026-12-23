/**
 * A ~100-line router. Small on purpose: it owns one thing a library would
 * make awkward — wrapping every navigation in document.startViewTransition
 * so elements with a shared view-transition-name (post cover, title) morph
 * between pages instead of cutting.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type AnchorHTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import { safeRedirect } from './api-account';

export type Route =
  | { name: 'home' }
  | { name: 'post'; slug: string }
  | { name: 'profile'; username: string }
  | { name: 'articles' }
  | { name: 'search' }
  | { name: 'setup' }
  | { name: 'about' }
  | { name: 'contact' }
  | { name: 'signup' }
  | { name: 'forgot' }
  | { name: 'reset' }
  | { name: 'verify' }
  | { name: 'login' }
  | { name: 'account' }
  | { name: 'contributor'; view: 'dashboard' | 'new' | 'edit'; id?: string }
  | { name: 'admin'; page: string; rest: string[] }
  | { name: 'notifications' }
  | { name: 'reactivate' }
  | { name: 'thread'; token: string }
  | { name: 'document'; doc: string }
  | { name: 'notfound' };

/**
 * Where the staff panel lives. The server only tells signed-in staff: in a
 * meta tag on panel pages, or from /api/admin-ui/base-path once the session
 * shows admin access. Until then panel links are ordinary page loads.
 */
let adminBase: string | null = (() => {
  try {
    const v = document.querySelector<HTMLMetaElement>('meta[name="z0-admin-base"]')?.content?.trim();
    return v ? v.replace(/\/+$/, '') || null : null;
  } catch {
    return null;
  }
})();
const adminListeners = new Set<() => void>();
export function getAdminBase(): string | null {
  return adminBase;
}
export function setAdminBase(v: string | null) {
  const next = v ? v.replace(/\/+$/, '') || null : null;
  if (next === adminBase) return;
  adminBase = next;
  adminListeners.forEach((fn) => fn());
}
export function useAdminBase(): string | null {
  const [v, setV] = useState(adminBase);
  useEffect(() => {
    const fn = () => setV(adminBase);
    adminListeners.add(fn);
    fn();
    return () => {
      adminListeners.delete(fn);
    };
  }, []);
  return v;
}

export function parseRoute(pathname: string): Route {
  const p = pathname.replace(/\/+$/, '') || '/';
  if (adminBase && (p === adminBase || p.startsWith(`${adminBase}/`))) {
    const parts = p.slice(adminBase.length).split('/').filter(Boolean).map(decodeURIComponent);
    const page = (parts[0] ?? 'dashboard').replace(/\.html$/, '') || 'dashboard';
    return { name: 'admin', page: page === 'index' ? 'dashboard' : page, rest: parts.slice(1) };
  }
  if (p === '/') return { name: 'home' };
  // The archive. /blog is the old site's address.
  if (p === '/blog' || p === '/articles') return { name: 'articles' };
  if (p === '/search') return { name: 'search' };
  if (p === '/setup') return { name: 'setup' };
  if (p === '/about') return { name: 'about' };
  if (p === '/contact') return { name: 'contact' };
  if (p === '/signup') return { name: 'signup' };
  if (p === '/forgot-password') return { name: 'forgot' };
  if (p === '/reset-password') return { name: 'reset' };
  if (/^\/reset-password\/[^/]+$/.test(p)) return { name: 'reset' };
  if (p === '/verify-email') return { name: 'verify' };
  if (p === '/login') return { name: 'login' };
  if (p === '/account') return { name: 'account' };
  if (p === '/contributor') return { name: 'contributor', view: 'dashboard' };
  if (p === '/contributor/new') return { name: 'contributor', view: 'new' };
  const edit = p.match(/^\/contributor\/edit\/([^/]+)$/);
  if (edit) return { name: 'contributor', view: 'edit', id: decodeURIComponent(edit[1]!) };
  if (p === '/notifications') return { name: 'notifications' };
  if (p === '/reactivate') return { name: 'reactivate' };
  const docs: Record<string, string> = {
    '/terms': 'terms',
    '/privacy': 'privacy',
    '/security': 'security',
    '/guidelines': 'guidelines',
    '/dmca': 'dmca',
    '/cookies': 'cookies',
  };
  if (docs[p]) return { name: 'document', doc: docs[p] };
  const thread = p.match(/^\/contact\/thread\/([^/]+)$/);
  if (thread) return { name: 'thread', token: decodeURIComponent(thread[1]!) };
  let m = p.match(/^\/(?:blogs|p)\/([^/]+)$/);
  if (m) return { name: 'post', slug: decodeURIComponent(m[1]!) };
  m = p.match(/^\/(?:user|u)\/([^/]+)$/);
  if (m) return { name: 'profile', username: decodeURIComponent(m[1]!) };
  return { name: 'notfound' };
}

/** After sign-in on /login?redirect=, return to that same-site path. */
export function followLoginRedirect(navigate: (to: string) => void) {
  const redirect = safeRedirect(new URLSearchParams(window.location.search).get('redirect'), '');
  if (!redirect) return;
  if (isClientRoute(redirect)) navigate(redirect);
  else window.location.assign(redirect);
}

/** True when this app renders the path. The staff admin panel stays a full page load. */
export function isClientRoute(to: string): boolean {
  if (/^[a-z][a-z0-9+.-]*:/i.test(to)) return false;
  const path = new URL(to, 'http://local').pathname;
  return parseRoute(path).name !== 'notfound';
}

export const paths = {
  home: () => '/',
  post: (slug: string) => `/blogs/${encodeURIComponent(slug)}`,
  profile: (username: string) => `/user/${encodeURIComponent(username)}`,
  /** The archive, optionally pre-filtered, in the old /blog page's query parameters. */
  articles: (q?: { category?: string; tag?: string; search?: string }) => {
    const s = new URLSearchParams();
    if (q?.category) s.set('categories', q.category);
    if (q?.search) s.set('search', q.search);
    if (q?.tag) s.set('tag', q.tag);
    const qs = s.toString();
    return `/blog${qs ? `?${qs}` : ''}`;
  },
  about: () => '/about',
  contact: () => '/contact',
  signup: () => '/signup',
  forgot: () => '/forgot-password',
  reset: () => '/reset-password',
  verify: () => '/verify-email',
  login: (redirect?: string) => (redirect ? `/login?redirect=${encodeURIComponent(redirect)}` : '/login'),
  search: (q?: string, tab?: 'all' | 'posts' | 'users') => {
    const s = new URLSearchParams();
    if (q) s.set('q', q);
    if (tab && tab !== 'all') s.set('tab', tab);
    const qs = s.toString();
    return `/search${qs ? `?${qs}` : ''}`;
  },
  account: (section?: string) => `/account${section ? `#${section}` : ''}`,
  notifications: () => '/notifications',
  contributor: () => '/contributor',
  contributorNew: () => '/contributor/new',
  contributorEdit: (id: string | number) => `/contributor/edit/${encodeURIComponent(String(id))}`,
  thread: (token: string) => `/contact/thread/${encodeURIComponent(token)}`,
  document: (doc: string) => `/${doc}`,
  /** A staff panel page, or null when this session doesn't know where the panel is. */
  admin: (page = 'dashboard', ...rest: (string | number)[]) => {
    if (!adminBase) return null;
    const tail = [page === 'dashboard' && rest.length === 0 ? '' : page, ...rest.map(String)]
      .filter(Boolean)
      .map(encodeURIComponent)
      .join('/');
    return tail ? `${adminBase}/${tail}` : adminBase;
  },
  /** A section of the landing page, reachable from any page. */
  section: (id: string) => `/#${id}`,
};

/**
 * After a navigation commits, bring a #section into view (or the top).
 * Same page: a smooth scroll. Arriving from another page: a jump, then one
 * correction once the new page's scroll triggers have measured themselves
 * (a re-measure would interrupt a smooth scroll halfway).
 */
function settleScroll(hash: string, smooth: boolean) {
  const id = decodeURIComponent(hash.replace(/^#/, ''));
  if (!id) {
    window.scrollTo(0, 0);
    return;
  }
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const go = (behavior: ScrollBehavior) => document.getElementById(id)?.scrollIntoView({ behavior, block: 'start' });
  // The new page commits asynchronously (inside a view transition when there
  // is one), so look for the element for up to a second instead of guessing.
  let tries = 0;
  const attempt = () => {
    if (!document.getElementById(id)) {
      if (tries++ < 20) window.setTimeout(attempt, 50);
      return;
    }
    if (smooth && !reduce) {
      go('smooth');
    } else {
      go('auto');
      // Again once triggers have measured, and once more after web fonts reflow the text.
      window.setTimeout(() => go('auto'), 450);
      document.fonts?.ready.then(() => window.setTimeout(() => go('auto'), 120));
    }
  };
  window.setTimeout(attempt, 60);
}

interface RouterValue {
  route: Route;
  path: string;
  /** The query string, with its leading "?" (or ""). */
  search: string;
  navigate: (to: string, opts?: { replace?: boolean }) => void;
  /** Swap the query string in place (filters): no history entry, no transition. */
  replaceSearch: (search: string) => void;
}

const RouterContext = createContext<RouterValue | null>(null);
const scrollMemory = new Map<string, number>();

function prefersReducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Run a DOM-changing update inside a view transition when supported. */
export function withViewTransition(update: () => void) {
  if (!document.startViewTransition || prefersReducedMotion()) {
    update();
    return;
  }
  document.startViewTransition(() => flushSync(update));
}

export function RouterProvider({ children }: { children: ReactNode }) {
  const [loc, setLoc] = useState(() => ({ path: window.location.pathname, search: window.location.search }));
  const { path, search } = loc;

  const navigate = useCallback((to: string, opts?: { replace?: boolean }) => {
    const url = new URL(to, window.location.origin);
    const next = url.pathname + url.search + url.hash;
    if (url.pathname === window.location.pathname) {
      if (url.search !== window.location.search) {
        // Same page, new query (a filter link): the page stays mounted and re-reads it.
        history.pushState(null, '', next);
        setLoc({ path: url.pathname, search: url.search });
      } else if (url.hash) {
        // Same page: a #section just scrolls; no page change, no transition.
        history.replaceState(null, '', next);
        settleScroll(url.hash, true);
      }
      return;
    }
    scrollMemory.set(window.location.pathname, window.scrollY);
    withViewTransition(() => {
      if (opts?.replace) history.replaceState(null, '', next);
      else history.pushState(null, '', next);
      setLoc({ path: url.pathname, search: url.search });
      if (!url.hash) window.scrollTo(0, 0);
    });
    if (url.hash) settleScroll(url.hash, false);
  }, []);

  const replaceSearch = useCallback((nextSearch: string) => {
    const s = nextSearch && !nextSearch.startsWith('?') ? `?${nextSearch}` : nextSearch;
    if (s === window.location.search) return;
    history.replaceState(null, '', window.location.pathname + s + window.location.hash);
    setLoc({ path: window.location.pathname, search: s });
  }, []);

  // Where the page is now, for the popstate handler (which outlives renders).
  const pathRef = useRef(path);
  useEffect(() => {
    pathRef.current = path;
  }, [path]);

  useEffect(() => {
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    const onPop = () => {
      const next = { path: window.location.pathname, search: window.location.search };
      if (next.path === pathRef.current) {
        // Back or forward between two queries of the same page.
        setLoc(next);
        return;
      }
      // Remember where we were, so forward comes back to the same place.
      scrollMemory.set(pathRef.current, window.scrollY);
      withViewTransition(() => {
        setLoc(next);
        window.scrollTo(0, scrollMemory.get(next.path) ?? 0);
      });
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Re-parse when the panel's address becomes known (it adds the admin routes).
  const base = useAdminBase();
  const route = useMemo(() => parseRoute(path), [path, base]); // eslint-disable-line react-hooks/exhaustive-deps
  const value = useMemo(
    () => ({ route, path, search, navigate, replaceSearch }),
    [route, path, search, navigate, replaceSearch],
  );
  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

export function useRouter() {
  const v = useContext(RouterContext);
  if (!v) throw new Error('useRouter outside RouterProvider');
  return v;
}

type LinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & { to: string };

export function Link({ to, onClick, children, ...rest }: LinkProps) {
  const { navigate } = useRouter();
  const handle = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented) return;
    // Let the browser handle new-tab / download / modified clicks.
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    // Login, account, admin, and the legal pages are still the original HTML.
    if (!isClientRoute(to)) return;
    e.preventDefault();
    navigate(to);
  };
  return (
    <a href={to} onClick={handle} {...rest}>
      {children}
    </a>
  );
}
