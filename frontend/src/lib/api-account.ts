/**
 * Sign-in, sign-up and account-settings calls. Same request and response
 * shapes as the original /login, /signup and /account pages (routes/auth.js,
 * routes/users.js, routes/two-factor.js, routes/ignore.js, routes/contact.js).
 *
 * Every write goes through send()/sendForm() from ./api, so CSRF and real
 * session expiry are handled there. A wrong password on a confirmation step
 * comes back as an ordinary ApiError for the caller to show inline.
 */
import { ApiError, enc, fetchSession, getJson, normMe, num, send, sendForm, str, uploadUrl, type Raw } from './api';
import { isClientRoute } from './router';
import { beginSession } from './session-timeout';
import type { Author } from './types';

/* ─── Public config (captcha + OAuth providers) ─────────────────────── */

export interface PublicConfig {
  captcha: { enabled: boolean; siteKey: string };
  oauth: { googleUrl: string | null; githubUrl: string | null };
}

let configPromise: Promise<PublicConfig> | null = null;

/** GET /api/config/public, fetched once per page load (retried after a failure). */
export function getPublicConfig(): Promise<PublicConfig> {
  if (!configPromise) {
    configPromise = getJson<Raw>('/api/config/public', 6000)
      .then((d) => {
        const captcha = (d.captcha ?? {}) as Raw;
        const oauth = (d.oauth ?? {}) as Raw;
        const siteKey = str(captcha.siteKey).trim();
        return {
          captcha: { enabled: !!captcha.enabled && !!siteKey, siteKey },
          oauth: {
            googleUrl: oauth.google ? str(oauth.googleUrl) || '/api/auth/google' : null,
            githubUrl: oauth.github ? str(oauth.githubUrl) || '/api/auth/github' : null,
          },
        };
      })
      .catch((e: unknown) => {
        configPromise = null;
        throw e;
      });
  }
  return configPromise;
}

/* ─── Redirects ─────────────────────────────────────────────────────── */

/**
 * A same-site path to go to after signing in, or the fallback. Same rule as
 * the old login page: must start with "/", not "//", "/\" or "\", and no
 * control characters. Never back to the sign-in page itself.
 */
