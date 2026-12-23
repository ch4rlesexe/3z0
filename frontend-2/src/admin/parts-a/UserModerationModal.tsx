/**
 * Moderate one user: current restrictions, their punishment history, and the
 * actions (warn, mute, temp ban, ban, unmute, unban, clear warnings, hide all
 * content, remove two-factor). Every action needs users.ban on the server;
 * acting on yourself or (without superuser) on staff is refused there.
 */
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import clsx from 'clsx';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  EyeOff,
  Gavel,
  ShieldCheck,
  Undo2,
  Unlock,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { adminGet, adminSend } from '../api';
import { useAdmin } from '../AdminApp';
import { useStore } from '../../lib/store';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  formatDateTime,
  LoadingBlock,
  Modal,
  Notice,
  TextArea,
  TextField,
  useAsync,
  useConfirm,
  type Tone,
} from '../../ui/kit';
import type { AdminUser, Punishment } from './types';
import { MfaDisable } from './MfaDisable';
import { decode, errMsg, flag, inFuture } from './util';

const LABELS: Record<string, string> = {
  warning: 'Warning',
  ban: 'Permanent ban',
  temp_ban: 'Temporary ban',
  unban: 'Unbanned',
  mute: 'Muted',
  unmute: 'Unmuted',
  deactivate: 'Deactivated',
  temp_deactivate: 'Temporarily deactivated',
  reactivate: 'Reactivated',
  clear_warnings: 'Warnings cleared',
};

const ICONS: Record<string, ReactNode> = {
  warning: <AlertTriangle className="size-4" />,
  ban: <Ban className="size-4" />,
  temp_ban: <Clock className="size-4" />,
  unban: <Unlock className="size-4" />,
  mute: <VolumeX className="size-4" />,
  unmute: <Volume2 className="size-4" />,
};

