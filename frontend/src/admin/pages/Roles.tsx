/**
 * Roles: create and edit roles, their inheritance and their permissions.
 * Mirrors the old roles page:
 *   GET    /api/admin/roles                     list (+ a permissions
 *   GET    /api/admin/roles/:id/permissions     fetch per role)
 *   GET    /api/admin/permissions               every permission
 *   GET    /api/admin/roles/:id                 one role for editing
 *   POST   /api/admin/roles                     create, then
 *   PUT    /api/admin/roles/:id/permissions     set its permissions
 *   PUT    /api/admin/roles/:id                 metadata (custom roles only —
 *                                               system roles only get the
 *                                               permissions call, as before)
 *   DELETE /api/admin/roles/:id                 custom roles only
 * The API never reports a role's current parents, so the inheritance
 * picker starts empty when editing (the old page had the same limit);
 * saving replaces the inheritance with whatever is ticked.
 */
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import clsx from 'clsx';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { adminGet, adminSend } from '../api';
import { useAdmin } from '../AdminApp';
import {
  Badge,
  Button,
  Checkbox,
  DataTable,
  EmptyState,
  IconButton,
  Modal,
  Notice,
  PageHeader,
  TextArea,
  TextField,
  useAsync,
  useConfirm,
  type Column,
} from '../../ui/kit';
import {
  LockedNotice,
  PRIVILEGED_PERMISSIONS,
  PROTECTED_ROLE_NAMES,
  decodeEntities,
  errorText,
  num,
  rows,
  txt,
  type Raw,
} from '../parts-b/shared';
import { RoleBadge, safeColor } from '../parts-a/util';

interface Perm {
  id: number;
  name: string;
  description: string;
}

const toPerm = (r: Raw): Perm => ({ id: num(r.id), name: txt(r.name), description: txt(r.description) });

/** The old page's permission buckets, in its order. */
function categoryOf(name: string): string {
  if (name.startsWith('users.')) return 'User Management';
  if (name.startsWith('posts.')) return 'Post Management';
  if (
    name.startsWith('comments.') ||
    name.startsWith('wall.comment') ||
    name.startsWith('post.comment') ||
    name.startsWith('post.reply') ||
    name.startsWith('post.react')
  )
    return 'Comment Management';
  if (name.startsWith('analytics.')) return 'Analytics';
  return 'System';
}
const CATEGORY_ORDER = ['User Management', 'Post Management', 'Comment Management', 'Analytics', 'System'];

const isSystemRole = (r: Raw) => r.is_system_role === true || r.is_system_role === 1 || r.is_system_role === '1';

