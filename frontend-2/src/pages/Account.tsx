/**
 * Account settings in the new theme. Same profile, security, social,
 * contributor, message, ignore, and danger actions as the original page.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { field } from '../components/SignIn';
import { ProfileSettings } from '../components/account/AccountProfile';
import { PasswordField, passwordProblem } from '../components/account/PasswordField';
import { BackupCodes, useEndSession } from '../components/account/shared';
import {
  loadAccountProfile,
  regenerateBackupCodes,
  saveSocialLinks,
  type AccountProfile,
  type CustomLink,
} from '../lib/api-account';
import {
  ApiError,
  changePassword,
  confirmTwoFactor,
  deleteAccount,
  disableAccount,
  disableTwoFactor,
  getIgnored,
  getTickets,
  redeemContributorCode,
  requestAccountCode,
  startTwoFactor,
  twoFactorStatus,
  unignore,
  uploadUrl,
  type Raw,
} from '../lib/api';
import { useStore } from '../lib/store';
import { paths } from '../lib/router';
import { Avatar, Notice, useConfirm } from '../ui/kit';

const SECTIONS = ['Profile', 'Security', 'Social', 'Access', 'Messages', 'Ignored', 'Danger'] as const;
type Section = (typeof SECTIONS)[number];

/** Canonical hash for each section (Access keeps the old #contributor name). */
const SECTION_HASH: Record<Section, string> = {
  Profile: 'profile',
  Security: 'security',
  Social: 'social',
  Access: 'contributor',
  Messages: 'messages',
  Ignored: 'ignored',
  Danger: 'danger',
};

function sectionFromHash(hash: string): Section | null {
  // '#messages:<token>' opens Messages; the token itself is for the Thread page.
  const key = hash.replace(/^#/, '').split(':')[0]?.toLowerCase() ?? '';
  switch (key) {
    case 'profile':
      return 'Profile';
    case 'security':
      return 'Security';
    case 'social':
      return 'Social';
    case 'contributor':
    case 'access':
      return 'Access';
    case 'messages':
      return 'Messages';
    case 'ignored':
    case 'muted':
      return 'Ignored';
    case 'danger':
      return 'Danger';
    default:
      return null;
  }
}

function require2faRequested(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('require2fa') === '1';
  } catch {
    return false;
  }
}

/** [key, label] — handles/URLs the profile display knows how to link. */
const SOCIAL: [string, string][] = [
  ['twitter', 'Twitter'],
  ['x', 'X'],
  ['github', 'GitHub'],
  ['linkedin', 'LinkedIn'],
  ['instagram', 'Instagram'],
  ['facebook', 'Facebook'],
  ['youtube', 'YouTube'],
  ['tiktok', 'TikTok'],
  ['mastodon', 'Mastodon'],
  ['bluesky', 'Bluesky'],
  ['threads', 'Threads'],
  ['discord', 'Discord'],
  ['twitch', 'Twitch'],
  ['reddit', 'Reddit'],
  ['telegram', 'Telegram'],
  ['snapchat', 'Snapchat'],
  ['pinterest', 'Pinterest'],
  ['whatsapp', 'WhatsApp'],
  ['spotify', 'Spotify'],
  ['steam', 'Steam'],
  ['medium', 'Medium'],
  ['devto', 'DEV'],
  ['codepen', 'CodePen'],
  ['stackoverflow', 'Stack Overflow'],
  ['behance', 'Behance'],
  ['dribbble', 'Dribbble'],
  ['figma', 'Figma'],
  ['website', 'Website'],
  ['blog', 'Blog'],
];

function err(e: unknown, fallback: string) {
  toast.error(e instanceof ApiError ? e.message : fallback);
}

function Gate({ children }: { children: ReactNode }) {
  const me = useStore((s) => s.me);
  const checked = useStore((s) => s.sessionChecked);
  const setSignInOpen = useStore((s) => s.setSignInOpen);
  if (!checked) return <p className="px-5 pt-16 text-ink-2">Loading your account…</p>;
  if (!me) {
    return (
      <div className="mx-auto max-w-xl px-5 pt-16">
        <h1 className="display text-4xl text-ink">Sign in to manage your account.</h1>
        <button type="button" onClick={() => setSignInOpen(true)} className="pressable mt-6 h-11 rounded-md bg-ink px-5 text-bg">
          Sign in
        </button>
      </div>
    );
  }
  return children;
}

export function AccountPage() {
  return (
    <Gate>
      <AccountBody />
    </Gate>
  );
}