function meta(p: Punishment): Record<string, unknown> {
  if (!p.metadata) return {};
  if (typeof p.metadata === 'object') return p.metadata as Record<string, unknown>;
  try {
    const v = JSON.parse(String(p.metadata));
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Whether a history entry still applies. The row's own expiry
 * (`expires_at`, or `metadata.expires_at` on older rows) decides
 * Active vs Expired; a later clearing action (unban, unmute,
 * clear_warnings, reactivate) marks it Cleared. Mirrors the old
 * panel's logic in admin-users.js, extended to mutes/deactivations.
 */
function entryStatus(p: Punishment, all: Punishment[], user: AdminUser | null): { label: string; tone: Tone } | null {
  const t = new Date(p.created_at).getTime();
  const later = (type: string) => all.some((h) => h.action_type === type && new Date(h.created_at).getTime() > t);
  const exp = p.expires_at || (meta(p).expires_at as string | undefined);
  const expired = !!exp && !inFuture(exp);
  switch (p.action_type) {
    case 'ban':
      if (later('unban')) return { label: 'Cleared', tone: 'neutral' };
      return flag(user?.is_banned) && !user?.ban_expires_at ? { label: 'Active', tone: 'danger' } : { label: 'Expired', tone: 'neutral' };
    case 'temp_ban':
      if (later('unban')) return { label: 'Cleared', tone: 'neutral' };
      return !expired && inFuture(exp) && flag(user?.is_banned) ? { label: 'Active', tone: 'danger' } : { label: 'Expired', tone: 'neutral' };
    case 'mute':
      if (later('unmute')) return { label: 'Cleared', tone: 'neutral' };
      if (expired) return { label: 'Expired', tone: 'neutral' };
      return flag(user?.is_muted) ? { label: 'Active', tone: 'warning' } : { label: 'Expired', tone: 'neutral' };
    case 'warning':
      return later('clear_warnings') ? { label: 'Cleared', tone: 'neutral' } : { label: 'Active', tone: 'warning' };
    case 'deactivate':
      if (later('reactivate')) return { label: 'Cleared', tone: 'neutral' };
      return flag(user?.is_deactivated) ? { label: 'Active', tone: 'danger' } : { label: 'Cleared', tone: 'neutral' };
    case 'temp_deactivate':
      if (later('reactivate')) return { label: 'Cleared', tone: 'neutral' };
      if (expired) return { label: 'Expired', tone: 'neutral' };
      return flag(user?.is_deactivated) ? { label: 'Active', tone: 'danger' } : { label: 'Expired', tone: 'neutral' };
    case 'unban':
    case 'unmute':
    case 'clear_warnings':
    case 'reactivate':
      return { label: 'Completed', tone: 'success' };
    default:
      return null;
  }
}

function Card({ title, icon, desc, tone, children }: { title: string; icon: ReactNode; desc: string; tone?: 'danger' | 'warning' | 'success'; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-surface-2/60 p-4 ring-1 ring-line">
      <div className="flex items-start gap-3">
        <span
          className={clsx(
            'grid size-8 shrink-0 place-items-center rounded-xl',
            tone === 'danger' && 'bg-danger/14 text-[#ff8f93]',
            tone === 'warning' && 'bg-[#f5b544]/14 text-[#f8cd7c]',
            tone === 'success' && 'bg-[#3ccf91]/14 text-[#7ee2b5]',
            !tone && 'bg-surface-3 text-ink-2',
          )}
          aria-hidden="true"
        >
          {icon}
        </span>
        <div className="min-w-0">
          <h4 className="text-[14.5px] font-medium text-ink">{title}</h4>
          <p className="mt-0.5 text-[12.5px] leading-relaxed text-ink-3">{desc}</p>
        </div>
      </div>
      <div className="mt-auto space-y-3">{children}</div>
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="font-mono text-[11px] uppercase tracking-[0.16em] text-ink-3">{title}</h3>
      <div className="grid gap-3 sm:grid-cols-2">{children}</div>
    </section>
  );
}

export function UserModerationModal({
  target,
  onClose,
  onChanged,
}: {
  target: { id: number; username: string } | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  return (
    <Modal
      open={!!target}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      size="xl"
      title="Moderate user"
      description={target ? `@${target.username}` : undefined}
      footer={
        <Button variant="ghost" onClick={onClose}>
          Done
        </Button>
      }
    >
      {target && <ModerationBody key={target.id} userId={target.id} username={target.username} onChanged={onChanged} />}
    </Modal>
  );
}

function ModerationBody({ userId, username, onChanged }: { userId: number; username: string; onChanged: () => void }) {
  const { can } = useAdmin();
  const confirm = useConfirm();
  const me = useStore((s) => s.me);
  const isSelf = !!me?.userId && me.userId === String(userId);
  const allowed = can('users.ban') && !isSelf;

  const { data, error, loading, reload } = useAsync(async () => {
    const [h, u] = await Promise.all([
      adminGet<{ punishments?: Punishment[] }>(`/api/admin/users/${userId}/punishment-history?limit=100`),
      adminGet<{ user: AdminUser }>(`/api/admin/users/${userId}`),
    ]);
    return { history: h.punishments ?? [], user: u.user };
  }, [userId]);

  const [busy, setBusy] = useState<string | null>(null);
  const [warnReason, setWarnReason] = useState('');
  const [muteHours, setMuteHours] = useState('');
  const [muteReason, setMuteReason] = useState('');
  const [banHours, setBanHours] = useState('24');
  const [banReason, setBanReason] = useState('');
  const [permReason, setPermReason] = useState('');

  const run = async (key: string, path: string, body: unknown, done: string, after?: () => void) => {
    setBusy(key);
    try {
      await adminSend('POST', `/api/admin/users/${userId}/${path}`, body);
      toast.success(done);
      after?.();
      reload();
      onChanged();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  if (error && !data) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <LoadingBlock rows={6} />;

  const { user, history } = data;
  const banned = flag(user.is_banned);
  const tempBanned = banned && inFuture(user.ban_expires_at);
  const permBanned = banned && !user.ban_expires_at;
  const muted = flag(user.is_muted) && (!user.mute_expires_at || inFuture(user.mute_expires_at));
  const warnings = history.filter((h) => h.action_type === 'warning').length;

  const warn = () => {
    if (!warnReason.trim()) {
      toast.error('Give a reason for the warning.');
      return;
    }
    void run('warn', 'warn', { reason: warnReason.trim() }, 'Warning issued.', () => setWarnReason(''));
  };

  const mute = async () => {
    const h = muteHours.trim() === '' ? null : Number(muteHours);
    if (h != null && (!Number.isInteger(h) || h < 1 || h > 43800)) {
      toast.error('Mute length must be 1 to 43800 hours, or empty for no end.');
      return;
    }
    const r = await confirm({
      title: 'Mute this user?',
      body: `@${username} can still sign in and read, but can’t comment, post on walls or react ${h ? `for ${h} hours` : 'until someone unmutes them'}.`,
      confirmLabel: 'Mute',
      tone: 'danger',
    });
    if (!r.ok) return;
    void run('mute', 'mute', { reason: muteReason.trim(), duration_hours: h }, 'User muted.', () => {
      setMuteHours('');
      setMuteReason('');
    });
  };

  const tempBan = async () => {
    const h = Number(banHours);
    if (!Number.isInteger(h) || h < 1 || h > 8760) {
      toast.error('Ban length must be 1 to 8760 hours.');
      return;
    }
    if (!banReason.trim()) {
      toast.error('Give a reason for the ban.');
      return;
    }
    const r = await confirm({
      title: 'Temporarily ban this user?',
      body: `@${username} is signed out and can’t sign in for ${h} hours.`,
      confirmLabel: 'Ban',
      tone: 'danger',
    });
    if (!r.ok) return;
    void run('temp', 'temp-ban', { reason: banReason.trim(), duration_hours: h }, `Banned for ${h} hours.`, () => setBanReason(''));
  };

  const permBan = async () => {
    if (!permReason.trim()) {
      toast.error('Give a reason for the ban.');
      return;
    }
    const r = await confirm({
      title: 'Ban this user permanently?',
      body: `@${username} is signed out and can’t sign in until someone unbans them.`,
      confirmLabel: 'Ban permanently',
      tone: 'danger',
    });
    if (!r.ok) return;
    void run('ban', 'ban', { reason: permReason.trim() }, 'User banned.', () => setPermReason(''));
  };

  const simple = async (key: string, path: string, title: string, body: string, label: string, done: string, danger = false) => {
    const r = await confirm({ title, body, confirmLabel: label, tone: danger ? 'danger' : 'primary' });
    if (r.ok) void run(key, path, {}, done);
  };

  const hideAll = async () => {
    const r = await confirm({
      title: 'Hide everything this user posted?',
      body: `All of @${username}’s posts go back to draft, and all their comments and wall messages are hidden. There is no single undo.`,
      confirmLabel: 'Hide all content',
      tone: 'danger',
      typeToConfirm: username,
    });
    if (r.ok) void run('hide', 'hide-content', {}, 'All of their content is hidden.');
  };

  const dis = !allowed || busy != null;

  return (
    <div className="space-y-7">
      {isSelf && <Notice tone="warning">This is your own account. The server refuses moderation actions on yourself.</Notice>}
      {!can('users.ban') && <Notice>Moderation actions need the users.ban permission.</Notice>}

      {/* Where they stand now */}
      <div className="space-y-2" aria-live="polite">
        {tempBanned && (
          <Notice tone="danger">
            <strong className="font-medium">Temporarily banned</strong> until {formatDateTime(user.ban_expires_at)}.
            {user.ban_reason && <> Reason: {decode(user.ban_reason)}</>}
          </Notice>
        )}
        {permBanned && (
          <Notice tone="danger">
            <strong className="font-medium">Permanently banned.</strong>
            {user.ban_reason && <> Reason: {decode(user.ban_reason)}</>}
          </Notice>
        )}
        {banned && !tempBanned && !permBanned && (
          <Notice>The last temporary ban expired {formatDateTime(user.ban_expires_at)}; it lifts at their next sign-in.</Notice>
        )}
        {muted && (
          <Notice tone="warning">
            <strong className="font-medium">Muted</strong> {user.mute_expires_at ? `until ${formatDateTime(user.mute_expires_at)}` : 'with no end date'}.
            {user.mute_reason && <> Reason: {decode(user.mute_reason)}</>}
          </Notice>
        )}
        {warnings > 0 && (
          <Notice tone="warning">
            <strong className="font-medium">
              {warnings} {warnings === 1 ? 'warning' : 'warnings'}
            </strong>{' '}
            on record.
          </Notice>
        )}
        {!banned && !muted && warnings === 0 && (
          <Notice tone="success">
            <span className="inline-flex items-center gap-2">
              <CheckCircle2 className="size-4" aria-hidden="true" /> No restrictions or warnings.
            </span>
          </Notice>
        )}
      </div>

      {/* History */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h3 className="font-mono text-[11px] uppercase tracking-[0.16em] text-ink-3">Punishment history</h3>
          {loading && <span className="text-[12px] text-ink-3">Refreshing…</span>}
        </div>
        {history.length === 0 ? (
          <div className="rounded-2xl ring-1 ring-line">
            <EmptyState icon={<ShieldCheck className="size-5" />} title="No punishment history" className="py-8" />
          </div>
        ) : (
          <ul className="thin-scroll max-h-72 divide-y divide-line overflow-y-auto rounded-2xl ring-1 ring-line">
            {history.map((p) => {
              const st = entryStatus(p, history, user);
              const reason = decode(p.reason || (meta(p).reason as string | undefined) || '');
              return (
                <li key={p.id} className="flex items-start gap-3 px-4 py-3">
                  <span className="mt-0.5 text-ink-3" aria-hidden="true">
                    {ICONS[p.action_type] ?? <Gavel className="size-4" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[14px] text-ink">
                      {LABELS[p.action_type] ?? p.action_type}
                      {p.duration_hours ? <span className="text-ink-3"> · {Number(p.duration_hours)} h</span> : null}
                    </p>
                    <p className="mt-0.5 break-words text-[13px] text-ink-2">{reason || <span className="text-ink-3">No reason given</span>}</p>
                    <p className="mt-1 text-[12px] text-ink-3">
                      {formatDateTime(p.created_at)} · by {decode(p.admin_display_name || p.admin_username) || 'staff'}
                      {p.expires_at && <> · ends {formatDateTime(p.expires_at)}</>}
                    </p>
                  </div>
                  {st && <Badge tone={st.tone}>{st.label}</Badge>}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <Group title="Restrictions">
        <Card title="Warn" icon={<AlertTriangle className="size-4" />} tone="warning" desc="A formal warning. The user is notified and it goes on their record.">
          <TextArea label="Reason" rows={2} value={warnReason} onChange={(e) => setWarnReason(e.target.value)} disabled={!allowed} placeholder="What did they do?" />
          <Button size="sm" variant="secondary" className="w-full" busy={busy === 'warn'} disabled={dis} onClick={warn}>
            Issue warning
          </Button>
        </Card>
        <Card title="Mute" icon={<VolumeX className="size-4" />} tone="warning" desc="They can browse but can’t comment, post on walls, reply or react.">
          <TextField
            label="Length in hours"
            type="number"
            min={1}
            max={43800}
            inputMode="numeric"
            placeholder="Empty for no end"
            value={muteHours}
            onChange={(e) => setMuteHours(e.target.value)}
            disabled={!allowed}
          />
          <TextArea label="Reason (optional)" rows={2} value={muteReason} onChange={(e) => setMuteReason(e.target.value)} disabled={!allowed} maxLength={255} />
          <Button size="sm" variant="secondary" className="w-full" busy={busy === 'mute'} disabled={dis} onClick={mute}>
            Mute
          </Button>
        </Card>
        <Card title="Temporary ban" icon={<Clock className="size-4" />} tone="danger" desc="Signs them out and blocks sign-in until the ban runs out.">
          <TextField
            label="Length in hours"
            type="number"
            min={1}
            max={8760}
            inputMode="numeric"
            value={banHours}
            onChange={(e) => setBanHours(e.target.value)}
            disabled={!allowed}
          />
          <TextArea label="Reason" rows={2} value={banReason} onChange={(e) => setBanReason(e.target.value)} disabled={!allowed} />
          <Button size="sm" variant="danger" className="w-full" busy={busy === 'temp'} disabled={dis} onClick={tempBan}>
            Ban temporarily
          </Button>
        </Card>
        <Card title="Permanent ban" icon={<Ban className="size-4" />} tone="danger" desc="Signs them out and blocks sign-in with no end date.">
          <TextArea label="Reason" rows={2} value={permReason} onChange={(e) => setPermReason(e.target.value)} disabled={!allowed} />
          <Button size="sm" variant="danger" className="w-full" busy={busy === 'ban'} disabled={dis} onClick={permBan}>
            Ban permanently
          </Button>
        </Card>
      </Group>

      <Group title="Restore">
        <Card title="Unmute" icon={<Volume2 className="size-4" />} tone="success" desc={muted ? 'Lift the posting restriction now.' : 'They aren’t muted.'}>
          <Button
            size="sm"
            variant="secondary"
            className="w-full"
            busy={busy === 'unmute'}
            disabled={dis || !flag(user.is_muted)}
            onClick={() => simple('unmute', 'unmute', 'Unmute this user?', `@${username} can comment and react again.`, 'Unmute', 'User unmuted.')}
          >
            Unmute
          </Button>
        </Card>
        <Card title="Unban" icon={<Unlock className="size-4" />} tone="success" desc={banned ? 'Let them sign in again.' : 'They aren’t banned.'}>
          <Button
            size="sm"
            variant="secondary"
            className="w-full"
            busy={busy === 'unban'}
            disabled={dis || !banned}
            onClick={() => simple('unban', 'unban', 'Unban this user?', `@${username} can sign in again.`, 'Unban', 'User unbanned.')}
          >
            Unban
          </Button>
        </Card>
        <Card title="Clear warnings" icon={<Undo2 className="size-4" />} desc={warnings ? `Delete all ${warnings} from their record.` : 'No warnings on record.'}>
          <Button
            size="sm"
            variant="secondary"
            className="w-full"
            busy={busy === 'clear'}
            disabled={dis || warnings === 0}
            onClick={() =>
              simple(
                'clear',
                'clear-warnings',
                'Clear all warnings?',
                `Every warning on @${username}’s record is deleted. This can’t be undone.`,
                'Clear warnings',
                'Warnings cleared.',
                true,
              )
            }
          >
            Clear all warnings
          </Button>
        </Card>
      </Group>

      <Group title="Content and security">
        <Card title="Hide all content" icon={<EyeOff className="size-4" />} tone="danger" desc="Posts become drafts; comments and wall messages are hidden.">
          <Button size="sm" variant="danger" className="w-full" busy={busy === 'hide'} disabled={dis} onClick={hideAll}>
            Hide all content
          </Button>
        </Card>
        {user.totp_enabled && (
          <Card title="Remove two-factor" icon={<ShieldCheck className="size-4" />} desc="For a user locked out of their authenticator.">
            <MfaDisable
              userId={user.id}
              pending={user.admin_mfa_disable_pending}
              disabled={!can('users.manage') || isSelf}
              onDisabled={() => {
                reload();
                onChanged();
              }}
            />
          </Card>
        )}
      </Group>
    </div>
  );
}
