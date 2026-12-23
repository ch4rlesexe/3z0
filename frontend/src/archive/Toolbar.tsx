/**
 * The archive's secondary controls, one compact row: when it was published,
 * a tag, the sort order, and cards or list. Each is a small menu that shows
 * its current choice on the button, lit when it narrows the list.
 *
 * Built on base-ui's Menu (published, sort) and Popover (tag), so keyboard
 * navigation, focus return and dismissal behave as menus should.
 */
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Menu } from '@base-ui/react/menu';
import { Popover } from '@base-ui/react/popover';
import clsx from 'clsx';
import { ArrowDownWideNarrow, CalendarDays, Check, ChevronDown, Hash, LayoutGrid, List, Search, X } from 'lucide-react';
import { RANGES, SORTS, type Facet, type FacetCounts, type Range, type Sort } from '../lib/archive';
import { pluralize } from '../lib/format';

export type View = 'grid' | 'list';

/** A toolbar button. Lit (signal ring) while its filter is narrowing the list. */
export const trigger = (lit: boolean) =>
  clsx(
    'pressable group inline-flex h-9 items-center gap-2 whitespace-nowrap rounded-md px-3 text-[13.5px] outline-none ring-1 transition-[background-color,box-shadow,color] duration-150 focus-visible:ring-2 focus-visible:ring-brand-bright data-[popup-open]:bg-surface-2',
    lit ? 'bg-signal/[0.08] text-ink ring-signal/45' : 'bg-surface/70 text-ink-2 ring-line hover:text-ink hover:ring-line-strong',
  );

const POPUP = 'popup min-w-[13.5rem] overflow-hidden rounded-xl bg-surface p-1.5 shadow-[var(--shadow-pop)] outline-none ring-1 ring-line-strong';
const ITEM =
  'grid w-full cursor-default grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13.5px] text-ink-2 outline-none select-none data-[highlighted]:bg-surface-2 data-[highlighted]:text-ink data-[checked]:text-ink';
const HEAD = 'px-2.5 pb-1.5 pt-1 font-mono text-[10px] uppercase tracking-[0.16em] text-ink-3';

function Chevron() {
  // Phones drop the chevron so the whole row fits on one line.
  return (
    <ChevronDown className="size-3.5 text-ink-3 transition-transform duration-200 group-data-[popup-open]:rotate-180 max-sm:hidden" aria-hidden="true" />
  );
}

