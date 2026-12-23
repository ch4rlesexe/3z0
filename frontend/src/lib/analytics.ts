/**
 * First-party analytics, with the same endpoints and payloads as the old
 * public/js/analytics.js and the session tracking in auth.js. Nothing here
 * runs until the visitor chooses "Accept all" in the cookie banner, and it
 * stops (pending events dropped) as soon as they switch back to essential.
 *
 *   POST /api/analytics/track          page views (and view duration on exit)
 *   POST /api/analytics/event          {session_id, user_id, events:[{event_type, event_data}]}
 *   POST /api/analytics/search         {user_id, session_id, query, results_count, clicked_result, ip_address}
 *   POST /api/analytics/session/start  {user_id, session_id}   signed-in only
 *   POST /api/analytics/session/end    {session_id}            beacon
 *   GET  /api/analytics/geographic-info → {country, region, city, ip}, cached per tab
 *
 * track, event, search and session/end are CSRF-exempt on the server;
 * session/start passes with the X-Requested-With header, as before.
 */

type Geo = { country: string | null; region: string | null; city: string | null; ip: string | null };
const NO_GEO: Geo = { country: null, region: null, city: null, ip: null };
const GEO_KEY = 'analytics_geo_v1';
const FLUSH_AT = 12;
const FLUSH_MS = 8000;
const BATCH_MAX = 25;

