/**
 * A user's record, one tab at a time (each tab loads only when opened, the
 * admin list endpoints are rate limited): staff actions taken on them,
 * actions they took as staff, their activity log, posts and comments.
 */
import { useState, type ReactNode } from 'react';
import { adminGet, pageInfo, qs, type Raw } from '../api';
import { adminHref } from '../AdminApp';
import { Link } from '../../lib/router';
import { Badge, EmptyState, ErrorState, formatDateTime, LoadingBlock, Modal, Pagination, statusTone, Tabs, useAsync } from '../../ui/kit';
import type { AdminComment, StaffAction } from './types';
import { decode, flag, humanize, truncate } from './util';

type Tab = 'on' | 'by' | 'activity' | 'posts' | 'comments';

const TABS: { value: Tab; label: string }[] = [
  { value: 'on', label: 'Staff actions' },
  { value: 'activity', label: 'Activity' },
  { value: 'posts', label: 'Posts' },
  { value: 'comments', label: 'Comments' },
  { value: 'by', label: 'Actions they took' },
];

export function UserHistoryModal({ target, onClose }: { target: { id: number; username: string } | null; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>('on');
  return (
    <Modal
      open={!!target}
      onOpenChange={(o) => {
        if (!o) {
          onClose();
          setTab('on');
        }
      }}
      size="lg"
      title="User history"
      description={target ? `@${target.username}` : undefined}
    >
      {target && (
        <div className="space-y-4">
          <Tabs value={tab} onChange={setTab} items={TABS} label="History" />
          <div role="tabpanel">
            <HistoryTab key={`${target.id}-${tab}`} userId={target.id} tab={tab} />
          </div>
        </div>
      )}
    </Modal>
  );
}

function url(tab: Tab, userId: number, page: number): string {
  switch (tab) {
    case 'on':
      return `/api/admin/staff-actions${qs({ targetUserId: userId, page, limit: 20 })}`;
    case 'by':
      return `/api/admin/staff-actions${qs({ targetUserId: userId, showActionsByUser: 'true', page, limit: 20 })}`;
    case 'activity':
      return `/api/admin/users/${userId}/activity-log${qs({ page, limit: 20 })}`;
    case 'posts':
      return `/api/admin/posts${qs({ authorId: userId, page, limit: 20 })}`;
    case 'comments':
      return `/api/admin/comments${qs({ userId, page, limit: 20 })}`;
  }
}

const EMPTY: Record<Tab, string> = {
  on: 'No staff actions against this user.',
  by: 'This user hasn’t taken any staff actions.',
  activity: 'No recorded activity.',
  posts: 'No posts.',
  comments: 'No comments.',
};

function Row({ title, badge, children, meta }: { title: ReactNode; badge?: ReactNode; children?: ReactNode; meta: ReactNode }) {
  return (
    <li className="px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-[14px] text-ink">{title}</p>
        {badge && <div className="flex shrink-0 flex-wrap justify-end gap-1">{badge}</div>}
      </div>
      {children && <div className="mt-1 break-words text-[13px] leading-relaxed text-ink-2">{children}</div>}
      <p className="mt-1 text-[12px] text-ink-3">{meta}</p>
    </li>
  );
}

function HistoryTab({ userId, tab }: { userId: number; tab: Tab }) {
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useAsync(() => adminGet<Raw>(url(tab, userId, page)), [userId, tab, page]);

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <LoadingBlock rows={5} />;

  const p = pageInfo(data.pagination as Raw | undefined, tab === 'activity' ? 'totalActivities' : undefined);
  const rows = ((tab === 'on' || tab === 'by' ? data.actions : tab === 'activity' ? data.activities : tab === 'posts' ? data.posts : data.comments) ??
    []) as Raw[];

  if (rows.length === 0) return <EmptyState title={EMPTY[tab]} />;

  return (
    <div className={loading ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
      <ul className="divide-y divide-line rounded-2xl ring-1 ring-line">
        {rows.map((r) => {
          if (tab === 'on' || tab === 'by') {
            const a = r as unknown as StaffAction;
            const reason = decode(a.reason);
            return (
              <Row
                key={a.id}
                title={humanize(a.action_type)}
                meta={
                  <>
                    {formatDateTime(a.created_at)}
                    {tab === 'on'
                      ? ` · by ${decode(a.staff_display_name || a.staff_username) || 'staff'}`
                      : a.target_username || a.target_display_name
                        ? ` · on @${decode(a.target_username || a.target_display_name)}`
                        : ''}
                    {a.duration_hours ? ` · ${Number(a.duration_hours)} h` : ''}
                    {a.expires_at ? ` · ends ${formatDateTime(a.expires_at)}` : ''}
                  </>
                }
              >
                {a.description && <p>{decode(a.description)}</p>}
                {reason && <p className="text-ink-3">Reason: {reason}</p>}
              </Row>
            );
          }
          if (tab === 'activity') {
            return (
              <Row
                key={String(r.id ?? `${r.created_at}-${r.activity_type}`)}
                title={humanize(r.activity_type)}
                meta={
                  <>
                    {formatDateTime(r.created_at)}
                    {r.ip_address ? <span className="font-mono"> · {String(r.ip_address)}</span> : null}
                  </>
                }
              >
                {r.description ? decode(r.description) : null}
              </Row>
            );
          }
          if (tab === 'posts') {
            const status = String(r.status ?? '');
            return (
              <Row
                key={String(r.id)}
                title={
                  <Link to={adminHref('posts', { edit: String(r.id) })} className="hover:text-signal hover:underline">
                    {decode(r.title) || 'Untitled'}
                  </Link>
                }
                badge={<Badge tone={statusTone(status)}>{humanize(status) || 'Unknown'}</Badge>}
                meta={
                  <>
                    {formatDateTime(r.published_at || r.created_at)} · {Number(r.view_count) || 0} views
                  </>
                }
              />
            );
          }
          const c = r as unknown as AdminComment;
          return (
            <Row
              key={c.id}
              title={
                <Link to={adminHref('comments', { userId: String(userId), commentId: String(c.id) })} className="hover:text-signal hover:underline">
                  On “{decode(c.post_title) || 'a deleted post'}”
                </Link>
              }
              badge={
                <>
                  <Badge tone={flag(c.is_approved) ? 'success' : 'warning'}>{flag(c.is_approved) ? 'Approved' : 'Pending'}</Badge>
                  {flag(c.is_hidden) && <Badge tone="danger">Hidden</Badge>}
                  {(c.deleted_by_moderator_at || c.deleted_by_user_at) && <Badge>Deleted</Badge>}
                </>
              }
              meta={formatDateTime(c.created_at)}
            >
              {truncate(decode(c.content), 280)}
            </Row>
          );
        })}
      </ul>
      <Pagination className="mt-4" page={p.page} pages={p.totalPages} total={p.total} onChange={setPage} />
    </div>
  );
}
