/**
 * Account → Profile: photo and banner, public details, email change, and
 * privacy (followers/following visibility, wall lock).
 */
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Camera, ImagePlus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  confirmEmailChange,
  IMAGE_MAX_BYTES,
  IMAGE_TYPES,
  loadWallLocked,
  removeImage,
  requestEmailChange,
  saveProfile,
  savePrivacy,
  setWallLock,
  uploadImage,
  type AccountProfile,
  type ImageKind,
} from '../../lib/api-account';
import { ApiError, requestAccountCode } from '../../lib/api';
import { useStore } from '../../lib/store';
import { Avatar, Button, Notice, Switch, TextArea, TextField, useConfirm } from '../../ui/kit';
import { PasswordField } from './PasswordField';
import { errorText, SettingsCard } from './shared';

const NAME_RE = /^[\p{L}\p{N} ._'-]+$/u;
const BIO_MAX = 500;

type Patch = (patch: Partial<AccountProfile>) => void;

export function ProfileSettings({ profile, onChange }: { profile: AccountProfile; onChange: Patch }) {
  return (
    <div className="space-y-5">
      <ImagesCard profile={profile} onChange={onChange} />
      <DetailsCard profile={profile} onChange={onChange} />
      <EmailCard profile={profile} onChange={onChange} />
      <PrivacyCard profile={profile} onChange={onChange} />
    </div>
  );
}

/* ─── Photo and banner ──────────────────────────────────────────────── */

function ImagesCard({ profile, onChange }: { profile: AccountProfile; onChange: Patch }) {
  const me = useStore((s) => s.me);
  const setMe = useStore((s) => s.setMe);
  const confirm = useConfirm();
  const [busy, setBusy] = useState<ImageKind | null>(null);
  const inputs = { avatar: useRef<HTMLInputElement>(null), banner: useRef<HTMLInputElement>(null) };

  const apply = (kind: ImageKind, url: string | undefined) => {
    if (kind === 'avatar') {
      onChange({ avatarUrl: url });
      const cur = useStore.getState().me;
      if (cur) setMe({ ...cur, avatarUrl: url });
    } else {
      onChange({ bannerUrl: url });
    }
  };

  const pick = async (kind: ImageKind, e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!IMAGE_TYPES.includes(file.type)) {
      toast.error('Choose a JPEG, PNG, GIF or WebP image.');
      return;
    }
    if (file.size > IMAGE_MAX_BYTES) {
      toast.error('That image is larger than 5 MB. Choose a smaller one.');
      return;
    }
    setBusy(kind);
    try {
      const url = await uploadImage(kind, file);
      apply(kind, url);
      toast.success(kind === 'avatar' ? 'Profile photo updated' : 'Banner updated');
    } catch (err) {
      toast.error(errorText(err, 'The image could not be uploaded. Try another file.'));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (kind: ImageKind) => {
    const { ok } = await confirm({
      title: kind === 'avatar' ? 'Remove your photo?' : 'Remove your banner?',
      body: kind === 'avatar' ? 'Your initials will show instead.' : 'Your profile will show the default banner.',
      confirmLabel: 'Remove',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(kind);
    try {
      await removeImage(kind);
      apply(kind, undefined);
      toast.success(kind === 'avatar' ? 'Profile photo removed' : 'Banner removed');
    } catch (err) {
      toast.error(errorText(err, 'Could not remove the image. Try again.'));
    } finally {
      setBusy(null);
    }
  };

  const name = profile.displayName || me?.displayName || profile.username;

  return (
    <SettingsCard title="Photo and banner" description="JPEG, PNG, GIF or WebP, up to 5 MB. Images are resized for you.">
      <div className="relative">
        <div className="aspect-[3/1] w-full overflow-hidden rounded-2xl bg-surface-2 ring-1 ring-line">
          {profile.bannerUrl ? (
            <img src={profile.bannerUrl} alt="Your profile banner" className="size-full object-cover" />
          ) : (
            <div className="size-full bg-[radial-gradient(120%_120%_at_0%_0%,rgba(59,108,255,0.28),transparent_60%),linear-gradient(135deg,var(--surface-2),var(--surface-3))]" />
          )}
        </div>
        <div className="absolute -bottom-8 left-4 rounded-full bg-surface p-1 sm:left-6">
          <Avatar src={profile.avatarUrl} name={name} size={72} />
        </div>
      </div>
      <div className="mt-12 grid gap-4 sm:grid-cols-2">
        <div>
          <p className="text-[13px] text-ink-2">Profile photo</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" busy={busy === 'avatar'} disabled={!!busy} icon={<Camera className="size-3.5" />} onClick={() => inputs.avatar.current?.click()}>
              {profile.avatarUrl ? 'Change photo' : 'Upload photo'}
            </Button>
            {profile.avatarUrl && (
              <Button size="sm" variant="ghost" disabled={!!busy} icon={<Trash2 className="size-3.5" />} onClick={() => void remove('avatar')}>
                Remove
              </Button>
            )}
          </div>
        </div>
        <div>
          <p className="text-[13px] text-ink-2">Banner</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" busy={busy === 'banner'} disabled={!!busy} icon={<ImagePlus className="size-3.5" />} onClick={() => inputs.banner.current?.click()}>
              {profile.bannerUrl ? 'Change banner' : 'Upload banner'}
            </Button>
            {profile.bannerUrl && (
              <Button size="sm" variant="ghost" disabled={!!busy} icon={<Trash2 className="size-3.5" />} onClick={() => void remove('banner')}>
                Remove
              </Button>
            )}
          </div>
        </div>
      </div>
      <input
        ref={inputs.avatar}
        type="file"
        accept={IMAGE_TYPES.join(',')}
        className="sr-only"
        tabIndex={-1}
        aria-label="Choose a profile photo"
        onChange={(e) => void pick('avatar', e)}
      />
      <input
        ref={inputs.banner}
        type="file"
        accept={IMAGE_TYPES.join(',')}
        className="sr-only"
        tabIndex={-1}
        aria-label="Choose a banner image"
        onChange={(e) => void pick('banner', e)}
      />
    </SettingsCard>
  );
}

/* ─── Public details ────────────────────────────────────────────────── */

type DetailField = 'username' | 'display' | 'first' | 'last' | 'bio';

function DetailsCard({ profile, onChange }: { profile: AccountProfile; onChange: Patch }) {
  const setMe = useStore((s) => s.setMe);
  const [username, setUsername] = useState(profile.username);
  const [display, setDisplay] = useState(profile.displayName);
  const [first, setFirst] = useState(profile.firstName);
  const [last, setLast] = useState(profile.lastName);
  const [bio, setBio] = useState(profile.bio);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<DetailField | 'form', string>>>({});

  const dirty =
    username !== profile.username ||
    display !== profile.displayName ||
    first !== profile.firstName ||
    last !== profile.lastName ||
    bio !== profile.bio;

  const validate = () => {
    const e: Partial<Record<DetailField, string>> = {};
    const u = username.trim().toLowerCase();
    if (!/^[a-z0-9_]{3,30}$/.test(u)) e.username = 'Use 3–30 lowercase letters, numbers and underscores.';
    const d = display.trim();
    if (d.length < 2 || d.length > 80) e.display = 'Display name must be 2–80 characters.';
    else if (!NAME_RE.test(d)) e.display = 'Use letters, numbers, spaces and . _ \' - only.';
    for (const [k, v] of [['first', first], ['last', last]] as const) {
      const s = v.trim();
      if (s && (s.length > 50 || !NAME_RE.test(s))) e[k] = 'Up to 50 letters, numbers, spaces and . _ \' -.';
    }
    if (bio.trim().length > BIO_MAX) e.bio = `Bio must be ${BIO_MAX} characters or fewer.`;
    return e;
  };

  const save = async (ev: FormEvent) => {
    ev.preventDefault();
    if (busy) return;
    const e = validate();
    if (Object.keys(e).length) {
      setErrors(e);
      return;
    }
    setBusy(true);
    setErrors({});
    const body = {
      username: username.trim().toLowerCase(),
      display_name: display.trim(),
      first_name: first.trim(),
      last_name: last.trim(),
      bio: bio.trim(),
    };
    try {
      await saveProfile(body);
      onChange({ username: body.username, displayName: body.display_name, firstName: body.first_name, lastName: body.last_name, bio: body.bio });
      setUsername(body.username);
      setDisplay(body.display_name);
      setFirst(body.first_name);
      setLast(body.last_name);
      setBio(body.bio);
      const cur = useStore.getState().me;
      if (cur) setMe({ ...cur, username: body.username, displayName: body.display_name, bio: body.bio || undefined });
      toast.success('Profile saved');
    } catch (err) {
      const msg = errorText(err, 'Your profile could not be saved. Try again.');
      if (/^username/i.test(msg) || /this username/i.test(msg)) setErrors({ username: msg });
      else if (/^display name/i.test(msg)) setErrors({ display: msg });
      else if (/^first name/i.test(msg)) setErrors({ first: msg });
      else if (/^last name/i.test(msg)) setErrors({ last: msg });
      else if (/^bio/i.test(msg)) setErrors({ bio: msg });
      else setErrors({ form: msg });
    } finally {
      setBusy(false);
    }
  };

  const clear = (k: DetailField) => setErrors((x) => (x[k] || x.form ? { ...x, [k]: undefined, form: undefined } : x));

  return (
    <SettingsCard title="Public details" description="Shown on your profile, posts and comments.">
      <form onSubmit={save} className="space-y-4" noValidate>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="Username"
            required
            autoCapitalize="none"
            spellCheck={false}
            maxLength={30}
            value={username}
            onChange={(e) => {
              setUsername(e.target.value.toLowerCase().replace(/\s/g, ''));
              clear('username');
            }}
            error={errors.username}
            hint="Can be changed once every 4 weeks."
            disabled={busy}
          />
          <TextField
            label="Display name"
            required
            maxLength={80}
            value={display}
            onChange={(e) => {
              setDisplay(e.target.value);
              clear('display');
            }}
            error={errors.display}
            hint="The name others see. Can be changed once a week."
            disabled={busy}
          />
          <TextField
            label="First name"
            autoComplete="given-name"
            maxLength={50}
            value={first}
            onChange={(e) => {
              setFirst(e.target.value);
              clear('first');
            }}
            error={errors.first}
            disabled={busy}
          />
          <TextField
            label="Last name"
            autoComplete="family-name"
            maxLength={50}
            value={last}
            onChange={(e) => {
              setLast(e.target.value);
              clear('last');
            }}
            error={errors.last}
            disabled={busy}
          />
        </div>
        <TextArea
          label="Bio"
          rows={4}
          maxLength={BIO_MAX}
          value={bio}
          onChange={(e) => {
            setBio(e.target.value);
            clear('bio');
          }}
          error={errors.bio}
          trailing={
            <span className="tabular" aria-live="polite">
              {bio.length}/{BIO_MAX}
            </span>
          }
          placeholder="A line or two about you."
          disabled={busy}
        />
        {errors.form && (
          <Notice tone="danger">
            <span role="alert">{errors.form}</span>
          </Notice>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" variant="primary" busy={busy} disabled={!dirty}>
            Save changes
          </Button>
          {dirty && !busy && (
            <Button
              variant="ghost"
              onClick={() => {
                setUsername(profile.username);
                setDisplay(profile.displayName);
                setFirst(profile.firstName);
                setLast(profile.lastName);
                setBio(profile.bio);
                setErrors({});
              }}
            >
              Discard
            </Button>
          )}
        </div>
      </form>
    </SettingsCard>
  );
}

/* ─── Email change ──────────────────────────────────────────────────── */

function EmailCard({ profile, onChange }: { profile: AccountProfile; onChange: Patch }) {
  const setMe = useStore((s) => s.setMe);
  const [step, setStep] = useState<'closed' | 'email' | 'code'>(profile.pendingEmail ? 'code' : 'closed');
  const [newEmail, setNewEmail] = useState(profile.pendingEmail);
  const [proof, setProof] = useState('');
  /** Confirm with a code sent to the current address, for accounts without a known password. */
  const [byCode, setByCode] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'send' | 'confirm' | 'proof' | null>(null);
  const [error, setError] = useState<{ field: 'email' | 'proof' | 'code'; text: string } | null>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (step === 'email') emailRef.current?.focus();
    if (step === 'code') codeRef.current?.focus();
  }, [step]);

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    const target = newEmail.trim();
    if (!/^\S+@\S+\.\S+$/.test(target)) {
      setError({ field: 'email', text: 'Enter a valid email address.' });
      setStep('email');
      return;
    }
    if (!proof.trim()) {
      setError({ field: 'proof', text: byCode ? 'Enter the code we sent to your current address.' : 'Enter your password.' });
      setStep('email');
      return;
    }
    setBusy('send');
    setError(null);
    try {
      const r = await requestEmailChange(target, byCode ? { code: proof.trim() } : { password: proof });
      setNewEmail(r.pendingEmail);
      setCode('');
      // An emailed code works once, so sending again needs a new one.
      if (byCode) setProof('');
      setStep('code');
      toast.success('Code sent', { description: `Check ${r.pendingEmail}.` });
    } catch (err) {
      const needsProof = err instanceof ApiError && !!err.data?.confirmationRequired;
      setError({ field: needsProof ? 'proof' : 'email', text: errorText(err, 'Could not send a code. Try again.') });
      setStep('email');
    } finally {
      setBusy(null);
    }
  };

  const close = () => {
    setStep('closed');
    setProof('');
    setByCode(false);
    setCode('');
    setError(null);
  };

  const emailCodeInstead = async () => {
    setBusy('proof');
    setError(null);
    try {
      await requestAccountCode('email');
      setByCode(true);
      setProof('');
      toast.success('Code sent', { description: `Check ${profile.email}.` });
    } catch (err) {
      setError({ field: 'proof', text: errorText(err, 'Could not send a code. Try again.') });
    } finally {
      setBusy(null);
    }
  };

  const confirm = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!/^\d{6}$/.test(code.trim())) {
      setError({ field: 'code', text: 'Enter the 6-digit code from the email.' });
      codeRef.current?.focus();
      return;
    }
    setBusy('confirm');
    setError(null);
    try {
      const r = await confirmEmailChange(newEmail.trim(), code.trim());
      onChange({ email: r.email, pendingEmail: '' });
      const cur = useStore.getState().me;
      if (cur) setMe({ ...cur, email: r.email });
      close();
      setNewEmail('');
      toast.success('Email address updated');
    } catch (err) {
      setError({ field: 'code', text: errorText(err, 'That code didn’t work. Try again.') });
      codeRef.current?.focus();
    } finally {
      setBusy(null);
    }
  };

  return (
    <SettingsCard
      title="Email"
      description="Used to sign in and for account messages. Changing it takes your password and a code sent to the new address."
      actions={
        step === 'closed' ? (
          <Button
            size="sm"
            onClick={() => {
              setStep('email');
              setError(null);
            }}
          >
            Change email
          </Button>
        ) : undefined
      }
    >
      <p className="break-all text-[15px] text-ink">{profile.email || '—'}</p>

      {step === 'email' && (
        <form onSubmit={send} className="mt-5 space-y-3" noValidate>
          <TextField
            ref={emailRef}
            label="New email address"
            type="email"
            inputMode="email"
            autoComplete="email"
            required
            value={newEmail}
            onChange={(e) => {
              setNewEmail(e.target.value);
              setError(null);
            }}
            error={error?.field === 'email' ? error.text : undefined}
            disabled={!!busy}
          />
          {byCode ? (
            <TextField
              label={`Code sent to ${profile.email}`}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={proof}
              onChange={(e) => {
                setProof(e.target.value.replace(/\D/g, '').slice(0, 6));
                setError(null);
              }}
              error={error?.field === 'proof' ? error.text : undefined}
              placeholder="123456"
              className="max-w-48 font-mono tracking-[0.3em]"
              disabled={!!busy}
            />
          ) : (
            <PasswordField
              label="Your password"
              autoComplete="current-password"
              value={proof}
              onChange={(e) => {
                setProof(e.target.value);
                setError(null);
              }}
              error={error?.field === 'proof' ? error.text : undefined}
              disabled={!!busy}
            />
          )}
          <button
            type="button"
            className="text-[13px] text-ink-2 underline decoration-line-strong underline-offset-4 hover:text-ink disabled:opacity-60"
            disabled={!!busy}
            onClick={() => {
              if (!byCode) {
                void emailCodeInstead();
                return;
              }
              setByCode(false);
              setProof('');
              setError(null);
            }}
          >
            {busy === 'proof' ? 'Sending a code…' : byCode ? 'Use my password instead' : 'No password? Email a code to my current address'}
          </button>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" busy={busy === 'send'} disabled={!!busy}>
              Continue
            </Button>
            <Button variant="ghost" onClick={close} disabled={!!busy}>
              Cancel
            </Button>
          </div>
        </form>
      )}

      {step === 'code' && (
        <form onSubmit={confirm} className="mt-5 space-y-3" noValidate>
          <p className="text-[14px] leading-relaxed text-ink-2">
            We sent a 6-digit code to <span className="break-all text-ink">{newEmail}</span>. It expires 15 minutes after it was sent.
          </p>
          <TextField
            ref={codeRef}
            label="Verification code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => {
              setCode(e.target.value.replace(/\D/g, '').slice(0, 6));
              setError(null);
            }}
            error={error?.field === 'code' ? error.text : error?.field === 'email' ? error.text : undefined}
            placeholder="123456"
            className="max-w-48 font-mono tracking-[0.3em]"
            disabled={!!busy}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" busy={busy === 'confirm'}>
              Confirm new email
            </Button>
            <Button onClick={() => void send()} busy={busy === 'send'} disabled={!!busy}>
              Resend code
            </Button>
            <Button
              variant="ghost"
              disabled={!!busy}
              onClick={() => {
                setStep('email');
                setCode('');
                setError(null);
              }}
            >
              Use a different address
            </Button>
          </div>
        </form>
      )}
    </SettingsCard>
  );
}

