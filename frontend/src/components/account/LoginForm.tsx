/**
 * The email + password sign-in form, shared by the sign-in dialog and /login.
 * Same contract as the old login page: rememberMe, the Turnstile token, and a
 * second step for the authenticator (or backup) code when the server asks.
 */
import { useEffect, useRef, useState, type FormEvent, type Ref } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowLeft, Loader2, ShieldCheck } from 'lucide-react';
import clsx from 'clsx';
import { signIn } from '../../lib/api-account';
import { Link, paths } from '../../lib/router';
import type { Author } from '../../lib/types';
import { Checkbox, TextField } from '../../ui/kit';
import { EASE_OUT, SwapLabel } from '../controls';
import { readTurnstileToken, Turnstile } from '../Turnstile';
import { OAuthButtons } from './OAuthButtons';
import { PasswordField } from './PasswordField';
import { ResendVerificationButton } from './ResendVerification';

type Message = { text: string; tone: 'error' | 'info' };

/** Minutes (rounded up) until a rate limit lifts, or 0. */
function minutesLeft(until: number, now: number) {
  return until > now ? Math.ceil((until - now) / 60_000) : 0;
}

/** The code field for the second step: 6 digits, or a XXXX-XXXX backup code. */
export function TwoFactorCodeField({
  value,
  onChange,
  backup,
  onToggleBackup,
  disabled,
  inputRef,
  error,
}: {
  value: string;
  onChange: (v: string) => void;
  backup: boolean;
  onToggleBackup: () => void;
  disabled?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  error?: string;
}) {
  return (
    <div>
      <TextField
        ref={inputRef}
        label={
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="size-3.5" /> {backup ? 'Backup code' : 'Authenticator code'}
          </span>
        }
        hint={backup ? 'Each backup code works once.' : 'The 6-digit code from your authenticator app.'}
        error={error}
        value={value}
        onChange={(e) => onChange(backup ? e.target.value.toUpperCase().replace(/[^0-9A-Z-]/g, '').slice(0, 12) : e.target.value.replace(/\D/g, '').slice(0, 6))}
        inputMode={backup ? 'text' : 'numeric'}
        autoComplete={backup ? 'off' : 'one-time-code'}
        autoCapitalize="characters"
        spellCheck={false}
        required
        disabled={disabled}
        placeholder={backup ? 'XXXX-XXXX' : '123456'}
        className="font-mono tracking-[0.25em]"
      />
      <button
        type="button"
        onClick={onToggleBackup}
        className="mt-2 text-[13px] text-ink-2 underline decoration-line-strong underline-offset-4 hover:text-ink"
      >
        {backup ? 'Use your authenticator app instead' : 'Use a backup code instead'}
      </button>
    </div>
  );
}

