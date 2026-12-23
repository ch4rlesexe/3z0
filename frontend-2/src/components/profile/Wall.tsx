/**
 * The profile wall: public messages on a user's profile, with one level of
 * replies, votes, edits and deletes. Talks to routes/users.js:
 *
 *   GET    /api/users/:u/wall?page&limit=10&sort
 *   POST   /api/users/:u/wall               {content, mentions}
 *   POST   /api/users/:u/wall/:id/reply     {content, mentions}
 *   PUT    /api/users/:u/wall/:id           {content}        (author)
 *   DELETE /api/users/:u/wall/:id                            (author, wall owner, staff)
 *   POST   /api/users/:u/wall/:id/vote      {type}           (toggles)
 *
 * Writes show up at once (optimistic) and settle when the server answers.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Menu } from '@base-ui/react/menu';
import NumberFlow from '@number-flow/react';
import clsx from 'clsx';
import { toast } from 'sonner';
import {
  ArrowDown,
  ArrowDownWideNarrow,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  CornerDownRight,
  EyeOff,
  Lock,
  MessageSquareText,
  Pencil,
  Trash2,
  UserX,
} from 'lucide-react';
import { ApiError, enqueue } from '../../lib/api';
import {
  WALL_MAX,
  WALL_PAGE_SIZE,
  WALL_SORTS,
  deleteWallMessage,
  editWallMessage,
  fetchWall,
  postWallMessage,
  postWallReply,
  voteWallMessage,
  wasEdited,
  type VoteType,
  type WallMessage,
  type WallPage,
  type WallSort,
} from '../../lib/api-profile';
import { requireAuth } from '../../lib/auth';
import { pluralize, timeAgo } from '../../lib/format';
import { extractMentions, RichText } from '../../lib/richtext';
import { Link, paths } from '../../lib/router';
import { useStore } from '../../lib/store';
import type { Author } from '../../lib/types';
import { Button, EmptyState, ErrorState, Pagination, Spinner, formatDateTime, useConfirm } from '../../ui/kit';
import { Avatar } from '../Art';
import { Composer, type ComposerHandle } from '../Composer';

/** Replies shown before "Show more", and how many each click adds. */
const REPLIES_INITIAL = 5;
const REPLIES_STEP = 5;

export interface WallTarget {
  /** The message (or reply) id from a `#wall-message-<id>` link. */
  id: string;
  /** Changes on every request, so the same link can be followed twice. */
  nonce: number;
}

interface Focus {
  id: string;
  block: ScrollLogicalPosition;
  /** Give up only once data from this load (or a later one) lacks the message. */
  minSeq: number;
}

const errText = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Something went wrong. Try again.');
const isLockedError = (e: unknown) => e instanceof ApiError && e.status === 403 && /locked/i.test(e.message);

function applyVote(m: WallMessage, t: VoteType): WallMessage {
  let up = m.upvotes;
  let down = m.downvotes;
  if (m.myVote === t) {
    if (t === 'up') up -= 1;
    else down -= 1;
    return { ...m, upvotes: Math.max(0, up), downvotes: Math.max(0, down), myVote: null };
  }
  if (m.myVote === 'up') up -= 1;
  if (m.myVote === 'down') down -= 1;
  if (t === 'up') up += 1;
  else down += 1;
  return { ...m, upvotes: Math.max(0, up), downvotes: Math.max(0, down), myVote: t };
}

/** Where a message sits on the loaded page: top level, or the index of a reply under its parent. */
function locate(d: WallPage | null, id: string): { parentId: string | null; index: number } | null {
  if (!d) return null;
  for (const m of d.messages) {
    if (m.id === id) return { parentId: null, index: 0 };
    const i = m.replies.findIndex((r) => r.id === id);
    if (i >= 0) return { parentId: m.id, index: i };
  }
  return null;
}

let tmpSeq = 0;
function tempMessage(me: Author, content: string, parentId: string | null): WallMessage {
  return {
    id: `tmp-${Date.now().toString(36)}-${++tmpSeq}`,
    parentId,
    authorId: me.userId ?? '',
    authorUsername: me.username,
    authorName: me.displayName,
    authorAvatar: me.avatarUrl,
    content,
    isHidden: false,
    createdAt: new Date().toISOString(),
    updatedAt: null,
    upvotes: 0,
    downvotes: 0,
    myVote: null,
    deleted: false,
    deletedByModerator: false,
    deletionLabel: '',
    replies: [],
    pending: true,
  };
}

