/**
 * Turning on two-factor: prove it's you, scan the code, type the first one.
 * The server asks for the proof before it makes a secret, because whoever adds
 * the authenticator can lock everyone else out of the account.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { confirmTwoFactor, requestAccountCode, startTwoFactor } from '../../lib/api';
import { Button, TextField } from '../../ui/kit';
import { PasswordField } from './PasswordField';
import { errorText } from './shared';

type Step = { name: 'closed' } | { name: 'proof' } | { name: 'scan'; qr: string; secret: string };

const digits = (value: string) => value.replace(/\D/g, '').slice(0, 6);

export function TwoFactorSetup({ email, onEnabled }: { email: string; onEnabled: (backupCodes: string[]) => void }) {
  const [step, setStep] = useState<Step>({ name: 'closed' });
  const [proof, setProof] = useState('');
  /** Confirm with a code sent to the account's address, for accounts without a known password. */
  const [byCode, setByCode] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'email' | 'submit' | null>(null);
  const [error, setError] = useState('');
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (step.name === 'scan') codeRef.current?.focus();
  }, [step.name]);

  const close = () => {
    setStep({ name: 'closed' });
    setProof('');
    setByCode(false);
    setCode('');
    setError('');
  };

  const run = async (what: 'email' | 'submit', fallback: string, action: () => Promise<void>) => {
    if (busy) return;
    setBusy(what);
    setError('');
    try {
      await action();
    } catch (err) {
      setError(errorText(err, fallback));
    } finally {
      setBusy(null);
    }
  };

  const emailCode = () =>
    run('email', 'Could not send a code. Try again.', async () => {
      await requestAccountCode('two_factor');
      setByCode(true);
      setProof('');
      toast.success('Code sent', { description: `Check ${email}.` });
    });

  const start = (e: FormEvent) => {
    e.preventDefault();
    if (!proof.trim()) {
      setError(byCode ? 'Enter the code we emailed you.' : 'Enter your password.');
      return;
    }
    void run('submit', 'Could not start setup. Try again.', async () => {
      const r = await startTwoFactor(byCode ? { code: proof.trim() } : { password: proof });
      setProof('');
      setCode('');
      setStep({ name: 'scan', qr: r.qrDataUrl, secret: r.secret });
    });
  };

  const finish = (e: FormEvent) => {
    e.preventDefault();
    if (code.length !== 6) {
      setError('Enter the 6-digit code from your authenticator app.');
      return;
    }
    void run('submit', 'That code did not work. Try the next one.', async () => {
      const r = await confirmTwoFactor(code);
      toast.success(r.message || 'Two-factor authentication is on');
      onEnabled(r.backupCodes ?? []);
    });
  };

  if (step.name === 'closed') {
    return <Button onClick={() => setStep({ name: 'proof' })}>Set up authenticator</Button>;
  }

  if (step.name === 'proof') {
    return (
      <form onSubmit={start} className="space-y-3" noValidate>
        {byCode ? (
          <TextField
            label={`Code sent to ${email}`}
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="123456"
            className="max-w-48 font-mono tracking-[0.3em]"
            value={proof}
            onChange={(e) => {
              setProof(digits(e.target.value));
              setError('');
            }}
            error={error || undefined}
            disabled={!!busy}
          />
        ) : (
          <PasswordField
            label="Confirm your password"
            autoComplete="current-password"
            value={proof}
            onChange={(e) => {
              setProof(e.target.value);
              setError('');
            }}
            error={error || undefined}
            disabled={!!busy}
          />
        )}
        <button
          type="button"
          className="text-[13px] text-ink-2 underline decoration-line-strong underline-offset-4 hover:text-ink disabled:opacity-60"
          disabled={!!busy}
          onClick={() => {
            if (!byCode) {
              void emailCode();
              return;
            }
            setByCode(false);
            setProof('');
            setError('');
          }}
        >
          {busy === 'email' ? 'Sending a code…' : byCode ? 'Use my password instead' : 'No password? Email me a code'}
        </button>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" busy={busy === 'submit'} disabled={!!busy}>
            Continue
          </Button>
          <Button variant="ghost" onClick={close} disabled={!!busy}>
            Cancel
          </Button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={finish} className="space-y-3" noValidate>
      <p className="text-[14px] leading-relaxed text-ink-2">Scan this with your authenticator app, then enter the 6-digit code it shows.</p>
      <img src={step.qr} alt="Authenticator QR code" className="size-40 rounded-xl bg-white p-2" />
      <p className="text-[13px] text-ink-3">
        Can’t scan it? Type this key into the app: <span className="break-all font-mono text-ink-2">{step.secret}</span>
      </p>
      <TextField
        ref={codeRef}
        label="6-digit code"
        inputMode="numeric"
        autoComplete="one-time-code"
        placeholder="123456"
        className="max-w-48 font-mono tracking-[0.3em]"
        value={code}
        onChange={(e) => {
          setCode(digits(e.target.value));
          setError('');
        }}
        error={error || undefined}
        disabled={!!busy}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" busy={busy === 'submit'} disabled={!!busy}>
          Turn on
        </Button>
        <Button variant="ghost" onClick={close} disabled={!!busy}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
