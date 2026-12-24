/**
 * The policy pages (/terms, /privacy, /security, /guidelines, /dmca,
 * /cookies). The text is the original pages' <main>, served by
 * /api/public-documents/:name and sanitized here. Headings become a table of
 * contents; site links stay in the app; on /cookies the "Manage cookie
 * preferences" button reopens the consent dialog (?show=cookie-prefs).
 */
import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import DOMPurify from 'dompurify';
import { ChevronDown } from 'lucide-react';
import clsx from 'clsx';
import { SITE_NAME } from '../lib/site';
import { ApiError, publicDocument } from '../lib/api';
import { decodeEntities } from '../lib/format';
import { isClientRoute, Link, paths, useRouter } from '../lib/router';
import { Button, ErrorState, Eyebrow } from '../ui/kit';
import '../components/site/document.css';

const DOC_TITLES: Record<string, string> = {
  terms: 'Terms of Service',
  privacy: 'Privacy Policy',
  security: 'Vulnerability Disclosure Policy',
  guidelines: 'Community Guidelines',
  dmca: 'DMCA & Copyright',
  cookies: 'Cookie Policy',
};

const RELATED: { doc: string; label: string }[] = [
  { doc: 'terms', label: 'Terms of Service' },
  { doc: 'privacy', label: 'Privacy Policy' },
  { doc: 'guidelines', label: 'Community Guidelines' },
  { doc: 'cookies', label: 'Cookie Policy' },
  { doc: 'dmca', label: 'DMCA & Copyright' },
  { doc: 'security', label: 'Report a vulnerability' },
];

const COOKIE_PREFS = '/cookies?show=cookie-prefs';

interface Heading {
  id: string;
  text: string;
}

interface Parsed {
  html: string;
  toc: Heading[];
  updated: string;
  hasCookieButton: boolean;
}

const PURIFY = {
  USE_PROFILES: { html: true },
  FORBID_TAGS: ['style', 'form', 'input', 'textarea', 'select', 'iframe'],
  FORBID_ATTR: ['style'],
};

