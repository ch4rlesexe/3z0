/**
 * The desks, as a shelf of tiles: the main way through the archive.
 *
 * Click a desk to see only that desk. Once one is picked, the others offer a
 * small "+" to show them alongside it (Ctrl, ⌘ or Shift-click does the same).
 * Click a picked desk to drop it; "All desks" clears the pick. Each count is
 * what that desk would show under the other filters, and it animates as they
 * change. On phones the shelf scrolls sideways.
 */
import { useEffect, useRef, type MouseEvent } from 'react';
import NumberFlow from '@number-flow/react';
import clsx from 'clsx';
import { Check, Plus, X } from 'lucide-react';
import { deskOf, LAYERS } from '../lib/files';
import { sameDesk, type Facet, type FacetCounts } from '../lib/archive';
import { pluralize } from '../lib/format';
import { DeskGlyph, type GlyphKind } from './DeskGlyph';

export function DeskShelf({
  desks,
  selected,
  counts,
  onChange,
}: {
  desks: Facet[];
  selected: string[];
  counts: FacetCounts;
  onChange: (desks: string[]) => void;
}) {
  const isOn = (name: string) => selected.some((d) => sameDesk(d, name));
  // Every catalog desk is pickable — empty ones stay visible (dimmed) so you
  // can filter by any category, not only ones that currently have posts.
  const list = [...desks];
  for (const d of selected) if (!list.some((x) => sameDesk(x.name, d))) list.push({ name: d, count: 0 });
  list.sort((a, b) => {
    const aOn = isOn(a.name) ? 1 : 0;
    const bOn = isOn(b.name) ? 1 : 0;
    if (aOn !== bOn) return bOn - aOn;
    const aEmpty = a.count > 0 ? 1 : 0;
    const bEmpty = b.count > 0 ? 1 : 0;
    if (aEmpty !== bEmpty) return bEmpty - aEmpty;
    return a.name.localeCompare(b.name);
  });
  const countOf = (name: string) => (counts.desks ? (counts.desks.get(name.toLowerCase()) ?? 0) : null);

  const pick = (name: string, e: MouseEvent) => {
    const on = isOn(name);
    if (e.metaKey || e.ctrlKey || e.shiftKey) onChange(on ? selected.filter((d) => !sameDesk(d, name)) : [...selected, name]);
    else if (on) onChange(selected.filter((d) => !sameDesk(d, name)));
    else onChange([name]);
  };

  // A picked desk that starts off-screen (phones, or a long list) is brought into view.
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = strip.current;
    const first = el?.querySelector<HTMLElement>('.desk-tile-wrap[data-on]:not(:first-child)');
    if (!el || !first || el.scrollWidth <= el.clientWidth) return;
    if (first.offsetLeft + first.offsetWidth > el.clientWidth) el.scrollLeft = first.offsetLeft - 20;
  }, []);

  // When the shelf is wider than the screen, fade whichever edge has more to scroll to.
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    const edges = () => {
      const more = el.scrollWidth - el.clientWidth;
      el.toggleAttribute('data-fade-left', more > 1 && el.scrollLeft > 1);
      el.toggleAttribute('data-fade-right', more > 1 && el.scrollLeft < more - 1);
    };
    edges();
    const ro = new ResizeObserver(edges);
    ro.observe(el);
    el.addEventListener('scroll', edges, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', edges);
    };
  }, [list.length]);

  return (
    <div className="-mx-5 sm:-mx-6 lg:-mx-1">
      <div
        ref={strip}
        role="group"
        aria-label="Desks"
        className="desk-strip relative flex snap-x scroll-px-5 gap-2.5 overflow-x-auto px-5 py-3 [scrollbar-width:none] sm:scroll-px-6 sm:px-6 lg:scroll-px-1 lg:px-1"
      >
        <Tile kind="all" name="All desks" meta={`L0–L${LAYERS.length - 1}`} count={counts.all} on={selected.length === 0} onClick={() => onChange([])} />
        {list.map((d) => {
          const desk = deskOf(d.name);
          const on = isOn(d.name);
          return (
            <Tile
              key={d.name}
              kind={desk.visual}
              name={d.name}
              meta={`${desk.code} · L${desk.layer}`}
              count={countOf(d.name)}
              on={on}
              onClick={(e) => pick(d.name, e)}
              onAdd={selected.length > 0 && !on ? () => onChange([...selected, d.name]) : undefined}
            />
          );
        })}
      </div>
    </div>
  );
}

