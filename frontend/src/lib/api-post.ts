/**
 * The article page's own API calls: the paginated comment list, comment
 * writes (post, reply, edit, delete, vote) and the comment lock.
 *
 * Shapes follow routes/posts.js and routes/comments.js:
 *   GET    /api/posts/:id/comments?limit&offset&sort → {comments[], total, hasMore}
 *          (total and paging count top-level comments; each page carries the
 *          replies of its top-level comments right after them)
 *   POST   /api/posts/:id/comments {content, mentions}  → 201 {commentId}
 *   POST   /api/comments/:id/replies {content, mentions} → 201 {replyId}
 *   PUT    /api/comments/:id {content}                   → {message, isHidden}
 *   DELETE /api/comments/:id                             → {message, softDeleted, deletedBy}
 *   POST   /api/comments/:id/vote {type: up|down}        → {action: added|removed|updated}
 *   PATCH  /api/posts/:id/lock-comments {locked}         → {message, comments_locked}
 */
import type { Comment, Post } from './types';
import { detectSource, enc, getJson, normComment, num, send, str, type Raw } from './api';
import { mockComments } from './mock';

export type CommentSort = 'oldest' | 'newest' | 'replies' | 'top_voted' | 'most_upvoted' | 'most_downvoted';

export const COMMENT_SORTS: { value: CommentSort; label: string }[] = [
  { value: 'oldest', label: 'Oldest' },
  { value: 'newest', label: 'Newest' },
  { value: 'replies', label: 'Most replies' },
  { value: 'top_voted', label: 'Top voted' },
  { value: 'most_upvoted', label: 'Most upvoted' },
  { value: 'most_downvoted', label: 'Most downvoted' },
];

export const COMMENTS_PAGE_SIZE = 10;
/** The server's limits: top-level comments 1000 characters, replies 500. */
export const MAX_COMMENT = 1000;
export const MAX_REPLY = 500;

export const DELETED_BY_USER = 'Deleted by user';
export const REMOVED_BY_MODERATOR = 'Removed by moderator';

/** A comment as the article page needs it: separate vote counts, moderation and edit state. */
export interface PostComment extends Comment {
  upvotes: number;
  downvotes: number;
  myVote: 1 | -1 | 0;
  deleted: boolean;
  /** "Deleted by user" or "Removed by moderator" (only meaningful when deleted). */
  deletedLabel: string;
  /** Waiting for a moderator's approval; only its author sees it. */
  pending: boolean;
  /** Hidden by the word filter or a moderator; only its author sees it. */
  hidden: boolean;
  edited: boolean;
  replyCount: number;
}

export interface CommentPage {
  comments: PostComment[];
  /** Top-level comments the viewer can see, across all pages. */
  total: number;
  hasMore: boolean;
}

/** The API's booleans arrive as true/false, 1/0 or "1"/"0" depending on the database. */
const flag = (v: unknown) => v === true || v === 1 || v === '1' || v === 't' || v === 'true';
const present = (v: unknown) => v != null && v !== '' && v !== false;

export function normPostComment(r: Raw): PostComment {
  const base = normComment(r);
  const byModerator = r.deleted_by_moderator === true || present(r.deleted_by_moderator_at);
  const deleted = !!base.deleted || byModerator || r.deleted_by_user === true || present(r.deleted_by_user_at);
  const hidden = flag(r.is_hidden);
  const created = Date.parse(str(r.created_at));
  const updated = Date.parse(str(r.updated_at));
  return {
    ...base,
    deleted,
    deletedLabel: str(r.deletion_label) || (byModerator ? REMOVED_BY_MODERATOR : DELETED_BY_USER),
    upvotes: num(r.upvotes ?? r.upvote_count),
    downvotes: num(r.downvotes ?? r.downvote_count),
    myVote: base.myVote ?? 0,
    hidden,
    pending: !hidden && r.is_approved != null && !flag(r.is_approved),
    // A second of slack: some drivers round the two timestamps differently.
    edited: !deleted && Number.isFinite(created) && Number.isFinite(updated) && updated - created > 1000,
    replyCount: num(r.reply_count),
  };
}