function AccountBody() {
  const [require2fa] = useState(require2faRequested);
  const [section, setSection] = useState<Section>(() =>
    require2faRequested() ? 'Security' : (sectionFromHash(window.location.hash) ?? 'Profile'),
  );
  const [profile, setProfile] = useState<AccountProfile | null>(null);

  const patchProfile = (patch: Partial<AccountProfile>) =>
    setProfile((cur) => (cur ? { ...cur, ...patch } : cur));

  const load = () => {
    loadAccountProfile()
      .then(setProfile)
      .catch((e) => err(e, 'Could not load your account.'));
  };
  useEffect(load, []);

  /* Keep the address bar pointing at the open section, and honour
     deep-links (#profile, #messages:<token>, #muted, …) pasted later. */
  useEffect(() => {
    const hash = `#${SECTION_HASH[section]}`;
    if (window.location.hash !== hash) {
      history.replaceState(null, '', `${window.location.pathname}${window.location.search}${hash}`);
    }
  }, [section]);
  useEffect(() => {
    const onHash = () => {
      const next = sectionFromHash(window.location.hash);
      if (next) setSection(next);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  return (
    <div className="mx-auto grid max-w-6xl gap-8 px-5 pt-10 sm:px-6 sm:pt-16 lg:grid-cols-[200px_minmax(0,1fr)]">
      <div>
        <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-signal">Account</p>
        <h1 className="display mt-3 text-4xl text-ink">Settings</h1>
        <nav aria-label="Settings" className="mt-6 grid gap-1">
          {SECTIONS.map((name) => (
            <button
              key={name}
              type="button"
              aria-current={section === name ? 'page' : undefined}
              onClick={() => setSection(name)}
              className={`rounded-lg px-3 py-2 text-left text-sm ${section === name ? 'bg-surface-2 text-ink' : 'text-ink-2 hover:text-ink'}`}
            >
              {name}
            </button>
          ))}
        </nav>
      </div>
      <div className="min-w-0 pb-16">
        {section === 'Profile' && (
          <div className="max-w-3xl">
            <h2 className="mb-5 text-xl text-ink">Profile</h2>
            {profile ? (
              <ProfileSettings profile={profile} onChange={patchProfile} />
            ) : (
              <p className="text-sm text-ink-2">Loading your profile…</p>
            )}
          </div>
        )}
        {section === 'Security' && <SecurityForm profile={profile} require2fa={require2fa} />}
        {section === 'Social' && <SocialForm profile={profile} onSaved={patchProfile} />}
        {section === 'Access' && <AccessForm />}
        {section === 'Messages' && <Messages />}
        {section === 'Ignored' && <Ignored />}
        {section === 'Danger' && <Danger />}
      </div>
    </div>
  );
}

function SecurityForm({ profile, require2fa }: { profile: AccountProfile | null; require2fa: boolean }) {
  const confirm = useConfirm();
  const endSession = useEndSession();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirmNext, setConfirmNext] = useState('');
  const [pwError, setPwError] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [backupRemaining, setBackupRemaining] = useState<number | null>(null);
  const [qr, setQr] = useState('');
  const [secret, setSecret] = useState('');
  const [code, setCode] = useState('');
  const [offPassword, setOffPassword] = useState('');
  const [offCode, setOffCode] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  /** True while freshly-enabled codes wait to be saved before re-login. */
  const [pendingReauth, setPendingReauth] = useState(false);
  const [regenerating, setRegenerating] = useState(false);

  const refreshStatus = () =>
    twoFactorStatus()
      .then((s) => {
        setEnabled(s.enabled);
        setBackupRemaining(s.backupCodesRemaining);
      })
      .catch(() => undefined);

  useEffect(() => {
    void refreshStatus();
  }, []);

  const regenerate = async () => {
    const { ok, value } = await confirm({
      title: 'Regenerate backup codes?',
      body: 'Your old backup codes will stop working. Save the new ones somewhere safe.',
      confirmLabel: 'Regenerate',
      input: { label: 'Authenticator code', placeholder: '123456', required: true },
    });
    if (!ok) return;
    setRegenerating(true);
    try {
      const codes = await regenerateBackupCodes(value.trim());
      setBackupCodes(codes);
      setPendingReauth(false);
      toast.success('New backup codes generated. Save them somewhere safe.');
      void refreshStatus();
    } catch (e) {
      err(e, 'Could not regenerate backup codes.');
    } finally {
      setRegenerating(false);
    }
  };

  return (
    <div className="max-w-xl space-y-8">
      {require2fa && (
        <Notice tone="warning">
          Two-factor authentication is required for your account. Set it up below to continue.
        </Notice>
      )}
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (next !== confirmNext) {
            setPwError('New passwords do not match.');
            return;
          }
          const problem = passwordProblem(next, { username: profile?.username, email: profile?.email });
          if (problem) {
            setPwError(problem);
            return;
          }
          setPwError('');
          changePassword(current, next)
            .then((r) => {
              toast.success(r.message || 'Password updated');
              setCurrent('');
              setNext('');
              setConfirmNext('');
            })
            .catch((e) => err(e, 'Could not change the password.'));
        }}
      >
        <h2 className="text-xl text-ink">Password</h2>
        <PasswordField label="Current password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
        <PasswordField
          label="New password"
          autoComplete="new-password"
          value={next}
          onChange={(e) => {
            setNext(e.target.value);
            setPwError('');
          }}
          required
        />
        <PasswordField
          label="Confirm new password"
          autoComplete="new-password"
          value={confirmNext}
          onChange={(e) => {
            setConfirmNext(e.target.value);
            setPwError('');
          }}
          required
          error={pwError || undefined}
        />
        <button className="pressable h-11 rounded-md bg-ink px-5 text-bg" type="submit">Update password</button>
      </form>
      <div className="space-y-3">
        <h2 className="text-xl text-ink">Two-factor authentication</h2>
        <p className="text-sm text-ink-2">{enabled ? 'Two-factor authentication is on.' : 'Two-factor authentication is off.'}</p>
        {enabled && backupRemaining != null && (
          <p className="text-sm text-ink-2">
            Backup codes remaining: <span className="text-ink">{backupRemaining}</span>
          </p>
        )}
        {!enabled && (
          <>
            <button
              type="button"
              className="pressable h-10 rounded-md px-4 text-sm text-ink ring-1 ring-line"
              onClick={() =>
                startTwoFactor()
                  .then((r) => {
                    setQr(r.qrDataUrl);
                    setSecret(r.secret);
                  })
                  .catch((e) => err(e, 'Could not start setup.'))
              }
            >
              Set up authenticator
            </button>
            {qr && <img src={qr} alt="Authenticator QR code" className="h-40 w-40 rounded-xl bg-white p-2" />}
            {secret && <p className="font-mono text-xs text-ink-3">{secret}</p>}
            {qr && (
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  confirmTwoFactor(code)
                    .then((r) => {
                      toast.success(r.message || 'Two-factor authentication is on');
                      setEnabled(true);
                      setQr('');
                      setSecret('');
                      setCode('');
                      if (r.backupCodes?.length) {
                        // Show the one-time codes first; re-login happens
                        // once they have been saved (the old flow).
                        setBackupCodes(r.backupCodes);
                        setPendingReauth(true);
                      } else {
                        void endSession('/login?mfa=enabled');
                      }
                    })
                    .catch((e) => err(e, 'That code did not work.'));
                }}
              >
                <input className={field} placeholder="6-digit code" value={code} onChange={(e) => setCode(e.target.value)} />
                <button className="pressable h-11 rounded-md bg-ink px-4 text-bg" type="submit">Verify</button>
              </form>
            )}
          </>
        )}
        {enabled && !pendingReauth && (
          <>
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                disableTwoFactor(offPassword, offCode)
                  .then((r) => {
                    toast.success(r.message || 'Two-factor authentication is off');
                    setEnabled(false);
                    // Like the old page: disabling 2FA ends the session.
                    return endSession('/login?mfa=disabled');
                  })
                  .catch((e) => err(e, 'Could not turn off two-factor authentication.'));
              }}
            >
              <input className={field} type="password" placeholder="Password" value={offPassword} onChange={(e) => setOffPassword(e.target.value)} />
              <input className={field} placeholder="Authenticator or backup code" value={offCode} onChange={(e) => setOffCode(e.target.value)} />
              <button className="pressable h-10 rounded-md px-4 text-sm text-danger ring-1 ring-line" type="submit">Turn off</button>
            </form>
            <button
              type="button"
              className="pressable h-10 rounded-md px-4 text-sm text-ink ring-1 ring-line disabled:opacity-60"
              disabled={regenerating}
              onClick={() => void regenerate()}
            >
              {regenerating ? 'Generating…' : 'Regenerate backup codes'}
            </button>
          </>
        )}
        {backupCodes && (
          <div className="space-y-3 rounded-xl bg-surface-2 p-4 ring-1 ring-line">
            <p className="text-sm text-ink">Save these backup codes. Each works once, and they won’t be shown again.</p>
            <BackupCodes codes={backupCodes} />
            {pendingReauth ? (
              <button
                type="button"
                className="pressable h-10 rounded-md bg-ink px-4 text-sm text-bg"
                onClick={() => void endSession('/login?mfa=enabled')}
              >
                I’ve saved them — sign in again
              </button>
            ) : (
              <button
                type="button"
                className="pressable h-10 rounded-md px-4 text-sm text-ink ring-1 ring-line"
                onClick={() => setBackupCodes(null)}
              >
                Done
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function SocialForm({ profile, onSaved }: { profile: AccountProfile | null; onSaved: (patch: Partial<AccountProfile>) => void }) {
  const [links, setLinks] = useState<Record<string, string>>({});
  const [customLinks, setCustomLinks] = useState<CustomLink[]>([]);
  useEffect(() => {
    setLinks(profile?.socialLinks ?? {});
    setCustomLinks(profile?.customLinks ?? []);
  }, [profile]);

  const patchCustom = (i: number, patch: Partial<CustomLink>) =>
    setCustomLinks((rows) => rows.map((c, j) => (j === i ? { ...c, ...patch } : c)));

  return (
    <form
      className="max-w-xl space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        const cleaned = customLinks
          .map((c) => ({ title: c.title.trim(), url: c.url.trim() }))
          .filter((c) => c.title && c.url);
        saveSocialLinks(links, cleaned)
          .then(() => {
            setCustomLinks(cleaned);
            onSaved({ socialLinks: links, customLinks: cleaned });
            toast.success('Social links saved');
          })
          .catch((e) => err(e, 'Could not save links.'));
      }}
    >
      <h2 className="text-xl text-ink">Social links</h2>
      {SOCIAL.map(([key, label]) => (
        <label key={key} className="block text-sm text-ink-2">
          {label}
          <input className={`${field} mt-1.5`} value={links[key] || ''} onChange={(e) => setLinks((s) => ({ ...s, [key]: e.target.value }))} />
        </label>
      ))}
      <div className="space-y-2 pt-2">
        <h3 className="text-sm text-ink">Custom links</h3>
        {customLinks.length === 0 && <p className="text-[13px] text-ink-3">No custom links yet.</p>}
        {customLinks.map((c, i) => (
          <div key={i} className="flex flex-wrap gap-2">
            <input className={`${field} min-w-32 flex-1`} placeholder="Link title" value={c.title} onChange={(e) => patchCustom(i, { title: e.target.value })} aria-label="Custom link title" />
            <input className={`${field} min-w-48 flex-[2]`} placeholder="https://example.com" value={c.url} onChange={(e) => patchCustom(i, { url: e.target.value })} aria-label="Custom link URL" />
            <button
              type="button"
              className="pressable h-11 rounded-md px-3 text-sm text-ink-2 ring-1 ring-line hover:text-ink"
              onClick={() => setCustomLinks((rows) => rows.filter((_, j) => j !== i))}
            >
              Remove
            </button>
          </div>
        ))}
        <button
          type="button"
          className="pressable h-10 rounded-md px-4 text-sm text-ink ring-1 ring-line"
          onClick={() => setCustomLinks((rows) => [...rows, { title: '', url: '' }])}
        >
          Add custom link
        </button>
      </div>
      <button className="pressable h-11 rounded-md bg-ink px-5 text-bg" type="submit">Save links</button>
    </form>
  );
}

function AccessForm() {
  const [code, setCode] = useState('');
  return (
    <div className="max-w-xl space-y-4">
      <h2 className="text-xl text-ink">Contributor access</h2>
      <p className="text-sm text-ink-2">
        Apply from the contact form, or redeem an invite code.
      </p>
      <a href={`${paths.contact()}?category=contributor`} className="inline-flex h-10 items-center rounded-md px-4 text-sm text-ink ring-1 ring-line">
        Apply to contribute
      </a>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          redeemContributorCode(code).then((r) => toast.success(r.message || 'Code redeemed')).catch((e) => err(e, 'That code did not work.'));
        }}
      >
        <input className={field} placeholder="Invite code" value={code} onChange={(e) => setCode(e.target.value)} />
        <button className="pressable h-11 rounded-md bg-ink px-4 text-bg" type="submit">Redeem</button>
      </form>
    </div>
  );
}

