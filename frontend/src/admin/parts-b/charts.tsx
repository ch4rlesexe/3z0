/**
 * Small hand-written SVG charts for the dark panel: line, bar, donut and a
 * horizontal bar list. Each has a hover/keyboard tooltip, and ChartPanel
 * offers the same numbers as a plain table.
 *
 * Series colours are a fixed categorical order validated for colour-vision
 * deficiency on the panel surface (#0c1016); text never wears them.
 */
import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import clsx from 'clsx';
import { BarChart3, Table2 } from 'lucide-react';
import { Card, EmptyState, IconButton } from '../../ui/kit';
import { fmtInt } from './shared';

export const SERIES = ['#2aa3ec', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'] as const;
export const OTHER_COLOR = '#6b7480';
const GRID = 'rgb(255 255 255 / 0.06)';
const AXIS = 'rgb(255 255 255 / 0.16)';
const TICK = '#8a939f';

/* ─── Plumbing ─────────────────────────────────────────────────────── */

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) setWidth(Math.round(w));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** A round axis top and step: 0–5 by 1, 0–250 by 50… */
function niceScale(max: number, integer: boolean, target = 4) {
  if (!(max > 0)) return { top: integer ? 4 : 1, step: integer ? 1 : 0.25 };
  const raw = max / target;
  const exp = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / exp;
  const steps = integer && exp < 10 ? [1, 2, 5, 10] : [1, 2, 2.5, 5, 10];
  let step = (steps.find((x) => x >= f - 1e-9) ?? 10) * exp;
  if (integer) step = Math.max(1, Math.round(step));
  return { top: Math.ceil(max / step - 1e-9) * step, step };
}

function ticksOf(top: number, step: number) {
  const out: number[] = [];
  for (let v = 0; v <= top + step / 1000 && out.length < 12; v += step) out.push(Number(v.toFixed(6)));
  return out;
}

/** Indexes of x labels that fit without colliding. */
function xTickIndexes(n: number, innerW: number, minGap = 64): number[] {
  if (n <= 0) return [];
  if (n === 1) return [0];
  const max = Math.max(2, Math.floor(innerW / minGap));
  const stride = Math.ceil(n / max);
  const out: number[] = [];
  for (let i = 0; i < n; i += stride) out.push(i);
  return out;
}

/** Arrow keys, Home and End walk the data points. */
function stepKeys(e: KeyboardEvent, n: number, cur: number | null, set: (i: number | null) => void) {
  if (n === 0) return;
  let next: number | null = null;
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = cur == null ? 0 : Math.min(n - 1, cur + 1);
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = cur == null ? n - 1 : Math.max(0, cur - 1);
  else if (e.key === 'Home') next = 0;
  else if (e.key === 'End') next = n - 1;
  else if (e.key === 'Escape') {
    set(null);
    return;
  }
  if (next == null) return;
  e.preventDefault();
  set(next);
}

interface TipRow {
  color?: string;
  name: string;
  value: string;
}

