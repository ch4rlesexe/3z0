/**
 * Account creation. Same fields, password policy, username check, terms,
 * newsletter flag and Turnstile token as the original /signup page
 * (POST /api/auth/register). No session is created: the account has to be
 * verified from the emailed link first.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, Loader2, MailCheck, X } from 'lucide-react';
import { ApiError, checkUsername, num, registerAccount } from '../lib/api';
import { Link, paths, useRouter } from '../lib/router';
import { useStore } from '../lib/store';
import { Button, Checkbox, Notice, TextField } from '../ui/kit';
import { AuthPanel, AuthShell, inlineLink } from '../components/account/AuthShell';
import { OAuthButtons } from '../components/account/OAuthButtons';
import { PasswordField, PasswordMeter, passwordProblem } from '../components/account/PasswordField';
import { readTurnstileToken, Turnstile } from '../components/Turnstile';
import { SIGNUP_OPEN, SITE_NAME } from '../lib/site';
import { ResendVerificationButton } from '../components/account/ResendVerification';

type Field = 'first' | 'last' | 'username' | 'email' | 'password' | 'confirm' | 'terms';
type Errors = Partial<Record<Field | 'form', string>>;

const USERNAME_RE = /^[a-z0-9_]{3,30}$/;
const NAME_RE = /^[\p{L}\p{N} ._'-]+$/u;

function nameProblem(v: string, label: string): string {
  const s = v.trim();
  if (!s) return `Enter your ${label}.`;
  if (s.length > 50) return `${label[0]!.toUpperCase()}${label.slice(1)} must be 50 characters or fewer.`;
  if (!NAME_RE.test(s)) return 'Use letters, numbers, spaces and . _ \' - only.';
  return '';
}

function usernameProblem(v: string): string {
  if (!v) return 'Choose a username.';
  if (v.length < 3) return 'Username must be at least 3 characters.';
  if (v.length > 30) return 'Username must be 30 characters or fewer.';
  if (!USERNAME_RE.test(v)) return 'Use lowercase letters, numbers and underscores only.';
  return '';
}

/** express-validator field names → form fields. */
const SERVER_FIELD: Record<string, Field> = {
  first_name: 'first',
  last_name: 'last',
  username: 'username',
  email: 'email',
  password: 'password',
  terms: 'terms',
};

type NameStatus = { kind: 'idle' } | { kind: 'checking' } | { kind: 'available' } | { kind: 'taken'; message: string };

