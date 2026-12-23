/**
 * /setup — the first-run wizard: create the first admin account and name the
 * site. It only works while no admin exists; the server decides (GET
 * /api/setup/status) and asks for the SETUP_SECRET from .env when required.
 * Same fields and checks as the original setup page.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { CheckCircle2, Rocket } from 'lucide-react';
import { ApiError } from '../lib/api';
import { getSetupStatus, runSetup, type SetupStatus } from '../lib/api-site';
import { Link, paths, useRouter } from '../lib/router';
import { Button, Notice, Spinner, TextField } from '../ui/kit';
import { PasswordField, PasswordMeter, passwordProblem } from '../components/account/PasswordField';
import { LogoMark } from '../components/Art';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Phase =
  | { kind: 'checking' }
  | { kind: 'starting'; hint: string }
  | { kind: 'offline' }
  | { kind: 'blocked'; hint: string }
  | { kind: 'ready'; status: SetupStatus }
  | { kind: 'complete' }
  | { kind: 'done'; message: string };

type Errors = Partial<Record<'username' | 'email' | 'password' | 'confirm' | 'siteName' | 'siteTagline' | 'secret', string>>;

function SectionLabel({ children }: { children: string }) {
  return <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-ink-3">{children}</p>;
}

export function SetupPage() {
  const { navigate } = useRouter();
  const [phase, setPhase] = useState<Phase>({ kind: 'checking' });
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [siteName, setSiteName] = useState('3Z0');
  const [siteTagline, setSiteTagline] = useState('');
  const [secret, setSecret] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const timer = useRef(0);
  const alive = useRef(true);
  const formRef = useRef<HTMLFormElement>(null);

  const toLogin = useCallback(() => navigate(paths.login(), { replace: true }), [navigate]);

  const check = useCallback(async () => {
    window.clearTimeout(timer.current);
    try {
      const s = await getSetupStatus();
      if (!alive.current) return;
      if (s.setupComplete) {
        setPhase({ kind: 'complete' });
        timer.current = window.setTimeout(toLogin, 1600);
      } else if (s.setupPendingProbe) {
        setPhase({ kind: 'starting', hint: s.hint || 'The server is still starting…' });
        timer.current = window.setTimeout(() => void check(), 1200);
      } else if (!s.setupReady) {
        setPhase({ kind: 'blocked', hint: s.hint || 'Setup is not ready yet. Check your .env file and restart the server.' });
      } else {
        setPhase({ kind: 'ready', status: s });
      }
    } catch {
      if (!alive.current) return;
      setPhase({ kind: 'offline' });
      timer.current = window.setTimeout(() => void check(), 2000);
    }
  }, [toLogin]);

  useEffect(() => {
    alive.current = true;
    void check();
    return () => {
      alive.current = false;
      window.clearTimeout(timer.current);
    };
  }, [check]);

  const lowerUser = username.trim().toLowerCase();
  const pwProblem = passwordProblem(password, { username: lowerUser, email: email.trim() });
  const secretRequired = phase.kind === 'ready' && phase.status.setupSecretRequired;

  const validate = (): Errors => {
    const e: Errors = {};
    if (lowerUser.length < 3) e.username = 'Username must be at least 3 characters.';
    else if (lowerUser.length > 50) e.username = 'Username must be 50 characters or fewer.';
    else if (!/^[a-z0-9_]+$/.test(lowerUser)) e.username = 'Use only lowercase letters, numbers and underscores.';
    if (!email.trim() || !EMAIL_RE.test(email.trim())) e.email = 'Please enter a valid email address.';
    if (pwProblem) e.password = pwProblem;
    if (!confirm) e.confirm = 'Type the password again.';
    else if (confirm !== password) e.confirm = 'Passwords do not match.';
    if (siteName.trim().length > 100) e.siteName = 'Site name must be 100 characters or fewer.';
    if (siteTagline.trim().length > 200) e.siteTagline = 'Tagline must be 200 characters or fewer.';
    if (secretRequired && !secret.trim()) e.secret = 'Paste the SETUP_SECRET value from your .env file.';
    return e;
  };

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (busy || phase.kind !== 'ready') return;
    setFormError('');
    setUsername(lowerUser);
    const e = validate();
    setErrors(e);
    const first = (Object.keys(e) as (keyof Errors)[])[0];
    if (first) {
      formRef.current?.querySelector<HTMLElement>(`#setup-${first}`)?.focus();
      return;
    }
    setBusy(true);
    try {
      const message = await runSetup({
        username: lowerUser,
        email: email.trim(),
        password,
        siteName: siteName.trim() || '3Z0',
        siteTagline: siteTagline.trim(),
        ...(secretRequired ? { setup_secret: secret.trim() } : {}),
      });
      if (!alive.current) return;
      setPassword('');
      setConfirm('');
      setSecret('');
      setPhase({ kind: 'done', message });
      timer.current = window.setTimeout(toLogin, 1600);
    } catch (err) {
      if (!alive.current) return;
      const msg = err instanceof ApiError ? err.message : 'Setup failed. Please try again.';
      if (err instanceof ApiError && err.status === 403 && /already been completed/i.test(msg)) {
        setPhase({ kind: 'complete' });
        timer.current = window.setTimeout(toLogin, 1600);
        return;
      }
      if (err instanceof ApiError && err.status === 403 && /secret/i.test(msg)) {
        setErrors({ secret: msg });
        formRef.current?.querySelector<HTMLElement>('#setup-secret')?.focus();
        return;
      }
      setFormError(msg);
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  let body;
  if (phase.kind === 'checking' || phase.kind === 'starting') {
    body = (
      <div role="status" className="flex items-center gap-3 rounded-xl bg-surface-2 px-4 py-3.5 text-[14px] text-ink-2 ring-1 ring-line">
        <Spinner className="size-4" label="Checking" />
        {phase.kind === 'checking' ? 'Checking setup status…' : phase.hint}
      </div>
    );
  } else if (phase.kind === 'offline') {
    body = (
      <Notice tone="warning">
        <span role="status">Could not reach the server. Make sure it is running; this page will keep trying.</span>
      </Notice>
    );
  } else if (phase.kind === 'blocked') {
    body = (
      <div className="space-y-4">
        <Notice tone="warning">
          <span role="status">{phase.hint}</span>
        </Notice>
        <Button onClick={() => void check()}>Check again</Button>
      </div>
    );
  } else if (phase.kind === 'complete' || phase.kind === 'done') {
    body = (
      <div role="status" className="flex flex-col items-start">
        <span className="grid size-12 place-items-center rounded-2xl bg-[#3ccf91]/14 text-[#7ee2b5]" aria-hidden="true">
          <CheckCircle2 className="size-6" />
        </span>
        <p className="mt-4 text-[16px] text-ink">
          {phase.kind === 'done' ? phase.message : 'Setup is already complete. You can sign in.'}
        </p>
        <p className="mt-1 text-[14px] text-ink-3">Taking you to sign in…</p>
        <Link
          to={paths.login()}
          className="pressable mt-6 inline-flex h-11 items-center rounded-full bg-ink px-5 text-[15px] font-medium text-bg transition-colors hover:bg-white"
        >
          Sign in now
        </Link>
      </div>
    );
  } else {
    const hint = phase.status.hint;
    body = (
      <form ref={formRef} onSubmit={submit} noValidate className="space-y-8">
        {hint && <p className="text-[14px] leading-relaxed text-ink-3">{hint}</p>}
        {formError && (
          <Notice tone="danger">
            <span role="alert">{formError}</span>
          </Notice>
        )}

        <fieldset className="space-y-5">
          <legend className="mb-4">
            <SectionLabel>Admin account</SectionLabel>
          </legend>
          <TextField
            id="setup-username"
            label="Username"
            placeholder="site_admin"
            autoComplete="username"
            autoCapitalize="off"
            spellCheck={false}
            autoFocus
            maxLength={50}
            required
            value={username}
            onChange={(e) => {
              setUsername(e.target.value.toLowerCase());
              if (errors.username) setErrors((x) => ({ ...x, username: undefined }));
            }}
            error={errors.username}
            hint="Lowercase letters, numbers and underscores, at least 3 characters."
          />
          <TextField
            id="setup-email"
            label="Email"
            type="email"
            inputMode="email"
            placeholder="you@example.com"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (errors.email) setErrors((x) => ({ ...x, email: undefined }));
            }}
            error={errors.email}
          />
          <PasswordField
            id="setup-password"
            label="Password"
            autoComplete="new-password"
            maxLength={128}
            required
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (errors.password) setErrors((x) => ({ ...x, password: undefined }));
            }}
            error={errors.password}
            aria-describedby="setup-password-meter"
            below={<PasswordMeter id="setup-password-meter" password={password} problem={pwProblem} />}
          />
          <PasswordField
            id="setup-confirm"
            label="Confirm password"
            autoComplete="new-password"
            maxLength={128}
            required
            value={confirm}
            onChange={(e) => {
              setConfirm(e.target.value);
              if (errors.confirm) setErrors((x) => ({ ...x, confirm: undefined }));
            }}
            error={errors.confirm}
            hint={confirm ? (confirm === password ? 'Passwords match.' : 'Passwords do not match.') : undefined}
          />
        </fieldset>

        <fieldset className="space-y-5 border-t border-line pt-8">
          <legend className="mb-4 float-left w-full">
            <SectionLabel>Site details</SectionLabel>
          </legend>
          <TextField
            id="setup-siteName"
            label="Site name"
            placeholder="3Z0"
            maxLength={100}
            value={siteName}
            onChange={(e) => setSiteName(e.target.value)}
            error={errors.siteName}
            hint="Shown in the navigation and page titles."
            wrapperClassName="clear-both"
          />
          <TextField
            id="setup-siteTagline"
            label={
              <>
                Tagline <span className="text-ink-3">(optional)</span>
              </>
            }
            placeholder="Modern blog platform"
            maxLength={200}
            value={siteTagline}
            onChange={(e) => setSiteTagline(e.target.value)}
            error={errors.siteTagline}
          />
        </fieldset>

        {secretRequired && (
          <fieldset className="space-y-5 border-t border-line pt-8">
            <legend className="mb-4 float-left w-full">
              <SectionLabel>Server secret</SectionLabel>
            </legend>
            <PasswordField
              id="setup-secret"
              label="Setup secret"
              placeholder="Paste SETUP_SECRET from .env"
              autoComplete="off"
              required
              value={secret}
              onChange={(e) => {
                setSecret(e.target.value);
                if (errors.secret) setErrors((x) => ({ ...x, secret: undefined }));
              }}
              error={errors.secret}
              wrapperClassName="clear-both"
              hint={
                <>
                  From <code className="font-mono text-ink-2">SETUP_SECRET</code> in your <code className="font-mono text-ink-2">.env</code>{' '}
                  (printed at the end of <code className="font-mono text-ink-2">npm run setup</code>).
                </>
              }
            />
          </fieldset>
        )}

        <Button type="submit" variant="primary" size="lg" className="w-full" busy={busy} icon={busy ? undefined : <Rocket className="size-4" />}>
          {busy ? 'Setting up…' : 'Create admin and launch'}
        </Button>
      </form>
    );
  }

  return (
    <div className="mx-auto max-w-[560px] px-5 pb-24 pt-10 sm:pt-16">
      <div className="rounded-3xl bg-surface p-6 ring-1 ring-line shadow-[var(--shadow)] sm:p-10">
        <LogoMark draw className="size-12 text-brand-bright" />
        <h1 className="display mt-6 text-[clamp(2.4rem,6vw,3.2rem)] leading-[1.02] text-ink">Welcome to 3Z0.</h1>
        <p className="mt-3 text-[15px] leading-relaxed text-ink-2">Create your admin account to finish installing the platform.</p>
        <div className="mt-8">{body}</div>
      </div>
      <p className="mt-6 text-center text-[13px] text-ink-3">This wizard only runs once, when no admin account exists yet.</p>
    </div>
  );
}
