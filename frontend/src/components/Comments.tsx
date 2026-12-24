/**
 * The comment section of an article.
 *
 * Mirrors the old page's behaviour against the same endpoints: six sort
 * orders (Most replies first), pages of ten top-level comments with their
 * replies and a Load more button, one level of replies, votes that toggle or
 * switch, inline edit of your own comments, delete (yours) or remove (the
 * post's author and admins), the lock, and your own held or hidden comments
 * shown to you with a note. Guests can read; any write asks them to sign in
 * first and then carries on.
 *
 * Comments you write appear at once (pinned above the sorted list for the
 * rest of the visit) and are reconciled with the server afterwards, which is
 * how a held-for-review comment gets its note.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import NumberFlow from '@number-flow/react';
import {
  ArrowBigDown,
  ArrowBigUp,
  ChevronDown,
  CornerDownRight,
  EyeOff,
  Hourglass,
  Lock,
  MessageSquareText,
  Pencil,
  Trash2,
  UserRound,
} from 'lucide-react';
import { toast } from 'sonner';
import clsx from 'clsx';
import type { Author, Post } from '../lib/types';
import { ApiError, enqueue } from '../lib/api';
import {
  COMMENT_SORTS,
  COMMENTS_PAGE_SIZE,
  DELETED_BY_USER,
  MAX_COMMENT,
  MAX_REPLY,
  REMOVED_BY_MODERATOR,
  createComment,
  createReply,
  fetchCommentPage,
  removeComment,
  updateComment,
  type CommentState,
  voteOnComment,
  type CommentSort,
  type PostComment,
} from '../lib/api-post';
import { requireAuth } from '../lib/auth';
import { useStore } from '../lib/store';
import { ME } from '../lib/demo-me';
import { pluralize, timeAgo } from '../lib/format';
import { Link, paths } from '../lib/router';
import { RichText, extractMentions } from '../lib/richtext';
import { Avatar } from './Art';
import { Composer } from './Composer';
import { EASE_OUT } from './controls';
import { Button, ErrorState, Notice, formatDateTime, useConfirm } from '../ui/kit';

const isTemp = (id: string) => id.startsWith('tmp-');
const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong.');
const DEMO_NOTE = { description: 'Demo only. Nothing was sent to the server.' };

/* ─── List state ───────────────────────────────────────────────────────
   Normalised so a vote or an edit patches one record. `top` is the server's
   order; `pinned` are top-level comments written this visit (shown first);
   `local` is everything written this visit, carried across reloads until
   the server returns it.
─────────────────────────────────────────────────────────────────────── */
interface ListState {
  byId: Record<string, PostComment>;
  top: string[];
  kids: Record<string, string[]>;
  pinned: string[];
  local: string[];
  /** The offset of the next page: top-level comments received from the server so far. */
  serverTop: number;
  total: number;
  hasMore: boolean;
}

const EMPTY_LIST: ListState = { byId: {}, top: [], kids: {}, pinned: [], local: [], serverTop: 0, total: 0, hasMore: false };

function build(page: PostComment[]) {
  const byId: Record<string, PostComment> = {};
  const top: string[] = [];
  const kids: Record<string, string[]> = {};
  let topCount = 0;
  for (const c of page) {
    if (!c.parentId) topCount++;
    if (byId[c.id]) continue;
    byId[c.id] = c;
    if (!c.parentId) top.push(c.id);
    else kids[c.parentId] = [...(kids[c.parentId] ?? []), c.id];
  }
  return { byId, top, kids, topCount };
}

/** A fresh first page (or window) replaces the list; this visit's own comments are kept. */
function replaceList(prev: ListState, page: PostComment[], total: number, hasMore: boolean): ListState {
  const next = build(page);
  const localTop = prev.local.filter((id) => prev.byId[id] && !prev.byId[id]!.parentId);
  const localReplies = prev.local.filter((id) => prev.byId[id]?.parentId);
  for (const id of [...localTop, ...localReplies]) {
    const mine = prev.byId[id]!;
    const fromServer = next.byId[id];
    if (fromServer) {
      // Keep the React key the optimistic copy had, so nothing remounts.
      if (mine.clientKey) next.byId[id] = { ...fromServer, clientKey: mine.clientKey, mine: true };
      continue;
    }
    if (mine.parentId && !next.byId[mine.parentId]) continue;
    next.byId[id] = mine;
    if (mine.parentId) next.kids[mine.parentId] = [...(next.kids[mine.parentId] ?? []), id];
  }
  return {
    byId: next.byId,
    top: next.top,
    kids: next.kids,
    pinned: prev.pinned.filter((id) => next.byId[id]),
    local: prev.local,
    serverTop: next.topCount,
    total: Math.max(total, prev.pinned.filter((id) => isTemp(id)).length),
    hasMore,
  };
}

