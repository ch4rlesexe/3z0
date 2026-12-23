/**
 * Requests for the post editor (contributor and staff), the contributor
 * dashboard and the staff Posts page. Shapes follow routes/posts.js and
 * routes/admin.js exactly; see the field notes on each call.
 */
import { ApiError, getJson, getSlow, num, send, sendForm, str, normTags, type Raw } from './api';

const enc = encodeURIComponent;

export type PostStatus = 'draft' | 'published' | 'scheduled' | 'archived';
export const STATUSES: PostStatus[] = ['draft', 'published', 'scheduled', 'archived'];

export function asStatus(v: unknown): PostStatus {
  const s = str(v).toLowerCase();
  return (STATUSES as string[]).includes(s) ? (s as PostStatus) : 'draft';
}

export function errorMessage(e: unknown, fallback: string): string {
  if (e instanceof ApiError && e.message) return e.message;
  return fallback;
}

/* ─── Permissions ──────────────────────────────────────────────────── */

export interface AuthorPermissions {
  canCreate: boolean;
  canPublish: boolean;
  isAdmin: boolean;
}

/** GET /api/posts/author/permissions → {canCreate, canPublish, reason?:'admin'} */
export async function getAuthorPermissions(): Promise<AuthorPermissions> {
  const d = await getJson<Raw>('/api/posts/author/permissions', 10_000);
  return { canCreate: !!d.canCreate, canPublish: !!d.canPublish, isAdmin: d.reason === 'admin' };
}

/* ─── Contributor dashboard ────────────────────────────────────────── */

export interface MyPost {
  id: string;
  title: string;
  slug: string;
  status: PostStatus;
  category: string;
  createdAt: string;
  updatedAt: string;
  publishedAt: string;
  views: number;
  comments: number;
  reactions: number;
  isCoauthor: boolean;
}

export interface MyPostsPage {
  posts: MyPost[];
  stats: { postCount: number; views: number; comments: number; reactions: number };
  page: number;
  totalPages: number;
  total: number;
}

/** GET /api/posts/author/mine?limit&page: own posts plus accepted co-authorships. */
export async function getMyPosts(page = 1, limit = 25): Promise<MyPostsPage> {
  const d = await getSlow<Raw>(`/api/posts/author/mine?limit=${limit}&page=${page}`);
  const rows = Array.isArray(d.posts) ? (d.posts as Raw[]) : [];
  const posts = rows.map((p) => ({
    id: str(p.id),
    title: str(p.title),
    slug: str(p.slug),
    status: asStatus(p.status),
    category: str(p.category),
    createdAt: str(p.created_at),
    updatedAt: str(p.updated_at),
    publishedAt: str(p.published_at),
    views: num(p.view_count),
    comments: num(p.comment_count),
    reactions: num(p.reaction_count),
    isCoauthor: !!num(p.is_coauthor),
  }));
  const s = (d.stats ?? {}) as Raw;
  const sum = (k: keyof MyPost) => posts.reduce((n, p) => n + (Number(p[k]) || 0), 0);
  const pg = (d.pagination ?? {}) as Raw;
  return {
    posts,
    // The API totals win; fall back to a page sum when they come back as 0.
    stats: {
      postCount: num(s.postCount) || num(pg.total) || posts.length,
      views: num(s.views) || sum('views'),
      comments: num(s.comments) || sum('comments'),
      reactions: num(s.reactions) || sum('reactions'),
    },
    page: Math.max(1, num(pg.currentPage) || page),
    totalPages: Math.max(1, num(pg.totalPages) || 1),
    total: num(pg.total),
  };
}

/* ─── Categories ───────────────────────────────────────────────────── */

export interface CategoryOption {
  name: string;
  count: number;
}

/** Editor categories, falling back to the public list (old category-select.js order). */
export async function getEditorCategories(): Promise<CategoryOption[]> {
  try {
    const d = await getJson<{ categories?: Raw[] }>('/api/posts/categories/editor', 10_000);
    return (d.categories ?? []).map((c) => ({ name: str(c.name), count: num(c.post_count) })).filter((c) => c.name);
  } catch {
    const d = await getJson<{ categories?: Raw[] }>('/api/posts/categories/list', 10_000);
    return (d.categories ?? []).map((c) => ({ name: str(c.category ?? c.name), count: num(c.post_count) })).filter((c) => c.name);
  }
}