export function safeRedirect(raw: string | null | undefined, fallback = '/'): string {
  const s = String(raw ?? '').trim();
  if (!s || s.length > 512) return fallback;
  if (!s.startsWith('/') || s.startsWith('//') || s.startsWith('/\\')) return fallback;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(s)) return fallback;
  const path = s.split(/[?#]/)[0] ?? '';
  if (path === '/login' || path === '/signup') return fallback;
  return s;
}

/** Go to a same-site path: in-app when this app renders it, otherwise a page load. */
export function goTo(to: string, navigate: (to: string, opts?: { replace?: boolean }) => void, replace = false) {
  if (isClientRoute(to)) navigate(to, { replace });
  else if (replace) window.location.replace(to);
  else window.location.assign(to);
}

/** The OAuth start URL, forwarding where to land afterwards as `next`. */
export function oauthStartUrl(base: string, next: string | null): string {
  const target = next ? safeRedirect(next, '') : '';
  return target ? `${base}?next=${enc(target)}` : base;
}

/* ─── Sign in ───────────────────────────────────────────────────────── */

export type SignInFailure = {
  ok: false;
  reason: '2fa' | 'captcha' | 'limited' | 'blocked' | 'unverified' | 'credentials' | 'network' | 'error';
  message: string;
  /** Seconds until another attempt is allowed (429). */
  retryAfter?: number;
  /** 2FA: a code was sent and the server rejected it. */
  codeRejected?: boolean;
};

/** Ask for a new verification link. The answer is the same for every address. */
export async function resendVerification(email: string): Promise<string> {
  const d = await send<Raw>('POST', '/api/auth/resend-verification', { email });
  return str(d.message);
}

export type SignInResult = { ok: true; user: Author } | SignInFailure;

function signInFailure(e: unknown, sentCode: boolean): SignInFailure {
  if (!(e instanceof ApiError)) return { ok: false, reason: 'error', message: 'Something went wrong. Try again.' };
  const data = e.data ?? {};
  if (e.status === 0) return { ok: false, reason: 'network', message: 'Could not reach the server. Check your connection and try again.' };
  if (data.twoFactorRequired) {
    return {
      ok: false,
      reason: '2fa',
      codeRejected: sentCode,
      message: sentCode
        ? 'That code didn’t work. Enter the current code from your authenticator app, or an unused backup code.'
        : 'Enter the 6-digit code from your authenticator app.',
    };
  }
  if (data.captchaError) {
    return { ok: false, reason: 'captcha', message: 'The Cloudflare check failed. Complete it again, then sign in.' };
  }
  if (e.status === 429) {
    const retryAfter = num(data.retryAfter) || undefined;
    return { ok: false, reason: 'limited', message: e.message || 'Too many attempts. Try again later.', retryAfter };
  }
  if (data.emailNotVerified) return { ok: false, reason: 'unverified', message: e.message };
  if (e.status === 403) return { ok: false, reason: 'blocked', message: e.message };
  if (e.status >= 500) return { ok: false, reason: 'error', message: 'The server had a problem signing you in. Try again in a moment.' };
  if (Array.isArray(data.errors)) return { ok: false, reason: 'credentials', message: 'Enter a valid email address and your password.' };
  return {
    ok: false,
    reason: 'credentials',
    message: 'That email and password don’t match an account.',
  };
}

export async function signIn(input: {
  email: string;
  password: string;
  rememberMe: boolean;
  code?: string;
  captchaToken?: string;
}): Promise<SignInResult> {
  const code = input.code?.trim() || '';
  try {
    const d = await send<{ user?: Raw }>('POST', '/api/auth/login', {
      email: input.email,
      password: input.password,
      rememberMe: input.rememberMe,
      ...(code ? { two_factor_code: code } : {}),
      ...(input.captchaToken ? { 'cf-turnstile-response': input.captchaToken } : {}),
    });
    const user = (await fetchSession()) ?? (d.user ? normMe({ ...d.user, rememberMe: input.rememberMe }) : null);
    beginSession(input.rememberMe);
    if (!user) return { ok: false, reason: 'error', message: 'You are signed in, but your account could not be loaded. Refresh the page.' };
    return { ok: true, user };
  } catch (e) {
    return signInFailure(e, !!code);
  }
}

/** Finish a Google/GitHub sign-in on an account with 2FA (after /login?oauth_mfa=1). */
export async function completeOAuthMfa(code: string): Promise<{ redirect: string }> {
  const d = await send<Raw>('POST', '/api/auth/oauth/complete-mfa', { two_factor_code: code.trim() });
  beginSession(false);
  return { redirect: safeRedirect(str(d.redirect)) };
}

/** Messages for /login?error=<code> (OAuth failures and blocked accounts). */
export function loginErrorMessage(code: string, provider: string | null): string {
  const name = provider === 'github' ? 'GitHub' : provider === 'google' ? 'Google' : 'social';
  switch (code) {
    case 'oauth_unverified_email':
      return 'Google didn’t confirm a verified email for this account. Verify your Google email address, then try again.';
    case 'oauth_no_public_email':
      return 'No usable email came back from your provider. Make a verified primary email available in your Google or GitHub settings, then try again.';
    case 'oauth_email_account_exists':
      return 'An account with this email already exists. Sign in with your email and password instead.';
    case 'oauth_not_configured':
      return `${name === 'social' ? 'Social' : name} sign-in isn’t set up on this site. Sign in with your email and password.`;
    case 'oauth_requires_password_mfa':
      return 'Your account has two-factor authentication. Sign in with your email and password, then enter your code.';
    case 'oauth_state':
      return `That ${name === 'social' ? '' : `${name} `}sign-in took too long or was started somewhere else. Try again from this page.`;
    case 'signup_closed':
      return `No account here uses that ${name === 'social' ? 'login' : `${name} account`}, and new accounts are not being accepted right now.`;
    case 'account_banned':
      return 'This account has been banned. Contact support if you think this is a mistake.';
    case 'account_inactive':
      return 'This account is no longer active.';
    case 'account_deactivated':
      return 'This account is deactivated. Use the reactivation link from the email we sent when it was disabled.';
    case 'account_locked':
      return 'This account is temporarily locked after too many failed attempts. Try again in a few minutes.';
    case 'invalid_verification_token':
      return 'The verification link is invalid or has expired.';
    case 'verification_failed':
      return 'Something went wrong while verifying your email. Try again.';
    case 'oauth_failed':
    default:
      return `${name === 'social' ? 'Social' : name} sign-in failed or was cancelled. Try again, or use your email and password.`;
  }
}

/* ─── Account profile ───────────────────────────────────────────────── */

export interface CustomLink {
  title: string;
  url: string;
}

export interface AccountProfile {
  id: string;
  username: string;
  email: string;
  firstName: string;
  lastName: string;
  displayName: string;
  bio: string;
  avatarUrl?: string;
  bannerUrl?: string;
  socialLinks: Record<string, string>;
  /** Stored as `custom_links: [{title, url}]` inside the social_links JSON. */
  customLinks: CustomLink[];
  hideFollowers: boolean;
  hideFollowing: boolean;
  createdAt: string;
  /** Unexpired email-change request waiting for its code, or "". */
  pendingEmail: string;
}

function parseLinks(v: unknown): { links: Record<string, string>; customLinks: CustomLink[] } {
  let obj: unknown = v;
  if (typeof v === 'string') {
    try {
      obj = JSON.parse(v || '{}');
    } catch {
      obj = {};
    }
  }
  const links: Record<string, string> = {};
  const customLinks: CustomLink[] = [];
  if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
    for (const [k, val] of Object.entries(obj as Raw)) {
      // custom_links is an array, not a handle: keep it separate so a later
      // social-links save can send it back instead of wiping it.
      if (k === 'custom_links') {
        if (Array.isArray(val)) {
          for (const c of val as Raw[]) {
            if (!c || typeof c !== 'object') continue;
            const title = str(c.title).trim();
            const url = str(c.url).trim();
            if (title || url) customLinks.push({ title, url });
          }
        }
        continue;
      }
      if (typeof val === 'string') links[k] = val;
    }
  }
  return { links, customLinks };
}