/** The next page goes on the end. Duplicates (the list shifted meanwhile) are skipped. */
function appendList(prev: ListState, page: PostComment[], total: number, hasMore: boolean): ListState {
  const byId = { ...prev.byId };
  const top = [...prev.top];
  const kids = { ...prev.kids };
  let topCount = 0;
  for (const c of page) {
    if (!c.parentId) topCount++;
    if (byId[c.id]) continue;
    byId[c.id] = c;
    if (!c.parentId) top.push(c.id);
    else kids[c.parentId] = [...(kids[c.parentId] ?? []), c.id];
  }
  return { ...prev, byId, top, kids, serverTop: prev.serverTop + topCount, total, hasMore };
}

function addLocal(s: ListState, c: PostComment): ListState {
  const byId = { ...s.byId, [c.id]: c };
  const local = [...s.local, c.id];
  if (!c.parentId) return { ...s, byId, local, pinned: [c.id, ...s.pinned], total: s.total + 1 };
  return { ...s, byId, local, kids: { ...s.kids, [c.parentId]: [...(s.kids[c.parentId] ?? []), c.id] } };
}

/** Swap the placeholder for the saved comment: its real id, and whether it is public yet. */
function settleLocal(s: ListState, from: string, { id: to, ...state }: CommentState & { id: string }): ListState {
  const c = s.byId[from];
  if (!c || !to || from === to) return s;
  const swap = (ids: string[]) => ids.map((x) => (x === from ? to : x));
  const { [from]: _old, ...rest } = s.byId;
  const byId = { ...rest, [to]: { ...c, ...state, id: to } };
  const kids = c.parentId ? { ...s.kids, [c.parentId]: swap(s.kids[c.parentId] ?? []) } : s.kids;
  return { ...s, byId, kids, pinned: swap(s.pinned), local: swap(s.local) };
}

function dropLocal(s: ListState, id: string): ListState {
  const c = s.byId[id];
  if (!c) return s;
  const { [id]: _gone, ...byId } = s.byId;
  const without = (ids: string[]) => ids.filter((x) => x !== id);
  const kids = c.parentId ? { ...s.kids, [c.parentId]: without(s.kids[c.parentId] ?? []) } : s.kids;
  return {
    ...s,
    byId,
    kids,
    pinned: without(s.pinned),
    local: without(s.local),
    total: c.parentId ? s.total : Math.max(0, s.total - 1),
  };
}

function withVote(c: PostComment, next: 1 | -1 | 0): Partial<PostComment> {
  return {
    myVote: next,
    upvotes: Math.max(0, c.upvotes - (c.myVote === 1 ? 1 : 0) + (next === 1 ? 1 : 0)),
    downvotes: Math.max(0, c.downvotes - (c.myVote === -1 ? 1 : 0) + (next === -1 ? 1 : 0)),
  };
}

/* ─── Small pieces ─────────────────────────────────────────────────── */

function GuestAvatar({ size }: { size: number }) {
  return (
    <span
      aria-hidden="true"
      className="grid shrink-0 place-items-center rounded-full bg-surface-3 text-ink-3 ring-1 ring-line-strong"
      style={{ width: size, height: size }}
    >
      <UserRound className="size-[45%]" />
    </span>
  );
}