/** posts.category holds a comma-joined list. */
export function splitCategories(v: unknown): string[] {
  return str(v)
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s && s.toLowerCase() !== 'other');
}

/* ─── Loading a post into the editor ───────────────────────────────── */

export interface EditorPost {
  id: string;
  title: string;
  slug: string;
  /** Raw stored content: a Quill delta JSON string (maybe double-encoded), HTML or plain text. */
  content: string;
  excerpt: string;
  featuredImage: string | null;
  status: PostStatus;
  categories: string[];
  tags: string[];
  publishedAt: string | null;
  authorId: string;
  authorName: string;
  /** Staff loads only; the contributor route doesn't return it. */
  commentsLocked: boolean | null;
}

function toEditorPost(p: Raw): EditorPost {
  const content = p.content;
  const author = [str(p.author_first_name), str(p.author_last_name)].filter(Boolean).join(' ');
  return {
    id: str(p.id),
    title: str(p.title),
    slug: str(p.slug),
    content: typeof content === 'string' ? content : content && typeof content === 'object' ? JSON.stringify(content) : '',
    excerpt: str(p.excerpt),
    featuredImage: str(p.featured_image) || null,
    status: asStatus(p.status),
    categories: splitCategories(p.category),
    tags: normTags(p.tags),
    publishedAt: str(p.published_at) || null,
    authorId: str(p.author_id),
    authorName: author || str(p.author_username),
    commentsLocked: 'comments_locked' in p ? !!num(p.comments_locked) || p.comments_locked === true : null,
  };
}

/** GET /api/posts/contributor-editor/:id (owner, accepted co-author or admin). */
export async function loadContributorPost(id: string): Promise<EditorPost> {
  const d = await getSlow<{ post: Raw }>(`/api/posts/contributor-editor/${enc(id)}`);
  return toEditorPost(d.post);
}

/** GET /api/admin/posts/:id (staff). */
export async function loadStaffPost(id: string): Promise<EditorPost> {
  const d = await getSlow<{ post: Raw }>(`/api/admin/posts/${enc(id)}`);
  return toEditorPost(d.post);
}

/* ─── Saving ───────────────────────────────────────────────────────── */

export interface SaveInput {
  title: string;
  /** JSON.stringify(Quill delta). */
  content: string;
  excerpt: string;
  categories: string[];
  tags: string[];
  status: PostStatus;
  /** ISO timestamp, sent only for scheduled posts. */
  publishedAt?: string;
  /** A new cover, or `null` to remove the current one; undefined keeps it. */
  image?: File | null;
}

export interface SaveResult {
  postId: string;
  slug: string;
  message: string;
}

function toForm(input: SaveInput): FormData {
  const f = new FormData();
  f.append('title', input.title);
  f.append('content', input.content);
  f.append('excerpt', input.excerpt);
  f.append('category', input.categories.join(','));
  f.append('tags', JSON.stringify(input.tags));
  f.append('status', input.status);
  if (input.status === 'scheduled' && input.publishedAt) f.append('published_at', input.publishedAt);
  if (input.image) f.append('image', input.image);
  else if (input.image === null) f.append('removeImage', 'true');
  return f;
}

function toJson(input: SaveInput): Raw {
  return {
    title: input.title,
    content: input.content,
    excerpt: input.excerpt,
    category: input.categories.join(','),
    tags: input.tags,
    status: input.status,
    ...(input.status === 'scheduled' && input.publishedAt ? { published_at: input.publishedAt } : {}),
  };
}

function toResult(d: Raw, id?: string): SaveResult {
  return { postId: str(d.postId) || id || '', slug: str(d.slug), message: str(d.message) };
}

const SAVE_TIMEOUT = 60_000;

/** POST /api/posts/author or PUT /api/posts/:id/author. JSON unless the cover changes. */
export async function saveContributorPost(input: SaveInput, id?: string): Promise<SaveResult> {
  const url = id ? `/api/posts/${enc(id)}/author` : '/api/posts/author';
  const method = id ? 'PUT' : 'POST';
  const d =
    input.image !== undefined
      ? await sendForm<Raw>(method, url, toForm(input), true, SAVE_TIMEOUT)
      : await send<Raw>(method, url, toJson(input));
  return toResult(d, id);
}