function Tile({
  kind,
  name,
  meta,
  count,
  on,
  onClick,
  onAdd,
}: {
  kind: GlyphKind;
  name: string;
  meta: string;
  count: number | null;
  on: boolean;
  onClick: (e: MouseEvent<HTMLButtonElement>) => void;
  onAdd?: () => void;
}) {
  const all = kind === 'all';
  const empty = count === 0 && !on;
  return (
    <div className="desk-tile-wrap relative min-w-[8.5rem] flex-1 snap-start sm:min-w-[9rem] lg:min-w-[7.5rem]" data-on={on || undefined}>
      <button
        type="button"
        aria-pressed={on}
        aria-label={`${name}${count != null ? `, ${count} ${pluralize(count, 'article')}` : ''}`}
        title={all ? 'Show every desk' : on ? 'Remove this desk' : 'Show only this desk'}
        onClick={onClick}
        data-on={on || undefined}
        className={clsx(
          'desk-tile group relative flex h-full w-full flex-col rounded-lg p-3 text-left outline-none ring-1 transition-[background-color,box-shadow,opacity] duration-200 focus-visible:ring-2 focus-visible:ring-brand-bright sm:p-3.5',
          on
            ? 'bg-signal/[0.07] shadow-[0_14px_34px_-20px_rgb(111_208_255/0.55)] ring-signal/50'
            : 'bg-surface/60 ring-line hover:bg-surface-2/70 hover:ring-line-strong',
          empty && 'opacity-50 hover:opacity-100',
        )}
      >
        <span
          className={clsx(
            'grid size-9 place-items-center rounded-md transition-colors duration-200 sm:size-10',
            on ? 'bg-signal/15 text-signal' : 'bg-surface-2 text-ink-3 group-hover:text-ink-2',
          )}
        >
          <DeskGlyph kind={kind} className="size-6 sm:size-7" />
        </span>
        <span className={clsx('mt-3 text-[13.5px] font-medium leading-snug transition-colors duration-200 sm:text-[14px]', on ? 'text-ink' : 'text-ink-2 group-hover:text-ink')}>
          {name}
        </span>
        <span className="mt-auto flex items-baseline gap-2 pt-1.5">
          <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-3">{meta}</span>
          {count != null && (
            <span aria-hidden="true" className={clsx('ml-auto font-mono text-[12px] tabular-nums transition-colors duration-200', on ? 'text-signal' : 'text-ink-2')}>
              <NumberFlow value={count} />
            </span>
          )}
        </span>
        {on && !all && (
          <span aria-hidden="true" className="absolute right-2.5 top-2.5 grid size-5 place-items-center rounded-full bg-signal text-bg">
            <Check className="size-3 group-hover:hidden" strokeWidth={3} />
            <X className="hidden size-3 group-hover:block" strokeWidth={3} />
          </span>
        )}
      </button>
      {onAdd && (
        <button
          type="button"
          onClick={onAdd}
          aria-label={`Also show ${name}`}
          title="Add to the selection"
          className="desk-add absolute right-2 top-2 grid size-7 place-items-center rounded-md bg-surface-2/95 text-ink-2 ring-1 ring-line-strong transition-[opacity,color,box-shadow] duration-150 hover:text-signal hover:ring-signal/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-bright"
        >
          <Plus className="size-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
