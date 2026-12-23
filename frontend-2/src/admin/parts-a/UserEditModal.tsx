/**
 * Edit a user: profile, picture, status (ban, deactivate, archive), email
 * verification, profile wall, roles, password reset, and two-factor removal.
 *
 * Save runs in the old panel's order: picture upload, PUT /users/:id, the
 * wall lock, then the role changes one by one. Each role change is checked
 * and reported on its own, so a refused privileged role is never silent.
 */
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import clsx from 'clsx';
import { Check, KeyRound, MailCheck, Upload, X } from 'lucide-react';
import { adminForm, adminGet, adminSend } from '../api';
import { useAdmin } from '../AdminApp';
import { useStore } from '../../lib/store';
import {
  Avatar,
  Badge,
  Button,
  ErrorState,
  LoadingBlock,
  Modal,
  Notice,
  Select,
  Switch,
  TextArea,
  TextField,
  useAsync,
  useConfirm,
} from '../../ui/kit';
import type { AdminUser, Role } from './types';
import { MfaDisable } from './MfaDisable';
import { avatarSrc, decode, errMsg, flag, inFuture, safeColor } from './util';

type Status = 'active' | 'banned' | 'temp_banned' | 'deactivated' | 'archived';

const STATUS_OPTIONS: { value: Status; label: string }[] = [
  { value: 'active', label: 'Active' },
  { value: 'banned', label: 'Permanent ban' },
  { value: 'temp_banned', label: 'Temporary ban' },
  { value: 'deactivated', label: 'Deactivated' },
  { value: 'archived', label: 'Archived' },
];

const BIO_MAX = 500;
const PICTURE_MAX = 5 * 1024 * 1024;
const PICTURE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];

export function statusOf(u: AdminUser): Status {
  if (flag(u.is_archived)) return 'archived';
  if (flag(u.is_banned)) return u.ban_expires_at ? 'temp_banned' : 'banned';
  if (flag(u.is_deactivated)) return 'deactivated';
  return 'active';
}

/** Mirrors lib/password-strength.js (the server also refuses common passwords). */
export function checkPassword(pw: string, ctx: { username?: string; email?: string }): string | null {
  if (pw.length < 8) return 'Password must be at least 8 characters.';
  if (!/[a-z]/.test(pw)) return 'Password must contain at least one lowercase letter.';
  if (!/[A-Z]/.test(pw)) return 'Password must contain at least one uppercase letter.';
  if (!/[0-9]/.test(pw)) return 'Password must contain at least one number.';
  const lower = pw.toLowerCase();
  const u = (ctx.username ?? '').toLowerCase();
  if (u.length >= 3 && lower.includes(u)) return 'Password must not contain the username.';
  const local = (ctx.email ?? '').split('@')[0]!.toLowerCase();
  if (local.length >= 3 && lower.includes(local)) return 'Password must not contain the email address.';
  return null;
}

export function UserEditModal({
  userId,
  roles,
  onClose,
  onChanged,
}: {
  userId: number | null;
  roles: Role[];
  onClose: () => void;
  /** Something was saved: refresh the list. */
  onChanged: () => void;
}) {
  const { can } = useAdmin();
  const [saving, setSaving] = useState(false);
  const { data, error, reload } = useAsync(
    async () => (userId == null ? null : (await adminGet<{ user: AdminUser }>(`/api/admin/users/${userId}`)).user),
    [userId],
  );
  const user = data && Number(data.id) === userId ? data : null;
  const canSave = can('users.manage') || can('users.manage_roles');

  return (
    <Modal
      open={userId != null}
      onOpenChange={(o) => {
        if (!o && !saving) onClose();
      }}
      size="lg"
      title="Edit user"
      description={user ? `@${decode(flag(user.is_archived) ? user.archived_username || user.username : user.username)}` : undefined}
      footer={
        user ? (
          <>
            <Button variant="ghost" onClick={onClose} disabled={saving}>
              {canSave ? 'Cancel' : 'Close'}
            </Button>
            {canSave && (
              <Button type="submit" form="admin-user-edit" variant="primary" busy={saving}>
                Save changes
              </Button>
            )}
          </>
        ) : undefined
      }
    >
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !user ? (
        <LoadingBlock rows={8} />
      ) : (
        <UserEditForm
          key={user.id}
          user={user}
          roles={roles}
          saving={saving}
          setSaving={setSaving}
          reload={reload}
          onChanged={onChanged}
          onDone={() => {
            onChanged();
            onClose();
          }}
        />
      )}
    </Modal>
  );
}