/** POST /api/posts or PUT /api/posts/:id (staff, multipart like the old panel). */
export async function saveStaffPost(input: SaveInput, id?: string): Promise<SaveResult> {
  const url = id ? `/api/posts/${enc(id)}` : '/api/posts';
  const d = await sendForm<Raw>(id ? 'PUT' : 'POST', url, toForm(input), true, SAVE_TIMEOUT);
  return toResult(d, id);
}

/* ─── Editor helpers ───────────────────────────────────────────────── */

/** POST /api/posts/content-image (multipart `image`, 5 MB) → {url}. */
export async function uploadContentImage(file: Blob, name = 'image.png'): Promise<string> {
  const f = new FormData();
  f.append('image', file, file instanceof File ? file.name : name);
  const d = await sendForm<Raw>('POST', '/api/posts/content-image', f);
  const url = str(d.url);
  if (!url) throw new ApiError('The server did not return an image address.', 500);
  return url;
}

export interface PdfImportResult {
  postId: string;
  slug: string;
  title: string;
  imageCount: number;
  totalPages: number;
  message: string;
}

/** POST /api/posts/import-pdf (multipart `pdf`, optional `category`) → a new draft. */
export async function importPdf(file: File, categories?: string[]): Promise<PdfImportResult> {
  const f = new FormData();
  f.append('pdf', file);
  if (categories?.length) f.append('category', categories.slice(0, 3).join(','));
  const d = await sendForm<Raw>('POST', '/api/posts/import-pdf', f, true, 180_000);
  return {
    postId: str(d.postId),
    slug: str(d.slug),
    title: str(d.title),
    imageCount: num(d.imageCount),
    totalPages: num(d.totalPages),
    message: str(d.message),
  };
}

/** POST /api/posts/:id/reimport-pdf: replaces content, excerpt and (maybe) title. Records no revision. */
export async function reimportPdf(id: string, file: File): Promise<PdfImportResult> {
  const f = new FormData();
  f.append('pdf', file);
  const d = await sendForm<Raw>('POST', `/api/posts/${enc(id)}/reimport-pdf`, f, true, 180_000);
  return {
    postId: str(d.postId) || id,
    slug: str(d.slug),
    title: str(d.title),
    imageCount: num(d.imageCount),
    totalPages: num(d.totalPages),
    message: str(d.message),
  };
}

export const PDF_MAX_BYTES = 15 * 1024 * 1024;
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;

export function isPdf(file: File): boolean {
  return /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
}

/* ─── Grammar ──────────────────────────────────────────────────────── */

export type GrammarFieldId = 'title' | 'excerpt' | 'content';

export interface GrammarMatch {
  offset: number;
  length: number;
  message: string;
  shortMessage: string;
  replacements: string[];
  context: { text: string; offset: number; length: number };
  rule: string;
  category: string;
}

export interface GrammarResult {
  id: GrammarFieldId;
  matches: GrammarMatch[];
}

/** POST /api/posts/grammar-check {fields:[{id, text}]} (LanguageTool proxy, 30 per 15 min). */
export async function grammarCheck(
  fields: { id: GrammarFieldId; text: string }[],
): Promise<{ results: GrammarResult[]; truncated: boolean }> {
  const d = await send<Raw>('POST', '/api/posts/grammar-check', { fields });
  const results = (Array.isArray(d.results) ? (d.results as Raw[]) : []).map((r) => ({
    id: str(r.id) as GrammarFieldId,
    matches: (Array.isArray(r.matches) ? (r.matches as Raw[]) : []).map((m) => {
      const ctx = (m.context ?? {}) as Raw;
      return {
        offset: num(m.offset),
        length: num(m.length),
        message: str(m.message),
        shortMessage: str(m.shortMessage),
        replacements: (Array.isArray(m.replacements) ? (m.replacements as Raw[]) : [])
          .map((x) => str(x.value))
          .filter((v, i, a) => v !== '' && a.indexOf(v) === i),
        context: { text: str(ctx.text), offset: num(ctx.offset), length: num(ctx.length) },
        rule: str(m.ruleId),
        category: str(m.category),
      };
    }),
  }));
  return { results, truncated: !!d.truncated };
}

/* ─── Co-authors ───────────────────────────────────────────────────── */

export interface CoauthorCandidate {
  id: string;
  username: string;
  displayName: string;
}

export interface Coauthor {
  userId: string;
  username: string;
  displayName: string;
  avatar?: string;
  status: string;
}