export default function RolesPage() {
  const { can, permissions } = useAdmin();
  const confirm = useConfirm();
  const canManage = can('roles.manage');
  const isSuper = permissions.has('admin.superuser');

  const rolesRes = useAsync(async () => rows((await adminGet<Raw>('/api/admin/roles')).roles), []);
  const permsRes = useAsync(async () => rows((await adminGet<Raw>('/api/admin/permissions')).permissions).map(toPerm), []);
  const roleList = rolesRes.data ?? [];
  const allPerms = useMemo(() => permsRes.data ?? [], [permsRes.data]);

  const [permsByRole, setPermsByRole] = useState<Map<number, Perm[]> | null>(null);
  const [editor, setEditor] = useState<{ id: number | null } | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);

  // Permissions for every row, like the old page loaded them per role.
  const roleIdsKey = roleList.map((r) => num(r.id)).join(',');
  useEffect(() => {
    if (!rolesRes.data) return;
    let alive = true;
    (async () => {
      const map = new Map<number, Perm[]>();
      await Promise.all(
        roleList.map(async (r) => {
          const id = num(r.id);
          try {
            const d = await adminGet<Raw>(`/api/admin/roles/${id}/permissions`);
            map.set(id, rows(d.permissions).map(toPerm));
          } catch {
            map.set(id, []);
          }
        }),
      );
      if (alive) setPermsByRole(map);
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roleIdsKey, rolesRes.data]);

  const refresh = () => {
    setPermsByRole(null);
    rolesRes.reload();
  };

  const remove = async (r: Raw) => {
    const name = decodeEntities(txt(r.name));
    const out = await confirm({
      title: `Delete the “${name}” role?`,
      body: 'Roles assigned to users can’t be deleted — the server will say so.',
      confirmLabel: 'Delete role',
      tone: 'danger',
    });
    if (!out.ok) return;
    setDeleting(num(r.id));
    try {
      const res = await adminSend<Raw>('DELETE', `/api/admin/roles/${num(r.id)}`);
      toast.success(txt(res.message) || 'Role deleted.');
      refresh();
    } catch (e) {
      toast.error(errorText(e, 'Failed to delete role.'));
    } finally {
      setDeleting(null);
    }
  };

  const columns: Column<Raw>[] = [
    {
      key: 'role',
      header: 'Role name',
      cell: (r) => <RoleBadge name={decodeEntities(txt(r.name))} color={r.color} system={isSystemRole(r)} />,
    },
    {
      key: 'desc',
      header: 'Description',
      hideBelow: 'md',
      cell: (r) => <span className="text-ink-2">{decodeEntities(txt(r.description)) || 'No description'}</span>,
    },
    { key: 'users', header: 'Users', className: 'tabular text-ink-2', cell: (r) => num(r.user_count) },
    {
      key: 'perms',
      header: 'Permissions',
      cell: (r) => {
        const perms = permsByRole?.get(num(r.id));
        if (!perms) return <span className="text-[12.5px] text-ink-3">Loading…</span>;
        if (!perms.length) return <span className="text-[12.5px] text-ink-3">No permissions</span>;
        return (
          <>
            <span className="whitespace-nowrap text-[12.5px] text-ink-2 sm:hidden">
              {perms.length} permission{perms.length === 1 ? '' : 's'}
            </span>
            <span className="hidden max-w-[420px] flex-wrap gap-1 sm:flex">
              {perms.map((p) => (
                <span key={p.id} title={p.description || p.name} className="rounded-full bg-surface-3 px-2 py-0.5 font-mono text-[11px] text-ink-2">
                  {p.name}
                </span>
              ))}
            </span>
          </>
        );
      },
    },
    {
      key: 'type',
      header: 'Type',
      hideBelow: 'sm',
      cell: (r) => <Badge tone={isSystemRole(r) ? 'brand' : 'neutral'}>{isSystemRole(r) ? 'System' : 'Custom'}</Badge>,
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      className: 'w-px',
      cell: (r) => (
        <div className="flex items-center justify-end gap-0.5">
          {canManage && (
            <IconButton label={`Edit ${decodeEntities(txt(r.name))}`} onClick={() => setEditor({ id: num(r.id) })}>
              <Pencil className="size-4" />
            </IconButton>
          )}
          {canManage && !isSystemRole(r) && (
            <IconButton label={`Delete ${decodeEntities(txt(r.name))}`} disabled={deleting === num(r.id)} onClick={() => remove(r)}>
              <Trash2 className="size-4" />
            </IconButton>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="People"
        title="Roles"
        description="Manage roles and what each one is allowed to do."
        actions={
          canManage ? (
            <Button variant="brand" icon={<Plus className="size-4" />} onClick={() => setEditor({ id: null })}>
              New role
            </Button>
          ) : undefined
        }
      />

      {!canManage && <LockedNotice>Changing roles and their permissions needs the roles.manage permission.</LockedNotice>}

      <DataTable
        rows={roleList}
        columns={columns}
        rowKey={(r) => txt(r.id)}
        loading={rolesRes.loading}
        error={rolesRes.error}
        onRetry={rolesRes.reload}
        empty={
          <EmptyState title="No roles found">
            {canManage ? 'Create your first role to get started.' : undefined}
          </EmptyState>
        }
      />

      {editor && (
        <RoleEditor
          roleId={editor.id}
          roles={roleList}
          allPerms={allPerms}
          permsLoading={permsRes.loading}
          isSuper={isSuper}
          onClose={() => setEditor(null)}
          onSaved={() => {
            setEditor(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}

/* ─── Editor ───────────────────────────────────────────────────────── */

function RoleEditor({
  roleId,
  roles,
  allPerms,
  permsLoading,
  isSuper,
  onClose,
  onSaved,
}: {
  roleId: number | null;
  roles: Raw[];
  allPerms: Perm[];
  permsLoading: boolean;
  isSuper: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const editing = roleId != null;
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState('#2563eb');
  const [systemRole, setSystemRole] = useState(false);
  const [inherits, setInherits] = useState<Set<number>>(new Set());
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [loading, setLoading] = useState(editing);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!editing) {
      // The old form pre-ticked the built-in "user" role for new roles.
      const userRole = roles.find((r) => txt(r.name).toLowerCase() === 'user');
      if (userRole) setInherits(new Set([num(userRole.id)]));
      return;
    }
    let alive = true;
    (async () => {
      try {
        const [roleData, permData] = await Promise.all([
          adminGet<Raw>(`/api/admin/roles/${roleId}`),
          adminGet<Raw>(`/api/admin/roles/${roleId}/permissions`),
        ]);
        if (!alive) return;
        const role = (roleData.role as Raw) ?? {};
        setName(decodeEntities(txt(role.name)));
        setDescription(decodeEntities(txt(role.description)));
        setColor(safeColor(role.color, '#2563eb'));
        setSystemRole(isSystemRole(role));
        setPicked(new Set(rows(permData.permissions).map((p) => num(p.id))));
      } catch (e) {
        if (alive) setLoadError(errorText(e, 'Failed to load role data.'));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roleId]);

  const grouped = useMemo(() => {
    const map = new Map<string, Perm[]>();
    for (const p of allPerms) {
      const cat = categoryOf(p.name);
      map.set(cat, [...(map.get(cat) ?? []), p]);
    }
    return CATEGORY_ORDER.filter((c) => map.has(c)).map((c) => [c, map.get(c)!] as const);
  }, [allPerms]);

  const roleProtected =
    editing &&
    !isSuper &&
    (PROTECTED_ROLE_NAMES.has(name.toLowerCase()) || [...picked].some((id) => PRIVILEGED_PERMISSIONS.has(allPerms.find((p) => p.id === id)?.name ?? '')));
  const metaDisabled = systemRole;

  const toggleInherit = (id: number, on: boolean) =>
    setInherits((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const togglePerm = (id: number, on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const selectAll = () =>
    setPicked(new Set(allPerms.filter((p) => isSuper || !PRIVILEGED_PERMISSIONS.has(p.name)).map((p) => p.id)));

  const submit = async () => {
    if (!systemRole && !name.trim()) {
      toast.error('Role name is required.');
      return;
    }
    setSaving(true);
    try {
      let id = roleId;
      if (!systemRole) {
        const payload = { name: name.trim(), description: description.trim(), color, inheritsFrom: [...inherits] };
        if (editing) {
          await adminSend('PUT', `/api/admin/roles/${id}`, payload);
        } else {
          const created = await adminSend<Raw>('POST', '/api/admin/roles', payload);
          id = num(created.roleId);
          if (!id) throw new Error('The server did not return the new role id.');
        }
      }
      // A privileged role's permissions are read-only for non-super-admins;
      // the server would reject the call, so only save the metadata.
      if (!roleProtected) {
        await adminSend('PUT', `/api/admin/roles/${id}/permissions`, { permissions: [...picked] });
      }
      toast.success(editing ? 'Role saved.' : 'Role created.');
      onSaved();
    } catch (e) {
      toast.error(errorText(e, 'Failed to save role.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={editing ? 'Edit role' : 'Create new role'}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="brand" busy={saving} disabled={loading || !!loadError || (systemRole && roleProtected)} onClick={submit}>
            Save role
          </Button>
        </>
      }
    >
      {loadError ? (
        <Notice tone="danger">{loadError}</Notice>
      ) : loading ? (
        <p className="py-8 text-center text-sm text-ink-3">Loading role…</p>
      ) : (
        <div className="space-y-6">
          {systemRole && <Notice tone="warning">System role — its name, description, colour and inheritance can’t change; only its permissions can.</Notice>}
          {roleProtected && (
            <LockedNotice>This role is privileged. Only a super-admin may change its permissions, so the list below is read-only.</LockedNotice>
          )}

          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_120px]">
            <TextField label="Role name" value={name} onChange={(e) => setName(e.target.value)} required disabled={metaDisabled} title={metaDisabled ? 'Cannot edit system role name' : undefined} />
            <div>
              <span className="mb-1.5 block text-[13px] text-ink-2">Colour</span>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={safeColor(color, '#2563eb')}
                  onChange={(e) => setColor(e.target.value)}
                  disabled={metaDisabled}
                  aria-label="Role colour"
                  className="h-11 w-12 shrink-0 cursor-pointer rounded-xl bg-surface-2 p-1 ring-1 ring-line disabled:opacity-60"
                />
                <span className="h-6 flex-1 rounded-md ring-1 ring-line" style={{ backgroundColor: safeColor(color, '#2563eb') }} aria-hidden="true" />
              </div>
            </div>
          </div>

          <TextArea label="Description" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} disabled={metaDisabled} />

          <div>
            <span className="mb-1.5 block text-[13px] text-ink-2">Inherits from</span>
            <div className="max-h-44 space-y-1 overflow-y-auto rounded-xl bg-surface-2 p-2 ring-1 ring-line">
              {roles.filter((r) => num(r.id) !== roleId).length === 0 ? (
                <p className="px-2 py-1.5 text-[13px] text-ink-3">No other roles to inherit from.</p>
              ) : (
                roles
                  .filter((r) => num(r.id) !== roleId)
                  .map((r) => {
                    const id = num(r.id);
                    return (
                      <Checkbox
                        key={id}
                        label={
                          <span className="inline-flex items-center gap-2">
                            <RoleBadge name={decodeEntities(txt(r.name))} color={r.color} system={isSystemRole(r)} />
                          </span>
                        }
                        checked={inherits.has(id)}
                        onChange={(v) => toggleInherit(id, v)}
                        disabled={metaDisabled}
                        className="rounded-lg px-2 py-1.5 hover:bg-surface"
                      />
                    );
                  })
              )}
            </div>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-3">
              The role automatically gets every permission of the roles it inherits from, plus the ones ticked below.
              {editing ? ' The API doesn’t report current inheritance, so saving replaces it with this selection.' : ''}
            </p>
          </div>

          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[13px] text-ink-2">
                Permissions <span className="text-ink-3">({picked.size} selected)</span>
              </span>
              <span className="flex gap-2">
                <Button size="sm" variant="ghost" onClick={selectAll} disabled={roleProtected}>
                  All permissions
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())} disabled={roleProtected}>
                  No permissions
                </Button>
              </span>
            </div>
            {permsLoading && !allPerms.length ? (
              <p className="py-4 text-sm text-ink-3">Loading permissions…</p>
            ) : (
              <div className="space-y-5">
                {grouped.map(([cat, perms]) => (
                  <fieldset key={cat} className="space-y-2">
                    <legend className="font-mono text-[11px] uppercase tracking-[0.16em] text-ink-3">{cat}</legend>
                    <div className="flex flex-wrap gap-1.5">
                      {perms.map((p) => {
                        const privileged = PRIVILEGED_PERMISSIONS.has(p.name);
                        const disabled = roleProtected || (privileged && !isSuper);
                        const on = picked.has(p.id);
                        return (
                          <label
                            key={p.id}
                            title={p.description || p.name}
                            className={clsx(
                              'inline-flex cursor-pointer items-center gap-1.5 rounded-full py-1 pl-2.5 pr-3 font-mono text-[12px] ring-1 transition-colors duration-150',
                              on ? 'bg-brand/18 text-signal ring-brand/40' : 'bg-surface-2 text-ink-2 ring-line hover:text-ink',
                              disabled && 'cursor-not-allowed opacity-50',
                            )}
                          >
                            <input
                              type="checkbox"
                              checked={on}
                              disabled={disabled}
                              onChange={(e) => togglePerm(p.id, e.target.checked)}
                              className="size-3.5 cursor-pointer accent-[var(--brand-bright)] disabled:cursor-not-allowed"
                            />
                            {p.name}
                            {privileged && <span className="font-sans text-[10.5px] text-ink-3">super-admin only</span>}
                          </label>
                        );
                      })}
                    </div>
                  </fieldset>
                ))}
              </div>
            )}
            {!isSuper && <p className="mt-2 text-[12.5px] text-ink-3">Privileged permissions ({[...PRIVILEGED_PERMISSIONS].join(', ')}) need a super-admin to grant.</p>}
          </div>
        </div>
      )}
    </Modal>
  );
}
