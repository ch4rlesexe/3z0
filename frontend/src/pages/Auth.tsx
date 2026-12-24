/**
 * Password reset request, password reset, and email verification: the
 * original /forgot-password, /reset-password and /verify-email flows.
 * Emailed links carry the token in the hash (#token=…); ?token= and
 * /reset-password/<token> also work.
 * The token is removed from the address bar as soon as it has been read.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CheckCircle2, Loader2, MailCheck, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { ApiError, requestPasswordReset, resetPassword, verifyEmail } from '../lib/api';
import { Link, paths, useRouter } from '../lib/router';
import { useStore } from '../lib/store';
import { Button, Notice, TextField } from '../ui/kit';
import { AuthPanel, AuthShell, inlineLink } from '../components/account/AuthShell';
import { ResendVerificationForm } from '../components/account/ResendVerification';
import { PasswordField, PasswordMeter, passwordProblem } from '../components/account/PasswordField';

/** Read `token` from the hash, then the query, then (for reset links) the last path segment. */
function takeUrlToken(): string {
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const query = new URLSearchParams(window.location.search);
  const fromUrl = (hash.get('token') || query.get('token') || '').trim();
  if (fromUrl) return fromUrl;
  // Emailed reset links may be /reset-password/<token> with no hash/query.
  const segment = window.location.pathname.replace(/\/+$/, '').match(/^\/reset-password\/([^/]+)$/)?.[1];
  if (!segment) return '';
  try {
    return decodeURIComponent(segment).trim();
  } catch {
    return segment.trim();
  }
}

function useScrubUrl(replaceSearch: (s: string) => void) {
  useEffect(() => {
    // The router state first (query), then the hash it would otherwise keep.
    if (window.location.search) replaceSearch('');
    if (window.location.hash) history.replaceState(history.state, '', window.location.pathname);
  }, [replaceSearch]);
}

function errorText(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return err.status === 0 ? 'Could not reach the server. Check your connection and try again.' : err.message || fallback;
  return fallback;
}

/* ─── /forgot-password ──────────────────────────────────────────────── */

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await requestPasswordReset(email.trim());
      setDone(result.message || 'If an account with this email exists, a reset link has been sent.');
    } catch (err) {
      setError(errorText(err, 'Something went wrong. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <AuthShell title="Check your email.">
        <p className="flex items-start gap-2.5 text-[15.5px] leading-relaxed text-ink-2" role="status">
          <MailCheck className="mt-0.5 size-5 shrink-0 text-signal" />
          <span>
            {done} The link works for one hour. If it doesn’t arrive, check your spam folder.
          </span>
        </p>
        <div className="mt-8 flex flex-wrap gap-2">
          <Button
            size="lg"
            onClick={() => {
              setDone('');
              setEmail('');
            }}
          >
            Send another link
          </Button>
          <Link to={paths.login()} className="pressable inline-flex h-11 items-center rounded-full bg-ink px-5 text-[15px] font-medium text-bg">
            Back to sign in
          </Link>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Reset your password."
      lede="Enter the email you signed up with and we’ll send you a link to choose a new password."
    >
      <AuthPanel>
        <form onSubmit={submit} className="space-y-4">
          <TextField
            label="Email"
            required
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={busy}
            error={error || undefined}
            autoFocus
          />
          <Button type="submit" variant="primary" size="lg" busy={busy} className="w-full">
            {busy ? 'Sending…' : 'Send reset link'}
          </Button>
        </form>
      </AuthPanel>
      <p className="mt-5 text-[14px] text-ink-3">
        Remembered it?{' '}
        <Link to={paths.login()} className={inlineLink}>
          Back to sign in
        </Link>
      </p>
    </AuthShell>
  );
}

/* ─── /reset-password#token=… ───────────────────────────────────────── */

export function ResetPasswordPage() {
  const { navigate, replaceSearch } = useRouter();
  const [token] = useState(takeUrlToken);
  useScrubUrl(replaceSearch);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<{ password?: string; confirm?: string; form?: string }>({});
  const [done, setDone] = useState(false);
  const pwRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!done) return;
    const t = window.setTimeout(() => navigate(paths.login()), 2000);
    return () => window.clearTimeout(t);
  }, [done, navigate]);

  const problem = passwordProblem(password);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (problem) {
      setErrors({ password: problem });
      pwRef.current?.focus();
      return;
    }
    if (password !== confirm) {
      setErrors({ confirm: 'Passwords don’t match.' });
      confirmRef.current?.focus();
      return;
    }
    setBusy(true);
    setErrors({});
    try {
      await resetPassword(token, password);
      setPassword('');
      setConfirm('');
      setDone(true);
      toast.success('Password updated');
    } catch (err) {
      const text = errorText(err, 'This link is invalid or has expired. Request a new one.');
      if (/^Password /i.test(text) || /too common/i.test(text)) setErrors({ password: text });
      else setErrors({ form: text });
    } finally {
      setBusy(false);
    }
  };

  if (!token) {
    return (
      <AuthShell title="Reset link missing.">
        <p className="text-[15.5px] leading-relaxed text-ink-2" role="alert">
          This reset link is invalid or incomplete. Request a new one and use the link from that email.
        </p>
        <Link
          to={paths.forgot()}
          className="pressable mt-8 inline-flex h-11 items-center rounded-full bg-ink px-5 text-[15px] font-medium text-bg"
        >
          Request a new link
        </Link>
      </AuthShell>
    );
  }

  if (done) {
    return (
      <AuthShell title="Password updated.">
        <p className="flex items-start gap-2.5 text-[15.5px] leading-relaxed text-ink-2" role="status">
          <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-[#7ee2b5]" />
          Your password has been changed and every session was signed out. Taking you to sign in…
        </p>
        <Button variant="primary" size="lg" className="mt-8" onClick={() => navigate(paths.login())}>
          Sign in now
        </Button>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Choose a new password." lede="Signing in again will be required on all your devices.">
      <AuthPanel>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <PasswordField
            ref={pwRef}
            label="New password"
            autoComplete="new-password"
            required
            maxLength={128}
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (errors.password) setErrors((x) => ({ ...x, password: undefined }));
            }}
            disabled={busy}
            error={errors.password}
            below={<PasswordMeter password={password} problem={problem} />}
            autoFocus
          />
          <PasswordField
            ref={confirmRef}
            label="Confirm new password"
            autoComplete="new-password"
            required
            value={confirm}
            onChange={(e) => {
              setConfirm(e.target.value);
              if (errors.confirm) setErrors((x) => ({ ...x, confirm: undefined }));
            }}
            disabled={busy}
            error={errors.confirm}
          />
          {errors.form && (
            <Notice tone="danger">
              <span role="alert">{errors.form}</span>{' '}
              <Link to={paths.forgot()} className="underline underline-offset-4">
                Request a new link
              </Link>
            </Notice>
          )}
          <Button type="submit" variant="primary" size="lg" busy={busy} className="w-full">
            {busy ? 'Saving…' : 'Update password'}
          </Button>
        </form>
      </AuthPanel>
    </AuthShell>
  );
}