function heldToast(what: 'Message' | 'Reply' | 'Edit') {
  toast.warning(`${what === 'Edit' ? 'Saved' : `${what} posted`}, but held for moderation`, {
    description: 'Only you can see it until a moderator reviews it.',
  });
}

/* ─── Sort menu ────────────────────────────────────────────────────── */

const MENU_POPUP =
  'popup min-w-[13rem] overflow-hidden rounded-xl bg-surface p-1.5 shadow-[var(--shadow-pop)] outline-none ring-1 ring-line-strong';
const MENU_ITEM =
  'grid w-full cursor-default grid-cols-[1rem_minmax(0,1fr)] items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13.5px] text-ink-2 outline-none select-none data-[highlighted]:bg-surface-2 data-[highlighted]:text-ink data-[checked]:text-ink';

function SortMenu({ value, onChange }: { value: WallSort; onChange: (s: WallSort) => void }) {
  const current = WALL_SORTS.find((s) => s.value === value)?.label ?? 'Newest';
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        aria-label={`Sort messages: ${current}`}
        className="pressable group inline-flex h-9 items-center gap-2 whitespace-nowrap rounded-full bg-surface/70 px-3 text-[13.5px] text-ink-2 outline-none ring-1 ring-line transition-[background-color,box-shadow,color] duration-150 hover:text-ink hover:ring-line-strong focus-visible:ring-2 focus-visible:ring-brand-bright data-[popup-open]:bg-surface-2"
      >
        <ArrowDownWideNarrow className="size-4 text-ink-3" aria-hidden="true" />
        {current}
        <ChevronDown className="size-3.5 text-ink-3 transition-transform duration-200 group-data-[popup-open]:rotate-180" aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner sideOffset={8} align="end" className="z-50">
          <Menu.Popup className={MENU_POPUP}>
            <Menu.Group>
              <Menu.GroupLabel className="px-2.5 pb-1.5 pt-1 font-mono text-[10px] uppercase tracking-[0.16em] text-ink-3">
                Sort messages
              </Menu.GroupLabel>
              <Menu.RadioGroup value={value} onValueChange={(v) => onChange(v as WallSort)}>
                {WALL_SORTS.map((s) => (
                  <Menu.RadioItem key={s.value} value={s.value} closeOnClick className={MENU_ITEM}>
                    <Menu.RadioItemIndicator className="col-start-1 text-signal">
                      <Check className="size-3.5" strokeWidth={2.5} />
                    </Menu.RadioItemIndicator>
                    <span className="col-start-2 truncate">{s.label}</span>
                  </Menu.RadioItem>
                ))}
              </Menu.RadioGroup>
            </Menu.Group>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

/* ─── One message ──────────────────────────────────────────────────── */

const actionBtn =
  'pressable inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[13px] text-ink-3 transition-colors duration-150 hover:bg-surface-2 hover:text-ink disabled:opacity-50';

function Votes({ m, onVote }: { m: WallMessage; onVote: (t: VoteType) => void }) {
  const blocked = m.isHidden;
  const why = blocked ? 'Votes open once a moderator approves this message' : undefined;
  return (
    <span className="inline-flex items-center rounded-full ring-1 ring-line" title={why}>
      <button
        type="button"
        disabled={blocked}
        aria-pressed={m.myVote === 'up'}
        aria-label={`Upvote (${m.upvotes})`}
        onClick={() => onVote('up')}
        className={clsx(
          'pressable inline-flex h-7 items-center gap-1 rounded-l-full pl-2 pr-2.5 text-[13px] transition-colors duration-150 disabled:opacity-50',
          m.myVote === 'up' ? 'text-signal' : 'text-ink-3 hover:text-ink',
        )}
      >
        <ArrowUp className="size-3.5" aria-hidden="true" />
        <NumberFlow value={m.upvotes} className="tabular" />
      </button>
      <span aria-hidden="true" className="h-4 w-px bg-line" />
      <button
        type="button"
        disabled={blocked}
        aria-pressed={m.myVote === 'down'}
        aria-label={`Downvote (${m.downvotes})`}
        onClick={() => onVote('down')}
        className={clsx(
          'pressable inline-flex h-7 items-center gap-1 rounded-r-full pl-2 pr-2.5 text-[13px] transition-colors duration-150 disabled:opacity-50',
          m.myVote === 'down' ? 'text-danger' : 'text-ink-3 hover:text-ink',
        )}
      >
        <ArrowDown className="size-3.5" aria-hidden="true" />
        <NumberFlow value={m.downvotes} className="tabular" />
      </button>
    </span>
  );
}

interface MessageProps {
  m: WallMessage;
  isReply: boolean;
  meId?: string;
  canModerate: boolean;
  locked: boolean;
  highlighted: boolean;
  editing: boolean;
  editDraft: string;
  setEditDraft: (v: string) => void;
  replyOpen: boolean;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSaveEdit: () => void;
  onReply: () => void;
  onDelete: () => void;
  onVote: (t: VoteType) => void;
}

function Message({
  m,
  isReply,
  meId,
  canModerate,
  locked,
  highlighted,
  editing,
  editDraft,
  setEditDraft,
  replyOpen,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onReply,
  onDelete,
  onVote,
}: MessageProps) {
  const isAuthor = !!meId && m.authorId === meId;
  const live = !m.deleted && !m.pending;
  const canEdit = isAuthor && live;
  const canDelete = (isAuthor || canModerate) && live;
  const canReply = !isReply && !locked && live;
  const author: Author = { username: m.authorUsername, displayName: m.authorName, avatarUrl: m.authorAvatar };
  const profile = paths.profile(m.authorUsername);

  return (
    <article
      id={m.pending ? undefined : `wall-message-${m.id}`}
      aria-label={`Message from ${m.authorName}`}
      className={clsx(
        '-mx-3 flex scroll-mt-28 gap-3 rounded-2xl px-3 py-2.5 transition-[background-color,box-shadow] duration-700',
        highlighted ? 'bg-brand/[0.08] ring-2 ring-brand-bright/60' : 'ring-0 ring-transparent',
        m.pending && 'opacity-60',
      )}
    >
      <Link to={profile} tabIndex={-1} aria-hidden="true" className="shrink-0">
        <Avatar user={author} size={isReply ? 28 : 36} />
      </Link>
      <div className="min-w-0 flex-1">
        <header className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[13.5px]">
          <Link to={profile} className="max-w-full truncate font-medium text-ink hover:underline">
            {m.authorName}
          </Link>
          <Link to={profile} className="max-w-full truncate text-ink-3 hover:text-ink-2">
            @{m.authorUsername}
          </Link>
          {isAuthor && <span className="rounded-full bg-brand/15 px-1.5 py-px text-[11px] font-medium text-signal">you</span>}
          <span aria-hidden="true" className="text-ink-3">
            ·
          </span>
          {m.pending ? (
            <span className="text-ink-3">posting…</span>
          ) : (
            <time dateTime={m.createdAt} title={formatDateTime(m.createdAt)} className="text-ink-3">
              {timeAgo(m.createdAt)}
              <span className="sr-only"> ({formatDateTime(m.createdAt)})</span>
            </time>
          )}
          {!m.deleted && wasEdited(m) && (
            <span className="text-ink-3 italic" title={m.updatedAt ? `Edited ${formatDateTime(m.updatedAt)}` : undefined}>
              (edited)
            </span>
          )}
        </header>

        {m.deleted ? (
          <p className="mt-1 text-[14.5px] italic text-ink-3">{m.deletionLabel}</p>
        ) : editing ? (
          <div className="mt-2">
            <Composer
              value={editDraft}
              onChange={setEditDraft}
              maxLength={WALL_MAX}
              rows={isReply ? 2 : 3}
              autoFocus
              label="Edit message"
              onSubmit={onSaveEdit}
              actions={
                <>
                  <Button variant="ghost" size="sm" onClick={onCancelEdit}>
                    Cancel
                  </Button>
                  <Button variant="primary" size="sm" disabled={!editDraft.trim()} onClick={onSaveEdit}>
                    Save
                  </Button>
                </>
              }
            />
          </div>
        ) : (
          <RichText text={m.content} className="mt-1 text-[15px] leading-relaxed text-ink-2" />
        )}

        {m.isHidden && isAuthor && !m.deleted && (
          <p className="mt-1.5 flex items-start gap-1.5 text-[12.5px] leading-relaxed text-[#f8cd7c]">
            <EyeOff className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>(hidden for moderation) Only you can see this until a moderator reviews it.</span>
          </p>
        )}

        {live && !editing && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <Votes m={m} onVote={onVote} />
            {canReply && (
              <button type="button" aria-expanded={replyOpen} onClick={onReply} className={actionBtn}>
                <CornerDownRight className="size-3.5" aria-hidden="true" /> Reply
              </button>
            )}
            {canEdit && (
              <button type="button" onClick={onStartEdit} className={actionBtn}>
                <Pencil className="size-3.5" aria-hidden="true" /> Edit
              </button>
            )}
            {canDelete && (
              <button type="button" onClick={onDelete} className={clsx(actionBtn, 'hover:text-[#ff8f93]')}>
                <Trash2 className="size-3.5" aria-hidden="true" /> {isAuthor ? 'Delete' : 'Remove'}
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}

/* ─── The wall ─────────────────────────────────────────────────────── */

export function Wall({
  username,
  ownerId,
  ownerName,
  isOwner,
  locked,
  ignored,
  onLocked,
  onCountDelta,
  reloadKey,
  target,
}: {
  /** Whose wall (used in API paths). */
  username: string;
  ownerId: string;
  ownerName: string;
  isOwner: boolean;
  locked: boolean;
  /** The viewer ignores this user, so the server refuses their wall posts. */
  ignored: boolean;
  /** The server said the wall is locked (it changed since the profile loaded). */
  onLocked: () => void;
  /** Adjust the profile's wall message count. */
  onCountDelta: (delta: number) => void;
  /** Bump to reload from the first page (after ignoring or un-ignoring someone). */
  reloadKey: number;
  /** A `#wall-message-<id>` deep link to scroll to and highlight. */
  target: WallTarget | null;
}) {
  const me = useStore((s) => s.me);
  const live = useStore((s) => s.source === 'live');
  const sessionChecked = useStore((s) => s.sessionChecked);
  const meId = me?.userId;
  const confirm = useConfirm();

  const [sort, setSort] = useState<WallSort>('newest');
  const [page, setPage] = useState(1);
  const [tick, setTick] = useState(0);
  const [data, setData] = useState<WallPage | null>(null);
  const [dataSeq, setDataSeq] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [draft, setDraft] = useState('');
  const [posting, setPosting] = useState(false);
  const [pendingTop, setPendingTop] = useState<WallMessage[]>([]);
  const [pendingReplies, setPendingReplies] = useState<Record<string, WallMessage[]>>({});
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [expanded, setExpanded] = useState<Record<string, number>>({});
  const [focus, setFocus] = useState<Focus | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);

  const reqId = useRef(0);
  const clearPendingOnLoad = useRef(false);
  const dataRef = useRef(data);
  dataRef.current = data;
  const pageRef = useRef(page);
  pageRef.current = page;
  const sortRef = useRef(sort);
  sortRef.current = sort;
  const sectionRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<ComposerHandle>(null);

  const canModerate = !!me && (!!me.isAdmin || (!!meId && meId === ownerId));
  const signedOut = live && sessionChecked && !me;

  /* Load the current page. Keeps the old page on screen while the next one loads. */
  useEffect(() => {
    const id = ++reqId.current;
    setLoading(true);
    setError(null);
    fetchWall(username, page, sort)
      .then((d) => {
        if (id !== reqId.current) return;
        setData(d);
        setDataSeq(id);
        if (clearPendingOnLoad.current) {
          clearPendingOnLoad.current = false;
          setPendingTop([]);
          setPendingReplies({});
        }
      })
      .catch((e: unknown) => {
        if (id === reqId.current) setError(errText(e));
      })
      .finally(() => {
        if (id === reqId.current) setLoading(false);
      });
  }, [username, page, sort, tick, meId]);

  // A different viewer sees different votes and hidden messages: drop open forms.
  useEffect(() => {
    setEditing(null);
    setReplyTo(null);
  }, [meId]);

  useEffect(() => {
    if (!reloadKey) return;
    setPage(1);
    setTick((n) => n + 1);
  }, [reloadKey]);

  /** Scroll to and highlight a message once it is on screen. */
  const requestFocus = useCallback((id: string, block: ScrollLogicalPosition, willReload: boolean) => {
    setFocus({ id, block, minSeq: reqId.current + (willReload ? 1 : 0) });
  }, []);

  useEffect(() => {
    if (!focus || !data) return;
    const loc = locate(data, focus.id);
    if (!loc) {
      if (!loading && dataSeq >= focus.minSeq) setFocus(null);
      return;
    }
    if (loc.parentId) {
      const pid = loc.parentId;
      setExpanded((e) => ({ ...e, [pid]: Math.max(e[pid] ?? REPLIES_INITIAL, loc.index + 1) }));
    }
    const { id, block } = focus;
    setFocus(null);
    setHighlight(id);
    window.setTimeout(() => {
      const el = document.getElementById(`wall-message-${id}`);
      if (!el) return;
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      el.scrollIntoView({ block, behavior: reduce ? 'auto' : 'smooth' });
    }, 80);
  }, [focus, data, dataSeq, loading]);

  useEffect(() => {
    if (!highlight) return;
    const t = window.setTimeout(() => setHighlight(null), 2800);
    return () => window.clearTimeout(t);
  }, [highlight]);

  /* Deep link: find which page holds the message (newest first), then go there. */
  useEffect(() => {
    if (!target) return;
    let alive = true;
    if (locate(dataRef.current, target.id)) {
      requestFocus(target.id, 'center', false);
      return;
    }
    void (async () => {
      const BIG = 100;
      for (let p = 1; p <= 5; p++) {
        let d: WallPage;
        try {
          d = await fetchWall(username, p, 'newest', BIG);
        } catch {
          break;
        }
        if (!alive) return;
        const idx = d.messages.findIndex((m) => m.id === target.id || m.replies.some((r) => r.id === target.id));
        if (idx >= 0) {
          const pageFor = Math.floor(((p - 1) * BIG + idx) / WALL_PAGE_SIZE) + 1;
          const willReload = pageFor !== pageRef.current || sortRef.current !== 'newest';
          requestFocus(target.id, 'center', willReload);
          setSort('newest');
          setPage(pageFor);
          return;
        }
        if (p >= d.totalPages) break;
      }
      if (alive) toast('That wall message isn’t available anymore.', { description: 'It may have been hidden or removed.' });
    })();
    return () => {
      alive = false;
    };
    // Re-run per link (nonce), not when the page changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, username, requestFocus]);

  /* ─── Local edits ──────────────────────────────────────────────── */

  const patch = useCallback((id: string, fn: (m: WallMessage) => WallMessage) => {
    setData((d) =>
      d
        ? {
            ...d,
            messages: d.messages.map((m) =>
              m.id === id ? fn(m) : m.replies.some((r) => r.id === id) ? { ...m, replies: m.replies.map((r) => (r.id === id ? fn(r) : r)) } : m,
            ),
          }
        : d,
    );
  }, []);

  const find = (id: string): WallMessage | undefined => {
    for (const m of dataRef.current?.messages ?? []) {
      if (m.id === id) return m;
      const r = m.replies.find((x) => x.id === id);
      if (r) return r;
    }
    return undefined;
  };

  const goToPage = (p: number) => {
    setPage(p);
    setExpanded({});
    setReplyTo(null);
    setEditing(null);
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    sectionRef.current?.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
  };

  const changeSort = (s: WallSort) => {
    if (s === sort) return;
    setSort(s);
    setPage(1);
    setExpanded({});
  };

  /* ─── Writes ───────────────────────────────────────────────────── */

  const submit = () => {
    const text = draft.trim();
    if (!text || posting) return;
    if (locked) {
      toast.error('Wall comments are locked.');
      return;
    }
    requireAuth(() => {
      const author = useStore.getState().me;
      if (!author) return;
      const temp = tempMessage(author, text, null);
      setPosting(true);
      setDraft('');
      setPendingTop((p) => [temp, ...p]);
      // Show the newest first so the new message lands at the top.
      setSort('newest');
      setPage(1);
      postWallMessage(username, text, extractMentions(text))
        .then((r) => {
          if (r.isHidden) heldToast('Message');
          else toast.success('Message posted');
          onCountDelta(1);
          clearPendingOnLoad.current = true;
          if (r.id) requestFocus(r.id, 'nearest', true);
          setTick((n) => n + 1);
        })
        .catch((e: unknown) => {
          setPendingTop((p) => p.filter((x) => x.id !== temp.id));
          setDraft((d) => d || text);
          if (isLockedError(e)) onLocked();
          toast.error(errText(e));
        })
        .finally(() => setPosting(false));
    });
  };

  const submitReply = (parent: WallMessage) => {
    const text = replyDraft.trim();
    if (!text) return;
    if (locked) {
      toast.error('Wall comments are locked.');
      return;
    }
    requireAuth(() => {
      const author = useStore.getState().me;
      if (!author) return;
      const temp = tempMessage(author, text, parent.id);
      setPendingReplies((p) => ({ ...p, [parent.id]: [...(p[parent.id] ?? []), temp] }));
      setExpanded((e) => ({ ...e, [parent.id]: Number.MAX_SAFE_INTEGER }));
      setReplyTo(null);
      setReplyDraft('');
      postWallReply(username, parent.id, text, extractMentions(text))
        .then((r) => {
          if (r.isHidden) heldToast('Reply');
          else toast.success('Reply posted');
          onCountDelta(1);
          clearPendingOnLoad.current = true;
          if (r.id) requestFocus(r.id, 'nearest', true);
          setTick((n) => n + 1);
        })
        .catch((e: unknown) => {
          setPendingReplies((p) => ({ ...p, [parent.id]: (p[parent.id] ?? []).filter((x) => x.id !== temp.id) }));
          setReplyTo(parent.id);
          setReplyDraft((d) => d || text);
          if (isLockedError(e)) onLocked();
          toast.error(errText(e));
        });
    });
  };

  const startEdit = (m: WallMessage) => {
    setReplyTo(null);
    setEditing(m.id);
    setEditDraft(m.content);
  };

  const saveEdit = (m: WallMessage) => {
    const text = editDraft.trim();
    if (!text) {
      toast.error('A message can’t be empty.');
      return;
    }
    setEditing(null);
    if (text === m.content.trim()) return;
    const before = { content: m.content, updatedAt: m.updatedAt, isHidden: m.isHidden };
    patch(m.id, (x) => ({ ...x, content: text, updatedAt: new Date().toISOString() }));
    editWallMessage(username, m.id, text)
      .then((r) => {
        patch(m.id, (x) => ({ ...x, isHidden: r.isHidden }));
        if (r.isHidden) heldToast('Edit');
        else toast.success('Message updated');
      })
      .catch((e: unknown) => {
        patch(m.id, (x) => ({ ...x, ...before }));
        setEditing(m.id);
        setEditDraft(text);
        toast.error(errText(e));
      });
  };

  const remove = async (m: WallMessage) => {
    const own = !!meId && m.authorId === meId;
    const { ok } = await confirm({
      title: own ? 'Delete this message?' : 'Remove this message?',
      body: own
        ? 'It will show as “Deleted by user” on the wall. This can’t be undone.'
        : 'It will be removed for everyone and show as “Removed by moderator”. This can’t be undone.',
      confirmLabel: own ? 'Delete' : 'Remove',
      tone: 'danger',
    });
    if (!ok) return;
    const before = find(m.id);
    if (!before || before.deleted) return;
    const snapshot = {
      content: before.content,
      deleted: before.deleted,
      deletedByModerator: before.deletedByModerator,
      deletionLabel: before.deletionLabel,
    };
    if (editing === m.id) setEditing(null);
    if (replyTo === m.id) setReplyTo(null);
    patch(m.id, (x) => ({
      ...x,
      content: '',
      deleted: true,
      deletedByModerator: !own,
      deletionLabel: own ? 'Deleted by user' : 'Removed by moderator',
    }));
    deleteWallMessage(username, m.id)
      .then((r) => {
        toast.success(r.byModerator ? 'Message removed' : 'Message deleted');
        onCountDelta(-1);
      })
      .catch((e: unknown) => {
        patch(m.id, (x) => ({ ...x, ...snapshot }));
        toast.error(errText(e));
      });
  };

  const vote = (m: WallMessage, t: VoteType) =>
    requireAuth(() => {
      const cur = find(m.id);
      if (!cur || cur.deleted || cur.pending || cur.isHidden) return;
      const expected = cur.myVote === t ? 'removed' : cur.myVote ? 'updated' : 'added';
      const snapshot = { upvotes: cur.upvotes, downvotes: cur.downvotes, myVote: cur.myVote };
      patch(m.id, (x) => applyVote(x, t));
      enqueue(`wall-vote:${m.id}`, () => voteWallMessage(username, m.id, t))
        .then((action) => {
          // The server toggles; if it disagrees with our guess (another tab voted), take its word.
          if (action !== expected) setTick((n) => n + 1);
        })
        .catch((e: unknown) => {
          patch(m.id, (x) => ({ ...x, ...snapshot }));
          toast.error(errText(e));
        });
    });

  const openReply = (m: WallMessage) => {
    if (locked) {
      toast.error('Wall comments are locked.');
      return;
    }
    setEditing(null);
    if (replyTo === m.id) {
      setReplyTo(null);
      return;
    }
    setReplyTo(m.id);
    setReplyDraft('');
  };

  /* ─── Render ───────────────────────────────────────────────────── */

  const messageProps = (m: WallMessage, isReply: boolean) => ({
    m,
    isReply,
    meId,
    canModerate,
    locked,
    highlighted: highlight === m.id,
    editing: editing === m.id,
    editDraft,
    setEditDraft,
    replyOpen: replyTo === m.id,
    onStartEdit: () => startEdit(m),
    onCancelEdit: () => setEditing(null),
    onSaveEdit: () => saveEdit(m),
    onReply: () => openReply(m),
    onDelete: () => void remove(m),
    onVote: (t: VoteType) => vote(m, t),
  });

  const firstName = ownerName.split(/\s+/)[0] || ownerName;
  const showPendingTop = page === 1 && sort === 'newest' ? pendingTop : [];
  const messages = data?.messages ?? [];
  const totalPages = Math.max(1, data?.totalPages ?? 1);

  let composer: ReactNode = null;
  if (locked) {
    composer = (
      <div className="flex items-start gap-3 rounded-2xl bg-surface px-4 py-3.5 ring-1 ring-line">
        <Lock className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden="true" />
        <div>
          <p className="text-[14.5px] text-ink">Wall comments are locked.</p>
          <p className="mt-0.5 text-[13px] leading-relaxed text-ink-3">
            {isOwner
              ? 'No one can post or reply on your wall until you unlock it.'
              : 'New messages and replies are turned off. You can still read and vote.'}
          </p>
        </div>
      </div>
    );
  } else if (ignored) {
    composer = (
      <div className="flex items-start gap-3 rounded-2xl bg-surface px-4 py-3.5 ring-1 ring-line">
        <UserX className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden="true" />
        <div>
          <p className="text-[14.5px] text-ink">You’re ignoring @{username}.</p>
          <p className="mt-0.5 text-[13px] leading-relaxed text-ink-3">You can’t post on their wall while you ignore them.</p>
        </div>
      </div>
    );
  } else if (signedOut) {
    composer = (
      <div className="flex flex-col items-start gap-3 rounded-2xl bg-surface px-4 py-4 ring-1 ring-line sm:flex-row sm:items-center">
        <MessageSquareText className="size-5 shrink-0 text-ink-3" aria-hidden="true" />
        <p className="flex-1 text-[14.5px] text-ink-2">Sign in to leave a message on this wall.</p>
        <Button variant="primary" size="sm" onClick={() => requireAuth(() => window.setTimeout(() => composerRef.current?.focus(), 50))}>
          Sign in
        </Button>
      </div>
    );
  } else if (sessionChecked || !live) {
    composer = (
      <div className="flex gap-3">
        {me && <Avatar user={me} size={36} className="mt-1 hidden sm:inline-grid" />}
        <Composer
          ref={composerRef}
          className="min-w-0 flex-1"
          value={draft}
          onChange={setDraft}
          maxLength={WALL_MAX}
          placeholder={isOwner ? 'Write something on your wall…' : `Leave ${firstName} a message…`}
          label={isOwner ? 'Write on your wall' : `Message for ${ownerName}`}
          onSubmit={submit}
          actions={
            <Button variant="primary" size="sm" busy={posting} disabled={!draft.trim() || draft.length > WALL_MAX} onClick={submit}>
              Post
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div ref={sectionRef} className="scroll-mt-24">
      <h2 className="sr-only">Wall</h2>
      {composer}

      <div className="mt-8 flex flex-wrap items-center gap-3">
        <p className="text-[13.5px] text-ink-3" aria-live="polite">
          {data ? (
            <>
              {data.total.toLocaleString()} {pluralize(data.total, 'thread')}
            </>
          ) : (
            'Loading messages…'
          )}
        </p>
        {loading && data && <Spinner className="size-4" label="Refreshing messages" />}
        <div className="ml-auto">
          <SortMenu value={sort} onChange={changeSort} />
        </div>
      </div>

      {error && data && (
        <div role="alert" className="mt-4 flex items-center gap-3 rounded-xl bg-danger/10 px-4 py-2.5 text-[13.5px] text-[#ffb1b4] ring-1 ring-danger/30">
          <span className="flex-1">Couldn’t refresh the wall. {error}</span>
          <Button size="sm" variant="ghost" onClick={() => setTick((n) => n + 1)}>
            Retry
          </Button>
        </div>
      )}

      {!data && error ? (
        <ErrorState message={error} onRetry={() => setTick((n) => n + 1)} className="mt-4" />
      ) : !data ? (
        <div className="mt-6 space-y-6" aria-busy="true" aria-label="Loading messages">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex animate-pulse gap-3" style={{ opacity: 1 - i * 0.2 }}>
              <div className="size-9 shrink-0 rounded-full bg-surface-2" />
              <div className="flex-1 space-y-2 pt-1">
                <div className="h-3 w-40 rounded bg-surface-2" />
                <div className="h-3 w-full rounded bg-surface-2" />
                <div className="h-3 w-2/3 rounded bg-surface-2" />
              </div>
            </div>
          ))}
        </div>
      ) : messages.length === 0 && showPendingTop.length === 0 ? (
        page > 1 ? (
          <EmptyState
            title="No messages on this page."
            icon={<MessageSquareText className="size-5" />}
            className="mt-4"
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button size="sm" onClick={() => goToPage(1)}>
                  First page
                </Button>
                <Button size="sm" variant="ghost" onClick={() => goToPage(Math.max(1, page - 1))}>
                  Previous
                </Button>
              </div>
            }
          />
        ) : (
          <EmptyState title="No messages yet" icon={<MessageSquareText className="size-5" />} className="mt-4">
            {locked || ignored ? undefined : isOwner ? 'Messages people leave for you show up here.' : `Be the first to leave ${firstName} a message.`}
          </EmptyState>
        )
      ) : (
        <ol className={clsx('mt-5 space-y-4 transition-opacity duration-200', loading && !posting && 'opacity-80')}>
          {showPendingTop.map((m) => (
            <li key={m.id} className="enter-fade">
              <Message {...messageProps(m, false)} />
            </li>
          ))}
          {messages.map((m) => {
            const replies = m.replies;
            const pending = pendingReplies[m.id] ?? [];
            const visible = expanded[m.id] ?? REPLIES_INITIAL;
            const shown = replies.slice(0, visible);
            const remaining = replies.length - shown.length;
            return (
              <li key={m.id}>
                <Message {...messageProps(m, false)} />

                {replyTo === m.id && (
                  <div className="enter-fade mt-1 pl-0 sm:pl-12">
                    <Composer
                      value={replyDraft}
                      onChange={setReplyDraft}
                      maxLength={WALL_MAX}
                      rows={2}
                      autoFocus
                      label={`Reply to ${m.authorName}`}
                      placeholder={`Reply to ${m.authorName}…`}
                      onSubmit={() => submitReply(m)}
                      actions={
                        <>
                          <Button variant="ghost" size="sm" onClick={() => setReplyTo(null)}>
                            Cancel
                          </Button>
                          <Button variant="primary" size="sm" disabled={!replyDraft.trim()} onClick={() => submitReply(m)}>
                            Reply
                          </Button>
                        </>
                      }
                    />
                  </div>
                )}

                {(replies.length > 0 || pending.length > 0) && (
                  <div className="ml-[17px] mt-1 border-l border-line pl-4 sm:pl-6">
                    <ol aria-label={`Replies to ${m.authorName}`} className="space-y-1">
                      {shown.map((r) => (
                        <li key={r.id}>
                          <Message {...messageProps(r, true)} />
                        </li>
                      ))}
                      {pending.map((r) => (
                        <li key={r.id} className="enter-fade">
                          <Message {...messageProps(r, true)} />
                        </li>
                      ))}
                    </ol>
                    {remaining > 0 ? (
                      <button
                        type="button"
                        onClick={() => setExpanded((e) => ({ ...e, [m.id]: visible + REPLIES_STEP }))}
                        className="pressable mt-1 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[13px] font-medium text-signal hover:bg-surface-2"
                      >
                        <ChevronDown className="size-3.5" aria-hidden="true" />
                        Show {Math.min(REPLIES_STEP, remaining)} more {pluralize(Math.min(REPLIES_STEP, remaining), 'reply', 'replies')}
                        {remaining > REPLIES_STEP && <span className="text-ink-3">({remaining} hidden)</span>}
                      </button>
                    ) : replies.length > REPLIES_INITIAL ? (
                      <button
                        type="button"
                        onClick={() => setExpanded((e) => ({ ...e, [m.id]: REPLIES_INITIAL }))}
                        className="pressable mt-1 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[13px] text-ink-3 hover:bg-surface-2 hover:text-ink"
                      >
                        <ChevronUp className="size-3.5" aria-hidden="true" /> Show fewer
                      </button>
                    ) : null}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}

      {data && totalPages > 1 && (
        <Pagination page={page} pages={totalPages} total={data.total} onChange={goToPage} className="mt-8 border-t border-line pt-5" />
      )}
    </div>
  );
}
