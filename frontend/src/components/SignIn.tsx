import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useStore } from '../lib/store';
import { beginSession } from '../lib/session-timeout';
import { useRouter } from '../lib/router';

export const field =
  'h-11 w-full rounded-xl bg-surface-2 px-3.5 text-[15px] text-ink outline-none ring-1 ring-line transition-shadow duration-150 placeholder:text-ink-3 focus:ring-2 focus:ring-brand-bright';

/**
 * A Google/GitHub sign-in lands on `<page>?login=success`. Start the session's
 * clock, drop the flag from the address bar, and say hello once the session
 * check has the user.
 */
function useOAuthLanding() {
  const { search, replaceSearch } = useRouter();
  const me = useStore((s) => s.me);
  const checked = useStore((s) => s.sessionChecked);
  const pending = useRef(false);

  useEffect(() => {
    const q = new URLSearchParams(search);
    if (q.get('login') !== 'success') return;
    beginSession(false);
    q.delete('login');
    const rest = q.toString();
    replaceSearch(rest ? `?${rest}` : '');
    pending.current = true;
  }, [search, replaceSearch]);

  useEffect(() => {
    if (!pending.current || !checked) return;
    pending.current = false;
    if (me) toast.success(`Signed in as ${me.displayName}`);
  }, [checked, me]);
}

const SignInPopup = lazy(() => import('./SignInPopup').then((m) => ({ default: m.SignInPopup })));

/** The sign-in dialog any page can open (useStore → setSignInOpen), loaded the first time it is. */
export function SignInDialog() {
  const open = useStore((s) => s.signInOpen);
  const [wanted, setWanted] = useState(false);
  if (open && !wanted) setWanted(true);
  useOAuthLanding();
  return wanted ? (
    <Suspense fallback={null}>
      <SignInPopup />
    </Suspense>
  ) : null;
}
