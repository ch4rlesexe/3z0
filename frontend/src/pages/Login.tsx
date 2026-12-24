/**
 * /login and /reactivate.
 *
 * /login is the full-page sign-in. It also reads the old page's URL flags:
 * ?redirect= (where to go after), ?next= (forwarded to Google/GitHub),
 * ?msg= / ?message= (notices, e.g. after reactivation), ?verified=true,
 * ?mfa=enabled|disabled, ?error=<code>&p=<provider> (OAuth failures) and
 * ?oauth_mfa=1 (finish a social sign-in with the authenticator code).
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { ApiError, fetchSession, reactivateAccount } from '../lib/api';
import { completeOAuthMfa, goTo, loginErrorMessage, safeRedirect } from '../lib/api-account';
import { Link, paths, useRouter } from '../lib/router';
import { useStore } from '../lib/store';
import { Button, Notice, Spinner } from '../ui/kit';
import { AuthPanel, AuthShell, inlineLink } from '../components/account/AuthShell';
import { LoginForm, TwoFactorCodeField } from '../components/account/LoginForm';
import { SIGNUP_OPEN, SITE_NAME } from '../lib/site';

type Note = { tone: 'success' | 'danger' | 'brand'; text: string };

/** One-shot flags, read once and then removed from the address bar. */
const ONE_SHOT = ['msg', 'message', 'verified', 'mfa', 'error', 'p', 'login'];

function readNotes(q: URLSearchParams): Note[] {
  const notes: Note[] = [];
  const msg = q.get('msg') || q.get('message');
  if (msg) notes.push({ tone: 'success', text: msg.slice(0, 300) });
  if (q.get('verified') === 'true') notes.push({ tone: 'success', text: 'Your email is verified. Sign in to continue.' });
  if (q.get('mfa') === 'enabled') {
    notes.push({ tone: 'success', text: 'Two-factor authentication is on. Sign in again and enter the code from your authenticator app.' });
  } else if (q.get('mfa') === 'disabled') {
    notes.push({ tone: 'brand', text: 'Two-factor authentication is off. Sign in again with your password.' });
  }
  const error = q.get('error');
  if (error) notes.push({ tone: 'danger', text: loginErrorMessage(error, q.get('p')) });
  return notes;
}

function withoutLoginFlag(to: string): string {
  const u = new URL(to, window.location.origin);
  u.searchParams.delete('login');
  return u.pathname + u.search + u.hash;
}

export function LoginPage() {
  const { navigate, replaceSearch } = useRouter();
  const me = useStore((s) => s.me);
  const checked = useStore((s) => s.sessionChecked);
  const setMe = useStore((s) => s.setMe);
  const setSignInOpen = useStore((s) => s.setSignInOpen);

  const [initial] = useState(() => {
    const q = new URLSearchParams(window.location.search);
    return {
      notes: readNotes(q),
      redirectParam: q.get('redirect'),
      redirect: safeRedirect(q.get('redirect')),
      next: q.get('next') || q.get('redirect'),
      oauthMfa: q.get('oauth_mfa') === '1',
    };
  });
  const [oauthMfa, setOauthMfa] = useState(initial.oauthMfa);
  const leaving = useRef(false);

  // This page has its own form; the dialog would be a duplicate.
  useEffect(() => {
    setSignInOpen(false);
  }, [setSignInOpen]);

  // Notices are shown once; a refresh or a shared link shouldn't repeat them.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    let changed = false;
    for (const k of ONE_SHOT) {
      if (q.has(k)) {
        q.delete(k);
        changed = true;
      }
    }
    if (changed) {
      const rest = q.toString();
      replaceSearch(rest ? `?${rest}` : '');
    }
  }, [replaceSearch]);

  const leave = (to: string) => {
    if (leaving.current) return;
    leaving.current = true;
    goTo(to, navigate, true);
  };

  // Arriving already signed in with somewhere to go: go there.
  useEffect(() => {
    if (checked && me && !oauthMfa && initial.redirectParam) leave(initial.redirect);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checked, me, oauthMfa]);

  const endOAuthMfa = () => {
    setOauthMfa(false);
    const q = new URLSearchParams(window.location.search);
    q.delete('oauth_mfa');
    const rest = q.toString();
    replaceSearch(rest ? `?${rest}` : '');
  };

  if (oauthMfa) {
    return (
      <AuthShell title="One more step." lede="Enter your authenticator code to finish signing in with Google or GitHub.">
        <OAuthMfaForm
          onDone={async (redirect) => {
            const user = await fetchSession();
            if (user) {
              setMe(user);
              toast.success(`Signed in as ${user.displayName}`);
            }
            // The flag is for full page loads; this page already said hello.
            leave(withoutLoginFlag(redirect));
          }}
          onExpired={endOAuthMfa}
        />
      </AuthShell>
    );
  }

  if (!checked) {
    return (
      <AuthShell title="Sign in.">
        <div className="grid place-items-center py-16">
          <Spinner label="Checking your session" />
        </div>
      </AuthShell>
    );
  }

  if (me && !leaving.current) {
    return (
      <AuthShell title="You’re signed in." lede={<>Signed in as <span className="text-ink">{me.displayName}</span> (@{me.username}).</>}>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" size="lg" onClick={() => navigate(paths.home())}>
            Go to the home page
          </Button>
          <Button size="lg" onClick={() => navigate(paths.account())}>
            Account settings
          </Button>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Sign in."
      lede={
        SIGNUP_OPEN ? (
          <>
            New to {SITE_NAME}?{' '}
            <Link to={paths.signup()} className={inlineLink}>
              Create an account
            </Link>
          </>
        ) : undefined
      }
    >
      {initial.notes.length > 0 && (
        <div className="mb-5 space-y-2" role="status">
          {initial.notes.map((n) => (
            <Notice key={n.text} tone={n.tone}>
              {n.text}
            </Notice>
          ))}
        </div>
      )}
      <AuthPanel>
        <LoginForm
          autoFocus
          next={initial.next}
          onSignedIn={(user) => {
            setMe(user);
            toast.success(`Signed in as ${user.displayName}`);
            leave(initial.redirect);
          }}
        />
      </AuthPanel>
    </AuthShell>
  );
}

