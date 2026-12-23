/**
 * Site-wide widgets, mounted once by App: the announcement / warning
 * banners, the cookie-consent banner and preferences dialog, first-party
 * analytics (only after "Accept all"), and the idle / absolute session
 * guard for signed-in users.
 *
 * Demo mode (store source 'demo', no API behind the site) is inert here:
 * analytics never starts and the session guard never runs, so nothing
 * polls or posts into the void.
 */
import { useCallback, useEffect } from 'react';
import { toast } from 'sonner';
import { logout } from '../lib/api';
import {
  endUserSession,
  setAnalyticsUser,
  startAnalytics,
  startUserSession,
  stopAnalytics,
  trackPageView,
} from '../lib/analytics';
import { openCookiePreferences, useConsent } from '../lib/consent';
import { useUnread } from '../lib/api-notify';
import { paths, useRouter, type Route } from '../lib/router';
import {
  clearSessionState,
  consumeOAuthLanding,
  ensureSessionStart,
  isRememberMeFlag,
  useSessionGuard,
  type ExpiryReason,
} from '../lib/session-timeout';
import { useStore } from '../lib/store';
import { CookieBanner, CookiePreferences } from './chrome/CookieConsent';
import { SiteBanners } from './chrome/SiteBanners';

const PRIVATE_ROUTES = new Set<Route['name']>(['account', 'contributor', 'notifications', 'admin']);

export function SiteWidgets() {
  const consent = useConsent((s) => s.consent);
  const me = useStore((s) => s.me);
  const setMe = useStore((s) => s.setMe);
  const live = useStore((s) => s.source === 'live');
  const { path, route, search, navigate, replaceSearch } = useRouter();

  const meKey = me?.userId ?? me?.username ?? null;
  const userId = me?.userId ?? null;

  /* An OAuth landing (?login=success) that still carries its flag starts a
     fresh, non-remember session window. Runs once on mount; the sign-in
     dialog's own landing handling (toast, flag cleanup) is unaffected. */
  useEffect(() => {
    consumeOAuthLanding();
  }, []);

  /* Cookie preferences via the URL (?show=cookie-prefs, linked by the
     cookie policy page) — open the dialog, then take the flag back out so
     dismissing it doesn't reopen it on the next navigation. */
  useEffect(() => {
    const params = new URLSearchParams(search);
    if (params.get('show') !== 'cookie-prefs') return;
    openCookiePreferences();
    params.delete('show');
    const rest = params.toString();
    replaceSearch(rest ? `?${rest}` : '');
  }, [search, replaceSearch]);

  /* …and via any `data-action="show-cookie-prefs"` button (the cookie
     policy page's, for one). The document page also routes its button
     through the URL above; opening twice is harmless. */
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('[data-action="show-cookie-prefs"]')) openCookiePreferences();
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, []);

  /* Analytics: nothing runs until the visitor accepts all cookies, and in
     demo mode nothing runs at all. Consent withdrawn stops it at once. */
  const analyticsOn = live && consent === 'all';
  useEffect(() => {
    if (!analyticsOn) {
      stopAnalytics();
      return;
    }
    startAnalytics();
  }, [analyticsOn]);

  useEffect(() => {
    setAnalyticsUser(userId);
    if (analyticsOn && userId) startUserSession(userId);
  }, [analyticsOn, userId]);

  // A page view on load and after every in-app navigation.
  useEffect(() => {
    if (analyticsOn) trackPageView();
  }, [analyticsOn, path, search]);

  /* Session limits: a restored sign-in with no recorded start counts from
     now; after that the guard watches idle time and the absolute cap. */
  useEffect(() => {
    if (live && meKey) ensureSessionStart();
  }, [live, meKey]);

  const onExpire = useCallback(
    (reason: ExpiryReason) => {
      endUserSession();
      // Signed-out first, so an already-ended session doesn't also pop the
      // sign-in dialog via the API layer's unauthorized handler.
      setMe(null);
      void logout().catch(() => undefined);
      clearSessionState();
      useUnread.getState().reset();
      if (PRIVATE_ROUTES.has(route.name)) navigate(paths.home());
      toast("You've been signed out", {
        description:
          reason === 'idle'
            ? 'For your security, you were signed out after an hour without activity.'
            : 'Your session reached its time limit. Sign in again to pick up where you left off.',
        action: { label: 'Sign in', onClick: () => useStore.getState().setSignInOpen(true) },
      });
    },
    [navigate, route.name, setMe],
  );

  const remember = isRememberMeFlag() || !!me?.rememberMe;
  useSessionGuard(live && !!me, remember, onExpire);

  return (
    <>
      <SiteBanners />
      <CookieBanner />
      <CookiePreferences />
    </>
  );
}