/** Demo data (dev only, when no API is running), shaped and sorted like the server's. */
function demoPage(post: Post, sort: CommentSort): CommentPage {
  if (!import.meta.env.DEV) return { comments: [], total: 0, hasMore: false };
  const all: PostComment[] = mockComments(post).map((c) => ({
    ...c,
    upvotes: Math.max(0, c.score),
    downvotes: Math.max(0, -c.score),
    myVote: 0,
    deleted: false,
    deletedLabel: DELETED_BY_USER,
    pending: false,
    hidden: false,
    edited: false,
    replyCount: 0,
  }));
  const kids = new Map<string, PostComment[]>();
  const tops: PostComment[] = [];
  for (const c of all) {
    if (c.parentId) kids.set(c.parentId, [...(kids.get(c.parentId) ?? []), c]);
    else tops.push(c);
  }
  for (const t of tops) t.replyCount = kids.get(t.id)?.length ?? 0;
  const at = (c: PostComment) => +new Date(c.createdAt);
  const cmp: Record<CommentSort, (a: PostComment, b: PostComment) => number> = {
    oldest: (a, b) => at(a) - at(b),
    newest: (a, b) => at(b) - at(a),
    replies: (a, b) => b.replyCount - a.replyCount || at(b) - at(a),
    top_voted: (a, b) => b.upvotes - b.downvotes - (a.upvotes - a.downvotes) || at(b) - at(a),
    most_upvoted: (a, b) => b.upvotes - a.upvotes || at(b) - at(a),
    most_downvoted: (a, b) => b.downvotes - a.downvotes || at(b) - at(a),
  };
  tops.sort(cmp[sort]);
  return { comments: tops.flatMap((t) => [t, ...(kids.get(t.id) ?? [])]), total: tops.length, hasMore: false };
}

export async function fetchCommentPage(
  post: Post,
  sort: CommentSort,
  offset: number,
  limit = COMMENTS_PAGE_SIZE,
): Promise<CommentPage> {
  if ((await detectSource()) !== 'live') return offset === 0 ? demoPage(post, sort) : { comments: [], total: 0, hasMore: false };
  const qs = new URLSearchParams({ limit: String(limit), offset: String(offset), sort });
  const d = await getJson<{ comments?: Raw[]; total?: unknown; hasMore?: unknown }>(
    `/api/posts/${enc(post.id)}/comments?${qs}`,
    10_000,
  );
  const comments = (d.comments ?? []).map(normPostComment);
  return { comments, total: num(d.total), hasMore: !!d.hasMore };
}

/** Whether the comment is public, waits for a moderator, or was hidden by the word filter. */
export interface CommentState {
  pending: boolean;
  hidden: boolean;
}

function commentState(d: { isApproved?: unknown; isHidden?: unknown }): CommentState {
  const hidden = flag(d.isHidden);
  return { hidden, pending: !hidden && d.isApproved != null && !flag(d.isApproved) };
}

export async function createComment(postId: string, content: string, mentions: string[]): Promise<CommentState & { id: string }> {
  const d = await send<Raw>('POST', `/api/posts/${enc(postId)}/comments`, { content, mentions });
  return { id: str(d.commentId), ...commentState(d) };
}

export async function createReply(parentId: string, content: string, mentions: string[]): Promise<CommentState & { id: string }> {
  const d = await send<Raw>('POST', `/api/comments/${enc(parentId)}/replies`, { content, mentions });
  return { id: str(d.replyId), ...commentState(d) };
}

export async function updateComment(id: string, content: string): Promise<CommentState & { message: string }> {
  const d = await send<Raw>('PUT', `/api/comments/${enc(id)}`, { content });
  return { message: str(d.message), ...commentState(d) };
}

export async function removeComment(id: string): Promise<'user' | 'moderator'> {
  const d = await send<{ deletedBy?: unknown }>('DELETE', `/api/comments/${enc(id)}`);
  return d.deletedBy === 'moderator' ? 'moderator' : 'user';
}

export async function voteOnComment(id: string, dir: 1 | -1): Promise<'added' | 'removed' | 'updated'> {
  const d = await send<{ action?: unknown }>('POST', `/api/comments/${enc(id)}/vote`, { type: dir === 1 ? 'up' : 'down' });
  return d.action === 'removed' ? 'removed' : d.action === 'updated' ? 'updated' : 'added';
}

export async function setCommentsLocked(postId: string, locked: boolean): Promise<{ message: string; locked: boolean }> {
  const d = await send<{ message?: unknown; comments_locked?: unknown }>('PATCH', `/api/posts/${enc(postId)}/lock-comments`, {
    locked,
  });
  return { message: str(d.message), locked: d.comments_locked == null ? locked : flag(d.comments_locked) };
}