export function SignUpPage() {
  const { navigate } = useRouter();
  const me = useStore((s) => s.me);
  // Forwarded to Google/GitHub sign-up, like /login's ?next= handling.
  const [next] = useState(() => {
    const q = new URLSearchParams(window.location.search);
    return q.get('next') || q.get('redirect');
  });
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [terms, setTerms] = useState(false);
  const [newsletter, setNewsletter] = useState(false);
  const [nameStatus, setNameStatus] = useState<NameStatus>({ kind: 'idle' });
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [doneEmail, setDoneEmail] = useState('');
  const [captchaRequired, setCaptchaRequired] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);
  const [retryUntil, setRetryUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const captchaHost = useRef<HTMLDivElement>(null);
  const refs = useRef<Partial<Record<Field, HTMLInputElement | null>>>({});

  const user = username.trim().toLowerCase();

  // Live availability, 400 ms after typing stops (GET /api/auth/check-username).
  useEffect(() => {
    if (usernameProblem(user)) {
      setNameStatus({ kind: 'idle' });
      return;
    }
    let alive = true;
    setNameStatus({ kind: 'checking' });
    const t = window.setTimeout(() => {
      checkUsername(user)
        .then((r) => {
          if (!alive) return;
          setNameStatus(r.available ? { kind: 'available' } : { kind: 'taken', message: r.message || 'That username is taken.' });
        })
        .catch(() => {
          if (alive) setNameStatus({ kind: 'idle' });
        });
    }, 400);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [user]);

  useEffect(() => {
    if (retryUntil <= Date.now()) return;
    const t = window.setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= retryUntil) window.clearInterval(t);
    }, 1000);
    return () => window.clearInterval(t);
  }, [retryUntil]);
  const waitMin = retryUntil > now ? Math.ceil((retryUntil - now) / 60_000) : 0;

  const pwProblem = passwordProblem(password, { username: user, email: email.trim() });

  const clear = (f: Field) => {
    if (errors[f] || errors.form) setErrors((x) => ({ ...x, [f]: undefined, form: undefined }));
  };

  const fail = (next: Errors) => {
    setErrors(next);
    const order: Field[] = ['first', 'last', 'username', 'email', 'password', 'confirm', 'terms'];
    const firstBad = order.find((f) => next[f]);
    if (firstBad) refs.current[firstBad]?.focus();
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || waitMin > 0) return;
    const next: Errors = {};
    const fp = nameProblem(first, 'first name');
    if (fp) next.first = fp;
    const lp = nameProblem(last, 'last name');
    if (lp) next.last = lp;
    const up = usernameProblem(user);
    if (up) next.username = up;
    else if (nameStatus.kind === 'taken') next.username = nameStatus.message;
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) next.email = 'Enter a valid email address.';
    if (pwProblem) next.password = pwProblem;
    else if (password !== confirm) next.confirm = 'Passwords don’t match.';
    if (!terms) next.terms = 'Agree to the Terms of Service and Privacy Policy to create an account.';
    if (Object.keys(next).length) {
      fail(next);
      return;
    }
    const token = readTurnstileToken(captchaHost.current, captchaToken);
    if (captchaRequired && !token) {
      setErrors({ form: 'Complete the Cloudflare check, then create your account.' });
      return;
    }
    setBusy(true);
    setErrors({});
    try {
      await registerAccount({
        first_name: first.trim(),
        last_name: last.trim(),
        username: user,
        email: email.trim(),
        password,
        terms: true,
        newsletter,
        captchaToken: token || undefined,
      });
      setPassword('');
      setConfirm('');
      setDoneEmail(email.trim());
      window.scrollTo({ top: 0 });
    } catch (err) {
      setCaptchaReset((n) => n + 1);
      setCaptchaToken(null);
      if (!(err instanceof ApiError)) {
        setErrors({ form: 'Something went wrong. Try again.' });
        return;
      }
      const data = err.data ?? {};
      if (err.status === 429) {
        const secs = num(data.retryAfter);
        if (secs) {
          setRetryUntil(Date.now() + Math.min(secs, 15 * 60) * 1000);
          setNow(Date.now());
        }
        setErrors({ form: err.message || 'Too many sign-up attempts. Try again later.' });
        return;
      }
      if (Array.isArray(data.errors) && data.errors.length) {
        const mapped: Errors = {};
        for (const item of data.errors as Record<string, unknown>[]) {
          const key = SERVER_FIELD[String(item.path ?? item.param ?? '')];
          if (key && !mapped[key]) mapped[key] = String(item.msg || 'Check this field.');
        }
        if (Object.keys(mapped).length) fail(mapped);
        else setErrors({ form: err.message });
        return;
      }
      const msg = err.status === 0 ? 'Could not reach the server. Check your connection and try again.' : err.message;
      if (data.captchaError) setErrors({ form: 'The Cloudflare check failed. Complete it again, then create your account.' });
      else if (/^username|this username/i.test(msg)) fail({ username: msg });
      else if (/^password/i.test(msg) || /too common/i.test(msg)) fail({ password: msg });
      else if (/^name fields/i.test(msg)) fail({ first: 'Use letters, numbers, spaces and . _ \' - only.' });
      else setErrors({ form: msg || 'Registration could not be completed.' });
    } finally {
      setBusy(false);
    }
  };

  if (doneEmail) {
    return (
      <AuthShell title="Check your email.">
        <AuthPanel>
          <MailCheck className="size-6 text-signal" aria-hidden="true" />
          <p className="mt-4 text-[15.5px] leading-relaxed text-ink-2" role="status">
            We sent a verification link to <span className="break-all text-ink">{doneEmail}</span>. Open it to activate your
            account, then sign in.
          </p>
          <p className="mt-3 text-[14px] leading-relaxed text-ink-3">
            The link works for 24 hours. If it doesn’t arrive in a few minutes, check your spam folder or send it again. Still nothing?{' '}
            <Link to={paths.contact()} className={inlineLink}>
              Contact us
            </Link>
            .
          </p>
          <div className="mt-4">
            <ResendVerificationButton email={doneEmail} />
          </div>
          <Button variant="primary" size="lg" className="mt-6" onClick={() => navigate(paths.login())}>
            Go to sign in
          </Button>
        </AuthPanel>
      </AuthShell>
    );
  }

  if (me) {
    return (
      <AuthShell title="You already have an account." lede={<>You’re signed in as <span className="text-ink">{me.displayName}</span>.</>}>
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

  if (!SIGNUP_OPEN) {
    return (
      <AuthShell title="Sign-ups are closed." lede={`${SITE_NAME} isn’t accepting new accounts right now.`}>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" size="lg" onClick={() => navigate(paths.login())}>
            Sign in
          </Button>
          <Button size="lg" onClick={() => navigate(paths.contact())}>
            Contact us
          </Button>
        </div>
      </AuthShell>
    );
  }

  const nameHint =
    nameStatus.kind === 'checking' ? (
      <span className="inline-flex items-center gap-1.5 text-ink-3">
        <Loader2 className="size-3.5 animate-spin" /> Checking…
      </span>
    ) : nameStatus.kind === 'available' ? (
      <span className="inline-flex items-center gap-1.5 text-[#7ee2b5]">
        <Check className="size-3.5" /> Available
      </span>
    ) : nameStatus.kind === 'taken' ? (
      <span className="inline-flex items-center gap-1.5 text-[#ff8f93]">
        <X className="size-3.5" /> {nameStatus.message}
      </span>
    ) : null;

  return (
    <AuthShell
      wide
      title="Create an account."
      lede={
        <>
          Already registered?{' '}
          <Link to={paths.login()} className={inlineLink}>
            Sign in
          </Link>
        </>
      }
    >
      <AuthPanel>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              ref={(el) => {
                refs.current.first = el;
              }}
              label="First name"
              required
              autoComplete="given-name"
              maxLength={50}
              value={first}
              onChange={(e) => {
                setFirst(e.target.value);
                clear('first');
              }}
              error={errors.first}
              disabled={busy}
            />
            <TextField
              ref={(el) => {
                refs.current.last = el;
              }}
              label="Last name"
              required
              autoComplete="family-name"
              maxLength={50}
              value={last}
              onChange={(e) => {
                setLast(e.target.value);
                clear('last');
              }}
              error={errors.last}
              disabled={busy}
            />
          </div>
          <div>
            <TextField
              ref={(el) => {
                refs.current.username = el;
              }}
              label="Username"
              required
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={30}
              value={username}
              onChange={(e) => {
                setUsername(e.target.value.toLowerCase().replace(/\s/g, ''));
                clear('username');
              }}
              onBlur={() => setUsername((u) => u.trim())}
              error={errors.username}
              hint="3–30 characters: lowercase letters, numbers and underscores. Reserved names aren’t allowed."
              trailing={<span aria-live="polite">{nameHint}</span>}
              disabled={busy}
            />
          </div>
          <TextField
            ref={(el) => {
              refs.current.email = el;
            }}
            label="Email"
            required
            type="email"
            inputMode="email"
            autoComplete="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              clear('email');
            }}
            error={errors.email}
            hint="We’ll send a verification link here."
            disabled={busy}
          />
          <PasswordField
            ref={(el) => {
              refs.current.password = el;
            }}
            label="Password"
            required
            autoComplete="new-password"
            maxLength={128}
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              clear('password');
            }}
            error={errors.password}
            below={errors.password ? undefined : <PasswordMeter password={password} problem={pwProblem} />}
            disabled={busy}
          />
          <PasswordField
            ref={(el) => {
              refs.current.confirm = el;
            }}
            label="Confirm password"
            required
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => {
              setConfirm(e.target.value);
              clear('confirm');
            }}
            error={errors.confirm || (confirm && password && confirm !== password && confirm.length >= password.length ? 'Passwords don’t match.' : undefined)}
            disabled={busy}
          />
          <div className="space-y-3 pt-1">
            <div>
              <Checkbox
                checked={terms}
                onChange={(v) => {
                  setTerms(v);
                  clear('terms');
                }}
                disabled={busy}
                label={
                  <>
                    I agree to the{' '}
                    <a href="/terms" target="_blank" rel="noopener" className={inlineLink}>
                      Terms of Service
                    </a>{' '}
                    and{' '}
                    <a href="/privacy" target="_blank" rel="noopener" className={inlineLink}>
                      Privacy Policy
                    </a>
                    .
                  </>
                }
              />
              {errors.terms && (
                <p role="alert" className="mt-1.5 pl-7 text-[12.5px] text-danger">
                  {errors.terms}
                </p>
              )}
            </div>
            <Checkbox
              checked={newsletter}
              onChange={setNewsletter}
              disabled={busy}
              label="Email me the newsletter"
              hint={`Occasional updates from ${SITE_NAME}. Unsubscribe any time.`}
            />
          </div>

          <div ref={captchaHost}>
            <Turnstile active resetKey={captchaReset} onToken={setCaptchaToken} onRequired={setCaptchaRequired} />
          </div>

          {errors.form && (
            <Notice tone="danger">
              <span role="alert">{errors.form}</span>
            </Notice>
          )}

          <Button type="submit" variant="primary" size="lg" busy={busy} disabled={waitMin > 0} className="w-full">
            {busy ? 'Creating account…' : waitMin > 0 ? `Try again in ${waitMin} min` : 'Create account'}
          </Button>
          <OAuthButtons verb="Sign up" next={next} />
        </form>
      </AuthPanel>
    </AuthShell>
  );
}