export async function loadAccountProfile(): Promise<AccountProfile> {
  const d = await getJson<Raw>('/api/users/profile', 10_000);
  const u = (d.user && typeof d.user === 'object' ? d.user : d) as Raw;
  const parsedLinks = parseLinks(u.social_links);
  return {
    id: str(u.id),
    username: str(u.username),
    email: str(u.email),
    firstName: str(u.first_name),
    lastName: str(u.last_name),
    displayName: str(u.display_name),
    bio: str(u.bio),
    avatarUrl: uploadUrl(u.profile_picture),
    bannerUrl: uploadUrl(u.banner_image),
    socialLinks: parsedLinks.links,
    customLinks: parsedLinks.customLinks,
    hideFollowers: !!num(u.hide_followers) || u.hide_followers === true,
    hideFollowing: !!num(u.hide_following) || u.hide_following === true,
    createdAt: str(u.created_at),
    pendingEmail: str(u.pending_email),
  };
}

/** Wall lock isn't in /api/users/profile; the public profile has it. */
export async function loadWallLocked(username: string): Promise<boolean> {
  const d = await getJson<{ user?: Raw }>(`/api/users/${enc(username)}/profile`, 8000);
  return !!d.user?.wall_locked;
}

export async function saveProfile(body: {
  username: string;
  display_name: string;
  first_name: string;
  last_name: string;
  bio: string;
}): Promise<string> {
  const d = await send<Raw>('PUT', '/api/users/profile', body);
  return str(d.message) || 'Profile saved.';
}

