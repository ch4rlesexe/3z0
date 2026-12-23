/**
 * Category multi-select: up to three, searchable, with custom names.
 * A combobox (input + listbox) with chips for the picked categories.
 * Enter adds or toggles, Backspace on an empty search removes the last
 * chip, Escape closes the list.
 */
import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import clsx from 'clsx';
import { Check, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { fieldClass } from '../../ui/kit';
import type { CategoryOption } from '../../lib/api-editor';

export const MAX_CATEGORIES = 3;

export function CategoryPicker({
  options,
  value,
  onChange,
  loading,
  disabled,
  error,
  labelId,
}: {
  options: CategoryOption[];
  value: string[];
  onChange: (next: string[]) => void;
  loading?: boolean;
  disabled?: boolean;
  error?: string;
  labelId?: string;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const full = value.length >= MAX_CATEGORIES;

  const has = (name: string) => value.some((v) => v.toLowerCase() === name.toLowerCase());
  const q = query.trim();

  const items = useMemo(() => {
    const all = [...options];
    // Keep picked custom names in the list so they can be toggled off.
    for (const v of value) if (!all.some((o) => o.name.toLowerCase() === v.toLowerCase())) all.push({ name: v, count: 0 });
    const filtered = q ? all.filter((o) => o.name.toLowerCase().includes(q.toLowerCase())) : all;
    const rows: { name: string; count?: number; create?: boolean }[] = filtered.slice(0, 60);
    const exact = all.some((o) => o.name.toLowerCase() === q.toLowerCase());
    if (q && !exact && q.toLowerCase() !== 'other') rows.push({ name: q.slice(0, 100), create: true });
    return rows;
  }, [options, value, q]);

  const toggle = (name: string) => {
    const clean = name.trim().slice(0, 100);
    if (!clean) return;
    if (has(clean)) {
      onChange(value.filter((v) => v.toLowerCase() !== clean.toLowerCase()));
      return;
    }
    if (full) {
      toast.error(`You can select up to ${MAX_CATEGORIES} categories.`);
      return;
    }
    onChange([...value, clean]);
    setQuery('');
    setActive(0);
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(items.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const it = items[active] ?? (q ? { name: q } : null);
      if (it) toggle(it.name);
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    } else if (e.key === 'Backspace' && !query && value.length) {
      onChange(value.slice(0, -1));
    }
  };

  const activeId = open && items[active] ? `${listId}-${active}` : undefined;

  return (
    <div>
      <div
        className={clsx(
          fieldClass,
          'flex min-h-11 flex-wrap items-center gap-1.5 py-1.5',
          error && 'ring-danger/60',
          disabled && 'opacity-60',
        )}
        onClick={() => inputRef.current?.focus()}
      >
        {value.map((v) => (
          <span key={v} className="inline-flex items-center gap-1 rounded-full bg-brand/18 py-0.5 pl-2.5 pr-1 text-[13px] text-signal">
            {v}
            <button
              type="button"
              disabled={disabled}
              onClick={(e) => {
                e.stopPropagation();
                toggle(v);
              }}
              aria-label={`Remove ${v}`}
              className="grid size-5 place-items-center rounded-full hover:bg-brand/25"
            >
              <X className="size-3" />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          aria-labelledby={labelId}
          aria-invalid={error ? true : undefined}
          disabled={disabled}
          value={query}
          placeholder={full ? 'Maximum 3 selected' : value.length ? 'Add another' : loading ? 'Loading categories…' : 'Search or add a category'}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setActive(0);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 120)}
          onKeyDown={onKey}
          className="h-8 min-w-[8rem] flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-ink-3"
        />
      </div>
      <div className="relative">
        {open && !disabled && (
          <ul
            id={listId}
            role="listbox"
            aria-multiselectable="true"
            className="thin-scroll absolute inset-x-0 top-1.5 z-30 max-h-64 overflow-y-auto rounded-xl bg-surface p-1.5 shadow-[var(--shadow-pop)] ring-1 ring-line-strong"
          >
            {items.length === 0 && <li className="px-3 py-2.5 text-[13px] text-ink-3">{loading ? 'Loading…' : 'No categories yet. Type a name to add one.'}</li>}
            {items.map((it, i) => {
              const picked = !it.create && has(it.name);
              return (
                <li
                  key={`${it.create ? 'new:' : ''}${it.name}`}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={picked}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => toggle(it.name)}
                  className={clsx(
                    'flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-[14px]',
                    i === active ? 'bg-surface-2 text-ink' : 'text-ink-2',
                    full && !picked && 'opacity-60',
                  )}
                >
                  <span className="grid size-4 shrink-0 place-items-center text-signal">
                    {it.create ? <Plus className="size-3.5" /> : picked ? <Check className="size-3.5" strokeWidth={2.5} /> : null}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{it.create ? `Add “${it.name}”` : it.name}</span>
                  {!it.create && it.count != null && it.count > 0 && (
                    <span className="font-mono text-[11px] tabular text-ink-3">{it.count}</span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {error ? (
        <p role="alert" className="mt-1.5 text-[12.5px] text-danger">
          {error}
        </p>
      ) : (
        <p className="mt-1.5 text-[12.5px] text-ink-3" aria-live="polite">
          {full ? 'Maximum 3 categories selected.' : `Pick up to ${MAX_CATEGORIES}. Type a new name to create one.`}
        </p>
      )}
    </div>
  );
}
