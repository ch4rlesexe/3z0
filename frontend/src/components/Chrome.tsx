/**
 * Global chrome: floating navigation (with the notification bell and account
 * menu from ./chrome), ⌘K command menu, compose drawer, footer.
 */
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Menu, X, PenLine, Search, Moon, Sun } from 'lucide-react';
import clsx from 'clsx';
import { Link, paths, useRouter, type Route } from '../lib/router';
import { useStore, type Theme } from '../lib/store';
import { goWrite, useCanWrite, writingLabel } from '../lib/writing';
import { PUBLIC_GITHUB_URL, SITE_NAME } from '../lib/site';
import type { Post } from '../lib/types';
import { getPublicSettings, type PublicSettings } from '../lib/api-site';
import { AnimatePresence, motion } from 'motion/react';
import { LogoMark } from './Art';
import { AccountMenu } from './chrome/AccountMenu';
import { NotificationBell } from './chrome/NotificationBell';
import { Kbd, SwapLabel } from './controls';

const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.userAgent);
export const MOD = isMac ? '⌘' : 'Ctrl';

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

/* ─── Nav ──────────────────────────────────────────────────────────────
   A minimal floating bar: transparent over the opening scene, then a quiet
   dark glass panel once you scroll. Five destinations and search. In live
   mode the notification bell appears when signed in, and the account menu
   (or Sign in / Sign up for guests) once the session check has finished.
─────────────────────────────────────────────────────────────────────── */
const NAV_LINKS = [
  { label: 'Home', to: paths.home(), on: (r: Route) => r.name === 'home' },
  { label: 'Blog', to: paths.articles(), on: (r: Route) => r.name === 'articles' || r.name === 'post' },
  { label: 'About', to: paths.about(), on: (r: Route) => r.name === 'about' },
  { label: 'Contact', to: paths.contact(), on: (r: Route) => r.name === 'contact' },
];