export async function savePrivacy(hideFollowers: boolean, hideFollowing: boolean): Promise<void> {
  await send('PUT', '/api/users/profile/privacy', { hide_followers: hideFollowers, hide_following: hideFollowing });
}

export async function setWallLock(locked: boolean): Promise<void> {
  await send('PATCH', '/api/users/wall-lock', { locked });
}

export type ImageKind = 'avatar' | 'banner';
const IMAGE_ROUTE: Record<ImageKind, { url: string; field: string }> = {
  avatar: { url: '/api/users/profile_picture', field: 'profile_picture' },
  banner: { url: '/api/users/banner_image', field: 'banner_image' },
};

export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;

/** Multipart upload; the server re-encodes it and answers with the new path. */
export async function uploadImage(kind: ImageKind, file: File): Promise<string | undefined> {
  const { url, field } = IMAGE_ROUTE[kind];
  const form = new FormData();
  form.append(field, file);
  const d = await sendForm<Raw>('POST', url, form);
  return uploadUrl(d[field]);
}

export async function removeImage(kind: ImageKind): Promise<void> {
  await send('DELETE', IMAGE_ROUTE[kind].url);
}

export async function saveSocialLinks(links: Record<string, string>, customLinks: CustomLink[] = []): Promise<void> {
  const custom_links = customLinks
    .map((c) => ({ title: c.title.trim(), url: c.url.trim() }))
    .filter((c) => c.title && c.url);
  // Always send custom_links back: the endpoint replaces the whole
  // social_links value, so omitting it would wipe the stored links.
  await send('PUT', '/api/users/social-links', { social_links: { ...links, custom_links } });
}

/** The new address gets a code once the change is confirmed with the password or a code sent to the current address. */
export async function requestEmailChange(
  newEmail: string,
  proof: { password: string } | { code: string },
): Promise<{ message: string; pendingEmail: string }> {
  const d = await send<Raw>('POST', '/api/users/email-change/request', { new_email: newEmail, ...proof });
  return { message: str(d.message), pendingEmail: str(d.pending_email) || newEmail };
}

export async function confirmEmailChange(newEmail: string, code: string): Promise<{ message: string; email: string }> {
  const d = await send<Raw>('POST', '/api/users/email-change/confirm', { new_email: newEmail, code });
  return { message: str(d.message), email: str(d.email) || newEmail };
}

export async function changePassword(current: string, next: string): Promise<void> {
  await send('PUT', '/api/users/change-password', { current_password: current, new_password: next });
}

/* ─── Signed-in devices ─────────────────────────────────────────────── */

export interface Device {
  id: string;
  current: boolean;
  /** "Chrome on Windows" */
  device: string;
  /** "Password", "Google", "GitHub", or "" when it isn't known. */
  method: string;
  ip: string;
  createdAt: string;
  lastSeenAt: string;
}

export async function loadDevices(): Promise<Device[]> {
  const d = await getJson<{ sessions?: Raw[] }>('/api/auth/sessions', 10_000);
  return (d.sessions ?? []).map((s) => ({
    id: str(s.id),
    current: !!s.current,
    device: str(s.device),
    method: str(s.method),
    ip: str(s.ip),
    createdAt: str(s.createdAt),
    lastSeenAt: str(s.lastSeenAt),
  }));
}

export async function signOutDevice(id: string): Promise<void> {
  await send('DELETE', `/api/auth/sessions/${enc(id)}`);
}

export async function signOutOtherDevices(): Promise<void> {
  await send('POST', '/api/auth/sessions/revoke-others');
}

/* ─── Two-factor ────────────────────────────────────────────────────── */

export interface TwoFactorStatus {
  enabled: boolean;
  enrolledAt: string;
  backupCodesRemaining: number;
}