function Votes({ c, onVote }: { c: PostComment; onVote: (dir: 1 | -1) => void }) {
  const btn = 'pressable inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[13px] font-medium transition-colors duration-150';
  return (
    <span role="group" aria-label="Votes" className="inline-flex items-center rounded-full ring-1 ring-line">
      <button
        type="button"
        aria-pressed={c.myVote === 1}
        aria-label={`Upvote (${c.upvotes})`}
        title="Upvote"
        onClick={() => onVote(1)}
        className={clsx(btn, c.myVote === 1 ? 'text-signal' : 'text-ink-3 hover:text-ink')}
      >
        <ArrowBigUp className={clsx('size-4', c.myVote === 1 && 'fill-current')} />
        <NumberFlow value={c.upvotes} className="tabular" />
      </button>
      <span aria-hidden="true" className="h-4 w-px bg-line" />
      <button
        type="button"
        aria-pressed={c.myVote === -1}
        aria-label={`Downvote (${c.downvotes})`}
        title="Downvote"
        onClick={() => onVote(-1)}
        className={clsx(btn, c.myVote === -1 ? 'text-danger' : 'text-ink-3 hover:text-ink')}
      >
        <ArrowBigDown className={clsx('size-4', c.myVote === -1 && 'fill-current')} />
        <NumberFlow value={c.downvotes} className="tabular" />
      </button>
    </span>
  );
}

/** Esc in the text box cancels (but not while the mention list or a popover is using it). */
function cancelOnEscape(onCancel: () => void) {
  return (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && !e.defaultPrevented && (e.target as HTMLElement).tagName === 'TEXTAREA') {
      e.stopPropagation();
      onCancel();
    }
  };
}

function EditBox({
  c,
  maxLength,
  onSave,
  onCancel,
}: {
  c: PostComment;
  maxLength: number;
  onSave: (text: string) => Promise<boolean>;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(c.body);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (busy || !draft.trim()) return;
    setBusy(true);
    const ok = await onSave(draft);
    setBusy(false);
    if (ok) onCancel();
  };
  return (
    <div className="mt-2" onKeyDown={cancelOnEscape(onCancel)}>
      <Composer
        value={draft}
        onChange={setDraft}
        maxLength={maxLength}
        rows={c.parentId ? 2 : 3}
        autoFocus
        label="Edit your comment"
        onSubmit={() => void save()}
        disabled={busy}
        actions={
          <>
            <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" busy={busy} disabled={!draft.trim()} onClick={() => void save()}>
              Save
            </Button>
          </>
        }
      />
    </div>
  );
}

/* ─── One comment ──────────────────────────────────────────────────── */

interface Ctx {
  meId?: string;
  canModerate: boolean;
  locked: boolean;
  editingId: string | null;
  setEditingId: (id: string | null) => void;
  highlight: string | null;
  isOwn: (c: PostComment) => boolean;
  onVote: (c: PostComment, dir: 1 | -1) => void;
  onDelete: (c: PostComment) => void;
  onEdit: (c: PostComment, text: string) => Promise<boolean>;
  onStartReply: (c: PostComment) => void;
  replyingTo: string | null;
}

