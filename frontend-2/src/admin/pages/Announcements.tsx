/**
 * Announcements: the banner shown across the site.
 *
 * GET /api/admin/announcements returns them all, newest first. Create,
 * edit and delete are POST / PATCH / DELETE on the same collection; a
 * start and end window queues or expires a banner, and "expire after"
 * sets the end from now when saving, like the old panel.
 */
import { useMemo, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Megaphone, Pencil, Plus, Trash2 } from 'lucide-react';
import { adminGet, adminSend } from '../api';
import { useAdmin } from '../AdminApp';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  LoadingBlock,
  Modal,
  Notice,
  PageHeader,
  SearchInput,
  Select,
  Tabs,
  TextArea,
  TextField,
  formatDateTime,
  useAsync,
  useConfirm,
  type Tone,
} from '../../ui/kit';
import { decode, errMsg, FilterField, fromInputLocal, toInputLocal, toLocalSql, truncate, useQueryState } from '../parts-a/util';

interface Announcement {
  id: number;
  title?: string | null;
  message?: string | null;
  starts_at?: string | null;
  ends_at?: string | null;
  created_at?: string;
  created_by_username?: string | null;
}

type Phase = 'active' | 'scheduled' | 'ended';

function phaseOf(a: Announcement, now = Date.now()): Phase {
  const start = a.starts_at ? new Date(a.starts_at).getTime() : NaN;
  const end = a.ends_at ? new Date(a.ends_at).getTime() : NaN;
  if (Number.isFinite(start) && start > now) return 'scheduled';
  if (Number.isFinite(end) && end <= now) return 'ended';
  return 'active';
}

const PHASE_BADGE: Record<Phase, { tone: Tone; label: string }> = {
  active: { tone: 'success', label: 'Active' },
  scheduled: { tone: 'brand', label: 'Scheduled' },
  ended: { tone: 'neutral', label: 'Ended' },
};

const EXPIRE_OPTIONS = [
  { value: '', label: '—' },
  { value: '1', label: '1 hour' },
  { value: '24', label: '24 hours' },
  { value: '72', label: '3 days' },
  { value: '168', label: '1 week' },
  { value: '720', label: '30 days' },
];

type Filter = 'all' | Phase;
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'scheduled', label: 'Scheduled' },
  { value: 'ended', label: 'Ended' },
];

interface Draft {
  id: number | null;
  title: string;
  message: string;
  startsAt: string;
  endsAt: string;
  expireAfter: string;
}

const EMPTY: Draft = { id: null, title: '', message: '', startsAt: '', endsAt: '', expireAfter: '' };

