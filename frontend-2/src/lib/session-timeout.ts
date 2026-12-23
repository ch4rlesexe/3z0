/**
 * Client-side session limits, with the storage keys of the old auth.js:
 *
 *   authSessionStart        when this sign-in began (absolute cap: 7 days, 30 with remember me)
 *   authRememberMe          "1" for a remember-me session (no idle sign-out)
 *   warning-dismissed-count the warning count whose banner was dismissed
 *
 * plus `authLastActivity`, shared by every tab, so an hour idle in one tab
 * doesn't sign out someone who is busy in another.
 */
import { useEffect, useRef } from 'react';
import { create } from 'zustand';

export const SESSION_START_KEY = 'authSessionStart';
export const REMEMBER_ME_KEY = 'authRememberMe';
export const WARNING_DISMISSED_KEY = 'warning-dismissed-count';
const LAST_ACTIVITY_KEY = 'authLastActivity';

export const IDLE_TIMEOUT_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_SESSION_DAYS = 7;
export const REMEMBER_MAX_SESSION_DAYS = 30;

function lsGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function lsSet(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage blocked */
  }
}
function lsRemove(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* storage blocked */
  }
}

export function getSessionStart(): number {
  const n = Number.parseInt(lsGet(SESSION_START_KEY) ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** A fresh sign-in starts a new absolute window. */
export function resetSessionStart() {
  const now = String(Date.now());
  lsSet(SESSION_START_KEY, now);
  lsSet(LAST_ACTIVITY_KEY, now);
}

/** A session restored on load that has no recorded start (signed in elsewhere): start counting now. */
export function ensureSessionStart() {
  if (!getSessionStart()) resetSessionStart();
}

export function setRememberMeFlag(on: boolean) {
  if (on) lsSet(REMEMBER_ME_KEY, '1');
  else lsRemove(REMEMBER_ME_KEY);
}

export function isRememberMeFlag(): boolean {
  return lsGet(REMEMBER_ME_KEY) === '1';
}

/** Signed out (or never signed in): drop every per-session key. */
export function clearSessionState() {
  lsRemove(SESSION_START_KEY);
  lsRemove(REMEMBER_ME_KEY);
  lsRemove(LAST_ACTIVITY_KEY);
  useWarningDismissal.getState().clear();
}

/**
 * OAuth sign-ins come back with ?login=success: a new, non-remember session.
 * Runs once at startup, before the router reads the URL, and strips the flag.
 */
export function consumeOAuthLanding(): boolean {
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('login') !== 'success') return false;
    resetSessionStart();
    setRememberMeFlag(false);
    params.delete('login');
    const qs = params.toString();
    window.history.replaceState(window.history.state, '', window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash);
    return true;
  } catch {
    return false;
  }
}

/* ─── Warning banner dismissal ─────────────────────────────────────── */

interface WarningDismissal {
  /** The warning count whose banner was dismissed, or null. */
  count: number | null;
  dismiss: (count: number) => void;
  clear: () => void;
}

const readDismissed = () => {
  const n = Number.parseInt(lsGet(WARNING_DISMISSED_KEY) ?? '', 10);
  return Number.isFinite(n) ? n : null;
};

export const useWarningDismissal = create<WarningDismissal>()((set) => ({
  count: typeof window === 'undefined' ? null : readDismissed(),
  dismiss: (count) => {
    lsSet(WARNING_DISMISSED_KEY, String(count));
    set({ count });
  },
  clear: () => {
    lsRemove(WARNING_DISMISSED_KEY);
    set({ count: null });
  },
}));

/* ─── The guard ────────────────────────────────────────────────────── */

export type ExpiryReason = 'idle' | 'absolute';

const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'scroll', 'touchstart', 'wheel'] as const;

/**
 * While `active`, sign out after an hour without activity (unless `remember`)
 * and once the absolute window has passed. Checks run on a timer and whenever
 * the tab becomes visible again, against timestamps, so a laptop that slept
 * through the deadline is caught the moment it wakes.
 */
export function useSessionGuard(active: boolean, remember: boolean, onExpire: (reason: ExpiryReason) => void) {
  const cb = useRef(onExpire);
  useEffect(() => {
    cb.current = onExpire;
  });

  useEffect(() => {
    if (!active) return;
    let fired = false;
    let last = 0;
    let lastWrite = 0;

    const fire = (reason: ExpiryReason) => {
      if (fired) return;
      fired = true;
      cb.current(reason);
    };

    const check = () => {
      if (fired) return;
      const start = getSessionStart();
      const maxMs = (remember ? REMEMBER_MAX_SESSION_DAYS : MAX_SESSION_DAYS) * DAY_MS;
      if (start && Date.now() - start > maxMs) {
        fire('absolute');
        return;
      }
      if (remember) return;
      const shared = Number(lsGet(LAST_ACTIVITY_KEY)) || 0;
      const latest = Math.max(last, shared);
      if (latest && Date.now() - latest >= IDLE_TIMEOUT_MS) fire('idle');
    };

    const onActivity = () => {
      const now = Date.now();
      last = now;
      if (now - lastWrite > 15_000) {
        lastWrite = now;
        lsSet(LAST_ACTIVITY_KEY, String(now));
      }
    };

    // Judge the time since the last recorded activity first (a tab reopened
    // after hours away), then count this load as activity.
    check();
    if (fired) return;
    onActivity();

    ACTIVITY_EVENTS.forEach((name) => window.addEventListener(name, onActivity, { passive: true }));
    const timer = window.setInterval(check, 30_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      ACTIVITY_EVENTS.forEach((name) => window.removeEventListener(name, onActivity));
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [active, remember]);
}