export async function twoFactorStatus(): Promise<TwoFactorStatus> {
  const d = await getJson<Raw>('/api/2fa/status', 8000);
  return { enabled: !!d.enabled, enrolledAt: str(d.enrolledAt), backupCodesRemaining: num(d.backupCodesRemaining) };
}

export async function twoFactorRequirement(): Promise<{ requireAll: boolean; requireAdmins: boolean }> {
  try {
    const d = await getJson<Raw>('/api/2fa/requirement', 8000);
    return { requireAll: !!d.requireAll, requireAdmins: !!d.requireAdmins };
  } catch {
    return { requireAll: false, requireAdmins: false };
  }
}

export async function disableTwoFactor(password: string, code: string): Promise<void> {
  await send('POST', '/api/2fa/disable', { password, code });
}

export async function regenerateBackupCodes(code: string): Promise<string[]> {
  const d = await send<Raw>('POST', '/api/2fa/backup-codes', { code });
  return Array.isArray(d.backupCodes) ? d.backupCodes.map(String) : [];
}

/* ─── Contributor, support tickets, ignored users ───────────────────── */

export async function redeemContributorCode(code: string): Promise<string> {
  const d = await send<Raw>('POST', '/api/users/redeem-contributor-code', { code });
  return str(d.message) || 'Contributor access granted.';
}

export interface SupportTicket {
  id: string;
  subject: string;
  status: string;
  createdAt: string;
  token: string;
}

export async function loadMyTickets(): Promise<SupportTicket[]> {
  const d = await getJson<{ tickets?: Raw[] }>('/api/contact/my-tickets', 10_000);
  return (d.tickets ?? []).map((t) => ({
    id: str(t.id),
    subject: str(t.subject) || 'No subject',
    status: str(t.status) || 'open',
    createdAt: str(t.created_at),
    token: str(t.thread_token),
  }));
}

export interface IgnoredUser {
  id: string;
  username: string;
  displayName: string;
  avatarUrl?: string;
  ignoredAt: string;
}

export async function loadIgnoredUsers(page: number): Promise<{ users: IgnoredUser[]; page: number; pages: number; total: number }> {
  const d = await getJson<{ ignored?: Raw[]; pagination?: Raw }>(`/api/ignore?page=${page}&limit=50`, 10_000);
  const users = (d.ignored ?? []).map((u) => ({
    id: str(u.id),
    username: str(u.username),
    displayName: str(u.display_name) || str(u.username),
    avatarUrl: uploadUrl(u.profile_picture),
    ignoredAt: str(u.ignored_at),
  }));
  const p = d.pagination ?? {};
  return { users, page: num(p.page) || page, pages: Math.max(1, num(p.pages)), total: num(p.total) };
}

export async function unignoreUser(username: string): Promise<void> {
  await send('DELETE', `/api/ignore/${enc(username)}`);
}

/* ─── Disable / delete ──────────────────────────────────────────────── */

export type CloseAction = 'disable' | 'delete';

/** Email a 6-digit code (15 minutes) for confirming disable/delete without a password. */
export async function requestAccountCode(action: CloseAction): Promise<string> {
  const d = await send<Raw>('POST', '/api/users/request-account-confirm', { action });
  return str(d.message) || 'Confirmation code sent to your email.';
}

/**
 * Disable or delete the account. `proof` is the password (or a current
 * authenticator code), or the emailed code.
 */
export async function closeAccount(action: CloseAction, proof: { password: string } | { code: string }): Promise<string> {
  const d =
    action === 'disable'
      ? await send<Raw>('PUT', '/api/users/disable-account', proof)
      : await send<Raw>('DELETE', '/api/users/delete-account', proof);
  return str(d.message) || (action === 'disable' ? 'Account disabled.' : 'Account deleted.');
}

/** True when a request was refused because this account must enrol in 2FA first. */
export function needsTwoFactorEnrollment(e: unknown): boolean {
  return e instanceof ApiError && !!e.data?.twoFactorEnrollmentRequired;
}
