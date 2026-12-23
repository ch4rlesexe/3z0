/**
 * "Manage this post": shown to the post's author, its accepted co-authors and
 * staff with panel access. Edit opens the writing screen (the staff panel's
 * editor for admins, when this session knows where the panel is); the lock
 * stops new comments and replies (PATCH /api/posts/:id/lock-comments, which
 * the server allows for exactly these three groups).
 */
import { useState } from 'react';
import { Lock, LockOpen, PenLine } from 'lucide-react';
import { toast } from 'sonner';
import type { Author, Post } from '../../lib/types';
import { ApiError } from '../../lib/api';
import { setCommentsLocked } from '../../lib/api-post';
import { useStore } from '../../lib/store';
import { Link, paths, useAdminBase } from '../../lib/router';
import { Badge, Button, statusTone, useConfirm } from '../../ui/kit';

export function canManagePost(post: Post, me: Author | null): boolean {
  if (!me?.userId) return false;
  if (me.isAdmin) return true;
  if (post.authorId && post.authorId === me.userId) return true;
  return !!post.coauthors?.some((c) => c.userId === me.userId);
}

export function ManagePost({ post, onLockedChange }: { post: Post; onLockedChange: (locked: boolean) => void }) {
  const me = useStore((s) => s.me);
  const live = useStore((s) => s.source === 'live');
  const confirm = useConfirm();
  // Re-render once the panel's address is known, so admins get the panel editor.
  useAdminBase();
  const [busy, setBusy] = useState(false);
  const locked = !!post.commentsLocked;

  const editHref = (me?.isAdmin && paths.admin('posts', 'edit', post.id)) || paths.contributorEdit(post.id);
  const role = me?.userId && post.authorId === me.userId ? 'author' : post.coauthors?.some((c) => c.userId === me?.userId) ? 'co-author' : 'admin';

  const toggleLock = async () => {
    const next = !locked;
    const { ok } = await confirm({
      title: next ? 'Lock comments?' : 'Unlock comments?',
      body: next
        ? 'No one will be able to comment or reply until you unlock them. Existing comments stay visible.'
        : 'People will be able to comment and reply again.',
      confirmLabel: next ? 'Lock comments' : 'Unlock comments',
      tone: next ? 'danger' : 'primary',
    });
    if (!ok) return;
    if (!live) {
      onLockedChange(next);
      toast(next ? 'Comments locked' : 'Comments unlocked', { description: 'Demo only. Nothing was sent to the server.' });
      return;
    }
    setBusy(true);
    try {
      const r = await setCommentsLocked(post.id, next);
      onLockedChange(r.locked);
      toast.success(r.locked ? 'Comments locked' : 'Comments unlocked');
    } catch (e) {
      toast.error(e instanceof ApiError || e instanceof Error ? e.message : 'Could not change the comment lock.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="manage-title" className="rounded-2xl bg-surface p-5 ring-1 ring-line sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="manage-title" className="text-[15px] font-medium text-ink">
          Manage this post
        </h2>
        {post.status && post.status !== 'published' && <Badge tone={statusTone(post.status)}>{post.status}</Badge>}
        {locked && (
          <Badge tone="warning">
            <Lock className="size-3" /> comments locked
          </Badge>
        )}
      </div>
      <p className="mt-1 text-[13.5px] leading-relaxed text-ink-3">
        {role === 'admin'
          ? 'You see this because you’re staff. Readers don’t.'
          : `You see this because you’re the post’s ${role}. Only its authors and admins can.`}
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Link
          to={editHref}
          className="pressable inline-flex h-10 items-center gap-2 rounded-full px-4 text-sm font-medium text-ink-2 ring-1 ring-line-strong transition-[background-color,color] duration-150 hover:bg-surface-2 hover:text-ink"
        >
          <PenLine className="size-4" /> Edit post
        </Link>
        <Button
          variant={locked ? 'secondary' : 'danger'}
          busy={busy}
          icon={locked ? <LockOpen className="size-4" /> : <Lock className="size-4" />}
          onClick={() => void toggleLock()}
        >
          {locked ? 'Unlock comments' : 'Lock comments'}
        </Button>
      </div>
    </section>
  );
}