function slug(text: string, used: Set<string>): string {
  const base =
    'doc-' +
    (text
      .toLowerCase()
      .replace(/[’']/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'section');
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  used.add(id);
  return id;
}

/** Sanitize, pull out the "Last updated" line, give headings ids, list the h2s. */
function parse(raw: string): Parsed {
  const clean = DOMPurify.sanitize(raw, PURIFY) as string;
  const tpl = document.createElement('template');
  tpl.innerHTML = clean;
  const root = tpl.content;

  let updated = '';
  const stamp = root.querySelector('.last-updated');
  if (stamp) {
    updated = (stamp.textContent ?? '').replace(/^\s*last updated:?\s*/i, '').trim();
    stamp.remove();
  }

  const used = new Set<string>();
  const toc: Heading[] = [];
  root.querySelectorAll('h2, h3').forEach((h) => {
    const text = (h.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (!text) return;
    h.id = slug(text, used);
    if (h.tagName === 'H2') toc.push({ id: h.id, text });
  });

  root.querySelectorAll('button').forEach((b) => b.setAttribute('type', 'button'));
  const hasCookieButton = !!root.querySelector('[data-action="show-cookie-prefs"]');

  const div = document.createElement('div');
  div.appendChild(root);
  // Sanitized again after the edits above, so what reaches the page is DOMPurify output.
  return { html: DOMPurify.sanitize(div.innerHTML, PURIFY) as string, toc, updated, hasCookieButton };
}

/** The h2 nearest the top of the screen, for the contents list. */
function useActiveHeading(ids: string[]): string {
  const [active, setActive] = useState('');
  useEffect(() => {
    if (!ids.length) return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      let current = ids[0]!;
      for (const id of ids) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top <= 140) current = id;
      }
      setActive(current);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [ids]);
  return active;
}

function Contents({ toc, active, onPick }: { toc: Heading[]; active: string; onPick: (id: string) => void }) {
  return (
    <ol className="space-y-0.5">
      {toc.map((h) => (
        <li key={h.id}>
          <a
            href={`#${h.id}`}
            onClick={(e) => {
              e.preventDefault();
              onPick(h.id);
            }}
            aria-current={active === h.id ? 'location' : undefined}
            className={clsx(
              'block border-l py-1.5 pl-3 text-[13.5px] leading-snug transition-colors duration-150',
              active === h.id ? 'border-brand-bright text-ink' : 'border-line text-ink-3 hover:border-line-strong hover:text-ink-2',
            )}
          >
            {h.text}
          </a>
        </li>
      ))}
    </ol>
  );
}

export function DocumentPage({ doc }: { doc: string }) {
  const { navigate, replaceSearch, search } = useRouter();
  const [state, setState] = useState<{ title: string; parsed: Parsed } | null>(null);
  const [error, setError] = useState<{ message: string; missing: boolean } | null>(null);
  const [tick, setTick] = useState(0);
  const [tocOpen, setTocOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    setError(null);
    publicDocument(doc)
      .then((r) => {
        if (!alive) return;
        const title = decodeEntities(String(r.title || '')).replace(/\s*[-–|·]\s*3Z0\s*$/i, '').trim() || DOC_TITLES[doc] || SITE_NAME;
        document.title = `${title} · ${SITE_NAME}`;
        setState({ title, parsed: parse(String(r.html || '')) });
      })
      .catch((e) => {
        if (!alive) return;
        const missing = e instanceof ApiError && e.status === 404;
        setError({
          missing,
          message: missing ? 'This page could not be found.' : 'This page could not be loaded. Check your connection and try again.',
        });
      });
    return () => {
      alive = false;
    };
  }, [doc, tick]);

  const title = state?.title ?? DOC_TITLES[doc] ?? SITE_NAME;
  // After the app's own title (it runs on route change), and again once the text is in.
  useEffect(() => {
    document.title = `${title} · ${SITE_NAME}`;
  }, [title, state, error]);

  // Arriving at /privacy#doc-… : go to that heading once the text is in.
  useEffect(() => {
    if (!state) return;
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (id) window.setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }), 60);
  }, [state]);

  const ids = useMemo(() => state?.parsed.toc.map((h) => h.id) ?? [], [state]);
  const active = useActiveHeading(ids);

  const goTo = (id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${id}`);
    setTocOpen(false);
    // Move focus with the reader, for keyboard and screen-reader users.
    el.setAttribute('tabindex', '-1');
    el.focus({ preventScroll: true });
  };

  /** Reopen the consent dialog: the site widget watches for ?show=cookie-prefs. */
  const openCookiePrefs = () => {
    if (new URLSearchParams(search).get('show') === 'cookie-prefs') {
      // Already in the URL (the dialog was dismissed): take it out, then put it back.
      replaceSearch('');
      window.setTimeout(() => navigate(COOKIE_PREFS), 50);
    } else {
      navigate(COOKIE_PREFS);
    }
  };

  // One listener for the server's HTML: in-app links and the cookie button.
  const onBodyClick = (e: MouseEvent<HTMLDivElement>) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;
    if (target.closest('[data-action="show-cookie-prefs"]')) {
      e.preventDefault();
      openCookiePrefs();
      return;
    }
    const a = target.closest('a');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const href = a.getAttribute('href') || '';
    if (href.startsWith('#')) {
      e.preventDefault();
      goTo(decodeURIComponent(href.slice(1)));
      return;
    }
    if (a.target && a.target !== '_self') return;
    if (href.startsWith('/') && !href.startsWith('//') && isClientRoute(href)) {
      e.preventDefault();
      navigate(href);
    }
  };

  const toc = state?.parsed.toc ?? [];
  const showToc = toc.length >= 2;

  return (
    <div className="mx-auto max-w-6xl px-5 pb-24 pt-10 sm:px-6 sm:pt-16">
      <header className="max-w-3xl">
        <Eyebrow>{doc === 'security' ? 'Security' : 'Policies'}</Eyebrow>
        <h1 className="display mt-4 text-[clamp(2.5rem,6vw,4.4rem)] leading-[1.02] text-ink">{title}</h1>
        {state?.parsed.updated && (
          <p className="mt-4 font-mono text-[11px] uppercase tracking-[0.14em] text-ink-3">Last updated {state.parsed.updated}</p>
        )}
      </header>

      {error ? (
        <ErrorState
          className="mt-12 rounded-2xl bg-surface/60 ring-1 ring-line"
          message={error.message}
          onRetry={error.missing ? undefined : () => setTick((n) => n + 1)}
        />
      ) : !state ? (
        <div className="mt-12 max-w-3xl animate-pulse space-y-4" aria-busy="true" aria-label="Loading">
          {[100, 92, 96, 70, 0, 40, 98, 90, 64].map((w, i) =>
            w ? <div key={i} className="h-4 rounded bg-surface-2" style={{ width: `${w}%` }} /> : <div key={i} className="h-6" />,
          )}
        </div>
      ) : (
        <div className={clsx('mt-10 lg:mt-14', showToc && 'lg:grid lg:grid-cols-[13.5rem_minmax(0,1fr)] lg:gap-16')}>
          {showToc && (
            <>
              {/* Phones and tablets: a collapsible list above the text. */}
              <nav aria-label="On this page" className="mb-10 rounded-2xl bg-surface/60 ring-1 ring-line lg:hidden">
                <button
                  type="button"
                  aria-expanded={tocOpen}
                  aria-controls="doc-toc-mobile"
                  onClick={() => setTocOpen((v) => !v)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left"
                >
                  <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-ink-2">On this page</span>
                  <ChevronDown
                    className={clsx('size-4 text-ink-3 transition-transform duration-200', tocOpen && 'rotate-180')}
                    aria-hidden="true"
                  />
                </button>
                <div id="doc-toc-mobile" hidden={!tocOpen} className="px-4 pb-4">
                  <Contents toc={toc} active={active} onPick={goTo} />
                </div>
              </nav>
              {/* Wide screens: a sticky contents column. */}
              <nav aria-label="Contents" className="hidden lg:block">
                <div className="sticky top-28">
                  <p className="mb-3 font-mono text-[11px] uppercase tracking-[0.16em] text-ink-3">On this page</p>
                  <Contents toc={toc} active={active} onPick={goTo} />
                </div>
              </nav>
            </>
          )}

          <div className="min-w-0 max-w-3xl">
            <div
              onClick={onBodyClick}
              className="prose legal-doc"
              // Sanitized with DOMPurify in parse().
              dangerouslySetInnerHTML={{ __html: state.parsed.html }}
            />

            {doc === 'cookies' && !state.parsed.hasCookieButton && (
              <Button variant="primary" size="lg" className="mt-8" onClick={openCookiePrefs}>
                Manage cookie preferences
              </Button>
            )}

            <aside aria-label="Other policies" className="mt-16 border-t border-line pt-8">
              <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-ink-3">Other policies</p>
              <ul className="mt-4 flex flex-wrap gap-2">
                {RELATED.filter((r) => r.doc !== doc).map((r) => (
                  <li key={r.doc}>
                    <Link
                      to={paths.document(r.doc)}
                      className="pressable inline-flex h-9 items-center rounded-full px-3.5 text-[13px] text-ink-2 ring-1 ring-line transition-colors duration-150 hover:text-ink hover:ring-line-strong"
                    >
                      {r.label}
                    </Link>
                  </li>
                ))}
              </ul>
              <p className="mt-6 text-[14px] text-ink-3">
                Questions about this page?{' '}
                <Link
                  to={`${paths.contact()}?category=${doc === 'security' ? 'security' : 'legal'}`}
                  className="text-ink-2 underline decoration-brand-bright/50 underline-offset-4 hover:text-ink hover:decoration-brand-bright"
                >
                  Contact us
                </Link>
                .
              </p>
            </aside>
          </div>
        </div>
      )}
    </div>
  );
}