/* ─── Privacy ───────────────────────────────────────────────────────── */

function PrivacyCard({ profile, onChange }: { profile: AccountProfile; onChange: Patch }) {
  const [saving, setSaving] = useState(false);
  const [wall, setWall] = useState<boolean | null>(null);
  const [wallError, setWallError] = useState(false);
  const [wallBusy, setWallBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    loadWallLocked(profile.username)
      .then((v) => {
        if (alive) setWall(v);
      })
      .catch(() => {
        if (alive) setWallError(true);
      });
    return () => {
      alive = false;
    };
  }, [profile.username]);

  const setVisibility = async (next: { hideFollowers: boolean; hideFollowing: boolean }) => {
    const prev = { hideFollowers: profile.hideFollowers, hideFollowing: profile.hideFollowing };
    onChange(next);
    setSaving(true);
    try {
      await savePrivacy(next.hideFollowers, next.hideFollowing);
      toast.success('Privacy updated');
    } catch (err) {
      onChange(prev);
      toast.error(errorText(err, 'Could not update privacy. Try again.'));
    } finally {
      setSaving(false);
    }
  };

  const toggleWall = async (locked: boolean) => {
    const prev = wall;
    setWall(locked);
    setWallBusy(true);
    try {
      await setWallLock(locked);
      toast.success(locked ? 'Wall locked' : 'Wall unlocked');
    } catch (err) {
      setWall(prev);
      toast.error(errorText(err, 'Could not change the wall setting. Try again.'));
    } finally {
      setWallBusy(false);
    }
  };

  return (
    <SettingsCard title="Privacy" description="Control what other people see and can do on your profile.">
      <div className="space-y-5">
        <Switch
          label="Hide my followers"
          hint="Other people won’t see who follows you. The count still shows."
          checked={profile.hideFollowers}
          disabled={saving}
          onChange={(v) => void setVisibility({ hideFollowers: v, hideFollowing: profile.hideFollowing })}
        />
        <Switch
          label="Hide who I follow"
          hint="Other people won’t see the accounts you follow."
          checked={profile.hideFollowing}
          disabled={saving}
          onChange={(v) => void setVisibility({ hideFollowers: profile.hideFollowers, hideFollowing: v })}
        />
        <Switch
          label="Lock my wall"
          hint={wallError ? 'The current wall setting couldn’t be loaded. Refresh to try again.' : 'Stop new posts on your profile wall. Existing posts stay.'}
          checked={!!wall}
          disabled={wall === null || wallBusy}
          onChange={(v) => void toggleWall(v)}
        />
      </div>
    </SettingsCard>
  );
}
