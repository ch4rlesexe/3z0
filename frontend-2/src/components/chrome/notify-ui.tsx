/**
 * Pieces shared by the notification bell and the notifications page: type
 * labels and icons, the sender avatar, and co-author invitation controls.
 */
import { useState } from 'react';
import { toast } from 'sonner';
import {
  AtSign,
  Ban,
  Heart,
  Info,
  MessageCircle,
  MessagesSquare,
  Reply,
  TriangleAlert,
  UserMinus,
  UserPlus,
  Users,
  VolumeX,
  type LucideIcon,
} from 'lucide-react';
import clsx from 'clsx';
import { ApiError } from '../../lib/api';
import {
  invitationId,
  inviteState,
  refreshUnread,
  resolveInvitation,
  respondToInvitation,
  useUnread,
  type NotifyItem,
} from '../../lib/api-notify';
import { Avatar, Button } from '../../ui/kit';

export const TYPE_META: Record<string, { label: string; icon: LucideIcon }> = {
  comment: { label: 'Comment', icon: MessageCircle },
  wall_comment: { label: 'Wall', icon: MessagesSquare },
  wall_reply: { label: 'Reply', icon: Reply },
  follow: { label: 'Follow', icon: UserPlus },
  post_like: { label: 'Like', icon: Heart },
  comment_like: { label: 'Like', icon: Heart },
  mention: { label: 'Mention', icon: AtSign },
  coauthor_invite: { label: 'Invitation', icon: Users },
  coauthor_removed: { label: 'Co-author', icon: UserMinus },
  warning: { label: 'Warning', icon: TriangleAlert },
  mute: { label: 'Muted', icon: VolumeX },
  ban: { label: 'Account', icon: Ban },
  system: { label: 'Update', icon: Info },
};

export function typeMeta(type: string) {
  return TYPE_META[type] ?? { label: 'Update', icon: Info };
}

/** The filter list on the notifications page: every type the server sends. */
export const TYPE_FILTERS: { value: string; label: string }[] = [
  { value: '', label: 'All types' },
  { value: 'comment', label: 'Comments' },
  { value: 'mention', label: 'Mentions' },
  { value: 'wall_comment', label: 'Wall messages' },
  { value: 'wall_reply', label: 'Wall replies' },
  { value: 'follow', label: 'Follows' },
  { value: 'post_like', label: 'Post likes' },
  { value: 'comment_like', label: 'Comment likes' },
  { value: 'coauthor_invite', label: 'Co-author invitations' },
  { value: 'coauthor_removed', label: 'Co-author changes' },
  { value: 'warning', label: 'Warnings' },
  { value: 'mute', label: 'Mutes' },
  { value: 'system', label: 'Updates and tickets' },
];

const TONE: Record<string, string> = {
  warning: 'bg-[#f5b544]/16 text-[#f8cd7c]',
  mute: 'bg-danger/14 text-[#ff8f93]',
  ban: 'bg-danger/14 text-[#ff8f93]',
};

/** The sender's avatar with a small type glyph, or the type glyph alone for system notices. */
export function NotifyAvatar({ n, size = 36 }: { n: NotifyItem; size?: number }) {
  const { icon: Icon } = typeMeta(n.type);
  if (!n.fromUsername) {
    return (
      <span
        aria-hidden="true"
        className={clsx('grid shrink-0 place-items-center rounded-full', TONE[n.type] ?? 'bg-brand/18 text-signal')}
        style={{ width: size, height: size }}
      >
        <Icon className="size-4" />
      </span>
    );
  }
  return (
    <span className="relative shrink-0" aria-hidden="true">
      <Avatar src={n.fromAvatar} name={n.fromDisplayName ?? n.fromUsername} size={size} />
      <span className="absolute -bottom-1 -right-1 grid size-[18px] place-items-center rounded-full bg-surface-3 text-ink-2 ring-2 ring-surface">
        <Icon className="size-2.5" />
      </span>
    </span>
  );
}

export function TypeBadge({ type }: { type: string }) {
  const { label } = typeMeta(type);
  return (
    <span
      className={clsx(
        'inline-flex items-center rounded-full px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-[0.08em]',
        TONE[type] ?? 'bg-surface-3 text-ink-2',
      )}
    >
      {label}
    </span>
  );
}

const STATE_LABEL = { accepted: 'Accepted', rejected: 'Declined', responded: 'Responded' } as const;

/**
 * Accept / Decline for a pending co-author invitation, or its outcome once
 * answered. `onResolved` receives the updated notification.
 */
export function InviteControls({
  n,
  onResolved,
  size = 'sm',
}: {
  n: NotifyItem;
  onResolved: (next: NotifyItem) => void;
  size?: 'sm' | 'md';
}) {
  const [busy, setBusy] = useState<'accept' | 'reject' | null>(null);
  const id = invitationId(n);
  const state = inviteState(n);
  if (id == null) return null;

  if (state !== 'pending') {
    return (
      <span
        className={clsx(
          'relative z-10 mt-2 inline-flex w-fit items-center rounded-full px-2 py-0.5 font-mono text-[11px]',
          state === 'accepted' ? 'bg-[#3ccf91]/14 text-[#7ee2b5]' : 'bg-surface-3 text-ink-2',
        )}
      >
        {STATE_LABEL[state]}
      </span>
    );
  }

  const answer = async (action: 'accept' | 'reject') => {
    setBusy(action);
    try {
      await respondToInvitation(id, action);
      const resolution = action === 'accept' ? 'accepted' : 'rejected';
      onResolved(resolveInvitation(n, resolution));
      if (!n.read) useUnread.getState().adjust(-1);
      useUnread.getState().bump();
      void refreshUnread().catch(() => undefined);
      if (action === 'accept') toast.success('Invitation accepted. You can now edit this post with its author.');
      else toast('Invitation declined');
    } catch (e) {
      const message = e instanceof ApiError ? e.message : 'Something went wrong. Try again.';
      if (e instanceof ApiError && e.status === 404) {
        // Withdrawn by the author, or already answered elsewhere.
        onResolved({ ...n, read: true, data: { ...n.data } });
        toast.error('This invitation is no longer open.');
      } else {
        toast.error(message);
      }
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="relative z-10 mt-2.5 flex flex-wrap gap-2">
      <Button size={size} variant="primary" busy={busy === 'accept'} disabled={!!busy} onClick={() => void answer('accept')}>
        Accept
      </Button>
      <Button size={size} variant="secondary" busy={busy === 'reject'} disabled={!!busy} onClick={() => void answer('reject')}>
        Decline
      </Button>
    </div>
  );
}
