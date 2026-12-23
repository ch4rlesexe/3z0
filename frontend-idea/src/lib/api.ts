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
import { hashString } from './rng';

let source: DataSource | null = null;
let probing: Promise<DataSource> | null = null;

type Raw = Record<string, unknown>;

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

const str = (v: unknown, d = '') => (typeof v === 'string' ? v : v == null ? d : String(v));
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const enc = encodeURIComponent;

/** The server answers with `{message}` or express-validator's `{errors:[{msg}]}`. */
function serverMessage(data: Raw | undefined): string {
  if (!data) return '';
  if (typeof data.message === 'string' && data.message) return data.message;
  const errs = data.errors;
  if (Array.isArray(errs) && errs[0] && typeof (errs[0] as Raw).msg === 'string') return (errs[0] as Raw).msg as string;
  return '';
}

async function getJson<T>(url: string, timeoutMs = 3500): Promise<T> {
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

export function detectSource(): Promise<DataSource> {
  if (source) return Promise.resolve(source);
  if (!probing) {
    probing = getJson<{ posts?: unknown[] }>('/api/posts?limit=1', 2500)
      .then((d) => (Array.isArray(d.posts) && d.posts.length > 0 ? 'live' : 'demo'))
      .catch(() => 'demo' as const)
      .then((s) => (source = s));
  }
  return probing;
}

/* ─── Writes: CSRF, ordering, auth failures ────────────────────────── */

let csrf: string | null = null;
let csrfInflight: Promise<string> | null = null;

async function getCsrf(force = false): Promise<string> {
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

let onUnauthorized: (() => void) | null = null;
/** App wires this so an expired session drops back to the signed-out state. */
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

async function send<T = Raw>(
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
  if (res.status === 401 || (res.status === 403 && /invalid token|session expired/i.test(message))) {
    onUnauthorized?.();
    throw new ApiError('Your session has expired. Please sign in again.', res.status, data);
  }
  throw new ApiError(message || `Request failed (${res.status})`, res.status, data);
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

function uploadUrl(v: unknown): string | undefined {
  const s = str(v).trim();
  if (!s) return undefined;
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith('/uploads/')) return s;
  if (/^[\w./-]+\.(png|jpe?g|gif|webp|avif)$/i.test(s)) return `/uploads/${s.replace(/^\/?uploads\//, '')}`;
  return undefined;
}

function normAuthor(r: Raw, prefix = 'author_'): Author {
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

function normMe(u: Raw): Author {
  return {
    ...normAuthor(u, ''),
    userId: str(u.id),
    role: u.is_admin ? 'Admin' : undefined,
  };
}

function normTags(v: unknown): string[] {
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
  return { like: 0, love: 0, laugh: 0, wow: 0, sad: 0, angry: 0 };
}

const isReactionType = (v: unknown): v is ReactionType => REACTIONS.some((r) => r.type === v);

function normPost(r: Raw): Post {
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
    commentsLocked: !!r.comments_locked,
  };
}

function normReactions(d: Raw): { counts: ReactionCounts; mine: ReactionType[] } {
  const src = (d.reactions ?? d.reactionCounts ?? d.counts ?? {}) as Raw;
  const counts = emptyReactions();
  for (const k of Object.keys(counts) as ReactionType[]) counts[k] = num(src[k]);
  const mine = Array.isArray(d.userReactions) ? d.userReactions.filter(isReactionType) : [];
  return { counts, mine };
}

function normComment(r: Raw): Comment {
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

function normNotification(r: Raw): Notification {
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
    } catch {
      /* fall through to demo */
    }
  }
  return { data: POSTS, source: 'demo' };
}

export async function fetchReactions(postId: string): Promise<{ counts: ReactionCounts; mine: ReactionType[] }> {
  return normReactions(await getJson<Raw>(`/api/posts/${enc(postId)}/reactions`));
}

export async function getPost(slug: string): Promise<Loaded<Post | null>> {
  if ((await detectSource()) === 'live') {
    try {
      const d = await getJson<{ post: Raw }>(`/api/posts/${enc(slug)}`);
      const post = normPost(d.post);
      try {
        const rx = await fetchReactions(post.id);
        post.reactions = rx.counts;
        post.myReactions = rx.mine;
      } catch {
        /* keep the list total */
      }
      return { data: post, source: 'live' };
    } catch {
      /* fall through */
    }
  }
  return { data: POSTS.find((p) => p.slug === slug) ?? null, source: 'demo' };
}

export async function getComments(post: Post): Promise<Loaded<Comment[]>> {
  if ((await detectSource()) === 'live') {
    try {
      const d = await getJson<{ comments: Raw[] }>(`/api/posts/${enc(post.id)}/comments?sort=top_voted`);
      return { data: d.comments.map(normComment), source: 'live' };
    } catch {
      /* fall through */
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
    } catch {
      /* fall through */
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

export async function login(email: string, password: string, code?: string): Promise<LoginResult> {
  try {
    const d = await send<{ user: Raw }>('POST', '/api/auth/login', {
      email,
      password,
      ...(code ? { two_factor_code: code } : {}),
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
        message:
          'This server requires a captcha, which this prototype can’t show. Sign in on the main 3Z0 site, then reload here: your session carries over.',
      };
    }
    if (e.status === 429) return { ok: false, reason: 'limited', message: e.message };
    if (e.status === 0) return { ok: false, reason: 'error', message: e.message };
    return { ok: false, reason: 'credentials', message: e.message || 'Invalid credentials' };
  }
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

export { sanitize };
