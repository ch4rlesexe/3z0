/**
 * Turn off a user's two-factor sign-in. Staff can't do it alone: the server
 * emails the user a 6-digit code, and the user has to read it back to staff.
 * POST /api/admin/users/:id/mfa-disable/request, then …/confirm {code}.
 */
import { useState } from 'react';
import { toast } from 'sonner';
import { Mail, ShieldOff } from 'lucide-react';
import { adminSend } from '../api';
import { Button, Notice, TextField } from '../../ui/kit';
import { errMsg } from './util';

export function MfaDisable({
  userId,
  pending,
  disabled,
  onDisabled,
}: {
  userId: number;
  /** A code was sent recently and may still be valid. */
  pending?: boolean;
  /** The viewer can't do this (no users.manage, or it's their own account). */
  disabled?: boolean;
  onDisabled: () => void;
}) {
  const [sending, setSending] = useState(false);
  const [sentUntil, setSentUntil] = useState<number | null>(null);
  const [code, setCode] = useState('');
  const [confirming, setConfirming] = useState(false);

  const send = async () => {
    setSending(true);
    try {
      const r = await adminSend<{ message?: string; expires_in_seconds?: number }>('POST', `/api/admin/users/${userId}/mfa-disable/request`);
      toast.success(r.message || 'Code sent to the user’s email.');
      setSentUntil(Date.now() + (Number(r.expires_in_seconds) || 900) * 1000);
    } catch (e) {
      toast.error(errMsg(e, 'Could not send the code.'));
    } finally {
      setSending(false);
    }
  };

  const confirm = async () => {
    const c = code.trim();
    if (!/^\d{6}$/.test(c)) {
      toast.error('Enter the 6-digit code the user received.');
      return;
    }
    setConfirming(true);
    try {
      const r = await adminSend<{ message?: string }>('POST', `/api/admin/users/${userId}/mfa-disable/confirm`, { code: c });
      toast.success(r.message || 'Two-factor authentication is off for this user.');
      setCode('');
      onDisabled();
    } catch (e) {
      toast.error(errMsg(e, 'Could not disable two-factor authentication.'));
    } finally {
      setConfirming(false);
    }
  };

  const minutes = sentUntil ? Math.max(1, Math.round((sentUntil - Date.now()) / 60000)) : 0;

  return (
    <div className="space-y-3">
      <p className="text-[13.5px] leading-relaxed text-ink-2">
        Two-factor authentication is on. Send a code to the user’s email; they read it back to you, and you enter it here.
      </p>
      {sentUntil ? (
        <Notice tone="brand">Code sent. It stays valid for about {minutes} minutes.</Notice>
      ) : pending ? (
        <Notice tone="warning">A code was sent recently and may still be valid (15 minutes).</Notice>
      ) : null}
      <Button size="sm" icon={<Mail className="size-4" />} busy={sending} disabled={disabled} onClick={send}>
        Send code to user’s email
      </Button>
      <div className="flex flex-wrap items-end gap-2">
        <TextField
          label="Code from the user"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void confirm();
            }
          }}
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="6-digit code"
          maxLength={6}
          disabled={disabled}
          wrapperClassName="w-40"
          className="font-mono tracking-[0.2em]"
        />
        <Button variant="danger" icon={<ShieldOff className="size-4" />} busy={confirming} disabled={disabled || code.length !== 6} onClick={confirm}>
          Disable two-factor
        </Button>
      </div>
    </div>
  );
}
