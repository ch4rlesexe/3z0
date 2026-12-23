/**
 * Data layer. Talks to the real 3Z0 Express API through the Vite proxy
 * (/api → the 3Z0 server). It probes once; if the server isn't there, every
 * call after that goes straight to demo data and the UI simulates writes.
 *
 * Writes follow the server's own rules, which I verified against a running
 * instance:
 *   - a session CSRF token from GET /api/csrf goes in `X-CSRF-Token`
 *     (the legacy `X-Requested-With` header is sent too, as the main site does)
 *   - the httpOnly `authToken` cookie carries the login; cookies are scoped by
 *     host, not port, so a session from the main site carries over here
 *   - a POST without the CSRF headers is refused with 403
 */
import DOMPurify from 'dompurify';
import {
  REACTIONS,
  type Author,
  type Comment,
  type DataSource,
  type Notification,
  type Post,
  type ReactionCounts,
  type ReactionType,
} from './types';
import { POSTS, USERS, mockComments } from './mock';
import { decodeEntities, readMinutesFromHtml } from './format';
import { effectiveSort, orderDesks, type Facets, type Filters } from './archive';
import { hashString } from './rng';

let source: DataSource | null = null;
let probing: Promise<DataSource> | null = null;

export type Raw = Record<string, unknown>;

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public data?: Raw,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export const str = (v: unknown, d = '') => (typeof v === 'string' ? v : v == null ? d : String(v));
export const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
export const enc = encodeURIComponent;

/** The server answers with `{message}` or express-validator's `{errors:[{msg}]}`. */
export function serverMessage(data: Raw | undefined): string {
  if (!data) return '';
  if (typeof data.message === 'string' && data.message) return data.message;
  const errs = data.errors;
  if (Array.isArray(errs) && errs[0] && typeof (errs[0] as Raw).msg === 'string') return (errs[0] as Raw).msg as string;
  return '';
}

export async function getJson<T>(url: string, timeoutMs = 3500): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new ApiError('Could not reach the server', 0);
  }
  const data = (await res.json().catch(() => ({}))) as Raw;
  if (!res.ok) throw new ApiError(serverMessage(data) || `Request failed (${res.status})`, res.status, data);
  const type = res.headers.get('content-type') || '';
  if (!type.includes('application/json')) throw new ApiError(`Not JSON: ${url}`, res.status);
  return data as T;
}

/** Demo data is a design-time aid. The built site always talks to the real API. */
export const DEMO_ALLOWED = import.meta.env.DEV;

export function detectSource(): Promise<DataSource> {
  if (!DEMO_ALLOWED) source = 'live';
  if (source) return Promise.resolve(source);
  if (!probing) {
    probing = getJson<{ posts?: unknown[] }>('/api/posts?limit=1', 2500)
      .then((d) => (Array.isArray(d.posts) ? 'live' : 'demo'))
      .catch(() => 'demo' as const)
      .then((s) => (source = s));
  }
  return probing;
}

/* ─── Writes: CSRF, ordering, auth failures ────────────────────────── */

let csrf: string | null = null;
let csrfInflight: Promise<string> | null = null;

export async function getCsrf(force = false): Promise<string> {
  if (csrf && !force) return csrf;
  if (!csrfInflight || force) {
    csrfInflight = getJson<{ csrfToken: string }>('/api/csrf')
      .then((d) => (csrf = d.csrfToken))
      .finally(() => {
        csrfInflight = null;
      });
  }
  return csrfInflight;
}

/**
 * Only the auth middleware's own refusals mean the session is gone. Routes
 * also answer 401 for a wrong password on a confirmation step ("Current
 * password is incorrect"), which must not sign the user out.
 */
export function isSessionExpiry(status: number, message: string): boolean {
  if (status === 401) return /access token required|session expired|user not found|authentication required|not authenticated/i.test(message) || !message;
  if (status === 403) return /invalid token|session expired/i.test(message);
  return false;
}

let onUnauthorized: (() => void) | null = null;
/** App wires this so an expired session drops back to the signed-out state. */
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

