/**
 * Notifications, co-author invitations and support tickets, against the same
 * endpoints the old bell (notifications.js) and /notifications page used:
 *
 *   GET    /api/notifications?page&limit&type&readStatus
 *   GET    /api/notifications/unread-count          → {count}
 *   PATCH  /api/notifications/:id/read | /read-all
 *   DELETE /api/notifications/:id
 *   POST   /api/posts/coauthor-invitation/:id/accept | /reject
 *   GET    /api/contact/my-tickets                  → {tickets}
 *
 * The unread count lives in a tiny shared store so the bell and the page stay
 * in step: marking something read on the page updates the badge at once.
 */
import { create } from 'zustand';
import { ApiError, enc, getJson, num, send, str, uploadUrl, type Raw } from './api';
import { decodeEntities } from './format';
import { getAdminBase, paths } from './router';

export interface NotifyItem {
  id: string;
  type: string;
  title: string;
  message: string;
  /** The parsed `data` JSON column (invitation_id, thread_token, wall_username…). */
  data: Raw;
  read: boolean;
  createdAt: string;
  fromUserId?: string;
  fromUsername?: string;
  fromDisplayName?: string;
  fromAvatar?: string;
  postSlug?: string;
  relatedId?: string;
  actionUrl?: string;
}

export interface NotifyPage {
  items: NotifyItem[];
  page: number;
  pages: number;
  total: number;
}

export type ReadFilter = '' | 'unread' | 'read';

function parseData(v: unknown): Raw {
  if (!v) return {};
  if (typeof v === 'object' && !Array.isArray(v)) return v as Raw;
  if (typeof v !== 'string') return {};
  try {
    const parsed = JSON.parse(v) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Raw) : {};
  } catch {
    return {};
  }
}

const truthy = (v: unknown) => v === true || v === 1 || v === '1' || v === 't' || v === 'true';

export function normalizeNotification(r: Raw): NotifyItem {
  const data = parseData(r.data);
  const fromUsername = str(r.from_username) || undefined;
  return {
    id: str(r.id),
    type: str(r.type) || 'system',
    title: decodeEntities(str(r.title)),
    message: decodeEntities(str(r.message)),
    data,
    read: truthy(r.is_read),
    createdAt: str(r.created_at) || new Date().toISOString(),
    fromUserId: r.from_user_id != null ? str(r.from_user_id) : undefined,
    fromUsername,
    fromDisplayName: fromUsername ? decodeEntities(str(r.from_display_name) || fromUsername) : undefined,
    fromAvatar: uploadUrl(r.from_avatar),
    postSlug: str(r.post_slug) || str(data.post_slug) || undefined,
    relatedId: str(r.related_id) || str(data.related_id) || undefined,
    actionUrl: str(r.action_url) || str(data.action_url) || undefined,
  };
}

/* ─── Reads ────────────────────────────────────────────────────────── */

export async function listNotifications(q: {
  page?: number;
  limit?: number;
  type?: string;
  readStatus?: ReadFilter;
}): Promise<NotifyPage> {
  const qs = new URLSearchParams({ page: String(q.page ?? 1), limit: String(q.limit ?? 30) });
  if (q.type) qs.set('type', q.type);
  if (q.readStatus) qs.set('readStatus', q.readStatus);
  const d = await getJson<{ notifications?: Raw[]; pagination?: Raw }>(`/api/notifications?${qs}`, 10_000);
  const items = (d.notifications ?? []).map(normalizeNotification);
  const p = d.pagination ?? {};
  const total = Math.max(num(p.totalNotifications), items.length);
  return {
    items,
    page: Math.max(1, num(p.currentPage) || q.page || 1),
    pages: Math.max(num(p.totalPages), items.length ? 1 : 0),
    total,
  };
}

export async function fetchUnreadCount(): Promise<number> {
  const d = await getJson<{ count?: unknown }>('/api/notifications/unread-count', 8000);
  return Math.max(0, num(d.count));
}

/* ─── Writes ───────────────────────────────────────────────────────── */

export async function markRead(id: string): Promise<void> {
  await send('PATCH', `/api/notifications/${enc(id)}/read`, {});
}

export async function markAllRead(): Promise<void> {
  await send('PATCH', '/api/notifications/read-all', {});
}

export async function deleteNotification(id: string): Promise<void> {
  await send('DELETE', `/api/notifications/${enc(id)}`);
}

export async function respondToInvitation(invitationId: number, action: 'accept' | 'reject'): Promise<string> {
  const d = await send<{ message?: string }>('POST', `/api/posts/coauthor-invitation/${enc(String(invitationId))}/${action}`);
  return str(d.message);
}

/* ─── Co-author invitations ───────────────────────────────────────── */

export type InviteState = 'pending' | 'accepted' | 'rejected' | 'responded';