function RadioMenu<T extends string>({
  title,
  icon,
  value,
  items,
  onChange,
  lit,
  align = 'start',
  compact,
}: {
  title: string;
  icon: ReactNode;
  value: T;
  items: { value: T; label: string; count?: number | null }[];
  onChange: (v: T) => void;
  lit: boolean;
  align?: 'start' | 'end';
  /** Hide the label on phones (the icon stays). */
  compact?: boolean;
}) {
  const current = items.find((i) => i.value === value)?.label ?? '';
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger className={trigger(lit)} aria-label={`${title}: ${current}`}>
        {icon}
        <span className={clsx(compact && 'max-sm:hidden')}>{current}</span>
        <Chevron />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner sideOffset={8} align={align} className="z-50">
          <Menu.Popup className={POPUP}>
            <Menu.Group>
              <Menu.GroupLabel className={HEAD}>{title}</Menu.GroupLabel>
              <Menu.RadioGroup value={value} onValueChange={(v) => onChange(v as T)}>
                {items.map((it) => (
                  <Menu.RadioItem
                    key={it.value}
                    value={it.value}
                    closeOnClick
                    className={clsx(ITEM, it.count === 0 && 'text-ink-3')}
                  >
                    <Menu.RadioItemIndicator className="col-start-1 text-signal">
                      <Check className="size-3.5" strokeWidth={2.5} />
                    </Menu.RadioItemIndicator>
                    <span className="col-start-2 truncate">{it.label}</span>
                    {it.count != null && (
                      <span className="col-start-3 font-mono text-[11px] tabular-nums text-ink-3">
                        {it.count}
                        <span className="sr-only"> {pluralize(it.count, 'article')}</span>
                      </span>
                    )}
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

export function DateMenu({ value, counts, onChange }: { value: Range; counts: FacetCounts; onChange: (r: Range) => void }) {
  return (
    <RadioMenu
      title="Published"
      icon={<CalendarDays className={clsx('size-4', value !== 'all' ? 'text-signal' : 'text-ink-3')} aria-hidden="true" />}
      value={value}
      items={RANGES.map((r) => ({ value: r.value, label: r.label, count: counts.ranges?.[r.value] ?? null }))}
      onChange={onChange}
      lit={value !== 'all'}
    />
  );
}

export function SortMenu({ value, searching, onChange }: { value: Sort; searching: boolean; onChange: (s: Sort) => void }) {
  return (
    <RadioMenu
      title="Sort by"
      icon={<ArrowDownWideNarrow className="size-4 text-ink-3" aria-hidden="true" />}
      value={value}
      items={SORTS.filter((s) => s.value !== 'relevance' || searching).map((s) => ({ value: s.value, label: s.label }))}
      onChange={onChange}
      lit={false}
      align="end"
      compact
    />
  );
}

/** A tag: a searchable list of the tags in the current results, each with its count. */
export function TagPicker({
  tag,
  counts,
  onChange,
}: {
  tag: string;
  counts: FacetCounts;
  onChange: (tag: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [find, setFind] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const q = find.trim().replace(/^#/, '').toLowerCase();
  const is = (name: string) => !!tag && name.toLowerCase() === tag.toLowerCase();
  let shown: (Facet | { name: string; count: null })[] = q ? counts.tags.filter((t) => t.name.toLowerCase().includes(q)) : counts.tags;
  // The active tag stays first, even when the results don't list it.
  if (tag && !q && !shown.some((t) => is(t.name))) shown = [{ name: tag, count: null }, ...shown];

  const choose = (name: string) => {
    onChange(is(name) ? '' : name);
    setOpen(false);
    setFind('');
  };
  const move = (from: HTMLElement | null, dir: 1 | -1) => {
    const items = [...(list.current?.querySelectorAll<HTMLElement>('[data-tag]') ?? [])];
    const next = items[(from ? items.indexOf(from) : -1) + dir];
    if (next) next.focus();
    else if (dir === -1) input.current?.focus();
  };
  const onItemKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      move(e.currentTarget, e.key === 'ArrowDown' ? 1 : -1);
    }
  };

  return (
    <span className="inline-flex">
      <Popover.Root
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) setFind('');
        }}
      >
        <Popover.Trigger className={clsx(trigger(!!tag), tag && 'rounded-r-none')} aria-label={tag ? `Tag: ${tag}. Change tag` : 'Filter by tag'}>
          <Hash className={clsx('size-3.5', tag ? 'text-signal' : 'text-ink-3')} aria-hidden="true" />
          <span className="max-w-[9rem] truncate">{tag || 'Tag'}</span>
          <Chevron />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner sideOffset={8} align="start" className="z-50">
            <Popover.Popup initialFocus={input} className={clsx(POPUP, 'w-[min(18.5rem,calc(100vw-2rem))] p-0')}>
              <div className="border-b border-line p-1.5">
                <label className="flex h-9 items-center gap-2 rounded-lg px-2.5 transition-colors duration-150 focus-within:bg-surface-2">
                  <Search className="size-3.5 shrink-0 text-ink-3" aria-hidden="true" />
                  <span className="sr-only">Find a tag</span>
                  <input
                    ref={input}
                    value={find}
                    onChange={(e) => setFind(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        move(null, 1);
                      } else if (e.key === 'Enter') {
                        e.preventDefault();
                        const typed = find.trim().replace(/^#/, '');
                        // The closest tag, or exactly what was typed (the server matches tags containing it).
                        const first = shown[0];
                        if (first) choose(first.name);
                        else if (typed) choose(typed);
                      }
                    }}
                    placeholder="Find a tag"
                    autoComplete="off"
                    spellCheck={false}
                    className="min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-3"
                  />
                </label>
              </div>
              <p className={clsx(HEAD, 'pt-2.5')}>{counts.tagScope === 'results' ? 'In these results' : 'All tags'}</p>
              <div ref={list} className="thin-scroll max-h-64 overflow-y-auto px-1.5 pb-1.5">
                {shown.map((t) => (
                  <button
                    key={t.name}
                    type="button"
                    data-tag=""
                    aria-pressed={is(t.name)}
                    onClick={() => choose(t.name)}
                    onKeyDown={onItemKey}
                    className={clsx(ITEM, 'hover:bg-surface-2 hover:text-ink focus-visible:bg-surface-2 focus-visible:text-ink', is(t.name) && 'text-ink')}
                  >
                    <span className="col-start-1 text-signal">{is(t.name) && <Check className="size-3.5" strokeWidth={2.5} aria-hidden="true" />}</span>
                    <span className="col-start-2 truncate font-mono text-[12.5px]">#{t.name}</span>
                    {t.count != null && (
                      <span className="col-start-3 font-mono text-[11px] tabular-nums text-ink-3">
                        {t.count}
                        <span className="sr-only"> {pluralize(t.count, 'article')}</span>
                      </span>
                    )}
                  </button>
                ))}
                {shown.length === 0 && (
                  <p className="px-2.5 py-3 text-[13px] leading-relaxed text-ink-3">
                    {q ? <>No tag matches “{find.trim()}”. Press Enter to filter by it anyway.</> : 'No tags yet.'}
                  </p>
                )}
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      {tag && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label={`Remove the #${tag} filter`}
          title="Remove this tag"
          className="pressable -ml-px grid h-9 w-8 place-items-center rounded-r-md bg-signal/[0.08] text-ink-3 ring-1 ring-signal/45 transition-colors duration-150 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-bright"
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      )}
    </span>
  );
}

export function ViewToggle({ view, onChange }: { view: View; onChange: (v: View) => void }) {
  return (
    <div role="group" aria-label="Layout" className="flex rounded-md p-0.5 ring-1 ring-line">
      {(
        [
          { v: 'grid', label: 'Cards', Icon: LayoutGrid },
          { v: 'list', label: 'List', Icon: List },
        ] as const
      ).map(({ v, label, Icon }) => (
        <button
          key={v}
          type="button"
          aria-pressed={view === v}
          aria-label={label}
          title={label}
          onClick={() => onChange(v)}
          className={clsx(
            'grid size-8 place-items-center rounded-[5px] transition-colors duration-150',
            view === v ? 'bg-surface-3 text-ink' : 'text-ink-3 hover:text-ink',
          )}
        >
          <Icon className="size-4" aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