export async function send<T = Raw>(
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  body?: unknown,
  canRetry = true,
): Promise<T> {
  const token = await getCsrf();
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        'X-CSRF-Token': token,
        'X-Requested-With': 'XMLHttpRequest',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new ApiError('Could not reach the server. Check your connection and try again.', 0);
  }
  const data = (await res.json().catch(() => ({}))) as Raw;
  if (res.ok) return data as T;

  const message = serverMessage(data);
  // The session (and its CSRF token) can rotate; refresh once and retry.
  if (res.status === 403 && canRetry && /could not be verified/i.test(message)) {
    csrf = null;
    return send<T>(method, url, body, false);
  }
  if (isSessionExpiry(res.status, message)) {
    onUnauthorized?.();
    throw new ApiError('Your session has expired. Please sign in again.', res.status, data);
  }
  throw new ApiError(message || `Request failed (${res.status})`, res.status, data);
}

/**
 * Multipart upload (images, PDFs) with the same CSRF and session handling as
 * send(). The browser sets the multipart Content-Type and boundary itself.
 */
export async function sendForm<T = Raw>(
  method: 'POST' | 'PUT' | 'PATCH',
  url: string,
  form: FormData,
  canRetry = true,
  timeoutMs = 60_000,
): Promise<T> {
  const token = await getCsrf();
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: { Accept: 'application/json', 'X-CSRF-Token': token, 'X-Requested-With': 'XMLHttpRequest' },
      body: form,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new ApiError('Could not reach the server. Check your connection and try again.', 0);
  }
  const data = (await res.json().catch(() => ({}))) as Raw;
  if (res.ok) return data as T;
  const message = serverMessage(data);
  if (res.status === 403 && canRetry && /could not be verified/i.test(message)) {
    csrf = null;
    return sendForm<T>(method, url, form, false, timeoutMs);
  }
  if (isSessionExpiry(res.status, message)) {
    onUnauthorized?.();
    throw new ApiError('Your session has expired. Please sign in again.', res.status, data);
  }
  throw new ApiError(message || `Request failed (${res.status})`, res.status, data);
}

/** GET with a longer timeout, for admin and editor screens that load more. */
export function getSlow<T>(url: string): Promise<T> {
  return getJson<T>(url, 15_000);
}

const chains = new Map<string, Promise<unknown>>();
/**
 * Run writes for the same target strictly in order. A reaction toggled twice
 * quickly must reach the server as on→off, never off→on, because the server
 * toggles rather than sets.
 */
export function enqueue<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = chains.get(key) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  chains.set(key, next);
  next
    .finally(() => {
      if (chains.get(key) === next) chains.delete(key);
    })
    .catch(() => undefined);
  return next;
}

/* ─── Normalisers: the API is snake_case and loosely typed ─────────── */

function sanitize(html: string): string {
  return DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });
}

export function uploadUrl(v: unknown): string | undefined {
  const s = str(v).trim();
  if (!s) return undefined;
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith('/uploads/')) return s;
  if (/^[\w./-]+\.(png|jpe?g|gif|webp|avif)$/i.test(s)) return `/uploads/${s.replace(/^\/?uploads\//, '')}`;
  return undefined;
}

export function normAuthor(r: Raw, prefix = 'author_'): Author {
  const username = str(r[`${prefix}username`] ?? r.username, 'unknown');
  const first = str(r[`${prefix}first_name`] ?? r.first_name);
  const last = str(r[`${prefix}last_name`] ?? r.last_name);
  const displayName = decodeEntities(
    str(r[`${prefix}display_name`] ?? r.display_name) || [first, last].filter(Boolean).join(' ') || username,
  );
  return {
    username,
    displayName,
    avatarUrl: uploadUrl(r[`${prefix}avatar`] ?? r.author_profile_picture ?? r.profile_picture ?? r.avatar),
  };
}