function Section({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-4 border-t border-line pt-5 first:border-0 first:pt-0">
      <div>
        <h3 className="text-[15px] font-medium text-ink">{title}</h3>
        {hint && <p className="mt-0.5 text-[13px] leading-relaxed text-ink-3">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

function UserEditForm({
  user,
  roles,
  saving,
  setSaving,
  reload,
  onChanged,
  onDone,
}: {
  user: AdminUser;
  roles: Role[];
  saving: boolean;
  setSaving: (v: boolean) => void;
  reload: () => void;
  onChanged: () => void;
  onDone: () => void;
}) {
  const { can } = useAdmin();
  const confirm = useConfirm();
  const me = useStore((s) => s.me);
  const canManage = can('users.manage');
  const canRoles = can('users.manage_roles');
  const archived = flag(user.is_archived);
  const isSelf = !!me?.userId && me.userId === String(user.id);
  const initialStatus = statusOf(user);

  const [f, setF] = useState(() => ({
    username: decode(archived ? user.archived_username || user.username : user.username),
    email: decode(user.email),
    first_name: decode(user.first_name),
    last_name: decode(user.last_name),
    display_name: decode(user.display_name),
    bio: decode(user.bio),
    website: decode(user.website),
    location: decode(user.location),
    status: initialStatus,
    ban_duration_hours: '',
    ban_reason: decode(user.ban_reason),
    deactivation_reason: decode(user.deactivation_reason),
    is_verified: flag(user.is_verified),
    wall_locked: flag(user.wall_locked),
  }));
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }));
  const [roleIds, setRoleIds] = useState<Set<number>>(() => new Set((user.roles ?? []).map((r) => Number(r.id))));
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Picture: previewed locally, uploaded on save.
  const [file, setFile] = useState<File | null>(null);
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  // Password reset.
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [resetting, setResetting] = useState(false);
  const [verifying, setVerifying] = useState(false);

  const banned = f.status === 'banned' || f.status === 'temp_banned';
  const verified = flag(user.is_verified) || flag(user.email_verified);
  const name = decode(user.username);

  const pickFile = (fl: File | undefined) => {
    if (!fl) return;
    if (!PICTURE_TYPES.includes(fl.type)) {
      toast.error('Choose a JPEG, PNG, GIF or WebP image.');
      return;
    }
    if (fl.size > PICTURE_MAX) {
      toast.error('That image is over 5 MB.');
      return;
    }
    setFile(fl);
  };

  const validate = (): boolean => {
    const e: Record<string, string> = {};
    if (canManage) {
      if (!archived && !/^[A-Za-z0-9_]{3,30}$/.test(f.username.trim()))
        e.username = 'Use 3–30 letters, numbers or underscores.';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) e.email = 'Enter a valid email address.';
      if (f.bio.length > BIO_MAX) e.bio = `Keep the bio to ${BIO_MAX} characters.`;
      if (f.display_name.trim() && f.display_name.trim().length < 2) e.display_name = 'At least 2 characters, or leave it empty.';
      if (f.status === 'temp_banned') {
        const h = Number(f.ban_duration_hours);
        if (f.ban_duration_hours === '' && initialStatus !== 'temp_banned') e.ban_duration_hours = 'How many hours should the ban last?';
        else if (f.ban_duration_hours !== '' && (!Number.isInteger(h) || h < 1 || h > 8760)) e.ban_duration_hours = 'Between 1 and 8760 hours.';
      }
    }
    setErrors(e);
    if (Object.keys(e).length) toast.error('Check the highlighted fields.');
    return Object.keys(e).length === 0;
  };

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (saving || !validate()) return;

    if (canManage && f.status !== initialStatus && f.status !== 'active') {
      const what: Record<Status, string> = {
        active: '',
        banned: `@${name} won’t be able to sign in until someone unbans them.`,
        temp_banned: `@${name} won’t be able to sign in until the ban expires.`,
        deactivated: `@${name}’s account will be deactivated and their sessions ended.`,
        archived: `@${name}’s profile is hidden and the username becomes available to new accounts.`,
      };
      const label = STATUS_OPTIONS.find((o) => o.value === f.status)!.label.toLowerCase();
      const r = await confirm({
        title: `Change status to ${label}?`,
        body: what[f.status],
        confirmLabel: 'Save changes',
        tone: 'danger',
      });
      if (!r.ok) return;
    }

    setSaving(true);
    let message = 'User updated.';
    try {
      // 1. Picture.
      if (file && canManage) {
        const form = new FormData();
        form.append('profile_picture', file);
        try {
          await adminForm('POST', `/api/admin/users/${user.id}/profile-picture`, form);
          setFile(null);
        } catch (e) {
          toast.error(errMsg(e, 'Could not upload the picture.'));
          return;
        }
      }

      // 2. Profile and status.
      if (canManage) {
        const body = {
          username: f.username.trim(),
          email: f.email.trim(),
          first_name: f.first_name.trim(),
          last_name: f.last_name.trim(),
          display_name: f.display_name.trim(),
          bio: f.bio.trim(),
          website: f.website.trim(),
          location: f.location.trim(),
          status: f.status,
          is_banned: banned,
          is_deactivated: f.status === 'deactivated',
          ban_reason: banned ? f.ban_reason.trim() : undefined,
          deactivation_reason: f.status === 'deactivated' ? f.deactivation_reason.trim() : undefined,
          is_verified: f.is_verified,
          ban_duration_hours: f.status === 'temp_banned' && f.ban_duration_hours !== '' ? Number(f.ban_duration_hours) : null,
        };
        try {
          const r = await adminSend<{ message?: string }>('PUT', `/api/admin/users/${user.id}`, body);
          if (r.message) message = r.message;
        } catch (e) {
          toast.error(errMsg(e, 'Could not save the user.'));
          return;
        }
      }

      const problems: string[] = [];

      // 3. Profile wall.
      if (canManage && f.wall_locked !== flag(user.wall_locked)) {
        try {
          await adminSend('PATCH', `/api/admin/users/${user.id}/wall-lock`, { locked: f.wall_locked });
        } catch (e) {
          problems.push(`Profile wall: ${errMsg(e, 'could not change the lock.')}`);
        }
      }

      // 4. Roles, one request each, each result checked.
      if (canRoles && f.status !== 'archived' && !archived) {
        const before = new Set((user.roles ?? []).map((r) => Number(r.id)));
        const roleName = (id: number) => decode(roles.find((r) => Number(r.id) === id)?.name ?? user.roles?.find((r) => Number(r.id) === id)?.name ?? `#${id}`);
        for (const id of roleIds) {
          if (before.has(id)) continue;
          try {
            await adminSend('POST', `/api/admin/users/${user.id}/roles`, { roleId: id });
          } catch (e) {
            problems.push(`Couldn’t add “${roleName(id)}”: ${errMsg(e, 'refused.')}`);
          }
        }
        for (const id of before) {
          if (roleIds.has(id)) continue;
          try {
            await adminSend('DELETE', `/api/admin/users/${user.id}/roles/${id}`);
          } catch (e) {
            problems.push(`Couldn’t remove “${roleName(id)}”: ${errMsg(e, 'refused.')}`);
          }
        }
      }

      if (problems.length) {
        problems.forEach((p) => toast.error(p));
        toast.warning('The rest was saved.', { description: 'Fix the items above and save again.' });
        onChanged();
        reload();
        return;
      }
      toast.success(message);
      onDone();
    } finally {
      setSaving(false);
    }
  };

  const verifyEmail = async () => {
    setVerifying(true);
    try {
      const r = await adminSend<{ message?: string }>('POST', `/api/admin/users/${user.id}/verify-email`);
      toast.success(r.message || 'Email verified.');
      set('is_verified', true);
      onChanged();
      reload();
    } catch (e) {
      toast.error(errMsg(e, 'Could not verify the email.'));
    } finally {
      setVerifying(false);
    }
  };

  const resetPassword = async () => {
    const problem = checkPassword(pw, { username: decode(user.username), email: decode(user.email) });
    if (problem) {
      toast.error(problem);
      return;
    }
    if (pw !== pw2) {
      toast.error('The two passwords don’t match.');
      return;
    }
    const r = await confirm({
      title: 'Reset password?',
      body: `@${name}’s password changes now and they’re signed out of every session.`,
      confirmLabel: 'Reset password',
      tone: 'danger',
    });
    if (!r.ok) return;
    setResetting(true);
    try {
      const res = await adminSend<{ message?: string }>('POST', `/api/admin/users/${user.id}/reset-password`, { new_password: pw });
      toast.success(res.message || 'Password reset.');
      setPw('');
      setPw2('');
    } catch (e) {
      toast.error(errMsg(e, 'Could not reset the password.'));
    } finally {
      setResetting(false);
    }
  };

  const toggleRole = (id: number) =>
    setRoleIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const dis = !canManage || saving;

  return (
    <form id="admin-user-edit" onSubmit={submit} noValidate className="space-y-6">
      {!canManage && (
        <Notice tone="neutral">
          You can view this profile{canRoles ? ' and change roles' : ''}, but editing it needs the users.manage permission.
        </Notice>
      )}

      <Section title="Profile">
        <div className="flex flex-wrap items-center gap-4">
          <Avatar key={preview ?? 'saved'} src={preview ?? avatarSrc(user.profile_picture)} name={decode(user.display_name) || name} size={64} />
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <label
                className={clsx(
                  'pressable inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium text-ink-2 ring-1 ring-line-strong focus-within:ring-2 focus-within:ring-brand-bright',
                  dis ? 'cursor-not-allowed opacity-55' : 'cursor-pointer hover:bg-surface-2 hover:text-ink',
                )}
              >
                <Upload className="size-4" aria-hidden="true" />
                {file ? 'Choose another' : 'Upload picture'}
                <input
                  type="file"
                  accept={PICTURE_TYPES.join(',')}
                  className="sr-only"
                  disabled={dis}
                  onChange={(e) => {
                    pickFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
              {file && (
                <Button size="sm" variant="ghost" icon={<X className="size-4" />} onClick={() => setFile(null)}>
                  Keep current
                </Button>
              )}
            </div>
            <p className="text-[12.5px] text-ink-3">
              {file ? `${file.name} is uploaded when you save.` : 'JPEG, PNG, GIF or WebP, up to 5 MB.'}
            </p>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="Username"
            value={f.username}
            onChange={(e) => set('username', e.target.value)}
            readOnly={archived}
            disabled={dis}
            error={errors.username}
            hint={archived ? 'Archived accounts keep their username read-only.' : undefined}
            autoComplete="off"
            required
          />
          <TextField
            label="Email"
            type="email"
            value={f.email}
            onChange={(e) => set('email', e.target.value)}
            disabled={dis}
            error={errors.email}
            autoComplete="off"
            required
          />
          <TextField label="First name" value={f.first_name} onChange={(e) => set('first_name', e.target.value)} disabled={dis} maxLength={50} />
          <TextField label="Last name" value={f.last_name} onChange={(e) => set('last_name', e.target.value)} disabled={dis} maxLength={50} />
          <TextField
            label="Display name"
            value={f.display_name}
            onChange={(e) => set('display_name', e.target.value)}
            disabled={dis}
            maxLength={80}
            error={errors.display_name}
            wrapperClassName="sm:col-span-2"
          />
        </div>
        <TextArea
          label="Bio"
          value={f.bio}
          onChange={(e) => set('bio', e.target.value)}
          disabled={dis}
          rows={3}
          trailing={`${f.bio.length}/${BIO_MAX}`}
          error={errors.bio}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="Website"
            type="url"
            value={f.website}
            onChange={(e) => set('website', e.target.value)}
            disabled={dis}
            placeholder="https://example.com"
          />
          <TextField label="Location" value={f.location} onChange={(e) => set('location', e.target.value)} disabled={dis} placeholder="City, country" />
        </div>
      </Section>

      <Section title="Account">
        {archived && (
          <Notice tone="warning">
            Archived. The public profile is hidden and the username <span className="font-mono">{decode(user.archived_username)}</span> is free for new
            accounts. Choose another status to restore it.
          </Notice>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="Status"
            value={f.status}
            onChange={(e) => set('status', e.target.value as Status)}
            disabled={dis}
            options={STATUS_OPTIONS.map((o) => ({
              ...o,
              disabled: (o.value === 'archived' && isSelf) || false,
            }))}
            hint={
              f.status === 'temp_banned' && initialStatus === 'temp_banned' && user.ban_expires_at
                ? `Currently ${inFuture(user.ban_expires_at) ? 'expires' : 'expired'} ${new Date(user.ban_expires_at).toLocaleString()}.`
                : undefined
            }
          />
          {f.status === 'temp_banned' && (
            <TextField
              label="Ban length (hours)"
              type="number"
              min={1}
              max={8760}
              inputMode="numeric"
              placeholder="24"
              value={f.ban_duration_hours}
              onChange={(e) => set('ban_duration_hours', e.target.value)}
              disabled={dis}
              error={errors.ban_duration_hours}
              hint={initialStatus === 'temp_banned' ? 'Leave empty to keep the current expiry. Up to 8760 (a year).' : 'Up to 8760 (a year).'}
            />
          )}
        </div>
        {banned && (
          <TextArea
            label="Ban reason"
            value={f.ban_reason}
            onChange={(e) => set('ban_reason', e.target.value)}
            disabled={dis}
            rows={2}
            placeholder="Why is this account banned?"
          />
        )}
        {f.status === 'deactivated' && (
          <TextArea
            label="Deactivation reason"
            value={f.deactivation_reason}
            onChange={(e) => set('deactivation_reason', e.target.value)}
            disabled={dis}
            rows={2}
            placeholder="Why is this account deactivated?"
          />
        )}
        <div className="space-y-4 rounded-2xl bg-surface-2/60 p-4 ring-1 ring-line">
          <Switch
            label="Email verified"
            hint="Marks the account as verified. To also assign the default role, use “Verify email” below."
            checked={f.is_verified}
            onChange={(v) => set('is_verified', v)}
            disabled={dis}
          />
          <Switch
            label="Profile wall locked"
            hint="Nobody else can post on this user’s profile wall."
            checked={f.wall_locked}
            onChange={(v) => set('wall_locked', v)}
            disabled={dis}
          />
        </div>
      </Section>

      <Section
        title="Roles"
        hint={
          archived
            ? 'Restore the account before changing its roles.'
            : canRoles
              ? 'Pick every role this user should have. Roles with admin powers need a superuser to grant.'
              : 'Changing roles needs the users.manage_roles permission.'
        }
      >
        {roles.length === 0 ? (
          <p className="text-[13.5px] text-ink-3">No roles loaded.</p>
        ) : (
          <div role="group" aria-label="Roles" className="flex flex-wrap gap-2">
            {roles.map((r) => {
              const id = Number(r.id);
              const on = roleIds.has(id);
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={on}
                  disabled={!canRoles || archived || saving}
                  onClick={() => toggleRole(id)}
                  className={clsx(
                    'pressable inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] ring-1 transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-60',
                    on ? 'bg-brand/15 text-ink ring-brand-bright/60' : 'text-ink-2 ring-line hover:bg-surface-2 hover:text-ink',
                  )}
                >
                  <span className="size-2 rounded-full" style={{ backgroundColor: safeColor(r.color) }} aria-hidden="true" />
                  {decode(r.name)}
                  {flag(r.is_system_role) && <span className="text-ink-3">(system)</span>}
                  {on && <Check className="size-3.5 text-signal" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        )}
      </Section>

      {!verified && (
        <Section title="Email verification" hint="This user hasn’t verified their email address.">
          <div className="flex flex-wrap items-center gap-3">
            <Badge tone="warning">Not verified</Badge>
            <Button size="sm" icon={<MailCheck className="size-4" />} busy={verifying} disabled={!canManage} onClick={verifyEmail}>
              Verify email now
            </Button>
          </div>
        </Section>
      )}

      <Section title="Reset password" hint="Takes effect at once and signs the user out everywhere. 8+ characters with upper and lower case and a number.">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="New password"
            type="password"
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            autoComplete="new-password"
            disabled={!canManage}
          />
          <TextField
            label="Confirm new password"
            type="password"
            value={pw2}
            onChange={(e) => setPw2(e.target.value)}
            autoComplete="new-password"
            disabled={!canManage}
            error={pw2 && pw !== pw2 ? 'Doesn’t match.' : undefined}
          />
        </div>
        <Button size="sm" variant="danger" icon={<KeyRound className="size-4" />} busy={resetting} disabled={!canManage || !pw || !pw2} onClick={resetPassword}>
          Reset password
        </Button>
      </Section>

      {user.totp_enabled && (
        <Section title="Two-factor authentication">
          {isSelf ? (
            <Notice>You can’t remove two-factor from your own account here. Use your account settings.</Notice>
          ) : (
            <MfaDisable
              userId={user.id}
              pending={user.admin_mfa_disable_pending}
              disabled={!canManage}
              onDisabled={() => {
                onChanged();
                reload();
              }}
            />
          )}
        </Section>
      )}
    </form>
  );
}