/** GET /api/posts/author/list-potential-coauthors (needs posts.create). */
export async function getPotentialCoauthors(): Promise<CoauthorCandidate[]> {
  const d = await getJson<{ users?: Raw[] }>('/api/posts/author/list-potential-coauthors', 10_000);
  return (d.users ?? []).map((u) => ({
    id: str(u.id),
    username: str(u.username),
    displayName: str(u.display_name) || str(u.username),
  }));
}

/** GET /api/posts/:id/coauthors: every status for the author and admins. */
export async function getCoauthors(postId: string): Promise<Coauthor[]> {
  const d = await getJson<{ coauthors?: Raw[] }>(`/api/posts/${enc(postId)}/coauthors`, 10_000);
  return (d.coauthors ?? []).map((c) => ({
    userId: str(c.user_id ?? c.id),
    username: str(c.username),
    displayName: str(c.display_name) || str(c.username),
    avatar: str(c.profile_picture) || undefined,
    status: str(c.status) || 'pending',
  }));
}

/** POST /api/posts/:id/coauthors {username}: sends a pending invitation. */
export async function inviteCoauthor(postId: string, username: string): Promise<string> {
  const d = await send<Raw>('POST', `/api/posts/${enc(postId)}/coauthors`, { username });
  return str(d.message) || 'Invitation sent';
}

export async function removeCoauthor(postId: string, userId: string): Promise<void> {
  await send('DELETE', `/api/posts/${enc(postId)}/coauthors/${enc(userId)}`);
}

/* ─── Revisions ────────────────────────────────────────────────────── */

export interface RevisionSummary {
  id: string;
  number: number;
  editor: string;
  title: string;
  status: string;
  category: string;
  changedFields: string[];
  eventType: string;
  eventMeta: Raw;
  createdAt: string;
}

export interface RevisionDiffField {
  field: string;
  additions: number;
  deletions: number;
  lines: { type: 'add' | 'remove' | 'equal' | 'skip'; text: string }[];
}

export interface RevisionDetail extends RevisionSummary {
  excerpt: string;
  contentHtml: string;
  compareLabel: string;
  diff: RevisionDiffField[];
}

function toRevision(r: Raw): RevisionSummary {
  const editor = str(r.editor_display_name) || str(r.editor_username) || (r.editor_id ? `User #${str(r.editor_id)}` : 'Unknown');
  const fields = Array.isArray(r.changed_fields) ? (r.changed_fields as unknown[]).map(String) : [];
  return {
    id: str(r.id),
    number: num(r.revision_number),
    editor,
    title: str(r.title),
    status: str(r.status),
    category: str(r.category),
    changedFields: fields,
    eventType: str(r.event_type) || 'edit',
    eventMeta: r.event_meta && typeof r.event_meta === 'object' ? (r.event_meta as Raw) : {},
    createdAt: str(r.created_at),
  };
}

/** GET /api/posts/:id/revisions (latest 50). */
export async function getRevisions(postId: string): Promise<RevisionSummary[]> {
  const d = await getSlow<{ revisions?: Raw[] }>(`/api/posts/${enc(postId)}/revisions`);
  return (d.revisions ?? []).map(toRevision);
}

/** GET /api/posts/:id/revisions/:revId → snapshot + diff against the next version. */
export async function getRevision(postId: string, revId: string): Promise<RevisionDetail> {
  const d = await getSlow<{ revision: Raw; diff?: Raw | null }>(`/api/posts/${enc(postId)}/revisions/${enc(revId)}`);
  const diff = (d.diff ?? null) as Raw | null;
  const compare = (diff?.compare_to ?? {}) as Raw;
  return {
    ...toRevision(d.revision),
    excerpt: str(d.revision.excerpt),
    contentHtml: str(d.revision.content_html),
    compareLabel: str(compare.label) || 'the next version',
    diff: (Array.isArray(diff?.fields) ? (diff!.fields as Raw[]) : []).map((f) => ({
      field: str(f.field),
      additions: num(f.additions),
      deletions: num(f.deletions),
      lines: (Array.isArray(f.lines) ? (f.lines as Raw[]) : []).map((l) => ({
        type: (['add', 'remove', 'equal', 'skip'].includes(str(l.type)) ? str(l.type) : 'equal') as RevisionDiffField['lines'][number]['type'],
        text: str(l.text),
      })),
    })),
  };
}

