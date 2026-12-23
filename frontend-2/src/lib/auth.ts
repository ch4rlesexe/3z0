import { useStore } from './store';
import type { Author } from './types';

/** The legacy pages (account, contributor, admin) read this until /api/auth/me returns. */
const LEGACY_USER_CACHE = 'authUserCache';

export function syncLegacyAuthCache(user: Author | null) {
  try {
    if (!user) {
      localStorage.removeItem(LEGACY_USER_CACHE);
      sessionStorage.removeItem('authMeSessionCache');
      return;
    }
    localStorage.setItem(
      LEGACY_USER_CACHE,
      JSON.stringify({
        id: user.userId,
        username: user.username,
        display_name: user.displayName,
        profile_picture: user.avatarUrl || null,
      }),
    );
  } catch {
    /* private mode */
  }
}

/**
 * The auth gate for every write. In demo mode it passes straight through.
 * In live mode it waits for the first session check, then either runs the
 * action or opens the sign-in dialog and runs it right after sign-in, so
 * "click React → sign in → reaction lands" is one flow.
 */
let resolveReady: () => void = () => {};
const sessionReady = new Promise<void>((r) => {
  resolveReady = r;
});
export const markSessionReady = () => resolveReady();

let afterSignIn: (() => void) | null = null;

export function requireAuth(then: () => void) {
  void sessionReady.then(() => {
    const s = useStore.getState();
    if (s.source !== 'live' || s.me) {
      then();
      return;
    }
    afterSignIn = then;
    s.setSignInOpen(true);
  });
}

export function runAfterSignIn() {
  const f = afterSignIn;
  afterSignIn = null;
  f?.();
}

export function cancelAfterSignIn() {
  afterSignIn = null;
}
