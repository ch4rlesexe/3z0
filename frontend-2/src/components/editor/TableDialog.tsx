/**
 * Insert or edit a table. Tables are stored as one embed (an HTML string),
 * so they are edited here as a grid rather than cell by cell in the editor.
 */
import { useEffect, useState } from 'react';
import { Minus, Plus, Trash2 } from 'lucide-react';
import { Button, Checkbox, IconButton, Modal } from '../../ui/kit';
import { MAX_TABLE_COLS, MAX_TABLE_ROWS, type TableModel } from './quill-setup';

export function TableDialog({
  open,
  initial,
  editing,
  onClose,
  onSave,
  onRemove,
}: {
  open: boolean;
  initial: TableModel;
  editing: boolean;
  onClose: () => void;
  onSave: (model: TableModel) => void;
  onRemove: () => void;
}) {
  const [model, setModel] = useState<TableModel>(initial);
  useEffect(() => {
    if (open) setModel(initial);
  }, [open, initial]);

  const rows = model.rows.length;
  const cols = model.rows[0]?.length ?? 1;

  const resize = (r: number, c: number) => {
    const nr = Math.min(MAX_TABLE_ROWS, Math.max(1, r));
    const nc = Math.min(MAX_TABLE_COLS, Math.max(1, c));
    setModel((m) => ({
      ...m,
      rows: Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => m.rows[i]?.[j] ?? '')),
    }));
  };

  const setCell = (r: number, c: number, v: string) =>
    setModel((m) => ({ ...m, rows: m.rows.map((row, i) => (i === r ? row.map((x, j) => (j === c ? v : x)) : row)) }));

  const stepper = (label: string, value: number, max: number, onChange: (n: number) => void) => (
    <div className="flex items-center gap-2">
      <span className="text-[13px] text-ink-2">{label}</span>
      <div className="flex items-center rounded-full bg-surface-2 ring-1 ring-line">
        <IconButton label={`Fewer ${label.toLowerCase()}`} disabled={value <= 1} onClick={() => onChange(value - 1)}>
          <Minus className="size-3.5" />
        </IconButton>
        <span className="w-7 text-center font-mono text-[13px] tabular text-ink" aria-live="polite">
          {value}
        </span>
        <IconButton label={`More ${label.toLowerCase()}`} disabled={value >= max} onClick={() => onChange(value + 1)}>
          <Plus className="size-3.5" />
        </IconButton>
      </div>
    </div>
  );

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={editing ? 'Edit table' : 'Insert table'}
      description={`Up to ${MAX_TABLE_ROWS} rows (including the header) and ${MAX_TABLE_COLS} columns. Line breaks in a cell are kept.`}
      footer={
        <>
          {editing && (
            <Button variant="danger" className="mr-auto" icon={<Trash2 className="size-4" />} onClick={onRemove}>
              Remove table
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => onSave(model)}>
            {editing ? 'Update table' : 'Insert table'}
          </Button>
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        {stepper('Rows', rows, MAX_TABLE_ROWS, (n) => resize(n, cols))}
        {stepper('Columns', cols, MAX_TABLE_COLS, (n) => resize(rows, n))}
        <Checkbox label="First row is a header" checked={model.header} onChange={(v) => setModel((m) => ({ ...m, header: v }))} />
      </div>
      <div className="thin-scroll relative mt-5 overflow-x-auto rounded-xl ring-1 ring-line">
        <table className="w-full border-collapse text-sm">
          <tbody>
            {model.rows.map((row, r) => (
              <tr key={r} className="border-b border-line last:border-0">
                {row.map((v, c) => (
                  <td key={c} className="min-w-[120px] border-r border-line p-0 last:border-r-0">
                    <textarea
                      value={v}
                      rows={1}
                      aria-label={`Row ${r + 1}, column ${c + 1}${model.header && r === 0 ? ' (header)' : ''}`}
                      onChange={(e) => setCell(r, c, e.target.value)}
                      className={
                        'block w-full resize-y bg-transparent px-3 py-2 text-[14px] leading-snug text-ink outline-none placeholder:text-ink-3 focus:bg-surface-2 ' +
                        (model.header && r === 0 ? 'font-semibold' : '')
                      }
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}
