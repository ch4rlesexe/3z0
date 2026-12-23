/**
 * Categories: the names posts are filed under.
 *
 * The list is GET /api/admin/categories (every category, with its post
 * count). Creating adds a row with no posts yet (POST /api/admin/categories);
 * renaming rewrites the category on every post that uses it
 * (PUT /api/admin/categories/rename). "View posts" lists them through
 * GET /api/admin/categories/posts?category=…
 */
import { useMemo, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Eye, Pencil, Plus, Tags } from 'lucide-react';
import { adminGet, adminSend, qs } from '../api';
import { adminHref, useAdmin } from '../AdminApp';
import { Link } from '../../lib/router';
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  LoadingBlock,
  Modal,
  Notice,
  PageHeader,
  SearchInput,
  TextField,
  formatDate,
  statusTone,
  useAsync,
  type Column,
} from '../../ui/kit';
import { decode, errMsg, FilterField, toNum, useQueryState } from '../parts-a/util';

interface Category {
  name: string;
  post_count?: number | string;
}

interface CategoryPost {
  id: number;
  title?: string | null;
  status?: string | null;
  author?: string | null;
  created_at?: string;
}

export default function CategoriesPage() {
  const { can } = useAdmin();
  const q = useQueryState();
  const search = q.get('search');
  const canManage = can('posts.categories');

  const list = useAsync(async () => (await adminGet<{ categories?: Category[] }>('/api/admin/categories')).categories ?? [], []);
  const rows = useMemo(() => {
    const all = list.data ?? [];
    const needle = search.trim().toLowerCase();
    return needle ? all.filter((c) => decode(c.name).toLowerCase().includes(needle)) : all;
  }, [list.data, search]);

  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [rename, setRename] = useState<{ oldName: string; newName: string } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    const name = newName.trim();
    if (!name) return;
    setCreating(true);
    try {
      const r = await adminSend<{ message?: string }>('POST', '/api/admin/categories', { name });
      toast.success(r.message || 'Category created.');
      setNewName('');
      list.reload();
    } catch (err) {
      toast.error(errMsg(err, 'Could not create the category.'));
    } finally {
      setCreating(false);
    }
  };

  const saveRename = async () => {
    if (!rename) return;
    const newName = rename.newName.trim();
    if (!newName) {
      toast.error('Enter a name.');
      return;
    }
    if (newName === rename.oldName) {
      setRename(null);
      return;
    }
    setRenaming(true);
    try {
      const r = await adminSend<{ affected?: number | string }>('PUT', '/api/admin/categories/rename', { oldName: rename.oldName, newName });
      toast.success(`Renamed. ${toNum(r.affected)} post(s) updated.`);
      setRename(null);
      list.reload();
    } catch (err) {
      toast.error(errMsg(err, 'Could not rename the category.'));
    } finally {
      setRenaming(false);
    }
  };

  const columns = useMemo<Column<Category>[]>(
    () => [
      {
        key: 'name',
        header: 'Category',
        cell: (c) => <span className="font-medium text-ink">{decode(c.name)}</span>,
      },
      { key: 'posts', header: 'Posts', className: 'tabular text-ink-2', cell: (c) => toNum(c.post_count).toLocaleString() },
      {
        key: 'actions',
        header: <span className="sr-only">Actions</span>,
        className: 'w-px',
        cell: (c) => (
          <div className="flex items-center justify-end gap-2">
            <Button size="sm" icon={<Eye className="size-4" />} onClick={() => setViewing(decode(c.name))}>
              View posts
            </Button>
            {canManage && (
              <Button size="sm" variant="ghost" icon={<Pencil className="size-4" />} onClick={() => setRename({ oldName: decode(c.name), newName: decode(c.name) })}>
                Rename
              </Button>
            )}
          </div>
        ),
      },
    ],
    [canManage],
  );

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Posts" title="Categories" description="Categories come from posts and can be created here. Rename to update all posts using that category." />

      {canManage ? (
        <form onSubmit={create} className="flex flex-wrap items-end gap-3">
          <div className="min-w-[220px] flex-1 sm:max-w-sm">
            <TextField label="New category" placeholder="Category name" value={newName} onChange={(e) => setNewName(e.target.value)} />
          </div>
          <Button type="submit" variant="brand" icon={<Plus className="size-4" />} busy={creating} disabled={!newName.trim()}>
            Create
          </Button>
        </form>
      ) : (
        <Notice>Managing categories needs the posts.categories permission. You can still view them and the posts in each one.</Notice>
      )}

      <div className="max-w-md">
        <FilterField label="Search">
          <SearchInput value={search} onChange={(v) => q.set({ search: v.trim() || null })} debounceMs={300} placeholder="Filter categories" />
        </FilterField>
      </div>

      {list.error && !list.data ? (
        <div className="rounded-2xl bg-surface ring-1 ring-line">
          <ErrorState message={list.error} onRetry={list.reload} />
        </div>
      ) : !list.data ? (
        <LoadingBlock rows={5} />
      ) : (
        <DataTable
          rows={rows}
          columns={columns}
          rowKey={(c) => decode(c.name)}
          empty={
            <EmptyState icon={<Tags className="size-5" />} title={search ? 'No categories match' : 'No categories yet'}>
              {search ? 'Nothing matches that search.' : 'Create one above or add a category when creating a post.'}
            </EmptyState>
          }
        />
      )}
      {list.error && list.data && (
        <p role="alert" className="text-[13px] text-[#ff8f93]">
          Couldn’t refresh: {list.error}
        </p>
      )}

      {/* Rename */}
      <Modal
        open={!!rename}
        onOpenChange={(o) => {
          if (!o && !renaming) setRename(null);
        }}
        size="sm"
        title="Rename category"
        description={rename ? `Every post filed under “${rename.oldName}” moves to the new name.` : undefined}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRename(null)} disabled={renaming}>
              Cancel
            </Button>
            <Button variant="primary" busy={renaming} disabled={!rename?.newName.trim()} onClick={saveRename}>
              Save
            </Button>
          </>
        }
      >
        {rename && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void saveRename();
            }}
          >
            <TextField label="New name" value={rename.newName} onChange={(e) => setRename({ ...rename, newName: e.target.value })} autoFocus />
          </form>
        )}
      </Modal>

      {/* Posts in this category */}
      <Modal
        open={!!viewing}
        onOpenChange={(o) => {
          if (!o) setViewing(null);
        }}
        size="lg"
        title={viewing ? `Posts in “${viewing}”` : 'Posts'}
        footer={
          <Button variant="ghost" onClick={() => setViewing(null)}>
            Close
          </Button>
        }
      >
        {viewing && <CategoryPosts name={viewing} canEdit={can('posts.edit')} />}
      </Modal>
    </div>
  );
}

