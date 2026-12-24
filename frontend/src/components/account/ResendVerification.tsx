/** Asks for a new "confirm your email" link. */
import { useEffect, useState, type FormEvent } from 'react';
import { resendVerification } from '../../lib/api-account';
import { Button, TextField } from '../../ui/kit';
import { errorText } from './shared';

const WAIT_SECONDS = 60;

function useResend() {
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (wait <= 0) return;
    const t = window.setTimeout(() => setWait((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [wait]);

  const resend = async (email: string) => {
    if (busy || wait > 0) return;
    setBusy(true);
    setStatus(null);
    try {
      setStatus({ ok: true, text: (await resendVerification(email)) || 'If that address needs confirming, a new link is on its way.' });
      setWait(WAIT_SECONDS);
    } catch (e) {
      setStatus({ ok: false, text: errorText(e, 'Could not send a new link. Try again in a moment.') });
    } finally {
      setBusy(false);
    }
  };

  const label = busy ? 'Sending…' : wait > 0 ? `Send again in ${wait} s` : status?.ok ? 'Send again' : 'Send a new link';
  return { resend, busy, waiting: wait > 0, label, status };
}

function Status({ status }: { status: { ok: boolean; text: string } | null }) {
  return (
    <div aria-live="polite">
      {status && <p className={`mt-2 text-[13.5px] leading-relaxed ${status.ok ? 'text-ink-2' : 'text-danger'}`}>{status.text}</p>}
    </div>
  );
}

/** A button, for when the address is known. Safe inside another form. */
export function ResendVerificationButton({ email }: { email: string }) {
  const { resend, busy, waiting, label, status } = useResend();
  return (
    <div>
      <Button size="sm" busy={busy} disabled={waiting} onClick={() => void resend(email)}>
        {label}
      </Button>
      <Status status={status} />
    </div>
  );
}

/** Asks for the address first. */
export function ResendVerificationForm() {
  const { resend, busy, waiting, label, status } = useResend();
  const [email, setEmail] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void resend(email.trim());
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <TextField
        label="Email"
        type="email"
        inputMode="email"
        autoComplete="email"
        required
        placeholder="you@example.com"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        disabled={busy}
      />
      <Button type="submit" variant="primary" size="lg" className="w-full" busy={busy} disabled={waiting}>
        {label}
      </Button>
      <Status status={status} />
    </form>
  );
}
