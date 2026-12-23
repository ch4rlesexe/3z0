/**
 * Contributor invite codes: create codes and see who redeemed them
 * (GET/POST /api/admin/contributor-codes). The API has no edit or delete
 * endpoint for codes, so existing codes are read-only here — exactly as
 * in the old panel. Full codes are only shown once, at creation; the
 * list only ever receives the masked form from the server.
 */
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { PenTool, Plus, ShieldAlert } from 'lucide-react';
import { adminGet, adminSend } from '../api';
import { useAdmin } from '../AdminApp';
import {
  Badge,
  Button,
  Card,
  DataTable,
  EmptyState,
  Notice,
  PageHeader,
  SectionTitle,
  TextField,
  formatDateTime,
  useAsync,
  type Column,
} from '../../ui/kit';
import { CopyButton, decodeEntities, errorText, num, rows, txt, type Raw } from '../parts-b/shared';

export default function ContributorsPage() {
  const { can } = useAdmin();
  if (!can('contributors.manage')) {
    return (
      <div className="space-y-6">
        <PageHeader eyebrow="People" title="Contributor codes" />
        <div className="rounded-2xl bg-surface ring-1 ring-line">
          <EmptyState icon={<ShieldAlert className="size-5" />} title="You can’t open contributor codes">
            Viewing and creating invite codes needs the contributors.manage permission.
          </EmptyState>
        </div>
      </div>
    );
  }
  return <ContributorCodes />;
}

function codeStatus(r: Raw): { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' } {
  const expires = txt(r.expires_at);
  if (expires && new Date(expires).getTime() < Date.now()) return { label: 'Expired', tone: 'danger' };
  if (num(r.used_count) >= Math.max(1, num(r.max_uses))) return { label: 'Used up', tone: 'warning' };
  return { label: 'Active', tone: 'success' };
}

function ContributorCodes() {
  const list = useAsync(async () => rows((await adminGet<Raw>('/api/admin/contributor-codes')).codes), []);
  const [maxUses, setMaxUses] = useState('1');
  const [expiresAt, setExpiresAt] = useState('');
  const [note, setNote] = useState('');
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<{ code: string; masked: string } | null>(null);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    const uses = parseInt(maxUses, 10);
    const payload: Raw = {};
    if (Number.isFinite(uses) && uses > 0) payload.max_uses = uses;
    if (expiresAt) payload.expires_at = new Date(expiresAt).toISOString();
    if (note.trim()) payload.note = note.trim();

    setCreating(true);
    setCreated(null);
    try {
      const data = await adminSend<Raw>('POST', '/api/admin/contributor-codes', payload);
      const full = txt(data.code);
      setCreated({ code: full, masked: txt(data.code_masked) });
      toast.success(full ? `Contributor code created: ${full}` : 'Contributor code created.');
      setMaxUses('1');
      setExpiresAt('');
      setNote('');
      list.reload();
    } catch (err) {
      toast.error(errorText(err, 'Failed to create contributor code.'));
    } finally {
      setCreating(false);
    }
  };

  const columns: Column<Raw>[] = [
    {
      key: 'code',
      header: 'Code',
      cell: (r) => <code className="whitespace-nowrap font-mono text-[13px] text-ink">{txt(r.code_masked) || '••••••••'}</code>,
    },
    {
      key: 'status',
      header: 'Status',
      cell: (r) => {
        const s = codeStatus(r);
        return <Badge tone={s.tone}>{s.label}</Badge>;
      },
    },
    { key: 'uses', header: 'Uses', className: 'tabular text-ink-2', cell: (r) => `${num(r.used_count)}/${num(r.max_uses)}` },
    {
      key: 'expires',
      header: 'Expires',
      hideBelow: 'md',
      cell: (r) => <span className="whitespace-nowrap text-ink-2">{txt(r.expires_at) ? formatDateTime(r.expires_at) : 'No expiry'}</span>,
    },
    {
      key: 'createdBy',
      header: 'Created by',
      hideBelow: 'lg',
      cell: (r) => <span className="text-ink-2">{txt(r.created_by) ? `User #${txt(r.created_by)}` : '—'}</span>,
    },
    {
      key: 'note',
      header: 'Note',
      hideBelow: 'lg',
      cell: (r) => <span className="text-ink-2">{decodeEntities(txt(r.note)) || <span className="text-ink-3">—</span>}</span>,
    },
    {
      key: 'redeemedBy',
      header: 'Redeemed by',
      cell: (r) => {
        const redeemers = rows(r.redeemers as unknown);
        if (!redeemers.length) return <span className="text-ink-3">—</span>;
        return (
          <ul className="space-y-1.5">
            {redeemers.map((p, i) => (
              <li key={i} className="text-[13px] leading-snug">
                <span className="text-ink">{decodeEntities(txt(p.display_name) || txt(p.username) || 'User')}</span>
                {txt(p.username) && <span className="text-ink-3"> (@{decodeEntities(txt(p.username))})</span>}
                {txt(p.redeemed_at) && <span className="block text-[12px] text-ink-3">{formatDateTime(p.redeemed_at)}</span>}
              </li>
            ))}
          </ul>
        );
      },
    },
    {
      key: 'created',
      header: 'Created',
      hideBelow: 'sm',
      cell: (r) => <span className="whitespace-nowrap text-ink-2">{formatDateTime(r.created_at)}</span>,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="People"
        title="Contributor codes"
        description="Invite codes people redeem to become contributors. Codes can’t be edited or deleted once created."
      />

      <Card>
        <SectionTitle>Create a new code</SectionTitle>
        <form onSubmit={create} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label="Max uses"
              type="number"
              min={1}
              step={1}
              value={maxUses}
              onChange={(e) => setMaxUses(e.target.value)}
              hint="How many times this code can be redeemed."
            />
            <TextField
              label="Expires at (optional)"
              type="datetime-local"
              value={expiresAt}
              onChange={(e) => setExpiresAt(e.target.value)}
              hint="Leave blank for no expiry."
            />
          </div>
          <TextField
            label="Note (optional)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={255}
            placeholder="e.g. Beta invites for March"
          />
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" variant="brand" busy={creating} icon={<Plus className="size-4" />}>
              Generate code
            </Button>
          </div>
          {created && (
            <Notice tone="success" className="flex flex-wrap items-center gap-2">
              <span>
                New code: <code className="font-mono font-medium">{created.code || created.masked}</code>
                {created.code ? ' — copy it now, the list only shows it masked.' : ''}
              </span>
              {created.code && <CopyButton text={created.code} label="Copy the new code" />}
            </Notice>
          )}
        </form>
      </Card>

      <section className="space-y-4">
        <SectionTitle className="mb-0">Existing codes</SectionTitle>
        <DataTable
          rows={list.data ?? []}
          columns={columns}
          rowKey={(r) => txt(r.id)}
          loading={list.loading}
          error={list.error}
          onRetry={list.reload}
          empty={
            <EmptyState icon={<PenTool className="size-5" />} title="No contributor codes yet">
              Generate the first one above.
            </EmptyState>
          }
        />
      </section>
    </div>
  );
}