/** POST …/restore {} → the post as restored; `content_raw` is the stored delta. */
export async function restoreRevision(postId: string, revId: string): Promise<{ message: string; post: EditorPost }> {
  const d = await send<{ message?: string; post: Raw }>('POST', `/api/posts/${enc(postId)}/revisions/${enc(revId)}/restore`, {});
  const raw = { ...d.post, content: d.post.content_raw ?? d.post.content };
  return { message: str(d.message) || 'Revision restored', post: toEditorPost(raw) };
}

/* ─── Comment lock ─────────────────────────────────────────────────── */

/** Staff: PATCH /api/admin/posts/:id/lock-comments (posts.edit). Author: PATCH /api/posts/:id/lock-comments. */
export async function setCommentsLocked(postId: string, locked: boolean, staff: boolean): Promise<boolean> {
  const url = staff ? `/api/admin/posts/${enc(postId)}/lock-comments` : `/api/posts/${enc(postId)}/lock-comments`;
  const d = await send<Raw>('PATCH', url, { locked });
  return d.comments_locked != null ? !!d.comments_locked : locked;
}

/* ─── Staff Posts page ─────────────────────────────────────────────── */

export interface AdminPost {
  id: string;
  title: string;
  slug: string;
  excerpt: string;
  image?: string;
  author: string;
  date: string;
  status: PostStatus;
  views: number;
  comments: number;
  reactions: number;
  featured: boolean;
  commentsLocked: boolean;
  category: string;
}

/** Plain text from stored content (delta JSON or HTML), for card excerpts. */
export function contentToText(raw: unknown): string {
  let s = str(raw);
  for (let i = 0; i < 2; i += 1) {
    try {
      const parsed = JSON.parse(s);
      if (parsed && Array.isArray(parsed.ops)) {
        return (parsed.ops as Raw[])
          .map((op) => (typeof op.insert === 'string' ? op.insert : ' '))
          .join('')
          .replace(/\s+/g, ' ')
          .trim();
      }
      if (typeof parsed === 'string') {
        s = parsed;
        continue;
      }
    } catch {
      /* not JSON */
    }
    break;
  }
  return s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

export function toAdminPost(p: Raw): AdminPost {
  const excerpt = str(p.excerpt).trim() || contentToText(p.content).slice(0, 150);
  return {
    id: str(p.id),
    title: str(p.title) || '(untitled)',
    slug: str(p.slug),
    excerpt,
    image: str(p.featured_image) || undefined,
    author: str(p.author_username) || 'unknown',
    date: str(p.published_at) || str(p.created_at),
    status: asStatus(p.status),
    views: num(p.view_count),
    comments: num(p.comment_count),
    reactions: num(p.reaction_count),
    featured: !!p.is_featured,
    commentsLocked: !!num(p.comments_locked) || p.comments_locked === true,
    category: str(p.category),
  };
}

/** GET /api/admin/posts?page&limit&search&status */
export async function getAdminPosts(q: { page: number; limit: number; search?: string; status?: string }): Promise<{
  posts: AdminPost[];
  page: number;
  totalPages: number;
  total: number;
}> {
  const s = new URLSearchParams({ page: String(q.page), limit: String(q.limit) });
  if (q.search?.trim()) s.set('search', q.search.trim());
  if (q.status) s.set('status', q.status);
  const d = await getSlow<{ posts?: Raw[]; pagination?: Raw }>(`/api/admin/posts?${s}`);
  const pg = (d.pagination ?? {}) as Raw;
  return {
    posts: (d.posts ?? []).map(toAdminPost),
    page: Math.max(1, num(pg.currentPage) || q.page),
    totalPages: Math.max(1, num(pg.totalPages) || 1),
    total: num(pg.totalPosts),
  };
}

/** PATCH /api/admin/posts/:id/featured {featured} (homepage picks, max 50). */
export async function setFeatured(id: string, featured: boolean): Promise<boolean> {
  const d = await send<Raw>('PATCH', `/api/admin/posts/${enc(id)}/featured`, { featured });
  return d.featured != null ? !!d.featured : featured;
}

/** PATCH /api/posts/:id/disable {disabled}: archived ⇄ published. */
export async function setDisabled(id: string, disabled: boolean): Promise<void> {
  await send('PATCH', `/api/posts/${enc(id)}/disable`, { disabled });
}

/** DELETE /api/posts/:id: a hard delete. */
export async function deletePost(id: string): Promise<void> {
  await send('DELETE', `/api/posts/${enc(id)}`);
}
