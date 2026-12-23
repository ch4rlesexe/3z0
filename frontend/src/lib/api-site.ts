/**
 * API calls for the public site pages: the landing page's feeds, search,
 * contact, support threads, and the first-run setup wizard. Same server,
 * same conventions as lib/api.ts (which owns sessions and CSRF).
 */
import type { Author, Post } from './types';
import { ApiError, getCsrf, getJson, normAuthor, normPost, num, serverMessage, str, type Raw } from './api';

/* ─── Site settings ────────────────────────────────────────────────── */

export interface PublicSettings {
  siteName: string;
  siteTagline: string;
  /** False only when staff closed the contact form. */
  contactOpen: boolean;
}

export async function getPublicSettings(): Promise<PublicSettings> {
  const d = await getJson<Raw>('/api/settings/public', 6000);
  const open = d.contact_requests_open;
  return {
    siteName: str(d.site_name) || '3Z0',
    siteTagline: str(d.site_tagline),
    contactOpen: !(open === '0' || open === 0 || open === false || String(open).toLowerCase() === 'false'),
  };
}

/* ─── Landing page feeds ───────────────────────────────────────────── */

export type HomeFeed = 'featured' | 'trending' | 'recommended';

/**
 * featured: staff-picked posts first, topped up with the newest.
 * trending: views + reactions×4 + comments×3.
 * recommended: from the desks the viewer reacts to and comments on (signed in).
 */
export async function getHomeFeed(feed: HomeFeed, limit: number): Promise<Post[]> {
  const d = await getJson<{ posts?: Raw[] }>(`/api/posts/${feed}?limit=${limit}`, 8000);
  return (d.posts ?? []).map(normPost);
}

/* ─── Search ───────────────────────────────────────────────────────── */

export interface PostResults {
  posts: Post[];
  total: number;
  hasNext: boolean;
}

export async function searchPosts(q: string, limit: number, page = 1): Promise<PostResults> {
  const qs = new URLSearchParams({ search: q.slice(0, 120), limit: String(limit), page: String(page), sort: 'relevance' });
  const d = await getJson<{ posts?: Raw[]; pagination?: Raw }>(`/api/posts?${qs}`, 8000);
  const posts = (d.posts ?? []).map(normPost);
  const p = d.pagination;
  return {
    posts,
    total: p ? Math.max(num(p.totalPosts), posts.length) : posts.length,
    hasNext: p ? !!p.hasNext : false,
  };
}

/** People search needs at least two characters; the server answers [] below that. */
export const MIN_PEOPLE_QUERY = 2;

export async function searchPeople(q: string, limit: number): Promise<Author[]> {
  if (q.trim().length < MIN_PEOPLE_QUERY) return [];
  const qs = new URLSearchParams({ q: q.trim(), limit: String(limit) });
  const d = await getJson<{ users?: Raw[] }>(`/api/users/search?${qs}`, 8000);
  return (d.users ?? []).map((u) => normAuthor(u, ''));
}

/* ─── Writes that need more than lib/api send() gives back ─────────── */

/** Seconds to wait, from the body (`retryAfter`) or the Retry-After header. */
export function retryAfterOf(e: unknown): number | null {
  if (!(e instanceof ApiError)) return null;
  const v = e.data?.retryAfter;
  return Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null;
}

/**
 * POST JSON with the session's CSRF token, keeping what a 429 says about
 * when to retry. Rate limiters answer in plain text or JSON, with the wait
 * in the body or only in the Retry-After header.
 */
async function postJson<T>(url: string, body: unknown, canRetry = true): Promise<T> {
  const token = await getCsrf();
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-CSRF-Token': token,
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    throw new ApiError('Could not reach the server. Check your connection and try again.', 0);
  }
  const text = await res.text().catch(() => '');
  let data: Raw = {};
  try {
    data = text ? (JSON.parse(text) as Raw) : {};
  } catch {
    // A plain-text refusal (some rate limiters): keep it as the message.
    data = text && text.length < 300 && !/<[a-z]/i.test(text) ? { message: text } : {};
  }
  if (res.ok) return data as T;
  const message = serverMessage(data);
  if (res.status === 403 && canRetry && /could not be verified/i.test(message)) {
    await getCsrf(true);
    return postJson<T>(url, body, false);
  }
  if (res.status === 429 && data.retryAfter == null) {
    const header = Number(res.headers.get('Retry-After'));
    if (Number.isFinite(header) && header > 0) data.retryAfter = header;
  }
  throw new ApiError(message || `Request failed (${res.status})`, res.status, data);
}