export function invitationId(n: NotifyItem): number | null {
  if (n.type !== 'coauthor_invite') return null;
  const id = Number(n.data.invitation_id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export function inviteState(n: NotifyItem): InviteState {
  const r = n.data.resolved;
  if (r === 'accepted' || r === 'rejected') return r;
  return n.read ? 'responded' : 'pending';
}

/** What the server writes back once an invitation is answered (utils/notifications.js). */
export function resolveInvitation(n: NotifyItem, resolution: 'accepted' | 'rejected'): NotifyItem {
  return {
    ...n,
    read: true,
    message:
      resolution === 'accepted' ? 'You accepted this co-author invitation.' : 'You declined this co-author invitation.',
    data: { ...n.data, resolved: resolution },
  };
}

/* ─── Where a notification leads ──────────────────────────────────── */

/**
 * Only ever a path on this site. Stored action URLs are made relative by the
 * server, but some still carry BASE_URL; either way we keep the path, so a
 * notification can never send anyone off-site.
 */
function localPath(url: string): string | null {
  const s = url.trim();
  if (!s) return null;
  try {
    const u = new URL(s, window.location.origin);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.pathname + u.search + u.hash;
  } catch {
    return null;
  }
}

/** Ticket notifications that staff receive (new submissions, replies on open or assigned tickets). */
function isStaffTicketNotice(n: NotifyItem) {
  return /^(contact|ticket reply):/i.test(n.title) || /^new (contact form submission|reply on (assigned|open) ticket)/i.test(n.message);
}

const postPath = (n: NotifyItem): string | null => {
  if (n.postSlug) return paths.post(n.postSlug);
  if (n.relatedId) return paths.post(n.relatedId);
  const postId = str(n.data.post_id);
  return postId ? paths.post(postId) : null;
};

const wallPath = (n: NotifyItem): string | null => {
  const wallUser = str(n.data.wall_username) || str(n.data.wall_user_id);
  if (!wallUser) return null;
  const msg = str(n.data.wall_message_id);
  return `${paths.profile(wallUser)}${msg ? `#wall-message-${enc(msg)}` : ''}`;
};

/**
 * The old type → URL mapping (notifications.js getNotificationUrl), with the
 * dropdown and page versions reconciled: an explicit action URL wins; tickets
 * open their thread; staff ticket notices open the staff panel's ticket list.
 */
export function notificationUrl(n: NotifyItem): string | null {
  if (n.type === 'system' && str(n.data.thread_token) && isStaffTicketNotice(n) && getAdminBase()) {
    return paths.admin('contact-requests');
  }
  const explicit = n.actionUrl || str(n.data.url);
  if (explicit) {
    const p = localPath(explicit);
    if (p) return p;
  }
  switch (n.type) {
    case 'comment':
    case 'post_like':
    case 'comment_like':
      return postPath(n) ?? paths.articles();
    case 'mention':
      return postPath(n) ?? wallPath(n) ?? paths.articles();
    case 'wall_comment':
    case 'wall_reply':
      return wallPath(n) ?? (n.fromUsername ? paths.profile(n.fromUsername) : paths.home());
    case 'follow':
      return n.fromUsername ? paths.profile(n.fromUsername) : null;
    case 'coauthor_invite':
    case 'coauthor_removed':
      return postPath(n) ?? paths.articles();
    case 'system': {
      const token = str(n.data.thread_token);
      return token ? paths.thread(token) : paths.account('messages');
    }
    default:
      return null;
  }
}

/* ─── Support tickets ─────────────────────────────────────────────── */

export interface Ticket {
  id: string;
  subject: string;
  status: string;
  createdAt: string;
  token: string;
}

export async function fetchMyTickets(): Promise<Ticket[]> {
  const d = await getJson<{ tickets?: Raw[] }>('/api/contact/my-tickets', 10_000);
  return (d.tickets ?? []).map((t) => ({
    id: str(t.id),
    subject: decodeEntities(str(t.subject)) || 'Support request',
    status: str(t.status) || 'open',
    createdAt: str(t.created_at),
    token: str(t.thread_token),
  }));
}

/* ─── Shared unread count ─────────────────────────────────────────── */

interface UnreadState {
  /** Null until the first count arrives. */
  count: number | null;
  /** Bumped whenever the list changed somewhere, so open views reload. */
  version: number;
  setCount: (n: number | null) => void;
  adjust: (delta: number) => void;
  bump: () => void;
  reset: () => void;
}

export const useUnread = create<UnreadState>()((set, get) => ({
  count: null,
  version: 0,
  setCount: (count) => set({ count }),
  adjust: (delta) => {
    const c = get().count;
    if (c != null) set({ count: Math.max(0, c + delta) });
  },
  bump: () => set({ version: get().version + 1 }),
  reset: () => set({ count: null }),
}));

/** Refresh the badge from the server. Resolves to the count, or null on failure. */
export async function refreshUnread(): Promise<number | null> {
  try {
    const n = await fetchUnreadCount();
    useUnread.getState().setCount(n);
    return n;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) useUnread.getState().setCount(null);
    throw e;
  }
}

export function badgeText(n: number): string {
  return n > 9 ? '9+' : String(n);
}
