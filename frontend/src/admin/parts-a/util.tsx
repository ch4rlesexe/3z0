/**
 * Small helpers shared by the Part A admin pages (dashboard, users, comments,
 * wall comments, tickets, moderation queue, categories, announcements).
 */
import { useCallback, useMemo, type ReactNode } from 'react';
import clsx from 'clsx';
import { decodeEntities } from '../../lib/format';
import { uploadUrl } from '../../lib/api';
import { useRouter } from '../../lib/router';
import { Pagination } from '../../ui/kit';

/** The API stores user text entity-encoded; React escapes on render, so decode first. */
export function decode(v: unknown): string {
  return v == null ? '' : decodeEntities(String(v));
}

/** DB booleans arrive as true/false, 0/1, '0'/'1' or 't'/'f' depending on the driver. */
export function flag(v: unknown): boolean {
  return v === true || v === 1 || v === '1' || v === 't' || v === 'true';
}

export function toNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export function errMsg(e: unknown, fallback = 'Something went wrong.'): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

export function avatarSrc(v: unknown): string | undefined {
  return uploadUrl(v);
}

/** "temp_ban" → "Temp ban". Sentence case, like the rest of the panel. */
export function humanize(v: unknown): string {
  const s = String(v ?? '')
    .replace(/[_.-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  return s ? s[0]!.toUpperCase() + s.slice(1) : '';
}

export function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n).trimEnd()}…` : s;
}

export function inFuture(v: unknown): boolean {
  if (v == null || v === '') return false;
  const t = new Date(String(v)).getTime();
  return Number.isFinite(t) && t > Date.now();
}

/** Only hex and rgb() colours from the roles table reach a style property. */
export function safeColor(v: unknown, fallback = '#64748b'): string {
  const c = String(v ?? '').trim();
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(c)) return c;
  if (/^rgba?\([\d\s.,%]+\)$/i.test(c)) return c;
  return fallback;
}

/* ─── URL query state ──────────────────────────────────────────────── */

export type QueryPatch = Record<string, string | number | null | undefined>;

/**
 * Filters and the page number live in the query string, so a refresh or a
 * shared link lands on the same view. Writes replace the history entry.
 */
export function useQueryState() {
  const { search, replaceSearch } = useRouter();
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const set = useCallback(
    (patch: QueryPatch) => {
      const next = new URLSearchParams(window.location.search);
      for (const [k, v] of Object.entries(patch)) {
        if (v == null || v === '') next.delete(k);
        else next.set(k, String(v));
      }
      const s = next.toString();
      replaceSearch(s ? `?${s}` : '');
    },
    [replaceSearch],
  );
  const get = useCallback((k: string, d = '') => params.get(k) ?? d, [params]);
  const getInt = useCallback(
    (k: string, d: number, allowed?: number[]) => {
      const n = parseInt(params.get(k) ?? '', 10);
      if (!Number.isFinite(n) || n < 1) return d;
      if (allowed && !allowed.includes(n)) return d;
      return n;
    },
    [params],
  );
  /** A comma-separated id list, e.g. ?userId=3,9. */
  const getList = useCallback(
    (k: string) =>
      (params.get(k) ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter((s) => /^\d+$/.test(s)),
    [params],
  );
  return { params, get, getInt, getList, set };
}

/* ─── Small UI pieces ──────────────────────────────────────────────── */

export const PAGE_SIZES = [10, 20, 50, 100];

/** Pagination plus a per-page selector, under a list. */
export function ListFooter({
  page,
  pages,
  total,
  limit,
  sizes = PAGE_SIZES,
  onPage,
  onLimit,
  className,
}: {
  page: number;
  pages: number;
  total: number;
  limit: number;
  sizes?: number[];
  onPage: (p: number) => void;
  onLimit: (n: number) => void;
  className?: string;
}) {
  return (
    <div className={clsx('flex flex-wrap items-center justify-between gap-3', className)}>
      <label className="flex items-center gap-2 text-[13px] text-ink-3">
        Per page
        <select
          value={limit}
          onChange={(e) => onLimit(Number(e.target.value))}
          className="h-8 cursor-pointer rounded-lg bg-surface-2 px-2 text-[13px] text-ink outline-none ring-1 ring-line focus:ring-2 focus:ring-brand-bright"
        >
          {sizes.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <Pagination page={page} pages={pages} total={total} onChange={onPage} className="flex-1 sm:flex-none" />
    </div>
  );
}

/** A compact labelled native select for filter rows. */
export function FilterSelect({
  label,
  value,
  onChange,
  options,
  className,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  className?: string;
}) {
  return (
    <label className={clsx('flex min-w-0 flex-col gap-1', className)}>
      <span className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-ink-3">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-10 w-full cursor-pointer rounded-xl bg-surface-2 px-3 pr-8 text-sm text-ink outline-none ring-1 ring-line transition-shadow duration-150 focus:ring-2 focus:ring-brand-bright"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** A label above any filter control, matching FilterSelect. */
export function FilterField({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={clsx('flex min-w-0 flex-col gap-1', className)}>
      <span className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-ink-3" aria-hidden="true">
        {label}
      </span>
      {children}
    </div>
  );
}

/** A role name with its colour as a dot. */
export function RoleBadge({ name, color, system }: { name: string; color?: unknown; system?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-surface-3 px-2 py-0.5 font-mono text-[11px] text-ink-2">
      <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: safeColor(color) }} aria-hidden="true" />
      {name}
      {system && <span className="text-ink-3">· system</span>}
    </span>
  );
}

/** Format a Date as local wall time, "YYYY-MM-DD HH:MM:SS". */
export function toLocalSql(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** A stored date as the value of a datetime-local input (local time). */
export function toInputLocal(v: unknown): string {
  if (v == null || v === '') return '';
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) return '';
  return toLocalSql(d).slice(0, 16).replace(' ', 'T');
}

/** A datetime-local input value back to a Date (the browser reads it as local time). */
export function fromInputLocal(v: string): Date | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}