function Tooltip({ x, width, title, rows }: { x: number; width: number; title: ReactNode; rows: TipRow[] }) {
  const half = 88;
  const left = width <= half * 2 ? width / 2 : Math.min(Math.max(x, half), width - half);
  return (
    <div
      aria-live="polite"
      className="pointer-events-none absolute top-1 z-10 min-w-[150px] -translate-x-1/2 rounded-xl bg-surface-3 px-3 py-2 text-[12.5px] shadow-[var(--shadow-pop)]"
      style={{ left }}
    >
      <p className="mb-1 font-medium text-ink">{title}</p>
      <ul className="space-y-0.5">
        {rows.map((r) => (
          <li key={r.name} className="flex items-center justify-between gap-4 text-ink-2">
            <span className="flex items-center gap-1.5">
              {r.color && (
                <svg width="10" height="10" aria-hidden="true" className="shrink-0">
                  <rect width="10" height="10" rx="2" fill={r.color} />
                </svg>
              )}
              {r.name}
            </span>
            <span className="tabular text-ink">{r.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Legend({ items, className }: { items: { name: string; color: string }[]; className?: string }) {
  return (
    <ul className={clsx('flex flex-wrap gap-x-4 gap-y-1.5 text-[12.5px] text-ink-2', className)} aria-label="Legend">
      {items.map((it) => (
        <li key={it.name} className="flex items-center gap-1.5">
          <svg width="14" height="4" aria-hidden="true">
            <rect width="14" height="4" rx="2" fill={it.color} />
          </svg>
          {it.name}
        </li>
      ))}
    </ul>
  );
}

function YAxis({ ticks, y, padL, right, format }: { ticks: number[]; y: (v: number) => number; padL: number; right: number; format: (v: number) => string }) {
  return (
    <g aria-hidden="true">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={padL} x2={right} y1={y(t)} y2={y(t)} stroke={t === 0 ? AXIS : GRID} strokeWidth={1} />
          <text x={padL - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize="11" fill={TICK} className="tabular">
            {format(t)}
          </text>
        </g>
      ))}
    </g>
  );
}

/* ─── Line ─────────────────────────────────────────────────────────── */

export interface LineSeries {
  name: string;
  values: number[];
  color?: string;
}

export function LineChart({
  labels,
  series,
  height = 240,
  format = fmtInt,
  tickLabel = (l) => l,
  tipTitle = (l) => l,
  integer = true,
  area,
  ariaLabel,
}: {
  labels: string[];
  series: LineSeries[];
  height?: number;
  format?: (v: number) => string;
  tickLabel?: (label: string) => string;
  tipTitle?: (label: string) => string;
  integer?: boolean;
  /** Shade under the line (single-series charts). */
  area?: boolean;
  ariaLabel: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const n = labels.length;
  const colored = series.map((s, i) => ({ ...s, color: s.color ?? SERIES[i % SERIES.length] }));
  const max = Math.max(0, ...colored.flatMap((s) => s.values));
  const { top, step } = niceScale(max, integer);
  const ticks = ticksOf(top, step);
  const padL = Math.max(28, Math.max(...ticks.map((t) => format(t).length)) * 6.6 + 12);
  const padR = 10;
  const padT = 10;
  const padB = 24;
  const innerW = Math.max(10, width - padL - padR);
  const innerH = height - padT - padB;
  const x = (i: number) => padL + (n <= 1 ? innerW / 2 : (i * innerW) / (n - 1));
  const y = (v: number) => padT + innerH - (Math.max(0, v) / top) * innerH;
  const xTicks = xTickIndexes(n, innerW, 70);

  const onMove = (e: PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    setActive(n <= 1 ? 0 : Math.min(n - 1, Math.max(0, Math.round((px / r.width) * (n - 1)))));
  };

  return (
    <div>
      {colored.length > 1 && <Legend items={colored} className="mb-3" />}
      <div
        ref={ref}
        tabIndex={0}
        role="group"
        aria-label={`${ariaLabel}. Use the arrow keys to read values.`}
        onKeyDown={(e) => stepKeys(e, n, active, setActive)}
        onBlur={() => setActive(null)}
        className="relative rounded-lg"
      >
        {width > 0 && (
          <svg width={width} height={height} className="block overflow-visible" aria-hidden="true">
            <YAxis ticks={ticks} y={y} padL={padL} right={padL + innerW} format={format} />
            {xTicks.map((i) => (
              <text key={i} x={x(i)} y={height - 6} textAnchor={n === 1 ? 'middle' : i === 0 ? 'start' : 'middle'} fontSize="11" fill={TICK}>
                {tickLabel(labels[i] ?? '')}
              </text>
            ))}
            {colored.map((s, si) => {
              const d = s.values.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
              return (
                <g key={s.name}>
                  {area && si === 0 && n > 1 && (
                    <path d={`${d} L${x(n - 1).toFixed(1)},${y(0)} L${x(0).toFixed(1)},${y(0)} Z`} fill={s.color} opacity={0.12} />
                  )}
                  {n > 1 && <path d={d} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
                  {n === 1 && <circle cx={x(0)} cy={y(s.values[0] ?? 0)} r={4} fill={s.color} />}
                </g>
              );
            })}
            {active != null && (
              <g>
                <line x1={x(active)} x2={x(active)} y1={padT} y2={padT + innerH} stroke={AXIS} strokeWidth={1} />
                {colored.map((s) => (
                  <circle key={s.name} cx={x(active)} cy={y(s.values[active] ?? 0)} r={4.5} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
                ))}
              </g>
            )}
            <rect
              x={padL}
              y={padT}
              width={innerW}
              height={innerH}
              fill="transparent"
              onPointerMove={onMove}
              onPointerDown={onMove}
              onPointerLeave={() => setActive(null)}
            />
          </svg>
        )}
        {active != null && width > 0 && (
          <Tooltip
            x={x(active)}
            width={width}
            title={tipTitle(labels[active] ?? '')}
            rows={colored.map((s) => ({ color: colored.length > 1 ? s.color : undefined, name: s.name, value: format(s.values[active] ?? 0) }))}
          />
        )}
      </div>
    </div>
  );
}

/* ─── Bar ──────────────────────────────────────────────────────────── */

function barPath(x0: number, x1: number, yTop: number, yBase: number) {
  const w = x1 - x0;
  const h = yBase - yTop;
  if (h <= 0 || w <= 0) return '';
  const r = Math.min(4, w / 2, h);
  return `M${x0},${yBase} L${x0},${yTop + r} Q${x0},${yTop} ${x0 + r},${yTop} L${x1 - r},${yTop} Q${x1},${yTop} ${x1},${yTop + r} L${x1},${yBase} Z`;
}

export function BarChart({
  labels,
  values,
  name = 'Value',
  color = SERIES[0],
  height = 220,
  format = fmtInt,
  tickLabel = (l) => l,
  tipTitle = (l) => l,
  extra,
  integer = true,
  showAllLabels,
  ariaLabel,
}: {
  labels: string[];
  values: number[];
  /** Series name in the tooltip. */
  name?: string;
  color?: string;
  height?: number;
  format?: (v: number) => string;
  tickLabel?: (label: string) => string;
  tipTitle?: (label: string) => string;
  /** More tooltip rows for bar i (e.g. sessions next to views). */
  extra?: (i: number) => TipRow[];
  integer?: boolean;
  /** Category axes: try to label every bar. */
  showAllLabels?: boolean;
  ariaLabel: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const n = labels.length;
  const max = Math.max(0, ...values);
  const { top, step } = niceScale(max, integer);
  const ticks = ticksOf(top, step);
  const padL = Math.max(28, Math.max(...ticks.map((t) => format(t).length)) * 6.6 + 12);
  const padR = 4;
  const padT = 10;
  const padB = 24;
  const innerW = Math.max(10, width - padL - padR);
  const innerH = height - padT - padB;
  const band = n > 0 ? innerW / n : innerW;
  const gap = Math.min(Math.max(2, band * 0.22), 14);
  const barW = Math.max(1, band - gap);
  const y = (v: number) => padT + innerH - (Math.max(0, v) / top) * innerH;
  const xTicks = showAllLabels && band >= 34 ? labels.map((_, i) => i) : xTickIndexes(n, innerW, showAllLabels ? 40 : 64);

  return (
    <div
      ref={ref}
      tabIndex={0}
      role="group"
      aria-label={`${ariaLabel}. Use the arrow keys to read values.`}
      onKeyDown={(e) => stepKeys(e, n, active, setActive)}
      onBlur={() => setActive(null)}
      className="relative rounded-lg"
    >
      {width > 0 && (
        <svg width={width} height={height} className="block overflow-visible" aria-hidden="true">
          <YAxis ticks={ticks} y={y} padL={padL} right={padL + innerW} format={format} />
          {values.map((v, i) => {
            const x0 = padL + i * band + gap / 2;
            return (
              <path
                key={i}
                d={barPath(x0, x0 + barW, y(v), y(0))}
                fill={color}
                opacity={active == null || active === i ? 1 : 0.45}
              />
            );
          })}
          {xTicks.map((i) => (
            <text key={i} x={padL + i * band + band / 2} y={height - 6} textAnchor="middle" fontSize="11" fill={TICK}>
              {tickLabel(labels[i] ?? '')}
            </text>
          ))}
          {labels.map((_, i) => (
            <rect
              key={i}
              x={padL + i * band}
              y={padT}
              width={band}
              height={innerH}
              fill="transparent"
              onPointerEnter={() => setActive(i)}
              onPointerDown={() => setActive(i)}
              onPointerLeave={() => setActive(null)}
            />
          ))}
        </svg>
      )}
      {active != null && width > 0 && (
        <Tooltip
          x={padL + active * band + band / 2}
          width={width}
          title={tipTitle(labels[active] ?? '')}
          rows={[{ name, value: format(values[active] ?? 0) }, ...(extra?.(active) ?? [])]}
        />
      )}
    </div>
  );
}

/* ─── Donut ────────────────────────────────────────────────────────── */

export interface Slice {
  label: string;
  value: number;
}

/** Keep the biggest `max - 1` slices and fold the rest into "Other". */
export function foldSlices(items: Slice[], max = 7): (Slice & { color: string })[] {
  const sorted = items.filter((s) => s.value > 0).sort((a, b) => b.value - a.value);
  const keep = sorted.length > max ? sorted.slice(0, max - 1) : sorted;
  const rest = sorted.length > max ? sorted.slice(max - 1).reduce((a, s) => a + s.value, 0) : 0;
  const out = keep.map((s, i) => ({ ...s, color: SERIES[i % SERIES.length] as string }));
  if (rest > 0) out.push({ label: 'Other', value: rest, color: OTHER_COLOR });
  return out;
}

function arc(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number) {
  const p = (r: number, a: number) => `${(cx + r * Math.sin(a)).toFixed(2)},${(cy - r * Math.cos(a)).toFixed(2)}`;
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M${p(r1, a0)} A${r1},${r1} 0 ${large} 1 ${p(r1, a1)} L${p(r0, a1)} A${r0},${r0} 0 ${large} 0 ${p(r0, a0)} Z`;
}

export function DonutChart({
  items,
  max = 7,
  format = fmtInt,
  totalLabel = 'Total',
  ariaLabel,
  empty = 'No data for this period.',
}: {
  items: Slice[];
  max?: number;
  format?: (v: number) => string;
  totalLabel?: string;
  ariaLabel: string;
  empty?: ReactNode;
}) {
  const slices = useMemo(() => foldSlices(items, max), [items, max]);
  const [active, setActive] = useState<number | null>(null);
  const total = slices.reduce((a, s) => a + s.value, 0);
  if (total <= 0) return <EmptyState title={empty} className="py-10" />;
  const size = 168;
  const c = size / 2;
  let angle = 0;
  const paths = slices.map((s) => {
    const a0 = angle;
    const a1 = angle + (s.value / total) * Math.PI * 2;
    angle = a1;
    // A full ring can't be one arc; split it in two.
    const d = slices.length === 1 ? `${arc(c, c, 52, 78, 0, Math.PI)} ${arc(c, c, 52, 78, Math.PI, Math.PI * 2 - 1e-6)}` : arc(c, c, 52, 78, a0, a1);
    return d;
  });
  const shown = active != null ? slices[active] : null;

  return (
    <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={ariaLabel} className="shrink-0">
        {paths.map((d, i) => (
          <path
            key={slices[i]!.label}
            d={d}
            fill={slices[i]!.color}
            stroke="var(--surface)"
            strokeWidth={2}
            opacity={active == null || active === i ? 1 : 0.35}
            onPointerEnter={() => setActive(i)}
            onPointerLeave={() => setActive(null)}
          />
        ))}
        <text x={c} y={c - 4} textAnchor="middle" fontSize="20" fill="var(--ink)" className="tabular">
          {format(shown ? shown.value : total)}
        </text>
        <text x={c} y={c + 15} textAnchor="middle" fontSize="11" fill={TICK}>
          {shown ? `${((shown.value / total) * 100).toFixed(1)}%` : totalLabel}
        </text>
      </svg>
      <ul className="w-full min-w-0 space-y-1" aria-label={`${ariaLabel}, values`}>
        {slices.map((s, i) => (
          <li key={s.label}>
            <button
              type="button"
              onPointerEnter={() => setActive(i)}
              onPointerLeave={() => setActive(null)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
              className={clsx(
                'flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-[13px] transition-colors',
                active === i ? 'bg-surface-2 text-ink' : 'text-ink-2',
              )}
            >
              <svg width="10" height="10" aria-hidden="true" className="shrink-0">
                <rect width="10" height="10" rx="2" fill={s.color} />
              </svg>
              <span className="min-w-0 flex-1 truncate" title={s.label}>
                {s.label}
              </span>
              <span className="tabular text-ink">{format(s.value)}</span>
              <span className="w-12 text-right tabular text-ink-3">{((s.value / total) * 100).toFixed(0)}%</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ─── Horizontal bar list ──────────────────────────────────────────── */

export function BarList({
  items,
  format = fmtInt,
  color = SERIES[0],
  ariaLabel,
  empty = 'No data for this period.',
}: {
  items: { key: string; label: ReactNode; value: number; sub?: ReactNode; title?: string }[];
  format?: (v: number) => string;
  color?: string;
  ariaLabel: string;
  empty?: ReactNode;
}) {
  if (items.length === 0) return <EmptyState title={empty} className="py-10" />;
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <ol className="space-y-3" aria-label={ariaLabel}>
      {items.map((it) => (
        <li key={it.key} title={it.title}>
          <div className="flex items-baseline justify-between gap-3 text-[13.5px]">
            <span className="min-w-0 truncate text-ink">{it.label}</span>
            <span className="shrink-0 tabular text-ink-2">{format(it.value)}</span>
          </div>
          {it.sub && <p className="truncate text-[12px] text-ink-3">{it.sub}</p>}
          <svg width="100%" height="6" aria-hidden="true" className="mt-1.5 block">
            <rect width="100%" height="6" rx="3" fill="var(--surface-3)" />
            <rect width={`${Math.max(1, (it.value / max) * 100)}%`} height="6" rx="3" fill={color} />
          </svg>
        </li>
      ))}
    </ol>
  );
}

/* ─── Panel with a table view ──────────────────────────────────────── */

export interface TableView {
  head: string[];
  rows: ReactNode[][];
}

export function DataTableView({ table, className }: { table: TableView; className?: string }) {
  if (table.rows.length === 0) return <EmptyState title="No data for this period." className="py-10" />;
  return (
    <div className={clsx('max-h-80 overflow-auto rounded-xl ring-1 ring-line', className)}>
      <table className="w-full border-collapse text-left text-[13px]">
        <thead className="sticky top-0 bg-surface-2">
          <tr>
            {table.head.map((h, i) => (
              <th key={h} scope="col" className={clsx('px-3 py-2 font-mono text-[11px] font-normal uppercase tracking-[0.12em] text-ink-3', i > 0 && 'text-right')}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((r, ri) => (
            <tr key={ri} className="border-t border-line">
              {r.map((cell, ci) => (
                <td key={ci} className={clsx('px-3 py-1.5 text-ink-2', ci > 0 && 'text-right tabular')}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ChartPanel({
  title,
  hint,
  table,
  actions,
  children,
  className,
}: {
  title: ReactNode;
  hint?: ReactNode;
  table?: TableView;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <Card className={clsx('min-w-0', className)}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[16px] font-medium tracking-tight text-ink">{title}</h2>
          {hint && <p className="mt-1 text-[13px] leading-relaxed text-ink-3">{hint}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {actions}
          {table && (
            <IconButton label={asTable ? 'Show as chart' : 'Show as table'} aria-pressed={asTable} onClick={() => setAsTable((v) => !v)}>
              {asTable ? <BarChart3 className="size-4" /> : <Table2 className="size-4" />}
            </IconButton>
          )}
        </div>
      </div>
      {asTable && table ? <DataTableView table={table} /> : children}
    </Card>
  );
}
