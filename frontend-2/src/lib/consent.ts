/**
 * Cookie consent, stored exactly as the old cookie-consent.js did: localStorage
 * and a first-party cookie named `3z0_cookie_consent` (365 days, SameSite=Lax),
 * with the value "essential" or "all". Non-essential cookies (analytics) only
 * run after "all".
 */
import { create } from 'zustand';

export type Consent = 'essential' | 'all';

export const CONSENT_KEY = '3z0_cookie_consent';
const MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

const isConsent = (v: unknown): v is Consent => v === 'essential' || v === 'all';

export function readConsent(): Consent | null {
  try {
    const stored = localStorage.getItem(CONSENT_KEY);
    if (isConsent(stored)) return stored;
  } catch {
    /* storage blocked: fall back to the cookie */
  }
  try {
    const match = document.cookie.match(/(?:^|;\s*)3z0_cookie_consent=([^;]*)/);
    if (!match) return null;
    let value = (match[1] ?? '').trim();
    try {
      value = decodeURIComponent(value);
    } catch {
      /* keep the raw value */
    }
    return isConsent(value) ? value : null;
  } catch {
    return null;
  }
}

function writeConsent(value: Consent) {
  try {
    localStorage.setItem(CONSENT_KEY, value);
  } catch {
    /* the cookie below still records the choice */
  }
  try {
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${CONSENT_KEY}=${encodeURIComponent(value)}; path=/; max-age=${MAX_AGE_SECONDS}; SameSite=Lax${secure}`;
  } catch {
    /* cookies disabled */
  }
}

interface ConsentState {
  consent: Consent | null;
  prefsOpen: boolean;
  choose: (value: Consent) => void;
  setPrefsOpen: (open: boolean) => void;
}

export const useConsent = create<ConsentState>()((set) => ({
  consent: typeof window === 'undefined' ? null : readConsent(),
  prefsOpen: false,
  choose: (value) => {
    writeConsent(value);
    set({ consent: value, prefsOpen: false });
  },
  setPrefsOpen: (prefsOpen) => set({ prefsOpen }),
}));

export function hasAnalyticsConsent(): boolean {
  return useConsent.getState().consent === 'all';
}

/** Open the cookie preferences dialog from anywhere (footer, cookie policy page). */
export function openCookiePreferences() {
  useConsent.getState().setPrefsOpen(true);
}

// A choice made in another tab applies here too.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === CONSENT_KEY || e.key === null) useConsent.setState({ consent: readConsent() });
  });
}
