import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import NumberFlow from '@number-flow/react';
import { ChevronDown, ChevronUp, CornerDownRight, Lock, MessageSquareText } from 'lucide-react';
import { toast } from 'sonner';
import clsx from 'clsx';
import type { Comment, Post } from '../lib/types';
import { deleteComment, enqueue, getComments, postComment, postReply, voteComment } from '../lib/api';
import { requireAuth } from '../lib/auth';
import { useStore } from '../lib/store';
import { ME } from '../lib/mock';
import { pluralize, timeAgo } from '../lib/format';
import { Link, paths } from '../lib/router';
import { Avatar } from './Art';
import { ClipTabs, EASE_OUT, HoldToDelete, Kbd, SwapLabel } from './controls';

const EMPTY: Comment[] = [];
const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.userAgent);
/** The server's limits: top-level comments 1000 characters, replies 500. */
const MAX_COMMENT = 1000;
const MAX_REPLY = 500;
const isTemp = (id: string) => id.startsWith('tmp-');
const keyOf = (c: Comment) => c.clientKey ?? c.id;
const errText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.');

/* ─── Composer ─────────────────────────────────────────────────────── */
function Composer({
  onSubmit,
  maxLength,
  placeholder = 'Add to the conversation…',
  autoFocus,
  onCancel,
  compact,
}: {
  onSubmit: (body: string) => void;
  maxLength: number;
  placeholder?: string;
  autoFocus?: boolean;
  onCancel?: () => void;
  compact?: boolean;
}) {
  const [body, setBody] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  const me = useStore((s) => s.me);
  const live = useStore((s) => s.source === 'live');
  const ok = body.trim().length >= 2;
  const left = maxLength - body.length;
  useEffect(() => {
    if (autoFocus) ref.current?.focus({ preventScroll: true });
  }, [autoFocus]);
  const submit = () => {
    if (!ok) return;
    onSubmit(body.trim());
    setBody('');
  };
  return (
    <div className={clsx('flex gap-3', compact ? 'mt-3' : '')}>
      {!compact && <Avatar user={(live ? me : null) ?? ME} size={36} />}
      <div className="min-w-0 flex-1 rounded-2xl bg-surface ring-1 ring-line transition-shadow duration-150 focus-within:ring-line-strong">
        <textarea
          ref={ref}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') submit();
            if (e.key === 'Escape' && onCancel) onCancel();
          }}
          rows={compact ? 2 : 3}
          maxLength={maxLength}
          placeholder={placeholder}
          aria-label={placeholder}
          className="block max-h-64 min-h-[3.25rem] w-full resize-none bg-transparent px-4 pt-3 text-[15px] leading-relaxed text-ink outline-none [field-sizing:content] placeholder:text-ink-3"
        />
        <div className="flex items-center gap-2 px-3 pb-2.5 pt-1">
          <span className="hidden items-center gap-1 text-xs text-ink-3 sm:inline-flex">
            <Kbd>{isMac ? '⌘' : 'Ctrl'}</Kbd>
            <Kbd>Enter</Kbd>
          </span>
          {left <= maxLength * 0.15 && (
            <span className={clsx('tabular text-xs', left <= 20 ? 'text-danger' : 'text-ink-3')} aria-live="polite">
              {left} left
            </span>
          )}
          {onCancel && (
            <button type="button" onClick={onCancel} className="pressable ml-auto rounded-full px-3 py-1.5 text-[13px] text-ink-3 hover:text-ink-2">
              Cancel
            </button>
          )}
          <button
            type="button"
            disabled={!ok}
            onClick={submit}
            className={clsx(
              'pressable rounded-full bg-ink px-4 py-1.5 text-[13px] font-medium text-bg transition-opacity duration-150 disabled:opacity-35',
              !onCancel && 'ml-auto',
            )}
          >
            {compact ? 'Reply' : 'Comment'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ─── Vote ─────────────────────────────────────────────────────────── */
function Vote({ c, eff, onVote }: { c: Comment; eff: 1 | -1 | 0; onVote: (dir: 1 | -1) => void }) {
  // `score` from the server already includes the viewer's own vote.
  const shown = c.score - (c.myVote ?? 0) + eff;
  return (
    <span className="inline-flex items-center rounded-full ring-1 ring-line">
      <button
        type="button"
        aria-label="Upvote"
        aria-pressed={eff === 1}
        onClick={() => onVote(1)}
        className={clsx('pressable grid size-7 place-items-center rounded-full transition-colors duration-150', eff === 1 ? 'text-signal' : 'text-ink-3 hover:text-ink')}
      >
        <ChevronUp className="size-4" />
      </button>
      <NumberFlow value={shown} className={clsx('tabular min-w-[2ch] text-center text-[13px] font-medium', eff === 1 ? 'text-signal' : eff === -1 ? 'text-danger' : 'text-ink-2')} />
      <button
        type="button"
        aria-label="Downvote"
        aria-pressed={eff === -1}
        onClick={() => onVote(-1)}
        className={clsx('pressable grid size-7 place-items-center rounded-full transition-colors duration-150', eff === -1 ? 'text-danger' : 'text-ink-3 hover:text-ink')}
      >
        <ChevronDown className="size-4" />
      </button>
    </span>
  );
}

/* ─── One comment + its replies ────────────────────────────────────── */
interface ItemProps {
  c: Comment;
  replies: Comment[];
  locked: boolean;
  meId?: string;
  votes: Record<string, 1 | -1 | 0 | undefined>;
  replyingTo: string | null;
  setReplyingTo: (id: string | null) => void;
  onReply: (parentId: string, body: string) => void;
  onDelete: (c: Comment) => void;
  onVote: (c: Comment, dir: 1 | -1) => void;
}

function CommentItem({ c, replies, locked, meId, votes, replyingTo, setReplyingTo, onReply, onDelete, onVote }: ItemProps) {
  const [collapsed, setCollapsed] = useState(false);
  const reduce = useReducedMotion();
  const isMine = (x: Comment) => !!x.mine || (!!meId && x.userId === meId);

  const body = (x: Comment, isReply: boolean) => {
    const temp = isTemp(x.id);
    if (x.deleted) {
      return (
        <div className="flex gap-3">
          <span className={clsx('shrink-0 rounded-full bg-surface-2 ring-1 ring-line', isReply ? 'size-7' : 'size-9')} aria-hidden="true" />
          <p className="self-center text-[14px] italic text-ink-3">This comment was deleted.</p>
        </div>
      );
    }
    const eff = (votes[x.id] ?? x.myVote ?? 0) as 1 | -1 | 0;
    return (
      <div className={clsx('flex gap-3 transition-opacity duration-200', temp && 'opacity-60')}>
        <Avatar user={x.author} size={isReply ? 28 : 36} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2 text-[13.5px]">
            {!isMine(x) ? (
              <Link to={paths.profile(x.author.username)} className="font-medium text-ink hover:underline">
                {x.author.displayName}
              </Link>
            ) : (
              <span className="font-medium text-ink">{x.author.displayName}</span>
            )}
            {isMine(x) && <span className="rounded-full bg-brand/15 px-1.5 py-px text-[11px] font-medium text-signal">you</span>}
            {x.pending && (
              <span className="rounded-full bg-surface-3 px-1.5 py-px text-[11px] text-ink-2" title="A moderator will review it before others can see it.">
                Awaiting review
              </span>
            )}
            <time dateTime={x.createdAt} className="text-ink-3">
              {temp ? 'posting…' : timeAgo(x.createdAt)}
            </time>
          </div>
          <p className="mt-1 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-ink-2">{x.body}</p>
          <div className="mt-2 flex items-center gap-2">
            <Vote c={x} eff={eff} onVote={(d) => onVote(x, d)} />
            {!isReply && !locked && !temp && (
              <button
                type="button"
                onClick={() => setReplyingTo(replyingTo === x.id ? null : x.id)}
                className="pressable inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[13px] text-ink-3 transition-colors duration-150 hover:text-ink"
              >
                <CornerDownRight className="size-3.5" /> Reply
              </button>
            )}
            {isMine(x) && !temp && <HoldToDelete onConfirm={() => onDelete(x)} />}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div>
      {body(c, false)}

      <AnimatePresence initial={false}>
        {replyingTo === c.id && (
          <motion.div
            key="composer"
            initial={reduce ? { opacity: 0 } : { opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, height: 0, transition: { duration: 0.16, ease: EASE_OUT } }}
            transition={{ duration: 0.22, ease: EASE_OUT }}
            className="overflow-hidden pl-12"
          >
            <Composer
              compact
              autoFocus
              maxLength={MAX_REPLY}
              placeholder={`Reply to ${c.author.displayName}…`}
              onCancel={() => setReplyingTo(null)}
              onSubmit={(b) => {
                onReply(c.id, b);
                setReplyingTo(null);
              }}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {replies.length > 0 && (
        <div className="relative mt-3 pl-12">
          {/* The thread line doubles as the collapse control (it's a big target). */}
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Expand replies' : 'Collapse replies'}
            className="group absolute bottom-1 left-[17px] top-0 w-4 -translate-x-1/2"
          >
            <span className="mx-auto block h-full w-px bg-line-strong transition-colors duration-150 group-hover:bg-brand-bright" />
          </button>
          <AnimatePresence initial={false} mode="popLayout">
            {collapsed ? (
              <motion.button
                key="collapsed"
                type="button"
                onClick={() => setCollapsed(false)}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0, transition: { duration: 0.1 } }}
                className="pressable rounded-full bg-surface-2 px-3 py-1 text-[13px] text-ink-2 ring-1 ring-line"
              >
                {replies.length} {pluralize(replies.length, 'reply', 'replies')} hidden
              </motion.button>
            ) : (
              <motion.ul
                key="open"
                initial={reduce ? { opacity: 0 } : { opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={reduce ? { opacity: 0 } : { opacity: 0, height: 0, transition: { duration: 0.16, ease: EASE_OUT } }}
                transition={{ duration: 0.24, ease: EASE_OUT }}
                className="space-y-4 overflow-hidden"
              >
                <AnimatePresence initial={false} mode="popLayout">
                  {replies.map((r) => (
                    <motion.li
                      key={keyOf(r)}
                      layout={!reduce}
                      initial={{ opacity: 0, y: reduce ? 0 : 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, scale: reduce ? 1 : 0.98, transition: { duration: 0.15 } }}
                      transition={{ duration: 0.24, ease: EASE_OUT }}
                    >
                      {body(r, true)}
                    </motion.li>
                  ))}
                </AnimatePresence>
              </motion.ul>
            )}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}

/* ─── Section ──────────────────────────────────────────────────────── */
export function Comments({ post }: { post: Post }) {
  const live = useStore((s) => s.source === 'live');
  const me = useStore((s) => s.me);
  const meId = me?.userId;
  const mine = useStore((s) => s.myComments[post.slug] ?? EMPTY);
  const addMine = useStore((s) => s.addMyComment);
  const patchMine = useStore((s) => s.patchMyComment);
  const removeMine = useStore((s) => s.removeMyComment);
  const votes = useStore((s) => s.votes);
  const setVote = useStore((s) => s.setVote);
  const reduce = useReducedMotion();

  const [loaded, setLoaded] = useState<Comment[] | null>(null);
  const [sort, setSort] = useState<'top' | 'new'>('top');
  const [replyingTo, setReplyingTo] = useState<string | null>(null);
  /** Optimistic local edits, e.g. a comment you just deleted. */
  const [overrides, setOverrides] = useState<Record<string, Partial<Comment>>>({});
  const seq = useRef(0);

  // Reload when the post changes or the viewer changes (votes and held-for-review
  // comments are per-viewer). Keyed on post.id, not the object, so a detail refetch
  // doesn't cause a second load.
  useEffect(() => {
    let alive = true;
    setLoaded(null);
    setOverrides({});
    getComments(post).then((r) => alive && setLoaded(r.data));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [post.id, live, meId]);

  const { tops, byRoot, count } = useMemo(() => {
    // Comments written this visit show instantly; once the server list also has
    // them, it wins.
    const ids = new Set((loaded ?? []).map((c) => c.id));
    const all = [...mine.filter((c) => !ids.has(c.id)), ...(loaded ?? [])].map((c) => ({ ...c, ...overrides[c.id] }));
    const byId = new Map(all.map((c) => [c.id, c]));
    // Replies to replies (possible via other clients) are shown under their top-level ancestor.
    const rootOf = (c: Comment): string => {
      let cur = c;
      for (let i = 0; i < 20 && cur.parentId && byId.has(cur.parentId); i++) cur = byId.get(cur.parentId)!;
      return cur.id;
    };
    const byRoot = new Map<string, Comment[]>();
    const tops: Comment[] = [];
    for (const c of all) {
      const root = rootOf(c);
      if (root === c.id) tops.push(c);
      else if (!c.deleted) byRoot.set(root, [...(byRoot.get(root) ?? []), c]);
    }
    for (const list of byRoot.values()) list.sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt));
    // A deleted top-level comment stays as a placeholder only while it still has replies.
    const visible = tops.filter((c) => !c.deleted || (byRoot.get(c.id)?.length ?? 0) > 0);
    const isMine = (c: Comment) => !!c.mine || (!!meId && c.userId === meId);
    visible.sort((a, b) =>
      // Your fresh comments stay on top so you can see what you just wrote.
      isMine(a) !== isMine(b) ? (isMine(a) ? -1 : 1) : sort === 'top' ? b.score - a.score : +new Date(b.createdAt) - +new Date(a.createdAt),
    );
    const count = all.filter((c) => !c.deleted).length;
    return { tops: visible, byRoot, count };
  }, [loaded, mine, overrides, sort, meId]);

  const add = (body: string, parentId: string | null) =>
    requireAuth(() => {
      const author = (live ? useStore.getState().me : null) ?? ME;
      const tmpId = `tmp-${Date.now().toString(36)}-${++seq.current}`;
      addMine(post.slug, {
        id: tmpId,
        clientKey: tmpId,
        parentId,
        userId: author.userId,
        author,
        body,
        createdAt: new Date().toISOString(),
        score: 0,
        myVote: 0,
        mine: true,
      });
      if (!live) {
        toast(parentId ? 'Reply posted' : 'Comment posted', { description: 'Demo only. Nothing was sent to the server.' });
        return;
      }
      (parentId ? postReply(parentId, body) : postComment(post.id, body))
        .then((realId) => patchMine(post.slug, tmpId, { id: realId }))
        .catch((e) => {
          removeMine(post.slug, tmpId);
          toast.error(errText(e));
        });
    });

  const onDelete = (c: Comment) => {
    setOverrides((o) => ({ ...o, [c.id]: { deleted: true } }));
    if (!live) {
      removeMine(post.slug, c.id);
      toast('Comment deleted');
      return;
    }
    deleteComment(c.id)
      .then(() => {
        removeMine(post.slug, c.id);
        toast('Comment deleted');
      })
      .catch((e) => {
        setOverrides((o) => {
          const { [c.id]: _gone, ...rest } = o;
          return rest;
        });
        toast.error(errText(e));
      });
  };

  const onVote = (c: Comment, dir: 1 | -1) =>
    requireAuth(() => {
      const cur = (useStore.getState().votes[c.id] ?? c.myVote ?? 0) as 1 | -1 | 0;
      // Same rule as the server: clicking your current vote clears it, otherwise it switches.
      setVote(c.id, cur === dir ? 0 : dir);
      if (!live || isTemp(c.id)) return;
      enqueue(`vote:${c.id}`, () => voteComment(c.id, dir)).catch((e) => {
        setVote(c.id, cur);
        toast.error(errText(e));
      });
    });

  return (
    <section id="comments" aria-labelledby="comments-title" className="scroll-mt-24">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="comments-title" className="display text-[2rem] text-ink">
          <SwapLabel id={String(count)}>
            {count} {pluralize(count, 'comment')}
          </SwapLabel>
        </h2>
        <ClipTabs
          className="ml-auto"
          label="Sort comments"
          value={sort}
          onChange={setSort}
          items={[
            { value: 'top', label: 'Top' },
            { value: 'new', label: 'Newest' },
          ]}
        />
      </div>

      <div className="mt-6">
        {post.commentsLocked ? (
          <p className="flex items-center gap-2 rounded-2xl bg-surface px-4 py-3.5 text-[14.5px] text-ink-2 ring-1 ring-line">
            <Lock className="size-4 shrink-0 text-ink-3" /> Comments are locked on this post.
          </p>
        ) : (
          <Composer maxLength={MAX_COMMENT} onSubmit={(b) => add(b, null)} />
        )}
      </div>

      {loaded === null ? (
        <div className="mt-8 space-y-6" aria-busy="true" aria-label="Loading comments">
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
      ) : tops.length === 0 ? (
        <div className="mt-10 flex flex-col items-center gap-2 py-8 text-center text-ink-3">
          <MessageSquareText className="size-6" />
          <p>No comments yet. Start the thread.</p>
        </div>
      ) : (
        <ul className="mt-8 space-y-7">
          <AnimatePresence initial={false} mode="popLayout">
            {tops.map((c) => (
              <motion.li
                key={keyOf(c)}
                layout={!reduce}
                initial={{ opacity: 0, y: reduce ? 0 : 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, scale: reduce ? 1 : 0.98, transition: { duration: 0.15 } }}
                transition={{ duration: 0.26, ease: EASE_OUT }}
              >
                <CommentItem
                  c={c}
                  replies={byRoot.get(c.id) ?? EMPTY}
                  locked={!!post.commentsLocked}
                  meId={meId}
                  votes={votes}
                  replyingTo={replyingTo}
                  setReplyingTo={setReplyingTo}
                  onReply={(pid, b) => add(b, pid)}
                  onDelete={onDelete}
                  onVote={onVote}
                />
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      )}
    </section>
  );
}