export function normMe(u: Raw): Author {
  return {
    ...normAuthor(u, ''),
    userId: str(u.id),
    role: u.is_admin ? 'Admin' : undefined,
    bio: decodeEntities(str(u.bio)) || undefined,
    email: str(u.email) || undefined,
    isAdmin: !!u.is_admin,
    isVerified: !!u.is_verified,
    rememberMe: !!u.rememberMe,
    warningsCount: num(u.warnings_count),
    warningReason: str(u.warning_reason) || undefined,
    joinedAt: str(u.created_at) || undefined,
  };
}

export function normTags(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(String);
  if (typeof v === 'string' && v.trim()) {
    try {
      const parsed = JSON.parse(v);
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch {
      return v.split(',').map((s) => s.trim()).filter(Boolean);
    }
  }
  return [];
}

function emptyReactions(): ReactionCounts {
  return Object.fromEntries(REACTIONS.map((r) => [r.type, 0])) as ReactionCounts;
}

const isReactionType = (v: unknown): v is ReactionType => REACTIONS.some((r) => r.type === v);

export function normPost(r: Raw): Post {
  const slug = str(r.slug) || str(r.id);
  const contentHtml = sanitize(str(r.content_html) || str(r.content));
  const total = num(r.reaction_count);
  const reactions = emptyReactions();
  reactions.like = total; // the list endpoint only has a total; detail fills the breakdown
  return {
    id: str(r.id),
    slug,
    title: decodeEntities(str(r.title, 'Untitled')),
    excerpt: decodeEntities(str(r.excerpt) || contentHtml.replace(/<[^>]+>/g, ' ').trim().slice(0, 180)),
    contentHtml,
    category: str(r.category, 'General'),
    tags: normTags(r.tags),
    publishedAt: str(r.published_at) || str(r.created_at) || new Date().toISOString(),
    readMinutes: readMinutesFromHtml(contentHtml),
    views: num(r.view_count),
    reactions,
    commentCount: num(r.comment_count),
    author: normAuthor(r),
    coverSeed: hashString(slug),
    coverUrl: uploadUrl(r.featured_image),
    commentsLocked: !!r.comments_locked && r.comments_locked !== '0',
    authorId: r.author_id != null ? str(r.author_id) : undefined,
    status: str(r.status) || undefined,
    updatedAt: str(r.updated_at) || undefined,
    coauthors: Array.isArray(r.coauthors)
      ? (r.coauthors as Raw[]).map((c) => ({ ...normAuthor(c, ''), userId: str(c.id) }))
      : undefined,
    related: Array.isArray(r.related_posts)
      ? (r.related_posts as Raw[]).map((x) => ({
          id: str(x.id),
          slug: str(x.slug) || str(x.id),
          title: decodeEntities(str(x.title, 'Untitled')),
          excerpt: decodeEntities(str(x.excerpt)),
          coverUrl: uploadUrl(x.featured_image),
          publishedAt: str(x.published_at),
          category: str(x.category, 'General'),
        }))
      : undefined,
    myReactions: Array.isArray(r.user_reactions) ? (r.user_reactions as unknown[]).filter(isReactionType) : undefined,
  };
}

function normReactions(d: Raw): { counts: ReactionCounts; mine: ReactionType[] } {
  const src = (d.reactions ?? d.reactionCounts ?? d.counts ?? {}) as Raw;
  const counts = emptyReactions();
  for (const k of Object.keys(counts) as ReactionType[]) counts[k] = num(src[k]);
  const mine = Array.isArray(d.userReactions) ? d.userReactions.filter(isReactionType) : [];
  return { counts, mine };
}

export function normComment(r: Raw): Comment {
  const raw = str(r.content ?? r.body);
  const deleted = !!(r.deleted_by_user || r.deleted_by_moderator) || (r.id != null && raw === '');
  const vote = r.user_vote === 'up' ? 1 : r.user_vote === 'down' ? -1 : 0;
  return {
    id: str(r.id),
    parentId: r.parent_id == null || num(r.parent_id) === 0 ? null : str(r.parent_id),
    userId: r.user_id != null ? str(r.user_id) : undefined,
    author: normAuthor(r, ''),
    body: decodeEntities(raw.replace(/<[^>]+>/g, '')),
    createdAt: str(r.created_at) || new Date().toISOString(),
    score: num(r.upvotes ?? r.upvote_count) - num(r.downvotes ?? r.downvote_count),
    myVote: vote,
    deleted,
    pending: r.is_approved != null && !r.is_approved,
  };
}

export function normNotification(r: Raw): Notification {
  const hay = `${str(r.type)} ${str(r.title)} ${str(r.message)}`.toLowerCase();
  const kind: Notification['kind'] = hay.includes('follow')
    ? 'follow'
    : hay.includes('mention')
      ? 'mention'
      : hay.includes('react')
        ? 'reaction'
        : 'comment';
  const from = str(r.from_username);
  return {
    id: str(r.id),
    kind,
    actor: from
      ? { username: from, displayName: decodeEntities(str(r.from_display_name) || from), avatarUrl: uploadUrl(r.from_avatar) }
      : { username: 'system', displayName: '3Z0' },
    text: decodeEntities(str(r.message) || str(r.title)),
    target: str(r.post_slug) || undefined,
    createdAt: str(r.created_at) || new Date().toISOString(),
    read: !!r.is_read,
  };
}

/* ─── Reads ────────────────────────────────────────────────────────── */

export interface Loaded<T> {
  data: T;
  source: DataSource;
}

export async function getPosts(): Promise<Loaded<Post[]>> {
  if ((await detectSource()) === 'live') {
    try {
      const d = await getJson<{ posts: Raw[] }>('/api/posts?limit=24');
      const posts = d.posts.map(normPost);
      if (posts[0]) posts[0].featured = true;
      return { data: posts, source: 'live' };
    } catch (e) {
      if (!DEMO_ALLOWED) throw e;
    }
  }
  return { data: POSTS, source: 'demo' };
}

/* ─── The archive (/blog), live mode ───────────────────────────────── */

export interface ArchivePage {
  posts: Post[];
  /** Matches across every page, as the server counted them. */
  total: number;
}

/** One page of the archive, filtered and sorted by the server (same parameters as the old /blog page). */
export async function queryArchive(f: Filters, page: number, limit: number): Promise<ArchivePage> {
  const qs = new URLSearchParams({ page: String(page), limit: String(limit), sort: effectiveSort(f) });
  if (f.desks.length) qs.set('categories', f.desks.join(','));
  if (f.text.trim()) qs.set('search', f.text.trim());
  if (f.tag.trim()) qs.set('tag', f.tag.trim());
  if (f.range !== 'all') qs.set('date_range', f.range);
  const d = await getJson<{ posts?: Raw[]; pagination?: Raw }>(`/api/posts?${qs}`, 8000);
  const posts = (d.posts ?? []).map(normPost);
  const total = d.pagination ? num(d.pagination.totalPosts) : posts.length;
  return { posts, total: Math.max(total, posts.length) };
}

/** Every category with its post count, and the 40 most used tags (GET /api/posts/filters). */
export async function getArchiveFacets(): Promise<Facets> {
  const d = await getJson<{ categories?: Raw[]; tags?: Raw[] }>('/api/posts/filters', 8000);
  const desks = (d.categories ?? [])
    .map((c) => ({ name: decodeEntities(str(c.category ?? c.name)), count: num(c.post_count) }))
    .filter((c) => c.name);
  const tags = (d.tags ?? [])
    .map((t) => ({ name: decodeEntities(str(t.name)), count: num(t.post_count) }))
    .filter((t) => t.name);
  return { desks: orderDesks(desks), tags };
}

export async function fetchReactions(postId: string): Promise<{ counts: ReactionCounts; mine: ReactionType[] }> {
  return normReactions(await getJson<Raw>(`/api/posts/${enc(postId)}/reactions`));
}

export async function getPost(slug: string): Promise<Loaded<Post | null>> {
  if ((await detectSource()) === 'live') {
    try {
      // The detail route: co-authors, related posts, the viewer's reactions, and it records the view.
      const d = await getJson<{ post: Raw }>(`/api/posts/id/${enc(slug)}`, 10_000);
      const post = normPost(d.post);
      try {
        const rx = await fetchReactions(post.id);
        post.reactions = rx.counts;
        post.myReactions = rx.mine;
      } catch {
        /* keep the list total */
      }
      return { data: post, source: 'live' };
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return { data: null, source: 'live' };
      if (!DEMO_ALLOWED) throw e;
    }
  }
  return { data: POSTS.find((p) => p.slug === slug) ?? null, source: 'demo' };
}

export async function getComments(post: Post): Promise<Loaded<Comment[]>> {
  if ((await detectSource()) === 'live') {
    try {
      const d = await getJson<{ comments: Raw[] }>(`/api/posts/${enc(post.id)}/comments?sort=top_voted`);
      return { data: d.comments.map(normComment), source: 'live' };
    } catch (e) {
      if (!DEMO_ALLOWED) throw e;
    }
  }
  return { data: mockComments(post), source: 'demo' };
}

export async function getProfile(username: string): Promise<Loaded<{ user: Author; posts: Post[] } | null>> {
  if ((await detectSource()) === 'live') {
    try {
      const d = await getJson<{ user: Raw }>(`/api/users/${enc(username)}/profile`);
      const u = d.user;
      const user: Author = {
        ...normAuthor(u, ''),
        bio: decodeEntities(str(u.bio)),
        bannerUrl: uploadUrl(u.banner_image),
        joinedAt: str(u.created_at),
        postsCount: num(u.posts_count),
        followers: num(u.followers_count),
        following: num(u.following_count),
      };
      let posts: Post[] = [];
      try {
        const p = await getJson<{ posts: Raw[] }>(`/api/users/${enc(username)}/posts`);
        posts = (p.posts || []).map(normPost);
      } catch {
        /* profile without posts */
      }
      return { data: { user, posts }, source: 'live' };
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return { data: null, source: 'live' };
      if (!DEMO_ALLOWED) throw e;
    }
  }
  const user = USERS[username];
  if (!user) return { data: null, source: 'demo' };
  return { data: { user, posts: POSTS.filter((p) => p.author.username === username) }, source: 'demo' };
}

/* ─── Session ──────────────────────────────────────────────────────── */

/** The signed-in user, or null. Also picks up a session created on the main site. */
export async function fetchSession(): Promise<Author | null> {
  try {
    const d = await getJson<{ user: Raw }>('/api/auth/me');
    return normMe(d.user);
  } catch {
    return null;
  }
}

export type LoginResult =
  | { ok: true; user: Author }
  | { ok: false; reason: 'credentials' | '2fa' | 'captcha' | 'limited' | 'error'; message: string };

export async function login(email: string, password: string, code?: string, captchaToken?: string): Promise<LoginResult> {
  try {
    const d = await send<{ user: Raw }>('POST', '/api/auth/login', {
      email,
      password,
      ...(code ? { two_factor_code: code } : {}),
      ...(captchaToken ? { 'cf-turnstile-response': captchaToken } : {}),
    });
    return { ok: true, user: (await fetchSession()) ?? normMe(d.user) };
  } catch (e) {
    if (!(e instanceof ApiError)) return { ok: false, reason: 'error', message: 'Something went wrong. Try again.' };
    const data = e.data ?? {};
    if (data.twoFactorRequired) {
      return {
        ok: false,
        reason: '2fa',
        message: code ? 'That code didn’t work. Try the next one.' : 'Enter the 6-digit code from your authenticator app.',
      };
    }
    if (data.captchaError) {
      return {
        ok: false,
        reason: 'captcha',
        message: e.message || 'Captcha verification failed. Complete the check and try again.',
      };
    }
    if (e.status === 429) return { ok: false, reason: 'limited', message: e.message };
    if (e.status === 0) return { ok: false, reason: 'error', message: e.message };
    return { ok: false, reason: 'credentials', message: e.message || 'Invalid credentials' };
  }
}

export async function registerAccount(body: {
  first_name: string;
  last_name: string;
  username: string;
  email: string;
  password: string;
  terms: true;
  newsletter: boolean;
  captchaToken?: string;
}): Promise<{ message: string }> {
  const { captchaToken, ...rest } = body;
  return send('POST', '/api/auth/register', {
    ...rest,
    ...(captchaToken ? { 'cf-turnstile-response': captchaToken } : {}),
  });
}

export async function checkUsername(username: string): Promise<{ available: boolean; message?: string }> {
  return getJson(`/api/auth/check-username?username=${enc(username)}`);
}

export async function requestPasswordReset(email: string): Promise<{ message: string }> {
  return send('POST', '/api/auth/forgot-password', { email });
}

export async function resetPassword(token: string, password: string): Promise<{ message: string }> {
  return send('POST', '/api/auth/reset-password', { token, password });
}

export async function verifyEmail(token: string): Promise<{ message: string }> {
  return send('POST', '/api/auth/verify', { token });
}

export async function reactivateAccount(token: string): Promise<{ message: string; redirect?: string }> {
  return send('POST', '/api/auth/reactivate', { token });
}

export async function getAccount(): Promise<Raw> {
  return getJson('/api/users/profile');
}

export async function saveAccount(body: Raw): Promise<{ message?: string }> {
  return send('PUT', '/api/users/profile', body);
}

export async function saveSocialLinks(social_links: Record<string, string>): Promise<{ message?: string }> {
  return send('PUT', '/api/users/social-links', { social_links });
}

export async function changePassword(current_password: string, new_password: string): Promise<{ message?: string }> {
  return send('PUT', '/api/users/change-password', { current_password, new_password });
}

export async function requestEmailChange(email: string): Promise<{ message?: string }> {
  return send('POST', '/api/users/email-change/request', { new_email: email });
}

export async function confirmEmailChange(email: string, code: string): Promise<{ message?: string }> {
  return send('POST', '/api/users/email-change/confirm', { new_email: email, code });
}

export async function redeemContributorCode(code: string): Promise<{ message?: string }> {
  return send('POST', '/api/users/redeem-contributor-code', { code });
}

export async function requestAccountCode(action: 'disable' | 'delete'): Promise<{ message?: string }> {
  return send('POST', '/api/users/request-account-confirm', { action });
}

export async function disableAccount(password: string, code: string): Promise<{ message?: string }> {
  return send('PUT', '/api/users/disable-account', { password, code });
}

export async function deleteAccount(password: string, code: string): Promise<{ message?: string }> {
  return send('DELETE', '/api/users/delete-account', { password, code });
}

export async function getIgnored(): Promise<{ ignored?: Raw[] }> {
  return getJson('/api/ignore');
}

export async function unignore(username: string): Promise<void> {
  await send('DELETE', `/api/ignore/${enc(username)}`);
}

export async function getTickets(): Promise<{ tickets?: Raw[] }> {
  return getJson('/api/contact/my-tickets');
}

export async function getThread(token: string): Promise<Raw> {
  return getJson(`/api/contact/thread/${enc(token)}`);
}

export async function replyToThread(token: string, message: string): Promise<{ message?: string }> {
  return send('POST', `/api/contact/thread/${enc(token)}/reply`, { message });
}

export async function twoFactorStatus(): Promise<{ enabled: boolean; backupCodesRemaining: number }> {
  return getJson('/api/2fa/status');
}

export async function startTwoFactor(): Promise<{ secret: string; qrDataUrl: string }> {
  return send('POST', '/api/2fa/setup', {});
}

export async function confirmTwoFactor(code: string): Promise<{ message?: string; backupCodes?: string[] }> {
  return send('POST', '/api/2fa/verify-setup', { code });
}

export async function disableTwoFactor(password: string, code: string): Promise<{ message?: string }> {
  return send('POST', '/api/2fa/disable', { password, code });
}

export async function myPosts(): Promise<{ posts?: Raw[] }> {
  return getJson('/api/posts/author/mine?limit=50&page=1');
}

export async function editorCategories(): Promise<{ categories?: { name: string }[] }> {
  return getJson('/api/posts/categories/editor');
}

export async function editorPost(id: string): Promise<{ post: Raw }> {
  return getJson(`/api/posts/contributor-editor/${enc(id)}`);
}

export async function saveAuthorPost(
  body: { title: string; content: string; excerpt: string; category: string; tags: string[]; status: string },
  id?: string,
): Promise<{ message?: string; postId?: number; slug?: string }> {
  if (id) return send('PUT', `/api/posts/${enc(id)}/author`, body);
  return send('POST', '/api/posts/author', body);
}

export async function publicDocument(name: string): Promise<{ title: string; html: string }> {
  return getJson(`/api/public-documents/${enc(name)}`);
}

export async function logout(): Promise<void> {
  try {
    await send('POST', '/api/auth/logout', {});
  } finally {
    csrf = null;
  }
}

/* ─── Writes ───────────────────────────────────────────────────────── */

/** Toggles one reaction type. 3Z0 lets a user hold several types at once. */
export async function toggleReaction(postId: string, type: ReactionType): Promise<'added' | 'removed'> {
  const d = await send<{ action?: string }>('POST', `/api/posts/${enc(postId)}/reactions`, { reactionType: type });
  return d.action === 'removed' ? 'removed' : 'added';
}

export async function postComment(postId: string, content: string): Promise<string> {
  const d = await send<{ commentId: number }>('POST', `/api/posts/${enc(postId)}/comments`, { content });
  return String(d.commentId);
}

export async function postReply(commentId: string, content: string): Promise<string> {
  const d = await send<{ replyId: number }>('POST', `/api/comments/${enc(commentId)}/replies`, { content });
  return String(d.replyId);
}

export async function deleteComment(id: string): Promise<void> {
  await send('DELETE', `/api/comments/${enc(id)}`);
}

export async function voteComment(id: string, dir: 1 | -1): Promise<void> {
  await send('POST', `/api/comments/${enc(id)}/vote`, { type: dir === 1 ? 'up' : 'down' });
}

export async function setFollow(username: string, on: boolean): Promise<void> {
  if (on) await send('POST', `/api/follows/${enc(username)}`, {});
  else await send('DELETE', `/api/follows/${enc(username)}`);
}

export async function fetchFollowing(username: string): Promise<boolean> {
  const d = await getJson<{ isFollowing?: boolean }>(`/api/follows/${enc(username)}/status`);
  return !!d.isFollowing;
}

/* ─── Notifications ────────────────────────────────────────────────── */

export async function fetchNotifications(): Promise<Notification[]> {
  const d = await getJson<{ notifications: Raw[] }>('/api/notifications?limit=20');
  return (d.notifications ?? []).map(normNotification);
}

export async function markNotificationRead(id: string): Promise<void> {
  await send('PATCH', `/api/notifications/${enc(id)}/read`, {});
}

export async function markAllNotificationsRead(): Promise<void> {
  await send('PATCH', '/api/notifications/read-all', {});
}

/* ─── Contact (the original /contact form, same API) ──────────────── */

export interface ContactField {
  id: string;
  label: string;
  type: 'text' | 'textarea' | 'select' | string;
  required: boolean;
  maxLength: number | null;
  placeholder: string | null;
  options: { value: string; label: string }[] | null;
}

export interface ContactIntroPart {
  type: 'text' | 'link' | string;
  value?: string;
  href?: string;
  label?: string;
}

export interface ContactCategory {
  id: string;
  label: string;
  intro: string;
  introParts: ContactIntroPart[] | null;
  hint: string | null;
  fields: ContactField[];
}

export async function getContactCategories(): Promise<ContactCategory[]> {
  const d = await getJson<{ categories?: ContactCategory[] }>('/api/contact/categories');
  return d.categories ?? [];
}

export async function submitContact(body: {
  name: string;
  email: string;
  category: string;
  answers: Record<string, string>;
}): Promise<{ message: string }> {
  return send('POST', '/api/contact', body);
}

export { sanitize };