export function LoginForm({
  active = true,
  onSignedIn,
  onLeave,
  next,
  autoFocus = false,
}: {
  /** False while hidden (closed dialog): stops the captcha widget. */
  active?: boolean;
  onSignedIn: (user: Author) => void;
  /** Called when one of the form's links navigates away (closes a dialog). */
  onLeave?: () => void;
  /** Where a Google/GitHub sign-in returns to. */
  next: string | null;
  autoFocus?: boolean;
}) {
  const reduce = useReducedMotion();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'credentials' | 'code'>('credentials');
  const [backup, setBackup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  /** The address the server says still has to be confirmed. */
  const [unverified, setUnverified] = useState('');
  const [captchaRequired, setCaptchaRequired] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);
  const [retryUntil, setRetryUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const codeRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const captchaHost = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (step === 'code') codeRef.current?.focus();
  }, [step, backup]);

  useEffect(() => {
    if (autoFocus) emailRef.current?.focus();
  }, [autoFocus]);

  // Tick while rate-limited so the button re-enables on its own.
  useEffect(() => {
    if (retryUntil <= Date.now()) return;
    const t = window.setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= retryUntil) window.clearInterval(t);
    }, 1000);
    return () => window.clearInterval(t);
  }, [retryUntil]);

  const waitMin = minutesLeft(retryUntil, now);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || waitMin > 0) return;
    const token = readTurnstileToken(captchaHost.current, captchaToken);
    if (captchaRequired && !token) {
      setMessage({ text: 'Complete the Cloudflare check, then sign in.', tone: 'error' });
      return;
    }
    if (step === 'code' && !code.trim()) {
      setMessage({ text: 'Enter your code to finish signing in.', tone: 'error' });
      codeRef.current?.focus();
      return;
    }
    setBusy(true);
    setMessage(null);
    setUnverified('');
    const r = await signIn({
      email: email.trim(),
      password,
      rememberMe: remember,
      code: step === 'code' ? code : undefined,
      captchaToken: token || undefined,
    });
    if (r.ok) {
      setPassword('');
      onSignedIn(r.user);
      setBusy(false);
      return;
    }
    setBusy(false);
    // Turnstile tokens are single-use: every failed attempt needs a fresh solve.
    setCaptchaReset((n) => n + 1);
    setCaptchaToken(null);
    if (r.reason === '2fa') {
      setStep('code');
      setCode('');
      setMessage(r.codeRejected ? { text: r.message, tone: 'error' } : captchaRequired ? { text: 'Complete the Cloudflare check again, then verify.', tone: 'info' } : null);
      if (r.codeRejected) codeRef.current?.focus();
      return;
    }
    if (r.reason === 'limited' && r.retryAfter) {
      setRetryUntil(Date.now() + Math.min(r.retryAfter, 15 * 60) * 1000);
      setNow(Date.now());
    }
    if (r.reason === 'unverified') setUnverified(email.trim());
    setMessage({ text: r.message, tone: 'error' });
  };

  const backToCredentials = () => {
    setStep('credentials');
    setCode('');
    setBackup(false);
    setMessage(null);
    setPassword('');
    window.setTimeout(() => emailRef.current?.focus(), 0);
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <AnimatePresence initial={false} mode="popLayout">
        {step === 'credentials' ? (
          <motion.div
            key="credentials"
            initial={reduce ? { opacity: 0 } : { opacity: 0, x: -12 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.12 } }}
            transition={{ duration: 0.22, ease: EASE_OUT }}
            className="space-y-4"
          >
            <TextField
              ref={emailRef}
              label="Email"
              type="email"
              inputMode="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={busy}
              placeholder="you@example.com"
            />
            <PasswordField
              label="Password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={busy}
              trailing={
                <Link
                  to={paths.forgot()}
                  onClick={onLeave}
                  className="text-ink-2 underline decoration-line-strong underline-offset-4 hover:text-ink"
                >
                  Forgot password?
                </Link>
              }
            />
            <Checkbox label="Keep me signed in for 30 days" checked={remember} onChange={setRemember} disabled={busy} />
          </motion.div>
        ) : (
          <motion.div
            key="code"
            initial={reduce ? { opacity: 0 } : { opacity: 0, x: 12 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.12 } }}
            transition={{ duration: 0.22, ease: EASE_OUT }}
            className="space-y-3"
          >
            <p className="text-[14px] leading-relaxed text-ink-2">
              Two-factor authentication is on for <span className="text-ink">{email.trim()}</span>.
            </p>
            <TwoFactorCodeField
              inputRef={codeRef}
              value={code}
              onChange={setCode}
              backup={backup}
              onToggleBackup={() => {
                setBackup((b) => !b);
                setCode('');
              }}
              disabled={busy}
            />
          </motion.div>
        )}
      </AnimatePresence>

      <div ref={captchaHost}>
        <Turnstile active={active} resetKey={captchaReset} onToken={setCaptchaToken} onRequired={setCaptchaRequired} />
      </div>

      <div aria-live="polite">
        {message && (
          <p
            role={message.tone === 'error' ? 'alert' : undefined}
            className={clsx('text-[13.5px] leading-snug', message.tone === 'error' ? 'text-danger' : 'text-ink-2')}
          >
            {message.text}
          </p>
        )}
      </div>
      {unverified && <ResendVerificationButton key={unverified} email={unverified} />}

      <button
        type="submit"
        disabled={busy || waitMin > 0}
        aria-busy={busy || undefined}
        className="pressable relative grid h-11 w-full place-items-center rounded-full bg-ink text-[15px] font-medium text-bg transition-opacity duration-150 disabled:opacity-60"
      >
        <SwapLabel id={busy ? 'busy' : waitMin > 0 ? 'wait' : step}>
          {busy ? (
            <>
              <Loader2 className="size-4 animate-spin" /> {step === 'code' ? 'Verifying…' : 'Signing in…'}
            </>
          ) : waitMin > 0 ? (
            `Try again in ${waitMin} min`
          ) : step === 'code' ? (
            'Verify and sign in'
          ) : (
            'Sign in'
          )}
        </SwapLabel>
      </button>

      {step === 'code' ? (
        <button
          type="button"
          onClick={backToCredentials}
          className="inline-flex items-center gap-1.5 text-[13.5px] text-ink-2 hover:text-ink"
        >
          <ArrowLeft className="size-3.5" /> Use a different account
        </button>
      ) : (
        <OAuthButtons next={next} />
      )}
    </form>
  );
}