/* ─── /verify-email#token=… ─────────────────────────────────────────── */

/** One request per token: React's dev double-run must not spend the token twice. */
const verifications = new Map<string, Promise<{ message: string }>>();

export function VerifyEmailPage() {
  const { navigate, replaceSearch } = useRouter();
  const me = useStore((s) => s.me);
  const [token] = useState(takeUrlToken);
  useScrubUrl(replaceSearch);
  const [state, setState] = useState<{ kind: 'loading' | 'done' | 'error'; message: string }>(() =>
    token
      ? { kind: 'loading', message: '' }
      : { kind: 'error', message: 'This verification link is invalid or incomplete. Use the link from your sign-up email.' },
  );

  useEffect(() => {
    if (!token) return;
    let alive = true;
    let timer = 0;
    let request = verifications.get(token);
    if (!request) {
      request = verifyEmail(token);
      verifications.set(token, request);
    }
    request
      .then((r) => {
        if (!alive) return;
        setState({ kind: 'done', message: r.message || 'Email verified successfully.' });
        timer = window.setTimeout(() => navigate(me ? paths.home() : '/login?verified=true'), 1200);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setState({ kind: 'error', message: errorText(err, 'This verification link is invalid or has expired.') });
      });
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, navigate]);

  if (state.kind === 'loading') {
    return (
      <AuthShell title="Verifying your email.">
        <p className="flex items-center gap-2.5 text-[15.5px] text-ink-2" role="status">
          <Loader2 className="size-4 animate-spin" /> One moment…
        </p>
      </AuthShell>
    );
  }

  if (state.kind === 'done') {
    return (
      <AuthShell title="Email verified.">
        <p className="flex items-start gap-2.5 text-[15.5px] leading-relaxed text-ink-2" role="status">
          <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-[#7ee2b5]" /> {state.message} Taking you to sign in…
        </p>
        <Button variant="primary" size="lg" className="mt-8" onClick={() => navigate('/login?verified=true')}>
          Sign in now
        </Button>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Verification failed.">
      <p className="flex items-start gap-2.5 text-[15.5px] leading-relaxed text-ink-2" role="alert">
        <XCircle className="mt-0.5 size-5 shrink-0 text-danger" /> {state.message}
      </p>
      <p className="mt-4 text-[14.5px] leading-relaxed text-ink-3">
        Links last 24 hours, and only the newest one works. Enter the email you signed up with to get a new one.
      </p>
      <div className="mt-6">
        <AuthPanel>
          <ResendVerificationForm />
        </AuthPanel>
      </div>
      <div className="mt-8 flex flex-wrap gap-2">
        <Link to={paths.login()} className="pressable inline-flex h-11 items-center rounded-full bg-ink px-5 text-[15px] font-medium text-bg">
          Go to sign in
        </Link>
        <Link
          to={paths.contact()}
          className="pressable inline-flex h-11 items-center rounded-full px-5 text-[15px] font-medium text-ink-2 ring-1 ring-line-strong hover:bg-surface-2 hover:text-ink"
        >
          Contact support
        </Link>
      </div>
    </AuthShell>
  );
}