/* ─── Contact ──────────────────────────────────────────────────────── */

export interface ContactReceipt {
  message: string;
  id?: number;
  threadToken?: string;
}

export async function sendContactRequest(body: {
  name: string;
  email: string;
  category: string;
  answers: Record<string, string>;
}): Promise<ContactReceipt> {
  const d = await postJson<Raw>('/api/contact', body);
  return {
    message: str(d.message) || 'Thank you for your message. We will get back to you soon.',
    id: d.id != null ? num(d.id) : undefined,
    threadToken: str(d.thread_token) || undefined,
  };
}

/** Every validation message the server sent: `errors` is strings (topic checks) or `{msg}` (field checks). */
export function serverErrors(e: unknown): string[] {
  if (!(e instanceof ApiError)) return [];
  const errs = e.data?.errors;
  if (!Array.isArray(errs)) return [];
  return errs
    .map((x) => (typeof x === 'string' ? x : x && typeof (x as Raw).msg === 'string' ? ((x as Raw).msg as string) : ''))
    .filter(Boolean);
}

/* ─── Support threads ──────────────────────────────────────────────── */

export interface ThreadMessage {
  id: string;
  body: string;
  fromRequester: boolean;
  /** Staff display name or username, when the reply came from staff. */
  staffName: string;
  createdAt: string;
}

export interface Thread {
  id: string;
  name: string;
  subject: string;
  body: string;
  status: 'open' | 'closed' | string;
  createdAt: string;
  responses: ThreadMessage[];
}

export async function loadThread(token: string): Promise<Thread> {
  const d = await getJson<{ request?: Raw; responses?: Raw[] }>(`/api/contact/thread/${encodeURIComponent(token)}`, 8000);
  const r = d.request ?? {};
  return {
    id: str(r.id),
    name: str(r.name),
    subject: str(r.subject) || 'Your message',
    body: str(r.message),
    status: (str(r.status) || 'open').toLowerCase(),
    createdAt: str(r.created_at),
    responses: (d.responses ?? []).map((x, i) => ({
      id: str(x.id) || String(i),
      body: str(x.message),
      fromRequester: !!x.is_from_requester && x.is_from_requester !== '0',
      staffName: str(x.responded_by_display_name) || str(x.responded_by_username),
      createdAt: str(x.created_at),
    })),
  };
}

export const THREAD_REPLY_MAX = 5000;

export async function sendThreadReply(token: string, message: string): Promise<string> {
  const d = await postJson<Raw>(`/api/contact/thread/${encodeURIComponent(token)}/reply`, { message });
  return str(d.message) || 'Reply sent.';
}

/* ─── First-run setup ──────────────────────────────────────────────── */

export interface SetupStatus {
  setupComplete: boolean;
  setupPendingProbe: boolean;
  setupSecretRequired: boolean;
  setupReady: boolean;
  hint: string;
}

export async function getSetupStatus(): Promise<SetupStatus> {
  const d = await getJson<Raw>('/api/setup/status', 6000);
  return {
    setupComplete: !!d.setupComplete,
    setupPendingProbe: !!d.setupPendingProbe,
    setupSecretRequired: !!d.setupSecretRequired,
    setupReady: !!d.setupReady,
    hint: str(d.hint),
  };
}

/**
 * Before setup every other route redirects to /setup, /api/csrf included, so
 * this sends only the X-Requested-With header, which the CSRF check accepts.
 */
export async function runSetup(body: {
  username: string;
  email: string;
  password: string;
  siteName: string;
  siteTagline: string;
  setup_secret?: string;
}): Promise<string> {
  let res: Response;
  try {
    res = await fetch('/api/setup', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new ApiError('Connection error. Check that the server is running, then try again.', 0);
  }
  const data = (await res.json().catch(() => ({}))) as Raw;
  if (!res.ok) throw new ApiError(serverMessage(data) || 'Setup failed. Please try again.', res.status, data);
  return str(data.message) || 'Setup complete. You can now sign in.';
}
