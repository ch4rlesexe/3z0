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
  useState,
  type AnchorHTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';

export type Route =
  | { name: 'home' }
  | { name: 'post'; slug: string }
  | { name: 'profile'; username: string }
  | { name: 'notfound' };

export function parseRoute(pathname: string): Route {
  const p = pathname.replace(/\/+$/, '') || '/';
  if (p === '/') return { name: 'home' };
  let m = p.match(/^\/p\/([^/]+)$/);
  if (m) return { name: 'post', slug: decodeURIComponent(m[1]!) };
  m = p.match(/^\/u\/([^/]+)$/);
  if (m) return { name: 'profile', username: decodeURIComponent(m[1]!) };
  return { name: 'notfound' };
}

export const paths = {
  home: () => '/',
  post: (slug: string) => `/p/${encodeURIComponent(slug)}`,
  profile: (username: string) => `/u/${encodeURIComponent(username)}`,
};

interface RouterValue {
  route: Route;
  path: string;
  navigate: (to: string, opts?: { replace?: boolean }) => void;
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
  const [path, setPath] = useState(() => window.location.pathname);

  const navigate = useCallback((to: string, opts?: { replace?: boolean }) => {
    const url = new URL(to, window.location.origin);
    if (url.pathname === window.location.pathname && !url.hash) return;
    scrollMemory.set(window.location.pathname, window.scrollY);
    withViewTransition(() => {
      if (opts?.replace) history.replaceState(null, '', url.pathname + url.hash);
      else history.pushState(null, '', url.pathname + url.hash);
      setPath(url.pathname);
      window.scrollTo(0, 0);
    });
  }, []);

  useEffect(() => {
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    const onPop = () => {
      const next = window.location.pathname;
      withViewTransition(() => {
        setPath(next);
        window.scrollTo(0, scrollMemory.get(next) ?? 0);
      });
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const value = useMemo(() => ({ route: parseRoute(path), path, navigate }), [path, navigate]);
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
    e.preventDefault();
    navigate(to);
  };
  return (
    <a href={to} onClick={handle} {...rest}>
      {children}
    </a>
  );
}
