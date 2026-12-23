/**
 * Profile page API: the public profile, the user's posts, follower lists,
 * ignore status, wall lock, and the profile wall (messages, replies, votes,
 * edits, deletes). Shapes and limits follow routes/users.js, routes/follows.js,
 * routes/ignore.js and routes/admin.js exactly.
 */
import { enc, getJson, num, send, str, uploadUrl, type Raw } from './api';
import { decodeEntities } from './format';

/* ─── Profile ──────────────────────────────────────────────────────── */

export interface ProfileRole {
  id: string;
  name: string;
  color?: string;
  description?: string;
}

export interface ProfileUser {
  id: string;
  username: string;
  displayName: string;
  avatarUrl?: string;
  bannerUrl?: string;
  bio: string;
  socialLinks: Raw;
  postsCount: number;
  wallMessagesCount: number;
  followersCount: number;
  followingCount: number;
  wallLocked: boolean;
  hideFollowers: boolean;
  hideFollowing: boolean;
  createdAt: string;
  /** Only filled for the owner and staff with admin access. */
  roles: ProfileRole[];
  /** The API answers 404 for these today; kept in case it starts returning them. */
  isBanned: boolean;
  isDeactivated: boolean;
}

const flag = (v: unknown) => v === true || v === 1 || v === '1' || v === 't' || v === 'true';

function parseSocial(v: unknown): Raw {
  if (v && typeof v === 'object' && !Array.isArray(v)) return v as Raw;
  if (typeof v === 'string' && v.trim()) {
    try {
      const p = JSON.parse(v);
      if (p && typeof p === 'object' && !Array.isArray(p)) return p as Raw;
    } catch {
      /* not JSON */
    }
  }
  return {};
}

function normProfile(u: Raw): ProfileUser {
  const username = str(u.username);
  const first = str(u.first_name);
  const last = str(u.last_name);
  return {
    id: str(u.id),
    username,
    displayName: decodeEntities(str(u.display_name) || [first, last].filter(Boolean).join(' ') || username),
    avatarUrl: uploadUrl(u.profile_picture),
    bannerUrl: uploadUrl(u.banner_image),
    // The server already strips markup and decodes entities in the bio.
    bio: str(u.bio).trim(),
    socialLinks: parseSocial(u.social_links),
    postsCount: num(u.posts_count),
    wallMessagesCount: num(u.wall_messages_count),
    followersCount: num(u.followers_count),
    followingCount: num(u.following_count),
    wallLocked: flag(u.wall_locked),
    hideFollowers: flag(u.hide_followers),
    hideFollowing: flag(u.hide_following),
    createdAt: str(u.created_at),
    roles: Array.isArray(u.roles)
      ? (u.roles as Raw[]).map((r) => ({
          id: str(r.id),
          name: decodeEntities(str(r.name)),
          color: str(r.color) || undefined,
          description: str(r.description) || undefined,
        }))
      : [],
    isBanned: flag(u.is_banned),
    isDeactivated: flag(u.is_deactivated),
  };
}

/** GET /api/users/:u/profile. Throws ApiError (404 for unknown, banned or deactivated accounts). */
export async function fetchProfile(username: string): Promise<ProfileUser> {
  const d = await getJson<{ user: Raw }>(`/api/users/${enc(username)}/profile`, 10_000);
  return normProfile(d.user ?? {});
}

/* ─── Posts ────────────────────────────────────────────────────────── */

export interface ProfilePost {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  createdAt: string;
  views: number;
}