const newId = () => `session_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;

function deviceInfo() {
  const ua = navigator.userAgent;
  const deviceType = /iPad|Tablet/i.test(ua) ? 'tablet' : /Mobile|Android|iPhone/i.test(ua) ? 'mobile' : 'desktop';
  // Order matters: Edge and Opera also say "Chrome", and Chrome also says "Safari".
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\/|CriOS/.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : 'Unknown';
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /iPhone|iPad|iPod/.test(ua)
      ? 'iOS'
      : /Android/.test(ua)
        ? 'Android'
        : /Mac OS X|Macintosh/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'Unknown';
  return { deviceType, browser, os };
}

let geoPromise: Promise<Geo> | null = null;
function geographicInfo(): Promise<Geo> {
  if (geoPromise) return geoPromise;
  geoPromise = (async () => {
    try {
      const cached = sessionStorage.getItem(GEO_KEY);
      if (cached) return { ...NO_GEO, ...(JSON.parse(cached) as Partial<Geo>) };
    } catch {
      /* no cache */
    }
    try {
      const res = await fetch('/api/analytics/geographic-info', {
        credentials: 'same-origin',
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return NO_GEO;
      const d = (await res.json()) as Partial<Geo>;
      const geo: Geo = { country: d.country || null, region: d.region || null, city: d.city || null, ip: d.ip || null };
      try {
        sessionStorage.setItem(GEO_KEY, JSON.stringify(geo));
      } catch {
        /* fine */
      }
      return geo;
    } catch {
      return NO_GEO;
    }
  })();
  return geoPromise;
}

function postJson(url: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    keepalive: true,
  }).catch(() => undefined);
}

function beacon(url: string, body: unknown) {
  const payload = JSON.stringify(body);
  try {
    if (navigator.sendBeacon && navigator.sendBeacon(url, new Blob([payload], { type: 'application/json' }))) return;
  } catch {
    /* fall through */
  }
  void postJson(url, body);
}

/* ─── State ────────────────────────────────────────────────────────── */

let active = false;
let userId: string | null = null;
const sessionId = newId();
let pending: { event_type: string; event_data: unknown }[] = [];
let flushTimer: number | null = null;
let pageStart = Date.now();
let scrollSent = new Set<number>();
let maxScroll = 0;
let lastUrl: string | null = null;
let userSession: { id: string; userId: string } | null = null;
let teardown: (() => void) | null = null;

export function isAnalyticsActive() {
  return active;
}

export function setAnalyticsUser(id: string | null) {
  userId = id;
}

/* ─── Events ───────────────────────────────────────────────────────── */

function flush(useBeacon: boolean) {
  if (flushTimer != null) {
    window.clearTimeout(flushTimer);
    flushTimer = null;
  }
  while (pending.length) {
    const events = pending.splice(0, BATCH_MAX);
    const body = { session_id: sessionId, user_id: userId, events };
    if (useBeacon) beacon('/api/analytics/event', body);
    else void postJson('/api/analytics/event', body);
  }
}

export function trackEvent(type: string, data: Record<string, unknown> | null = null) {
  if (!active) return;
  if (type === 'scroll_depth') {
    const depth = Number(data?.depth);
    if (!Number.isFinite(depth) || scrollSent.has(depth)) return;
    scrollSent.add(depth);
  }
  pending.push({ event_type: type, event_data: data });
  if (pending.length >= FLUSH_AT) flush(false);
  else if (flushTimer == null) flushTimer = window.setTimeout(() => flush(false), FLUSH_MS);
}

/** A page view: call on load and after every in-app navigation. */
export function trackPageView() {
  if (!active) return;
  const url = window.location.href;
  const referrer = lastUrl ?? (document.referrer || null);
  lastUrl = url;
  pageStart = Date.now();
  scrollSent = new Set();
  maxScroll = 0;
  const device = deviceInfo();
  void geographicInfo().then((geo) => {
    if (!active) return;
    void postJson('/api/analytics/track', {
      page_url: url,
      session_id: sessionId,
      user_id: userId,
      ip_address: geo.ip,
      user_agent: navigator.userAgent || null,
      referrer,
      country: geo.country,
      region: geo.region,
      city: geo.city,
      device_type: device.deviceType,
      browser: device.browser,
      os: device.os,
      view_duration: 0,
    });
  });
}

export function trackSearch(query: string, resultsCount = 0, clickedResult = false) {
  if (!active || !query.trim()) return;
  void postJson('/api/analytics/search', {
    user_id: userId,
    session_id: sessionId,
    query: query.trim(),
    results_count: resultsCount || 0,
    clicked_result: clickedResult,
    ip_address: null,
  });
}

/* ─── Signed-in session time ──────────────────────────────────────── */

export function startUserSession(uid: string) {
  if (!active || !uid) return;
  if (userSession?.userId === uid) return;
  if (userSession) endUserSession();
  userSession = { id: newId(), userId: uid };
  void postJson(
    '/api/analytics/session/start',
    { user_id: uid, session_id: userSession.id },
    { 'X-Requested-With': 'XMLHttpRequest' },
  );
}

/** Close the signed-in session record. Call before signing out (it needs the cookie). */
export function endUserSession() {
  if (!userSession) return;
  const id = userSession.id;
  userSession = null;
  beacon('/api/analytics/session/end', { session_id: id });
}

/* ─── Lifecycle ────────────────────────────────────────────────────── */

function onClick(e: MouseEvent) {
  const el = e.target instanceof Element ? e.target.closest('a, button, [data-track]') : null;
  if (!el) return;
  trackEvent('click', {
    element: el.tagName.toLowerCase(),
    text: (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 50),
    href: el instanceof HTMLAnchorElement ? el.href : undefined,
    className: (el.getAttribute('class') ?? '').slice(0, 120),
    id: el.id || undefined,
  });
}

function onSubmit(e: SubmitEvent) {
  const form = e.target instanceof HTMLFormElement ? e.target : null;
  if (!form) return;
  trackEvent('form_submit', {
    form: form.id || form.getAttribute('aria-label') || (form.getAttribute('class') ?? '').slice(0, 120),
    action: form.getAttribute('action') || window.location.pathname,
  });
}

function onScroll() {
  const room = document.documentElement.scrollHeight - window.innerHeight;
  if (room <= 0) return;
  const pct = Math.min(100, Math.round((window.scrollY / room) * 100));
  if (pct <= maxScroll) return;
  maxScroll = pct;
  for (const mark of [25, 50, 75, 100]) if (pct >= mark) trackEvent('scroll_depth', { depth: mark });
}

function onVisibility() {
  if (document.visibilityState === 'hidden') {
    trackEvent('page_hidden', { duration: Date.now() - pageStart });
    flush(true);
  } else {
    pageStart = Date.now();
    trackEvent('page_visible');
  }
}

function onPageHide() {
  if (!active) return;
  const duration = Date.now() - pageStart;
  trackEvent('page_exit', { duration });
  flush(true);
  beacon('/api/analytics/track', {
    page_url: window.location.href,
    session_id: sessionId,
    user_id: userId,
    view_duration: Math.round(duration / 1000),
  });
  endUserSession();
}

/** Back from the back/forward cache: the page "loads" again. */
function onPageShow(e: PageTransitionEvent) {
  if (!active || !e.persisted) return;
  if (userId) startUserSession(userId);
  trackPageView();
}

/** Start collecting (consent is "all"). Safe to call more than once. */
export function startAnalytics() {
  if (active) return;
  active = true;
  document.addEventListener('click', onClick, true);
  document.addEventListener('submit', onSubmit, true);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('pageshow', onPageShow);
  teardown = () => {
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('submit', onSubmit, true);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('pageshow', onPageShow);
  };
}

/** Consent withdrawn: stop at once and drop anything not yet sent. */
export function stopAnalytics() {
  if (!active) return;
  active = false;
  teardown?.();
  teardown = null;
  pending = [];
  if (flushTimer != null) window.clearTimeout(flushTimer);
  flushTimer = null;
  userSession = null;
  lastUrl = null;
  geoPromise = null;
  try {
    sessionStorage.removeItem(GEO_KEY);
  } catch {
    /* fine */
  }
}