export default function AnnouncementsPage() {
  const { can } = useAdmin();
  const confirm = useConfirm();
  const q = useQueryState();
  const rawFilter = q.get('filter', 'all');
  const filter: Filter = (FILTERS.some((f) => f.value === rawFilter) ? rawFilter : 'all') as Filter;
  const search = q.get('search');
  // The server gates these writes on panel access itself (requireAdminAccess).
  const canManage = can('admin.access');

  const list = useAsync(async () => (await adminGet<{ announcements?: Announcement[] }>('/api/admin/announcements')).announcements ?? [], []);
  const all = useMemo(() => list.data ?? [], [list.data]);
  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: all.length, active: 0, scheduled: 0, ended: 0 };
    for (const a of all) c[phaseOf(a)] += 1;
    return c;
  }, [all]);
  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return all.filter((a) => {
      if (filter !== 'all' && phaseOf(a) !== filter) return false;
      if (!needle) return true;
      return decode(a.title).toLowerCase().includes(needle) || decode(a.message).toLowerCase().includes(needle);
    });
  }, [all, filter, search]);

  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const openNew = () => setDraft({ ...EMPTY });
  const openEdit = (a: Announcement) =>
    setDraft({
      id: a.id,
      title: decode(a.title),
      message: decode(a.message),
      startsAt: toInputLocal(a.starts_at),
      endsAt: toInputLocal(a.ends_at),
      expireAfter: '',
    });

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    const title = draft.title.trim();
    const message = draft.message.trim();
    if (!title || !message) {
      toast.error('Give the announcement a title and a message.');
      return;
    }
    const expireHours = parseInt(draft.expireAfter, 10);
    const starts = draft.startsAt ? fromInputLocal(draft.startsAt) : null;
    let ends_at: string | null = null;
    if (Number.isFinite(expireHours) && expireHours > 0) {
      ends_at = toLocalSql(new Date(Date.now() + expireHours * 60 * 60 * 1000));
    } else if (draft.endsAt) {
      const end = fromInputLocal(draft.endsAt);
      ends_at = end ? toLocalSql(end) : null;
    }
    const body = { title, message, starts_at: starts ? toLocalSql(starts) : null, ends_at };
    setSaving(true);
    try {
      const r = draft.id
        ? await adminSend<{ message?: string }>('PATCH', `/api/admin/announcements/${draft.id}`, body)
        : await adminSend<{ message?: string }>('POST', '/api/admin/announcements', body);
      toast.success(r.message || (draft.id ? 'Announcement updated.' : 'Announcement created.'));
      setDraft(null);
      list.reload();
    } catch (err) {
      toast.error(errMsg(err, 'Could not save the announcement.'));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (a: Announcement) => {
    const r = await confirm({
      title: 'Delete this announcement?',
      body: `“${decode(a.title) || 'Untitled'}” will stop showing and can't be brought back.`,
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!r.ok) return;
    setBusy(`d${a.id}`);
    try {
      const res = await adminSend<{ message?: string }>('DELETE', `/api/admin/announcements/${a.id}`);
      toast.success(res.message || 'Announcement deleted.');
      list.reload();
    } catch (err) {
      toast.error(errMsg(err, 'Could not delete the announcement.'));
    } finally {
      setBusy(null);
    }
  };

  const anyFilter = filter !== 'all' || !!search;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Site"
        title="Announcements"
        description="Announcements appear in a banner on the site. Set start/end to queue or expire them."
        actions={
          canManage && (
            <Button variant="brand" icon={<Plus className="size-4" />} onClick={openNew}>
              New
            </Button>
          )
        }
      />
      {!canManage && <Notice>Creating and editing announcements needs panel access (admin.access).</Notice>}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <Tabs
          value={filter}
          onChange={(v) => q.set({ filter: v === 'all' ? null : v })}
          items={FILTERS.map((f) => ({ ...f, count: counts[f.value] }))}
          label="Announcement status"
        />
        <div className="w-full max-w-xs">
          <FilterField label="Search">
            <SearchInput value={search} onChange={(v) => q.set({ search: v.trim() || null })} debounceMs={300} placeholder="Title or message" />
          </FilterField>
        </div>
      </div>

      {list.error && !list.data ? (
        <div className="rounded-2xl bg-surface ring-1 ring-line">
          <ErrorState message={list.error} onRetry={list.reload} />
        </div>
      ) : !list.data ? (
        <LoadingBlock rows={5} />
      ) : rows.length === 0 ? (
        <div className="rounded-2xl bg-surface ring-1 ring-line">
          <EmptyState icon={<Megaphone className="size-5" />} title="No announcements">
            {anyFilter ? 'Nothing matches these filters.' : 'Nothing is queued or showing right now.'}
          </EmptyState>
        </div>
      ) : (
        <ul className="space-y-3">
          {rows.map((a) => {
            const phase = phaseOf(a);
            const badge = PHASE_BADGE[phase];
            const message = decode(a.message);
            return (
              <li key={a.id} className="rounded-2xl bg-surface p-4 ring-1 ring-line sm:p-5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-medium text-ink">{decode(a.title) || 'Untitled'}</span>
                  <Badge tone={badge.tone}>{badge.label}</Badge>
                  <span className="text-[12.5px] text-ink-3">
                    {a.created_at ? formatDateTime(a.created_at) : ''}
                    {a.created_by_username ? ` by ${decode(a.created_by_username)}` : ''}
                  </span>
                </div>
                {message && (
                  <p className="mt-2 whitespace-pre-wrap break-words text-[14.5px] leading-relaxed text-ink-2" title={message}>
                    {truncate(message, 200)}
                  </p>
                )}
                {(a.starts_at || a.ends_at) && (
                  <p className="mt-2 text-[12.5px] text-ink-3">
                    {a.starts_at && <>Start: {formatDateTime(a.starts_at)} </>}
                    {a.ends_at && <>End: {formatDateTime(a.ends_at)}</>}
                  </p>
                )}
                {canManage && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button size="sm" icon={<Pencil className="size-4" />} onClick={() => openEdit(a)}>
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-[#ff8f93] hover:text-[#ffb1b4]"
                      icon={<Trash2 className="size-4" />}
                      busy={busy === `d${a.id}`}
                      disabled={!!busy && busy !== `d${a.id}`}
                      onClick={() => remove(a)}
                    >
                      Delete
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {list.error && list.data && (
        <p role="alert" className="text-[13px] text-[#ff8f93]">
          Couldn’t refresh: {list.error}
        </p>
      )}

      <Modal
        open={!!draft}
        onOpenChange={(o) => {
          if (!o && !saving) setDraft(null);
        }}
        size="md"
        title={draft?.id ? 'Edit announcement' : 'New announcement'}
        description="Announcements appear in a banner on the site. Set start/end to queue or expire them."
        footer={
          draft ? (
            <>
              <Button variant="ghost" onClick={() => setDraft(null)} disabled={saving}>
                Cancel
              </Button>
              <Button type="submit" form="admin-announcement-form" variant="primary" busy={saving}>
                Save
              </Button>
            </>
          ) : undefined
        }
      >
        {draft && (
          <form id="admin-announcement-form" onSubmit={save} className="space-y-4">
            <TextField label="Title" required value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
            <TextArea label="Message" required rows={4} value={draft.message} onChange={(e) => setDraft({ ...draft, message: e.target.value })} />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="Start at (optional)"
                type="datetime-local"
                value={draft.startsAt}
                onChange={(e) => setDraft({ ...draft, startsAt: e.target.value })}
                hint="Leave empty to show immediately."
              />
              <TextField label="End at (optional)" type="datetime-local" value={draft.endsAt} onChange={(e) => setDraft({ ...draft, endsAt: e.target.value })} />
            </div>
            <Select
              label="Expire after (optional)"
              value={draft.expireAfter}
              onChange={(e) => setDraft({ ...draft, expireAfter: e.target.value })}
              options={EXPIRE_OPTIONS}
              hint="Sets “End at” to now + this duration when saving."
            />
          </form>
        )}
      </Modal>
    </div>
  );
}