function Messages() {
  const [rows, setRows] = useState<Raw[]>([]);
  useEffect(() => {
    getTickets().then((r) => setRows(r.tickets || [])).catch((e) => err(e, 'Could not load messages.'));
  }, []);
  return (
    <div>
      <h2 className="text-xl text-ink">Messages</h2>
      <ul className="mt-4 divide-y divide-line">
        {rows.length === 0 && <li className="py-4 text-sm text-ink-3">No messages yet.</li>}
        {rows.map((t) => (
          <li key={String(t.id)} className="py-3">
            <a href={paths.thread(String(t.thread_token || ''))} className="text-ink hover:underline">
              {String(t.subject || 'Message')}
            </a>
            <p className="text-xs text-ink-3">{String(t.status || '')}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Ignored() {
  const [rows, setRows] = useState<Raw[]>([]);
  const load = () => getIgnored().then((r) => setRows(r.ignored || [])).catch((e) => err(e, 'Could not load ignored users.'));
  useEffect(() => {
    load();
  }, []);
  return (
    <div>
      <h2 className="text-xl text-ink">Ignored users</h2>
      <ul className="mt-4 divide-y divide-line">
        {rows.length === 0 && <li className="py-4 text-sm text-ink-3">You are not ignoring anyone.</li>}
        {rows.map((u) => {
          // GET /api/ignore rows: username, display_name, profile_picture.
          const username = String(u.username || '');
          const displayName = String(u.display_name || username);
          return (
            <li key={username} className="flex items-center gap-3 py-3">
              <Avatar src={uploadUrl(u.profile_picture)} name={displayName} size={36} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-ink">{displayName}</span>
                <a href={paths.profile(username)} className="block truncate text-[13px] text-signal hover:underline">
                  @{username}
                </a>
              </span>
              <button
                type="button"
                className="text-sm text-ink-2 hover:text-ink"
                onClick={() => unignore(username).then(load).catch((e) => err(e, 'Could not remove them.'))}
              >
                Remove
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Danger() {
  const confirm = useConfirm();
  const endSession = useEndSession();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'disable' | 'delete' | null>(null);

  const run = async (action: 'disable' | 'delete') => {
    // lib/api's disableAccount/deleteAccount take (password, code); the
    // server accepts either proof, so send whichever was provided.
    if (!password.trim() && !code.trim()) {
      toast.error('Enter your password or the emailed code first.');
      return;
    }
    const { ok } = await confirm(
      action === 'disable'
        ? {
            title: 'Disable your account?',
            body: 'Your profile and posts will be hidden. You have 90 days to reactivate before your account may be permanently deleted. Your session will end.',
            confirmLabel: 'Disable account',
            tone: 'danger',
          }
        : {
            title: 'Delete your account?',
            body: 'This permanently deletes your account and cannot be undone. Your session will end.',
            confirmLabel: 'Delete account',
            tone: 'danger',
          },
    );
    if (!ok) return;
    setBusy(action);
    try {
      const r = action === 'disable' ? await disableAccount(password, code) : await deleteAccount(password, code);
      toast.success(r.message || (action === 'disable' ? 'Account disabled' : 'Account deleted'));
      // The session is ended server-side either way: log out locally too.
      await endSession('/');
    } catch (e) {
      err(e, action === 'disable' ? 'Could not disable the account.' : 'Could not delete the account.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="max-w-xl space-y-4">
      <h2 className="text-xl text-danger">Danger zone</h2>
      <p className="text-sm text-ink-2">Request a code by email, then confirm with your password or the code.</p>
      <input className={field} type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} />
      <input className={field} placeholder="Email code" value={code} onChange={(e) => setCode(e.target.value)} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className="pressable h-10 rounded-md px-4 text-sm text-ink ring-1 ring-line" onClick={() => requestAccountCode('disable').then((r) => toast.success(r.message || 'Code sent')).catch((e) => err(e, 'Could not send a code.'))}>
          Email a disable code
        </button>
        <button type="button" disabled={busy != null} className="pressable h-10 rounded-md px-4 text-sm text-ink ring-1 ring-line disabled:opacity-60" onClick={() => void run('disable')}>
          {busy === 'disable' ? 'Disabling…' : 'Disable account'}
        </button>
        <button type="button" className="pressable h-10 rounded-md px-4 text-sm text-danger ring-1 ring-line" onClick={() => requestAccountCode('delete').then((r) => toast.success(r.message || 'Code sent')).catch((e) => err(e, 'Could not send a code.'))}>
          Email a delete code
        </button>
        <button type="button" disabled={busy != null} className="pressable h-10 rounded-md bg-danger px-4 text-sm text-white disabled:opacity-60" onClick={() => void run('delete')}>
          {busy === 'delete' ? 'Deleting…' : 'Delete account'}
        </button>
      </div>
    </div>
  );
}