/** GET /api/users/:u/posts: every published post, newest first (the route does not paginate). */
export async function fetchUserPosts(username: string): Promise<ProfilePost[]> {
  const d = await getJson<{ posts?: Raw[] }>(`/api/users/${enc(username)}/posts`, 10_000);
  return (d.posts ?? []).map((p) => ({
    id: str(p.id),
    slug: str(p.slug) || str(p.id),
    title: decodeEntities(str(p.title, 'Untitled')) || 'Untitled',
    excerpt: decodeEntities(str(p.excerpt).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim(),
    createdAt: str(p.created_at),
    views: num(p.view_count),
  }));
}

/* ─── Followers / following ────────────────────────────────────────── */

export interface PersonRow {
  id: string;
  username: string;
  displayName: string;
  avatarUrl?: string;
  bio?: string;
  /** The signed-in viewer follows this person. */
  viewerFollows: boolean;
}

export interface PeoplePage {
  people: PersonRow[];
  page: number;
  pages: number;
  total: number;
}

/** GET /api/follows/:u/followers|following?page&limit. 403 `{hidden:true}` when the owner hid the list. */
export async function fetchPeople(
  username: string,
  kind: 'followers' | 'following',
  page: number,
  limit = 25,
): Promise<PeoplePage> {
  const d = await getJson<Raw>(`/api/follows/${enc(username)}/${kind}?page=${page}&limit=${limit}`, 10_000);
  const rows = (Array.isArray(d[kind]) ? d[kind] : []) as Raw[];
  const pg = (d.pagination ?? {}) as Raw;
  return {
    people: rows.map((r) => {
      const uname = str(r.username);
      return {
        id: str(r.id),
        username: uname,
        displayName: decodeEntities(str(r.display_name) || uname),
        avatarUrl: uploadUrl(r.profile_picture),
        bio: str(r.bio).trim() || undefined,
        viewerFollows: flag(r.is_following_back),
      };
    }),
    page: num(pg.page) || page,
    pages: num(pg.pages),
    total: num(pg.total),
  };
}

/* ─── Ignore ───────────────────────────────────────────────────────── */

export async function fetchIgnored(username: string): Promise<boolean> {
  const d = await getJson<{ isIgnored?: boolean }>(`/api/ignore/${enc(username)}/status`);
  return !!d.isIgnored;
}

export async function setIgnored(username: string, on: boolean): Promise<boolean> {
  const d = on
    ? await send<{ isIgnored?: boolean }>('POST', `/api/ignore/${enc(username)}`, {})
    : await send<{ isIgnored?: boolean }>('DELETE', `/api/ignore/${enc(username)}`);
  return d.isIgnored ?? on;
}

/* ─── Wall lock ────────────────────────────────────────────────────── */

/** Own wall: PATCH /api/users/wall-lock. Someone else's (staff with users.manage): PATCH /api/admin/users/:id/wall-lock. */
export async function setWallLock(locked: boolean, asAdminForUserId?: string): Promise<string> {
  const url = asAdminForUserId ? `/api/admin/users/${enc(asAdminForUserId)}/wall-lock` : '/api/users/wall-lock';
  const d = await send<{ message?: string }>('PATCH', url, { locked });
  return d.message || (locked ? 'Wall locked' : 'Wall unlocked');
}

/* ─── Wall ─────────────────────────────────────────────────────────── */

/** The server's limit for wall messages, replies and edits. */
export const WALL_MAX = 500;
export const WALL_PAGE_SIZE = 10;

export const WALL_SORTS = [
  { value: 'newest', label: 'Newest' },
  { value: 'oldest', label: 'Oldest' },
  { value: 'replies', label: 'Most replies' },
  { value: 'top_voted', label: 'Top' },
  { value: 'most_upvoted', label: 'Most upvoted' },
  { value: 'most_downvoted', label: 'Most downvoted' },
] as const;
export type WallSort = (typeof WALL_SORTS)[number]['value'];

export type VoteType = 'up' | 'down';

export interface WallMessage {
  id: string;
  parentId: string | null;
  authorId: string;
  authorUsername: string;
  authorName: string;
  authorAvatar?: string;
  /** Plain text in the markdown-lite format (render with RichText). Empty when deleted. */
  content: string;
  /** Held for moderation; the API only returns these to their author. */
  isHidden: boolean;
  createdAt: string;
  updatedAt: string | null;
  upvotes: number;
  downvotes: number;
  myVote: VoteType | null;
  deleted: boolean;
  deletedByModerator: boolean;
  deletionLabel: string;
  replies: WallMessage[];
  /** Client only: an optimistic message that the server hasn't confirmed yet. */
  pending?: boolean;
}

export interface WallPage {
  messages: WallMessage[];
  page: number;
  totalPages: number;
  total: number;
}

/** Stored text is HTML-sanitized on write; show it as the plain text the author typed. */
export function wallText(raw: unknown): string {
  return decodeEntities(str(raw).replace(/<[^>]+>/g, ''));
}

function normWall(r: Raw): WallMessage {
  const content = wallText(r.content ?? r.message);
  const byMod = flag(r.deleted_by_moderator) || (r.deleted_by_moderator_at != null && r.deleted_by_moderator_at !== '');
  const byUser = flag(r.deleted_by_user) || (r.deleted_by_user_at != null && r.deleted_by_user_at !== '');
  const deleted = byMod || byUser || (r.id != null && !content.trim());
  const vote = r.user_vote === 'up' || r.user_vote === 'down' ? r.user_vote : null;
  const username = str(r.author_username);
  return {
    id: str(r.id),
    parentId: r.parent_id == null ? null : str(r.parent_id),
    authorId: str(r.author_id),
    authorUsername: username,
    authorName: decodeEntities(str(r.author_name) || username),
    authorAvatar: uploadUrl(r.author_avatar),
    content: deleted ? '' : content,
    isHidden: flag(r.is_hidden),
    createdAt: str(r.created_at),
    updatedAt: r.updated_at ? str(r.updated_at) : null,
    upvotes: num(r.upvotes),
    downvotes: num(r.downvotes),
    myVote: vote,
    deleted,
    deletedByModerator: byMod,
    deletionLabel: str(r.deletion_label) || (byMod ? 'Removed by moderator' : 'Deleted by user'),
    replies: Array.isArray(r.replies) ? (r.replies as Raw[]).map(normWall) : [],
  };
}

/** "(edited)" when the message changed after it was posted. */
export function wasEdited(m: WallMessage): boolean {
  if (!m.updatedAt) return false;
  const a = new Date(m.updatedAt).getTime();
  const b = new Date(m.createdAt).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return m.updatedAt !== m.createdAt;
  return a - b > 1000;
}

/** GET /api/users/:u/wall?page&limit&sort. Top-level messages, each with all its replies (oldest first). */
export async function fetchWall(username: string, page: number, sort: WallSort, limit = WALL_PAGE_SIZE): Promise<WallPage> {
  const qs = new URLSearchParams({ page: String(page), limit: String(limit), sort });
  const d = await getJson<{ messages?: Raw[]; pagination?: Raw }>(`/api/users/${enc(username)}/wall?${qs}`, 10_000);
  const pg = d.pagination ?? {};
  return {
    messages: (d.messages ?? []).map(normWall),
    page: num(pg.currentPage) || page,
    totalPages: num(pg.totalPages),
    total: num(pg.totalMessages),
  };
}

export interface WallWriteResult {
  message: string;
  isHidden: boolean;
  id?: string;
}

/** POST /api/users/:u/wall {content, mentions} → 201 {message, isHidden, messageId}. */
export async function postWallMessage(username: string, content: string, mentions: string[]): Promise<WallWriteResult> {
  const d = await send<Raw>('POST', `/api/users/${enc(username)}/wall`, { content, mentions });
  return { message: str(d.message), isHidden: flag(d.isHidden), id: d.messageId != null ? str(d.messageId) : undefined };
}

/** POST /api/users/:u/wall/:id/reply {content, mentions} → 201 {message, isHidden, replyId}. */
export async function postWallReply(username: string, parentId: string, content: string, mentions: string[]): Promise<WallWriteResult> {
  const d = await send<Raw>('POST', `/api/users/${enc(username)}/wall/${enc(parentId)}/reply`, { content, mentions });
  return { message: str(d.message), isHidden: flag(d.isHidden), id: d.replyId != null ? str(d.replyId) : undefined };
}

/** PUT /api/users/:u/wall/:id {content} → {message, isHidden}. Author only. */
export async function editWallMessage(username: string, id: string, content: string): Promise<WallWriteResult> {
  const d = await send<Raw>('PUT', `/api/users/${enc(username)}/wall/${enc(id)}`, { content });
  return { message: str(d.message), isHidden: flag(d.isHidden) };
}

/** DELETE /api/users/:u/wall/:id → {message, deletedBy: 'user' | 'moderator'}. */
export async function deleteWallMessage(username: string, id: string): Promise<{ message: string; byModerator: boolean }> {
  const d = await send<Raw>('DELETE', `/api/users/${enc(username)}/wall/${enc(id)}`);
  return { message: str(d.message), byModerator: d.deletedBy === 'moderator' };
}

/** POST /api/users/:u/wall/:id/vote {type} → {action: 'added' | 'removed' | 'updated'}. The server toggles. */
export async function voteWallMessage(username: string, id: string, type: VoteType): Promise<'added' | 'removed' | 'updated'> {
  const d = await send<Raw>('POST', `/api/users/${enc(username)}/wall/${enc(id)}/vote`, { type });
  return d.action === 'removed' ? 'removed' : d.action === 'updated' ? 'updated' : 'added';
}

/* ─── Social links (mirrors lib/social-links.js) ───────────────────── */

const PLATFORM_PROFILE_URL: Record<string, (h: string) => string> = {
  github: (h) => `https://github.com/${h}`,
  twitter: (h) => `https://twitter.com/${h}`,
  x: (h) => `https://twitter.com/${h}`,
  instagram: (h) => `https://instagram.com/${h}`,
  linkedin: (h) => `https://linkedin.com/in/${h}`,
  facebook: (h) => `https://facebook.com/${h}`,
  youtube: (h) => `https://youtube.com/${h}`,
  tiktok: (h) => `https://tiktok.com/@${h.replace(/^@/, '')}`,
  mastodon: (h) => (h.includes('@') ? `https://${h.replace(/^@/, '')}` : `https://mastodon.social/@${h}`),
  bluesky: (h) => `https://bsky.app/profile/${h.replace(/^@/, '')}`,
  threads: (h) => `https://threads.net/@${h.replace(/^@/, '')}`,
  pinterest: (h) => `https://pinterest.com/${h}`,
  reddit: (h) => `https://reddit.com/user/${h}`,
  discord: (h) => (h.includes('discord.') ? `https://${h.replace(/^https?:\/\//i, '')}` : `https://discord.com/users/${h}`),
  dribbble: (h) => `https://dribbble.com/${h}`,
  behance: (h) => `https://behance.net/${h}`,
  devto: (h) => `https://dev.to/${h}`,
  medium: (h) => `https://medium.com/@${h.replace(/^@/, '')}`,
  codepen: (h) => `https://codepen.io/${h}`,
  stackoverflow: (h) => `https://stackoverflow.com/users/${h}`,
  twitch: (h) => `https://twitch.tv/${h}`,
  telegram: (h) => `https://t.me/${h.replace(/^@/, '')}`,
  snapchat: (h) => `https://snapchat.com/add/${h}`,
  whatsapp: (h) => `https://wa.me/${h.replace(/\D/g, '')}`,
  spotify: (h) => `https://open.spotify.com/user/${h}`,
  steam: (h) => `https://steamcommunity.com/id/${h}`,
  figma: (h) => `https://figma.com/@${h.replace(/^@/, '')}`,
};

const PLATFORM_LABEL: Record<string, string> = {
  github: 'GitHub',
  twitter: 'Twitter',
  x: 'X',
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  facebook: 'Facebook',
  youtube: 'YouTube',
  tiktok: 'TikTok',
  mastodon: 'Mastodon',
  bluesky: 'Bluesky',
  threads: 'Threads',
  pinterest: 'Pinterest',
  reddit: 'Reddit',
  discord: 'Discord',
  dribbble: 'Dribbble',
  behance: 'Behance',
  devto: 'DEV',
  medium: 'Medium',
  codepen: 'CodePen',
  stackoverflow: 'Stack Overflow',
  twitch: 'Twitch',
  telegram: 'Telegram',
  snapchat: 'Snapchat',
  whatsapp: 'WhatsApp',
  spotify: 'Spotify',
  steam: 'Steam',
  figma: 'Figma',
  website: 'Website',
  blog: 'Blog',
};

function safeSocialHandle(raw: string): string {
  const s = raw.trim().replace(/^@/, '');
  if (!s) return '';
  return s.replace(/[^A-Za-z0-9_.\-/]/g, '').slice(0, 100);
}

function httpHref(v: string): string {
  try {
    const u = new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : '';
  } catch {
    return '';
  }
}

/** Same rules as resolveSocialLinkHref in lib/social-links.js: a stored handle or URL to a safe http(s) href. */
export function resolveSocialHref(platform: string, raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || platform === 'location') return '';
  if (/^https?:\/\//i.test(trimmed)) return httpHref(trimmed);
  if (platform === 'website' || platform === 'blog') {
    return /^[a-z0-9.-]+\.[a-z]{2,}/i.test(trimmed) ? httpHref(`https://${trimmed.replace(/^\/+/, '')}`) : '';
  }
  const handle = safeSocialHandle(trimmed);
  if (!handle) return '';
  const build = PLATFORM_PROFILE_URL[platform];
  return build ? httpHref(build(handle)) : '';
}

export interface SocialLink {
  key: string;
  label: string;
  href: string;
  /** Host and path, for display. */
  display: string;
  kind: 'web' | 'social' | 'custom';
}

function displayOf(href: string): string {
  try {
    const u = new URL(href);
    const path = u.pathname.replace(/\/+$/, '');
    return `${u.host.replace(/^www\./, '')}${path}`;
  } catch {
    return href;
  }
}

/** Custom links allow site-relative paths and mailto as well (the old profile page's rule). */
function safeCustomHref(v: unknown): string {
  const t = typeof v === 'string' ? v.trim() : '';
  if (!t) return '';
  if (t.startsWith('/') && !t.startsWith('//')) return t;
  if (/^mailto:/i.test(t)) return t;
  return /^https?:\/\//i.test(t) ? httpHref(t) : '';
}

export function socialLinksOf(raw: Raw): { location: string; links: SocialLink[] } {
  const links: SocialLink[] = [];
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'custom_links' || key === 'location') continue;
    const href = resolveSocialHref(key, value);
    if (!href) continue;
    links.push({
      key,
      label: PLATFORM_LABEL[key] ?? key.charAt(0).toUpperCase() + key.slice(1),
      href,
      display: displayOf(href),
      kind: key === 'website' || key === 'blog' ? 'web' : 'social',
    });
  }
  if (Array.isArray(raw.custom_links)) {
    (raw.custom_links as Raw[]).forEach((c, i) => {
      if (!c || typeof c !== 'object') return;
      const title = str(c.title).trim();
      const href = safeCustomHref(c.url);
      if (!title || !href) return;
      links.push({ key: `custom-${i}`, label: decodeEntities(title).slice(0, 80), href, display: displayOf(href), kind: 'custom' });
    });
  }
  const location = typeof raw.location === 'string' ? raw.location.trim().slice(0, 120) : '';
  return { location, links };
}