function OAuthMfaForm({ onDone, onExpired }: { onDone: (redirect: string) => Promise<void>; onExpired: () => void }) {
  const [code, setCode] = useState('');
  const [backup, setBackup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [expired, setExpired] = useState(false);
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    ref.current?.focus();
  }, [backup]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!code.trim()) {
      setError('Enter your code.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const r = await completeOAuthMfa(code);
      await onDone(r.redirect);
    } catch (err) {
      setBusy(false);
      setCode('');
      if (err instanceof ApiError && err.data?.oauthMfaExpired) {
        setExpired(true);
        return;
      }
      if (err instanceof ApiError && err.data?.twoFactorRequired) {
        setError('That code didn’t work. Enter the current code from your authenticator app, or an unused backup code.');
      } else {
        setError(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
      }
      ref.current?.focus();
    }
  };

  if (expired) {
    return (
      <div className="space-y-4">
        <Notice tone="warning">This social sign-in timed out. Start again with Google or GitHub, or use your email and password.</Notice>
        <Button variant="primary" size="lg" onClick={onExpired}>
          Back to sign in
        </Button>
      </div>
    );
  }

  return (
    <AuthPanel>
      <form onSubmit={submit} className="space-y-4">
        <TwoFactorCodeField
          inputRef={ref}
          value={code}
          onChange={setCode}
          backup={backup}
          onToggleBackup={() => {
            setBackup((b) => !b);
            setCode('');
            setError('');
          }}
          disabled={busy}
          error={error || undefined}
        />
        <Button type="submit" variant="primary" size="lg" busy={busy} className="w-full">
          {busy ? 'Verifying…' : 'Verify and sign in'}
        </Button>
        <button type="button" onClick={onExpired} className="text-[13.5px] text-ink-2 hover:text-ink">
          Cancel and sign in another way
        </button>
      </form>
    </AuthPanel>
  );
}

/* ─── /reactivate#<token> ───────────────────────────────────────────── */

/** One request per token, even when React runs the effect twice. */
const reactivations = new Map<string, ReturnType<typeof reactivateAccount>>();

function readReactivationToken(): string {
  const raw = window.location.hash.replace(/^#/, '');
  let token = '';
  if (raw) {
    // The emailed link is /reactivate#<url-encoded JWT>; accept #token=… too.
    const keyed = /(^|&)token=/.test(raw) ? new URLSearchParams(raw).get('token') : null;
    try {
      token = keyed ?? decodeURIComponent(raw);
    } catch {
      token = keyed ?? raw;
    }
  }
  if (!token) token = new URLSearchParams(window.location.search).get('token') || '';
  return token.trim();
}

export function ReactivatePage() {
  const { navigate } = useRouter();
  const [token] = useState(readReactivationToken);
  const [state, setState] = useState<{ kind: 'loading' | 'done' | 'error'; message: string }>(() =>
    token
      ? { kind: 'loading', message: '' }
      : { kind: 'error', message: 'This reactivation link is incomplete. Use the link from the email we sent when your account was disabled.' },
  );

  // Keep the token out of the address bar and history.
  useEffect(() => {
    if (window.location.hash || window.location.search) history.replaceState(history.state, '', window.location.pathname);
  }, []);

  useEffect(() => {
    if (!token) return;
    let alive = true;
    let timer = 0;
    let request = reactivations.get(token);
    if (!request) {
      request = reactivateAccount(token);
      reactivations.set(token, request);
    }
    request
      .then((r) => {
        if (!alive) return;
        setState({ kind: 'done', message: r.message || 'Your account is active again. You can sign in now.' });
        const to = safeRedirect(r.redirect, '');
        timer = window.setTimeout(() => goTo(to || paths.login(), navigate, true), 2500);
      })
      .catch((e: unknown) => {
        if (!alive) return;
        setState({
          kind: 'error',
          message: e instanceof ApiError && e.status !== 0 ? e.message : 'Could not reach the server. Check your connection and refresh to try again.',
        });
      });
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [token, navigate]);

  if (state.kind === 'loading') {
    return (
      <AuthShell title="Reactivating your account.">
        <p className="flex items-center gap-2.5 text-[15.5px] text-ink-2" role="status">
          <Loader2 className="size-4 animate-spin" /> One moment…
        </p>
      </AuthShell>
    );
  }

  if (state.kind === 'done') {
    return (
      <AuthShell title="Welcome back.">
        <p className="flex items-start gap-2.5 text-[15.5px] leading-relaxed text-ink-2" role="status">
          <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-[#7ee2b5]" /> {state.message} Taking you to sign in…
        </p>
        <Button variant="primary" size="lg" className="mt-8" onClick={() => navigate(paths.login())}>
          Sign in now
        </Button>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Couldn’t reactivate.">
      <p className="flex items-start gap-2.5 text-[15.5px] leading-relaxed text-ink-2" role="alert">
        <XCircle className="mt-0.5 size-5 shrink-0 text-danger" /> {state.message}
      </p>
      <div className="mt-8 flex flex-wrap gap-2">
        <Button variant="primary" size="lg" onClick={() => navigate(paths.contact())}>
          Contact support
        </Button>
        <Button size="lg" onClick={() => navigate(paths.login())}>
          Back to sign in
        </Button>
      </div>
    </AuthShell>
  );
}