function CommentBody({ c, ctx }: { c: PostComment; ctx: Ctx }) {
  const isReply = !!c.parentId;
  const temp = isTemp(c.id);
  const own = ctx.isOwn(c);
  const editing = ctx.editingId === c.id;
  const size = isReply ? 28 : 36;
  const profile = paths.profile(c.author.username);

  return (
    <article
      id={`comment-${c.id}`}
      tabIndex={-1}
      aria-label={`Comment by ${c.author.displayName}`}
      className={clsx(
        '-mx-2 flex scroll-mt-28 gap-3 rounded-2xl px-2 py-1.5 outline-none transition-[background-color,box-shadow,opacity] duration-500',
        ctx.highlight === c.id && 'bg-brand/10 ring-2 ring-brand-bright/60',
        temp && 'opacity-60',
      )}
    >
      {c.deleted ? (
        <span aria-hidden="true" className="shrink-0 rounded-full bg-surface-2 ring-1 ring-line" style={{ width: size, height: size }} />
      ) : (
        <Link to={profile} tabIndex={-1} aria-hidden="true" className="shrink-0">
          <Avatar user={c.author} size={size} />
        </Link>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[13.5px]">
          {c.deleted ? (
            <span className="text-ink-3">{c.author.displayName}</span>
          ) : (
            <>
              <Link to={profile} className="font-medium text-ink hover:underline">
                {c.author.displayName}
              </Link>
              <Link to={profile} className="text-ink-3 hover:text-ink-2">
                @{c.author.username}
              </Link>
            </>
          )}
          {own && !c.deleted && <span className="rounded-full bg-brand/15 px-1.5 py-px text-[11px] font-medium text-signal">you</span>}
          <span aria-hidden="true" className="text-ink-3">
            ·
          </span>
          <time dateTime={c.createdAt} title={formatDateTime(c.createdAt)} className="text-ink-3">
            {temp ? 'Posting…' : timeAgo(c.createdAt)}
          </time>
          {c.edited && !c.deleted && <span className="text-[12.5px] italic text-ink-3">(edited)</span>}
        </div>

        {!c.deleted && (c.hidden || c.pending) && (
          <p className="mt-1.5 inline-flex items-start gap-1.5 rounded-lg bg-[#f5b544]/10 px-2.5 py-1.5 text-[12.5px] leading-snug text-[#f8cd7c] ring-1 ring-[#f5b544]/25">
            {c.hidden ? <EyeOff className="mt-px size-3.5 shrink-0" /> : <Hourglass className="mt-px size-3.5 shrink-0" />}
            {c.hidden
              ? 'Hidden for review. Only you can see this until a moderator looks at it.'
              : 'Awaiting approval. Only you can see this until a moderator approves it.'}
          </p>
        )}

        {c.deleted ? (
          <p className="mt-1 text-[14.5px] italic text-ink-3">{c.deletedLabel}</p>
        ) : editing ? (
          <EditBox
            c={c}
            maxLength={isReply ? MAX_REPLY : MAX_COMMENT}
            onSave={(text) => ctx.onEdit(c, text)}
            onCancel={() => ctx.setEditingId(null)}
          />
        ) : (
          <RichText text={c.body} className="mt-1 text-[15px] leading-relaxed text-ink-2" />
        )}

        {!c.deleted && !temp && !editing && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {!c.hidden && <Votes c={c} onVote={(d) => ctx.onVote(c, d)} />}
            {!isReply && !ctx.locked && (
              <button
                type="button"
                aria-expanded={ctx.replyingTo === c.id}
                onClick={() => ctx.onStartReply(c)}
                className="pressable inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[13px] text-ink-3 transition-colors duration-150 hover:text-ink"
              >
                <CornerDownRight className="size-3.5" /> Reply
              </button>
            )}
            {own && !ctx.locked && (
              <button
                type="button"
                onClick={() => ctx.setEditingId(c.id)}
                className="pressable inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[13px] text-ink-3 transition-colors duration-150 hover:text-ink"
              >
                <Pencil className="size-3.5" /> Edit
              </button>
            )}
            {(own || ctx.canModerate) && (
              <button
                type="button"
                onClick={() => ctx.onDelete(c)}
                className="pressable inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[13px] text-ink-3 transition-colors duration-150 hover:text-danger"
              >
                <Trash2 className="size-3.5" /> {own ? 'Delete' : 'Remove'}
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}

/* ─── A thread: a top-level comment, its replies and the reply box ─── */

function Thread({
  c,
  replies,
  ctx,
  reply,
}: {
  c: PostComment;
  replies: PostComment[];
  ctx: Ctx;
  reply: { draft: string; setDraft: (v: string) => void; submit: () => void; cancel: () => void } | null;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const reduce = useReducedMotion();
  const enter = { initial: { opacity: 0, y: reduce ? 0 : 6 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.24, ease: EASE_OUT } };

  return (
    <div>
      <CommentBody c={c} ctx={ctx} />

      {replies.length > 0 && (
        <div className="relative mt-2 pl-7 sm:pl-12">
          {/* The thread line doubles as the collapse control (it's a big target). */}
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Show replies' : 'Hide replies'}
            className="group absolute bottom-1 left-[10px] top-0 w-4 -translate-x-1/2 sm:left-[17px]"
          >
            <span className="mx-auto block h-full w-px bg-line-strong transition-colors duration-150 group-hover:bg-brand-bright" />
          </button>
          {collapsed ? (
            <button
              type="button"
              onClick={() => setCollapsed(false)}
              className="pressable rounded-full bg-surface-2 px-3 py-1 text-[13px] text-ink-2 ring-1 ring-line"
            >
              {replies.length} {pluralize(replies.length, 'reply', 'replies')} hidden
            </button>
          ) : (
            <ul className="space-y-2" aria-label={`Replies to ${c.author.displayName}`}>
              <AnimatePresence initial={false}>
                {replies.map((r) => (
                  <motion.li key={r.clientKey ?? r.id} {...enter} exit={{ opacity: 0, transition: { duration: 0.15 } }}>
                    <CommentBody c={r} ctx={ctx} />
                  </motion.li>
                ))}
              </AnimatePresence>
            </ul>
          )}
        </div>
      )}

      <AnimatePresence initial={false}>
        {reply && (
          <motion.div
            key="reply"
            initial={reduce ? { opacity: 0 } : { opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, height: 0, transition: { duration: 0.16, ease: EASE_OUT } }}
            transition={{ duration: 0.22, ease: EASE_OUT }}
            className="overflow-hidden pl-7 sm:pl-12"
          >
            <div className="pb-1 pt-3" onKeyDown={cancelOnEscape(reply.cancel)}>
              <Composer
                value={reply.draft}
                onChange={reply.setDraft}
                maxLength={MAX_REPLY}
                rows={2}
                autoFocus
                label={`Reply to ${c.author.displayName}`}
                placeholder={`Reply to ${c.author.displayName}…`}
                onSubmit={reply.submit}
                actions={
                  <>
                    <Button size="sm" variant="ghost" onClick={reply.cancel}>
                      Cancel
                    </Button>
                    <Button size="sm" variant="primary" disabled={!reply.draft.trim()} onClick={reply.submit}>
                      Reply
                    </Button>
                  </>
                }
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ─── The section ──────────────────────────────────────────────────── */

export function Comments({ post, onLockedChange }: { post: Post; onLockedChange?: (locked: boolean) => void }) {
  const live = useStore((s) => s.source === 'live');
  const me = useStore((s) => s.me);
  const meId = me?.userId;
  const confirm = useConfirm();
  const reduce = useReducedMotion();
  const sortId = useId();
  const locked = !!post.commentsLocked;

  const [sort, setSort] = useState<CommentSort>('replies');
  const [list, setList] = useState<ListState>(EMPTY_LIST);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error' | 'auth'>('loading');
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [draft, setDraft] = useState('');
  const [replyingTo, setReplyingTo] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);

  const listRef = useRef(list);
  listRef.current = list;
  const postRef = useRef(post);
  postRef.current = post;
  const sortRef = useRef(sort);
  sortRef.current = sort;
  const loadSeq = useRef(0);
  const refreshSeq = useRef(0);
  /** Settles when the current (re)load does; writes made right after sign-in wait for it. */
  const loaded = useRef<Promise<void>>(Promise.resolve());
  const seq = useRef(0);
  const focusAfterMore = useRef<string | null>(null);

  const patch = useCallback((id: string, p: Partial<PostComment>) => {
    setList((s) => (s.byId[id] ? { ...s, byId: { ...s.byId, [id]: { ...s.byId[id]!, ...p } } } : s));
  }, []);

  const isOwn = useCallback((c: PostComment) => !!c.mine || (!!meId && c.userId === meId), [meId]);
  const canModerate = live && !!me && (!!me.isAdmin || (!!post.authorId && post.authorId === me.userId));

  // First page: on arrival, a new sort, and whenever the viewer changes (votes
  // and held-for-review comments are per viewer).
  useEffect(() => {
    const mySeq = ++loadSeq.current;
    setStatus('loading');
    loaded.current = fetchCommentPage(postRef.current, sort, 0)
      .then((page) => {
        if (mySeq !== loadSeq.current) return;
        setList((s) => replaceList(s, page.comments, page.total, page.hasMore));
        setStatus('ready');
      })
      .catch((e: unknown) => {
        if (mySeq !== loadSeq.current) return;
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
          setStatus('auth');
        } else {
          setError(errText(e));
          setStatus('error');
        }
      });
  }, [post.id, sort, live, meId, tick]);

  /** After a write: re-read the loaded window so held or hidden states and shifted order show. */
  const refreshWindow = useCallback(async () => {
    const mySeq = ++refreshSeq.current;
    const startLoad = loadSeq.current;
    const sortAt = sortRef.current;
    const want = Math.max(COMMENTS_PAGE_SIZE, listRef.current.serverTop);
    try {
      const all: PostComment[] = [];
      let total = 0;
      let hasMore = false;
      for (let off = 0; off < want; off += 50) {
        const page = await fetchCommentPage(postRef.current, sortAt, off, Math.min(50, want - off));
        all.push(...page.comments);
        total = page.total;
        hasMore = page.hasMore;
        if (!page.hasMore) break;
      }
      if (mySeq !== refreshSeq.current || startLoad !== loadSeq.current || sortAt !== sortRef.current) return;
      setList((s) => replaceList(s, all, total, hasMore));
    } catch {
      /* the optimistic copy stays until the next load */
    }
  }, []);

  const loadMore = () => {
    if (loadingMore) return;
    const mySeq = loadSeq.current;
    const before = new Set(listRef.current.top);
    setLoadingMore(true);
    fetchCommentPage(post, sort, listRef.current.serverTop)
      .then((page) => {
        if (mySeq !== loadSeq.current) return;
        focusAfterMore.current = page.comments.find((c) => !c.parentId && !before.has(c.id))?.id ?? null;
        setList((s) => appendList(s, page.comments, page.total, page.hasMore));
      })
      .catch((e: unknown) => toast.error(errText(e)))
      .finally(() => setLoadingMore(false));
  };

  // Move focus to the first comment Load more brought in.
  useEffect(() => {
    const id = focusAfterMore.current;
    if (!id) return;
    focusAfterMore.current = null;
    document.getElementById(`comment-${id}`)?.focus({ preventScroll: true });
  }, [list]);

  // Deep link: /blogs/slug#comment-123 scrolls to that comment and flashes it once it's loaded.
  const handledHash = useRef<string | null>(null);
  useEffect(() => {
    const check = () => {
      const hash = window.location.hash;
      const m = hash.match(/^#comment-(\d+)$/);
      if (!m || handledHash.current === hash || !listRef.current.byId[m[1]!]) return;
      handledHash.current = hash;
      const id = m[1]!;
      requestAnimationFrame(() => {
        const el = document.getElementById(`comment-${id}`);
        if (!el) return;
        el.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
        el.focus({ preventScroll: true });
        setHighlight(id);
        window.setTimeout(() => setHighlight((h) => (h === id ? null : h)), 2600);
      });
    };
    check();
    const onHash = () => {
      handledHash.current = null;
      check();
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [list.byId, reduce]);

  /* ─── Writes ─── */

  const post_ = (content: string, parentId: string | null) => {
    const author: Author | null = live ? useStore.getState().me : ME;
    if (!author) return;
    const tmp = `tmp-${Date.now().toString(36)}-${++seq.current}`;
    const optimistic: PostComment = {
      id: tmp,
      clientKey: tmp,
      parentId,
      userId: author.userId,
      author,
      body: content,
      createdAt: new Date().toISOString(),
      score: 0,
      upvotes: 0,
      downvotes: 0,
      myVote: 0,
      deleted: false,
      deletedLabel: DELETED_BY_USER,
      pending: false,
      hidden: false,
      edited: false,
      replyCount: 0,
      mine: true,
    };
    setList((s) => addLocal(s, optimistic));
    if (!live) {
      toast(parentId ? 'Reply posted' : 'Comment posted', DEMO_NOTE);
      return;
    }
    const mentions = extractMentions(content);
    (parentId ? createReply(parentId, content, mentions) : createComment(post.id, content, mentions))
      .then((saved) => {
        setList((s) => settleLocal(s, tmp, saved));
        if (saved.hidden || saved.pending) toast(parentId ? 'Your reply is waiting for review' : 'Your comment is waiting for review');
        else toast.success(parentId ? 'Reply posted' : 'Comment posted');
        void refreshWindow();
      })
      .catch((e: unknown) => {
        setList((s) => dropLocal(s, tmp));
        // Give the text back so nothing is lost.
        if (parentId) {
          setReplyingTo(parentId);
          setReplyDraft((d) => d || content);
        } else {
          setDraft((d) => d || content);
        }
        const msg = errText(e);
        toast.error(msg);
        if (e instanceof ApiError && e.status === 403 && /locked/i.test(msg)) onLockedChange?.(true);
      });
  };

  const submitComment = () => {
    const content = draft.trim();
    if (!content || locked) return;
    requireAuth(() => {
      setDraft('');
      post_(content, null);
    });
  };

  const startReply = (c: PostComment) => {
    if (replyingTo === c.id) {
      setReplyingTo(null);
      return;
    }
    requireAuth(() => {
      if (replyingTo !== c.id) setReplyDraft('');
      setReplyingTo(c.id);
      setEditingId(null);
    });
  };

  const submitReply = () => {
    const parentId = replyingTo;
    const content = replyDraft.trim();
    if (!parentId || !content || locked) return;
    requireAuth(() => {
      setReplyingTo(null);
      setReplyDraft('');
      post_(content, parentId);
    });
  };

  const onVote = (c: PostComment, dir: 1 | -1) =>
    requireAuth(() => {
      void loaded.current.then(() => {
        const cur = listRef.current.byId[c.id];
        if (!cur || cur.deleted || cur.hidden || isTemp(cur.id)) return;
        const prev = cur.myVote;
        const next: 1 | -1 | 0 = prev === dir ? 0 : dir;
        patch(c.id, withVote(cur, next));
        if (!live) return;
        enqueue(`vote:${c.id}`, () => voteOnComment(c.id, dir)).catch((e: unknown) => {
          const now = listRef.current.byId[c.id];
          if (now && now.myVote === next) patch(c.id, withVote(now, prev));
          toast.error(errText(e));
        });
      });
    });

  const onEdit = async (c: PostComment, text: string): Promise<boolean> => {
    const content = text.trim();
    if (!content) return false;
    if (content === c.body) return true;
    if (!live) {
      patch(c.id, { body: content, edited: true });
      toast('Comment updated', DEMO_NOTE);
      return true;
    }
    try {
      const r = await updateComment(c.id, content);
      patch(c.id, { body: content, edited: true, hidden: r.hidden, pending: r.pending });
      if (r.hidden) toast.warning(r.message || 'Your comment was updated but is hidden for review.');
      else if (r.pending) toast('Comment updated. It is waiting for review.');
      else toast.success('Comment updated');
      return true;
    } catch (e) {
      toast.error(errText(e));
      return false;
    }
  };

  const onDelete = async (c: PostComment) => {
    const own = isOwn(c);
    const { ok } = await confirm({
      title: own ? 'Delete this comment?' : 'Remove this comment?',
      body: own
        ? 'It will show as “Deleted by user”. This can’t be undone.'
        : 'It will show as “Removed by moderator” for everyone. This can’t be undone.',
      confirmLabel: own ? 'Delete' : 'Remove',
      tone: 'danger',
    });
    if (!ok) return;
    const before = listRef.current.byId[c.id];
    if (!before) return;
    if (editingId === c.id) setEditingId(null);
    if (replyingTo === c.id) setReplyingTo(null);
    patch(c.id, { deleted: true, deletedLabel: own ? DELETED_BY_USER : REMOVED_BY_MODERATOR });
    if (!live) {
      toast(own ? 'Comment deleted' : 'Comment removed', DEMO_NOTE);
      return;
    }
    try {
      const by = await removeComment(c.id);
      patch(c.id, { deletedLabel: by === 'moderator' ? REMOVED_BY_MODERATOR : DELETED_BY_USER, body: '' });
      toast.success(own ? 'Comment deleted' : 'Comment removed');
    } catch (e) {
      patch(c.id, { deleted: before.deleted, deletedLabel: before.deletedLabel });
      toast.error(errText(e));
    }
  };

  /* ─── Render ─── */

  const order = useMemo(() => {
    const pins = list.pinned.filter((id) => list.byId[id]);
    const pinned = new Set(pins);
    return [...pins, ...list.top.filter((id) => !pinned.has(id))];
  }, [list]);

  const ctx: Ctx = {
    meId,
    canModerate,
    locked,
    editingId,
    setEditingId: (id) => {
      setEditingId(id);
      if (id) setReplyingTo(null);
    },
    highlight,
    isOwn,
    onVote,
    onDelete: (c) => void onDelete(c),
    onEdit,
    onStartReply: startReply,
    replyingTo,
  };

  const heading = list.total > 0 ? `Comments (${list.total})` : 'Comments';
  const busy = status === 'loading';
  const empty = order.length === 0;

  return (
    <section id="comments" aria-labelledby="comments-title" className="scroll-mt-24">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="comments-title" className="display text-[2rem] text-ink">
          {heading}
        </h2>
        <div className="ml-auto flex items-center gap-2">
          <label htmlFor={sortId} className="text-[13px] text-ink-3">
            Sort
          </label>
          <span className="relative">
            <select
              id={sortId}
              value={sort}
              onChange={(e) => setSort(e.target.value as CommentSort)}
              className="h-9 cursor-pointer appearance-none rounded-full bg-surface-2 pl-3.5 pr-8 text-[13.5px] text-ink outline-none ring-1 ring-line transition-shadow duration-150 hover:ring-line-strong focus-visible:ring-2 focus-visible:ring-brand-bright"
            >
              {COMMENT_SORTS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
            <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
          </span>
        </div>
      </div>

      <div className="mt-6">
        {locked ? (
          <p className="flex items-center gap-2.5 rounded-2xl bg-surface px-4 py-3.5 text-[14.5px] text-ink-2 ring-1 ring-line">
            <Lock className="size-4 shrink-0 text-ink-3" /> Comments are locked on this post.
          </p>
        ) : (
          <div className="flex gap-3">
            <span className="hidden sm:block">{me ? <Avatar user={me} size={36} /> : live ? <GuestAvatar size={36} /> : <Avatar user={ME} size={36} />}</span>
            <div className="min-w-0 flex-1">
              <Composer
                value={draft}
                onChange={setDraft}
                maxLength={MAX_COMMENT}
                label="Write a comment"
                placeholder="Write a comment. **bold**, *italic*, `code` and [links](https://…) work."
                onSubmit={submitComment}
                actions={
                  <Button size="sm" variant="primary" disabled={!draft.trim()} onClick={submitComment}>
                    Post comment
                  </Button>
                }
              />
              {live && !me && <p className="mt-2 text-[13px] text-ink-3">You’ll be asked to sign in when you post.</p>}
            </div>
          </div>
        )}
      </div>

      <div className="mt-8" aria-busy={busy || undefined}>
        {status === 'auth' && empty ? (
          <Notice className="flex flex-wrap items-center justify-between gap-3">
            <span>Comments could not be loaded. You may need to sign in to view them.</span>
            <Button size="sm" variant="primary" onClick={() => requireAuth(() => setTick((t) => t + 1))}>
              Sign in
            </Button>
          </Notice>
        ) : status === 'error' && empty ? (
          <ErrorState message={error || 'Comments could not be loaded.'} onRetry={() => setTick((t) => t + 1)} />
        ) : busy && empty ? (
          <div className="space-y-6" aria-label="Loading comments">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex animate-pulse gap-3">
                <div className="size-9 rounded-full bg-surface-2" />
                <div className="flex-1 space-y-2 pt-1">
                  <div className="h-3 w-32 rounded bg-surface-2" />
                  <div className="h-3 w-full rounded bg-surface-2" />
                  <div className="h-3 w-2/3 rounded bg-surface-2" />
                </div>
              </div>
            ))}
          </div>
        ) : empty ? (
          <div className="flex flex-col items-center gap-2 py-10 text-center text-ink-3">
            <MessageSquareText className="size-6" />
            <p>{locked ? 'No comments.' : 'No comments yet. Start the conversation.'}</p>
          </div>
        ) : (
          <>
            {status === 'error' && <Notice tone="danger" className="mb-5">{error || 'Comments could not be refreshed.'}</Notice>}
            <ul className={clsx('space-y-6 transition-opacity duration-200', busy && 'opacity-60')}>
              <AnimatePresence initial={false}>
                {order.map((id) => {
                  const c = list.byId[id]!;
                  const replies = (list.kids[id] ?? []).map((k) => list.byId[k]).filter((x): x is PostComment => !!x);
                  return (
                    <motion.li
                      key={c.clientKey ?? c.id}
                      layout={reduce ? false : 'position'}
                      initial={{ opacity: 0, y: reduce ? 0 : 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, transition: { duration: 0.15 } }}
                      transition={{ duration: 0.26, ease: EASE_OUT }}
                    >
                      <Thread
                        c={c}
                        replies={replies}
                        ctx={ctx}
                        reply={
                          replyingTo === c.id && !locked
                            ? { draft: replyDraft, setDraft: setReplyDraft, submit: submitReply, cancel: () => setReplyingTo(null) }
                            : null
                        }
                      />
                    </motion.li>
                  );
                })}
              </AnimatePresence>
            </ul>
            {list.hasMore && (
              <div className="mt-8 flex flex-col items-center gap-2">
                <Button variant="secondary" busy={loadingMore} onClick={loadMore}>
                  Load more comments
                </Button>
                <p className="text-[12.5px] text-ink-3">
                  Showing {Math.min(list.serverTop, list.total)} of {list.total} {pluralize(list.total, 'thread')}
                </p>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
