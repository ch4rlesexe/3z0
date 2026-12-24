/** Account → Security: where this account is signed in, and signing those devices out. */
import { useEffect, useState } from 'react';
import { Monitor, Smartphone } from 'lucide-react';
import { toast } from 'sonner';
import { loadDevices, signOutDevice, signOutOtherDevices, type Device } from '../../lib/api-account';
import { fullDate, timeAgo } from '../../lib/format';
import { Badge, Button, useConfirm } from '../../ui/kit';
import { errorText } from './shared';

function describe(d: Device): string {
  return [
    d.method ? `Signed in with ${d.method === 'Password' ? 'password' : d.method}, ${fullDate(d.createdAt)}` : `Signed in ${fullDate(d.createdAt)}`,
    d.ip && `IP ${d.ip}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function Devices() {
  const confirm = useConfirm();
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [error, setError] = useState('');
  /** A device id, or "others". */
  const [busy, setBusy] = useState('');

  const load = () =>
    loadDevices()
      .then((rows) => {
        setDevices(rows);
        setError('');
      })
      .catch((e) => setError(errorText(e, 'Could not load your devices.')));
  useEffect(() => {
    void load();
  }, []);

  const run = async (key: string, action: () => Promise<void>, done: string) => {
    setBusy(key);
    try {
      await action();
      toast.success(done);
    } catch (e) {
      toast.error(errorText(e, 'Could not sign out. Try again.'));
    } finally {
      // Also after a failure: the device may have signed out in the meantime.
      await load();
      setBusy('');
    }
  };

  const signOutOthers = async () => {
    const { ok } = await confirm({
      title: 'Sign out all other devices?',
      body: 'You stay signed in here. Everywhere else needs your password again.',
      confirmLabel: 'Sign them out',
    });
    if (ok) await run('others', signOutOtherDevices, 'All other devices were signed out');
  };

  return (
    <section className="space-y-3" aria-labelledby="devices-heading">
      <h2 id="devices-heading" className="text-xl text-ink">
        Signed-in devices
      </h2>
      <p className="text-sm text-ink-2">If you don’t recognise one, sign it out and change your password.</p>

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}{' '}
          <button type="button" className="underline underline-offset-4" onClick={() => void load()}>
            Try again
          </button>
        </p>
      )}
      {!devices && !error && <p className="text-sm text-ink-3">Loading your devices…</p>}

      {devices && (
        <ul className="divide-y divide-line">
          {devices.map((d) => {
            const Icon = /iPhone|iPad|Android/.test(d.device) ? Smartphone : Monitor;
            return (
              <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                <Icon className="size-5 shrink-0 text-ink-3" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-[15px] text-ink">
                    {d.device}
                    {d.current ? <Badge tone="success">This device</Badge> : <span className="text-[13px] text-ink-3">Active {timeAgo(d.lastSeenAt)}</span>}
                  </p>
                  <p className="mt-0.5 break-words text-[13px] text-ink-3">{describe(d)}</p>
                </div>
                {!d.current && (
                  <Button
                    size="sm"
                    busy={busy === d.id}
                    disabled={!!busy}
                    aria-label={`Sign out ${d.device}`}
                    onClick={() => void run(d.id, () => signOutDevice(d.id), `${d.device} was signed out`)}
                  >
                    Sign out
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {devices && devices.length > 1 && (
        <Button busy={busy === 'others'} disabled={!!busy} onClick={() => void signOutOthers()}>
          Sign out all other devices
        </Button>
      )}
    </section>
  );
}