export function Nav() {
  const setCommandOpen = useStore((s) => s.setCommandOpen);
  const theme = useStore((s) => s.theme);
  const toggleTheme = useThemeToggle();
  const live = useStore((s) => s.source === 'live');
  const me = useStore((s) => s.me);
  const sessionChecked = useStore((s) => s.sessionChecked);
  const { route } = useRouter();
  const [scrolled, setScrolled] = useState(false);
  const [menu, setMenu] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  useEffect(() => setMenu(false), [route]);
  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menu]);

  return (
    <>
    {/* Frosted bar. It must NOT sit inside the element that carries the
        view-transition-name: that makes the header a "backdrop root", so the
        blur could only see the header itself and the bar looked merely
        see-through, with page text showing through sharp. */}
    <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 z-40">
      <div className="mx-auto max-w-6xl px-3 pt-3 sm:px-4">
        <div
          style={{ viewTransitionName: 'site-nav-glass' }}
          className={clsx(
            'h-14 rounded-xl ring-1 transition-[background-color,box-shadow] duration-300',
            scrolled || menu ? 'bg-bg/70 shadow-[0_10px_40px_-16px_rgb(0_0_0/0.8)] ring-line backdrop-blur-xl' : 'ring-transparent',
          )}
        />
      </div>
    </div>
    <header className="fixed inset-x-0 top-0 z-40" style={{ viewTransitionName: 'site-nav' }}>
      <div className="mx-auto max-w-6xl px-3 pt-3 sm:px-4">
        <nav
          aria-label="Main"
          className="grid h-14 grid-cols-[1fr_auto] items-center gap-1 rounded-xl px-1.5 sm:px-2.5 md:grid-cols-[1fr_auto_1fr]"
        >
          <Link to={paths.home()} className="pressable flex md:mr-3 items-center gap-2.5 justify-self-start rounded-lg px-1.5 py-1" aria-label={`${SITE_NAME} home`}>
            <LogoMark draw className="size-7 text-brand-bright" />
            <span className="text-[15px] font-semibold tracking-tight text-ink">{SITE_NAME}</span>
          </Link>
          <ul className="hidden items-center gap-0.5 justify-self-center md:flex">
            {NAV_LINKS.map((l) => {
              const on = l.on(route);
              return (
                <li key={l.label}>
                  <Link
                    to={l.to}
                    aria-current={on ? 'page' : undefined}
                    className={clsx(
                      'relative block rounded-lg px-3.5 py-2 text-[14px] transition-colors duration-150',
                      on ? 'text-ink' : 'text-ink-2 hover:text-ink',
                    )}
                  >
                    {l.label}
                    <span
                      aria-hidden="true"
                      className={clsx(
                        'absolute bottom-1 left-1/2 size-1 -translate-x-1/2 rounded-full bg-signal transition-[opacity,transform] duration-200',
                        on ? 'scale-100 opacity-100' : 'scale-0 opacity-0',
                      )}
                    />
                  </Link>
                </li>
              );
            })}
          </ul>
          <div className="flex items-center gap-0.5 justify-self-end sm:gap-1">
            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              aria-label="Search"
              className="pressable flex h-9 items-center gap-2 rounded-lg px-2.5 text-[14px] text-ink-2 ring-1 ring-line transition-colors duration-150 hover:text-ink hover:ring-line-strong"
            >
              <Search className="size-4" />
              <span className="hidden sm:inline">Search</span>
              <span className="hidden lg:inline-flex">
                <Kbd>{MOD} K</Kbd>
              </span>
            </button>
            <button
              type="button"
              onClick={(e) => toggleTheme(e)}
              aria-label="Toggle theme"
              className="pressable grid size-9 place-items-center rounded-lg text-ink-2 ring-1 ring-transparent transition-colors duration-150 hover:text-ink hover:ring-line"
            >
              {theme === 'dark' ? <Sun className="size-[18px]" /> : <Moon className="size-[18px]" />}
            </button>
            {live && me && <NotificationBell />}
            {live && sessionChecked && <AccountMenu />}
            <button
              type="button"
              onClick={() => setMenu((m) => !m)}
              aria-expanded={menu}
              aria-controls="mobile-menu"
              aria-label={menu ? 'Close menu' : 'Open menu'}
              className="pressable grid size-9 place-items-center rounded-lg text-ink-2 hover:text-ink md:hidden"
            >
              <SwapLabel id={menu ? 'x' : 'm'}>{menu ? <X className="size-[18px]" /> : <Menu className="size-[18px]" />}</SwapLabel>
            </button>
          </div>
        </nav>
        <AnimatePresence>
          {/* Solid, not frosted: a blur in here only sees the header (see above). */}
          {menu && (
            <motion.ul
              id="mobile-menu"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6, transition: { duration: 0.12 } }}
              transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
              className="mt-2 grid gap-1 rounded-xl bg-bg p-2 shadow-[0_10px_40px_-16px_rgb(0_0_0/0.8)] ring-1 ring-line md:hidden"
            >
              {NAV_LINKS.map((l) => (
                <li key={l.label}>
                  <Link
                    to={l.to}
                    onClick={() => setMenu(false)}
                    aria-current={l.on(route) ? 'page' : undefined}
                    className="flex items-center justify-between rounded-lg px-3 py-3 text-[16px] text-ink hover:bg-surface-2"
                  >
                    {l.label}
                    <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-ink-3">{l.to}</span>
                  </Link>
                </li>
              ))}
            </motion.ul>
          )}
        </AnimatePresence>
      </div>
    </header>
    </>
  );
}

/* ─── ⌘K command menu ──────────────────────────────────────────────── */

const loadCommandMenu = () => import('./CommandMenu');
const CommandDialog = lazy(() => loadCommandMenu().then((m) => ({ default: m.CommandDialog })));

/** The shortcuts, and the menu itself once it has been asked for. */
export function CommandMenu({ posts }: { posts: Post[] }) {
  const open = useStore((s) => s.commandOpen);
  const setOpen = useStore((s) => s.setCommandOpen);
  const [wanted, setWanted] = useState(false);
  if (open && !wanted) setWanted(true);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      const typing = target?.closest('input,textarea,select,[contenteditable="true"]');
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(!useStore.getState().commandOpen);
      } else if (e.key === '/' && !typing && !useStore.getState().commandOpen) {
        e.preventDefault();
        // A page with its own search box (the archive) takes "/" for it, as the old blog page's search did.
        const local = document.querySelector<HTMLInputElement>('[data-page-search]');
        if (local) {
          local.focus();
          local.select();
        } else {
          setOpen(true);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setOpen]);

  return wanted ? (
    <Suspense fallback={null}>
      <CommandDialog posts={posts} />
    </Suspense>
  ) : null;
}