function CategoryPosts({ name, canEdit }: { name: string; canEdit: boolean }) {
  const { data, error, reload } = useAsync(
    async () => (await adminGet<{ posts?: CategoryPost[] }>(`/api/admin/categories/posts${qs({ category: name })}`)).posts ?? [],
    [name],
  );
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <LoadingBlock rows={4} />;
  if (!data.length) return <EmptyState icon={<Tags className="size-5" />} title="No posts in this category." />;
  const columns: Column<CategoryPost>[] = [
    { key: 'title', header: 'Title', cell: (p) => <span className="text-ink">{decode(p.title) || 'Untitled'}</span> },
    {
      key: 'status',
      header: 'Status',
      cell: (p) => (p.status ? <Badge tone={statusTone(p.status)}>{decode(p.status)}</Badge> : <span className="text-ink-3">—</span>),
    },
    { key: 'author', header: 'Author', hideBelow: 'sm', cell: (p) => <span className="text-ink-2">{decode(p.author) ? `@${decode(p.author)}` : '—'}</span> },
    { key: 'date', header: 'Date', hideBelow: 'sm', className: 'whitespace-nowrap text-ink-2', cell: (p) => formatDate(p.created_at) },
    {
      key: 'edit',
      header: <span className="sr-only">Edit</span>,
      className: 'w-px text-right',
      cell: (p) =>
        canEdit ? (
          <Link
            to={adminHref('posts', { edit: p.id })}
            className="pressable inline-flex h-8 items-center rounded-full px-3 text-[13px] font-medium text-ink-2 ring-1 ring-line-strong transition-colors duration-150 hover:bg-surface-2 hover:text-ink"
          >
            Edit
          </Link>
        ) : null,
    },
  ];
  return <DataTable rows={data} columns={columns} rowKey={(p) => String(p.id)} dense />;
}
