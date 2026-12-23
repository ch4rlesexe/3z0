import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Loader2, ShieldCheck, X } from 'lucide-react';
import { toast } from 'sonner';
import clsx from 'clsx';
import { login } from '../lib/api';
import { cancelAfterSignIn, runAfterSignIn } from '../lib/auth';
import { useStore } from '../lib/store';
import { EASE_OUT, SwapLabel } from './controls';
import { LogoMark } from './Art';

const field =
  'h-11 w-full rounded-xl bg-surface-2 px-3.5 text-[15px] text-ink outline-none ring-1 ring-line transition-shadow duration-150 placeholder:text-ink-3 focus:ring-2 focus:ring-brand-bright';

/**
 * Sign-in for the live API. If the server needs a captcha (Turnstile) this
 * prototype can't render one, so it says so and points at the main site: the
 * session cookie is shared across ports on the same host, so signing in there
 * works here too.
 */
export function SignInDialog() {
  const open = useStore((s) => s.signInOpen);
  const setOpen = useStore((s) => s.setSignInOpen);
  const setMe = useStore((s) => s.setMe);
  const reduce = useReducedMotion();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [needs2fa, setNeeds2fa] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; tone: 'error' | 'info' } | null>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  // Don't keep a password in memory after the dialog closes.
  useEffect(() => {
    if (open) return;
    const t = window.setTimeout(() => {
      setPassword('');
      setCode('');
      setNeeds2fa(false);
      setError(null);
      setBusy(false);
    }, 200);
    return () => window.clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (needs2fa) codeRef.current?.focus();
  }, [needs2fa]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const r = await login(email.trim(), password, needs2fa ? code.trim() : undefined);
    setBusy(false);
    if (r.ok) {
      setMe(r.user);
      setOpen(false);
      toast.success(`Signed in as ${r.user.displayName}`);
      runAfterSignIn();
      return;
    }
    if (r.reason === '2fa') {
      setNeeds2fa(true);
      setCode('');
      setError({ text: r.message, tone: needs2fa ? 'error' : 'info' });
      return;
    }
    setError({ text: r.message, tone: 'error' });
  };

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(o) => {
        if (!o) cancelAfterSignIn();
        setOpen(o);
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop fixed inset-0 z-50 bg-black/55" />
        <Dialog.Popup className="dialog-popup fixed left-1/2 top-1/2 z-50 w-[min(420px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 rounded-3xl bg-surface p-7 shadow-[var(--shadow-pop)] outline-none">
          <Dialog.Close
            aria-label="Close"
            className="pressable absolute right-4 top-4 grid size-8 place-items-center rounded-full text-ink-3 transition-colors duration-150 hover:bg-surface-2 hover:text-ink"
          >
            <X className="size-4" />
          </Dialog.Close>
          <LogoMark className="size-9 text-brand-bright" />
          <Dialog.Title className="display mt-5 text-[2.1rem] text-ink">Welcome back.</Dialog.Title>
          <Dialog.Description className="mt-1.5 text-[14.5px] leading-relaxed text-ink-2">
            Sign in to react, comment and follow.
          </Dialog.Description>

          <form onSubmit={submit} className="mt-6 space-y-3">
            <label className="block">
              <span className="mb-1.5 block text-[13px] text-ink-2">Email</span>
              <input
                type="email"
                inputMode="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={busy}
                className={field}
                placeholder="you@example.com"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-[13px] text-ink-2">Password</span>
              <input
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={busy}
                className={field}
              />
            </label>

            <AnimatePresence initial={false}>
              {needs2fa && (
                <motion.div
                  key="2fa"
                  initial={reduce ? { opacity: 0 } : { opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0, transition: { duration: 0.15, ease: EASE_OUT } }}
                  transition={{ duration: 0.24, ease: EASE_OUT }}
                  className="overflow-hidden"
                >
                  <label className="block pb-1">
                    <span className="mb-1.5 flex items-center gap-1.5 text-[13px] text-ink-2">
                      <ShieldCheck className="size-3.5" /> Authenticator code
                    </span>
                    <input
                      ref={codeRef}
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      required
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      disabled={busy}
                      className={clsx(field, 'font-mono tracking-[0.3em]')}
                      placeholder="123456"
                    />
                  </label>
                </motion.div>
              )}
            </AnimatePresence>

            <div aria-live="polite" className="min-h-0">
              <AnimatePresence initial={false} mode="popLayout">
                {error && (
                  <motion.p
                    key={error.text}
                    role={error.tone === 'error' ? 'alert' : undefined}
                    initial={{ opacity: 0, y: reduce ? 0 : -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, transition: { duration: 0.1 } }}
                    transition={{ duration: 0.2, ease: EASE_OUT }}
                    className={clsx('text-[13.5px] leading-snug', error.tone === 'error' ? 'text-danger' : 'text-ink-2')}
                  >
                    {error.text}
                  </motion.p>
                )}
              </AnimatePresence>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="pressable relative mt-1 grid h-11 w-full place-items-center rounded-full bg-ink text-[15px] font-medium text-bg transition-opacity duration-150 disabled:opacity-70"
            >
              <SwapLabel id={busy ? 'busy' : needs2fa ? 'verify' : 'in'}>
                {busy ? (
                  <>
                    <Loader2 className="size-4 animate-spin" /> Signing in…
                  </>
                ) : needs2fa ? (
                  'Verify and sign in'
                ) : (
                  'Sign in'
                )}
              </SwapLabel>
            </button>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