/* ─── Footer ───────────────────────────────────────────────────────────
   The closing line invites a contribution, then the small print. The mark
   draws itself once, the first time the footer comes into view.
─────────────────────────────────────────────────────────────────────── */
export function Footer() {
  const source = useStore((s) => s.source);
  const setCommandOpen = useStore((s) => s.setCommandOpen);
  const canWrite = useCanWrite();
  const { navigate } = useRouter();
  const markRef = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  const [settings, setSettings] = useState<PublicSettings | null>(null);

  useEffect(() => {
    if (source !== 'live') return;
    let alive = true;
    getPublicSettings()
      .then((s) => alive && setSettings(s))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [source]);

  useEffect(() => {
    const el = markRef.current;
    if (!el || !('IntersectionObserver' in window)) {
      setSeen(true);
      return;
    }
    const io = new IntersectionObserver(([e]) => {
      if (e?.isIntersecting) {
        setSeen(true);
        io.disconnect();
      }
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <footer className="relative mt-32 border-t border-line">
      <div className="mx-auto max-w-6xl px-5 sm:px-6">
        <div className="grid gap-8 py-16 sm:py-20 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-signal">End of index</p>
            <h2 className="display mt-4 max-w-[16ch] text-[clamp(2.5rem,5.2vw,4.2rem)] leading-[1.03] text-ink">
              {canWrite ? 'Found something? Write it up.' : `Want to write for ${SITE_NAME}?`}
            </h2>
            <p className="mt-4 max-w-[48ch] text-[16px] leading-relaxed text-ink-2">
              {canWrite
                ? 'Open the contributor panel to draft and publish. That is where posts are actually saved.'
                : 'New writers apply first. Tell us what you want to cover and we’ll review it from the contact form.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => goWrite(canWrite, navigate)}
            className="pressable inline-flex h-11 w-fit items-center gap-2 rounded-md bg-ink px-5 text-[15px] font-medium text-bg md:mb-1"
          >
            <PenLine className="size-4" /> {writingLabel(canWrite)}
          </button>
        </div>
        <div className="flex flex-col gap-4 border-t border-line py-6 text-[13px] text-ink-3 sm:flex-row sm:items-center">
          <div ref={markRef} className="flex items-center gap-2.5">
            {seen ? <LogoMark draw className="size-5 text-brand-bright" /> : <span className="size-5" aria-hidden="true" />}
            <span className="font-semibold tracking-tight text-ink">{settings?.siteName || SITE_NAME}</span>
            <span>© {new Date().getFullYear()}</span>
            <span className="hidden font-mono text-[10.5px] uppercase tracking-[0.16em] lg:inline">· {settings?.siteTagline || 'Think beyond the surface'}</span>
          </div>
          <nav aria-label="Footer" className="flex flex-wrap items-center gap-x-5 gap-y-2 sm:ml-auto">
            <Link to={paths.articles()} className="transition-colors duration-150 hover:text-ink">
              Blog
            </Link>
            <Link to={paths.about()} className="transition-colors duration-150 hover:text-ink">
              About
            </Link>
            <Link to={paths.contact()} className="transition-colors duration-150 hover:text-ink">
              Contact
            </Link>
            <Link to="/terms" className="transition-colors duration-150 hover:text-ink">
              Terms
            </Link>
            <Link to="/privacy" className="transition-colors duration-150 hover:text-ink">
              Privacy
            </Link>
            <Link to="/guidelines" className="transition-colors duration-150 hover:text-ink">
              Guidelines
            </Link>
            <Link to="/cookies" className="transition-colors duration-150 hover:text-ink">
              Cookies
            </Link>
            <Link to="/dmca" className="transition-colors duration-150 hover:text-ink">
              DMCA
            </Link>
            <Link to="/security" className="transition-colors duration-150 hover:text-ink">
              Security
            </Link>
            <a href="/feed" className="transition-colors duration-150 hover:text-ink">
              RSS
            </a>
            <a href="https://z0group.com" target="_blank" rel="noopener noreferrer" className="transition-colors duration-150 hover:text-ink">
              Z0 Group
            </a>
            <a href={PUBLIC_GITHUB_URL} target="_blank" rel="noopener noreferrer" className="transition-colors duration-150 hover:text-ink">
              GitHub
            </a>
            <a href="https://linkedin.com/company/z0group" target="_blank" rel="noopener noreferrer" className="transition-colors duration-150 hover:text-ink">
              LinkedIn
            </a>
            <button type="button" data-action="show-cookie-prefs" className="transition-colors duration-150 hover:text-ink">
              Cookie preferences
            </button>
            <button type="button" onClick={() => setCommandOpen(true)} className="inline-flex items-center gap-1.5 transition-colors duration-150 hover:text-ink">
              Search
              <span className="hidden sm:inline-flex">
                <Kbd>{MOD} K</Kbd>
              </span>
            </button>
            <span
              className="inline-flex items-center gap-2"
              title={source === 'live' ? undefined : 'The server isn’t reachable, so these are built-in demo posts.'}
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

