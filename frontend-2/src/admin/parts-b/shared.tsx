/**
 * Helpers shared by the analytics, log, roles, settings, terminal and
 * contributor pages: loose-JSON readers, number and date formatting, query
 * string state, and a few small display pieces.
 */
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Check, Copy, Lock } from 'lucide-react';
import { toast } from 'sonner';
import clsx from 'clsx';
import { useRouter } from '../../lib/router';
import { Badge, IconButton, Notice, Select, type Tone } from '../../ui/kit';

export type Raw = Record<string, unknown>;

/* ─── Reading the API's loosely typed JSON ─────────────────────────── */

/** A finite number, or 0. Postgres sends counts as strings. */
export const num = (v: unknown): number => {
  const x = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
};
export const txt = (v: unknown, d = ''): string => (typeof v === 'string' ? v : v == null ? d : String(v));
export const rows = (v: unknown): Raw[] =>
  Array.isArray(v) ? v.filter((x): x is Raw => !!x && typeof x === 'object' && !Array.isArray(x)) : [];
export const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {});

export function errorText(e: unknown, fallback = 'Something went wrong.'): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&#x27;': "'",
  '&#x2F;': '/',
  '&#47;': '/',
};
/** The server HTML-escapes some names (sanitize-html); React escapes again, so undo it for display. */
export function decodeEntities(v: string): string {
  return v.replace(/&(amp|lt|gt|quot|#39|#x27|#x2F|#47);/g, (m) => ENTITIES[m] ?? m);
}

/** JSON columns arrive as objects (mysql2, pg) or as strings (older drivers). */
export function parseJson(v: unknown): unknown {
  if (typeof v !== 'string') return v;
  const t = v.trim();
  if (!t || !/^[[{"]/.test(t)) return v;
  try {
    return JSON.parse(t);
  } catch {
    return v;
  }
}

/* ─── Numbers ──────────────────────────────────────────────────────── */

export const fmtInt = (v: number): string => Math.round(v).toLocaleString();
export const fmtNum = (v: number, digits = 1): string => v.toLocaleString(undefined, { maximumFractionDigits: digits });
export const fmtPct = (v: number): string => `${v.toFixed(1)}%`;

/** "45s", "3m 20s", "1h 05m". */
export function fmtSeconds(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`;
}

/** "42m", "3h 12m", "2d 4h". */
export function fmtMinutes(min: number): string {
  const m = Math.max(0, Math.round(min));
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h ${m % 60}m`;
  return `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`;
}

/* ─── Days ─────────────────────────────────────────────────────────── */

const pad2 = (v: number) => String(v).padStart(2, '0');
export const dayKey = (d: Date): string => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

export function keyToDate(key: string): Date | null {
  const m = key.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/**
 * A server DATE value as "YYYY-MM-DD". Drivers serialise DATE as the
 * server's local midnight in ISO form; exact UTC midnight means the server
 * runs on UTC, so the date part is already right.
 */
export function toDayKey(v: unknown): string | null {
  if (v == null || v === '') return null;
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d{4}-\d{2}-\d{2}T00:00:00(\.000)?Z$/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : dayKey(d);
}

/** Every day of the last `days` days (ending today), widened to include any extra keys. */
export function dayRange(days: number, extra: (string | null)[] = []): string[] {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  let first = new Date(today);
  first.setDate(first.getDate() - (Math.max(1, days) - 1));
  let last = today;
  for (const k of extra) {
    const d = k ? keyToDate(k) : null;
    if (!d) continue;
    if (d < first) first = d;
    if (d > last) last = d;
  }
  const out: string[] = [];
  for (let d = new Date(first); d <= last && out.length < 800; d.setDate(d.getDate() + 1)) out.push(dayKey(d));
  return out;
}

const dayShort = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const dayLong = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
export const fmtDayShort = (key: string): string => {
  const d = keyToDate(key);
  return d ? dayShort.format(d) : key;
};
export const fmtDayLong = (key: string): string => {
  const d = keyToDate(key);
  return d ? dayLong.format(d) : key;
};

/** Sum values per day key, then lay them on a dense day axis (missing days count as 0). */
export function densify(points: { key: string | null; values: number[] }[], days: number, width: number) {
  const map = new Map<string, number[]>();
  for (const p of points) {
    if (!p.key) continue;
    const cur = map.get(p.key) ?? Array.from({ length: width }, () => 0);
    p.values.forEach((v, i) => (cur[i] = (cur[i] ?? 0) + v));
    map.set(p.key, cur);
  }
  const labels = dayRange(days, [...map.keys()]);
  const series = Array.from({ length: width }, (_, i) => labels.map((k) => map.get(k)?.[i] ?? 0));
  return { labels, series };
}

/* ─── Query-string state ───────────────────────────────────────────── */

/**
 * Filters and page numbers live in the URL so refresh and back keep them.
 * `defaults` must be a stable (module-level) object.
 */
export function useQueryState<K extends string>(defaults: Readonly<Record<K, string>>) {
  const { search, replaceSearch } = useRouter();
  const values = useMemo(() => {
    const p = new URLSearchParams(search);
    const out = { ...defaults } as Record<K, string>;
    for (const k of Object.keys(defaults) as K[]) {
      const v = p.get(k);
      if (v != null) out[k] = v;
    }
    return out;
  }, [search, defaults]);
  const set = useCallback(
    (patch: Partial<Record<K, string | number | null | undefined>>) => {
      const p = new URLSearchParams(window.location.search);
      for (const [k, v] of Object.entries(patch) as [K, string | number | null | undefined][]) {
        const s = v == null ? '' : String(v);
        if (s === '' || s === defaults[k]) p.delete(k);
        else p.set(k, s);
      }
      const q = p.toString();
      replaceSearch(q ? `?${q}` : '');
    },
    [defaults, replaceSearch],
  );
  return [values, set] as const;
}

/** A positive page number from the query string. */
export const pageParam = (v: string): number => Math.max(1, Math.floor(Number(v)) || 1);

/* ─── Small display pieces ─────────────────────────────────────────── */

export const PERIODS = [
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
  { value: '365', label: 'Last 12 months' },
];

export function PeriodSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Select
      aria-label="Period"
      value={PERIODS.some((p) => p.value === value) ? value : '30'}
      onChange={(e) => onChange(e.target.value)}
      options={PERIODS}
      className="h-10 w-auto text-sm"
    />
  );
}

export function CopyButton({ text, label = 'Copy', className }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      toast.success('Copied to the clipboard');
      window.setTimeout(() => setDone(false), 1600);
    } catch {
      toast.error('Could not copy. Select the text and copy it yourself.');
    }
  };
  return (
    <IconButton label={done ? 'Copied' : label} onClick={copy} className={className}>
      {done ? <Check className="size-4 text-[#7ee2b5]" /> : <Copy className="size-4" />}
    </IconButton>
  );
}

/** A definition list for detail dialogs. */
export function DetailList({ items, className }: { items: [ReactNode, ReactNode][]; className?: string }) {
  return (
    <dl className={clsx('grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-[minmax(120px,auto)_1fr]', className)}>
      {items.map(([k, v], i) => (
        <div key={i} className="contents">
          <dt className="font-mono text-[11px] uppercase tracking-[0.14em] text-ink-3 sm:pt-0.5">{k}</dt>
          <dd className="-mt-2 min-w-0 break-words text-[14px] text-ink sm:mt-0">{v ?? <span className="text-ink-3">—</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

export function JsonBlock({ value }: { value: unknown }) {
  const p = parseJson(value);
  if (p == null || p === '' || (typeof p === 'object' && Object.keys(p as object).length === 0)) {
    return <span className="text-ink-3">—</span>;
  }
  const text = typeof p === 'string' ? p : JSON.stringify(p, null, 2);
  return (
    <div className="relative">
      <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-bg p-3 pr-10 font-mono text-[12.5px] leading-relaxed text-ink-2 ring-1 ring-line">
        {text}
      </pre>
      <CopyButton text={text} label="Copy details" className="absolute right-1.5 top-1.5" />
    </div>
  );
}

/** One line from a JSON details value, for table cells. */
export function jsonSummary(value: unknown, max = 70): string {
  const p = parseJson(value);
  if (p == null || p === '') return '';
  let s: string;
  if (typeof p === 'string') s = p;
  else if (typeof p === 'object') {
    s = Object.entries(p as Raw)
      .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') || '—' : typeof v === 'object' && v ? JSON.stringify(v) : String(v)}`)
      .join(' · ');
  } else s = String(p);
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

export const humanize = (v: string): string => v.replace(/[_.]+/g, ' ').trim();

/** Tone for a logged action name (bans red, warnings amber, reversals green). */
export function actionTone(type: string): Tone {
  const a = type.toLowerCase();
  if (/(^|_)(un(ban|mute|lock|archive|hide)|reactivat|approved|shown|enabled|success|verified|unlocked)/.test(a)) return 'success';
  if (/(ban|delete|failed|locked|reject|hidden|hide|purge|removed|disable|deactivat)/.test(a)) return 'danger';
  if (/(warn|mute|temp|clear|reset|lockdown|maintenance|archived)/.test(a)) return 'warning';
  if (/(created|added|updated|promoted|assigned|responded|renamed|published|edited)/.test(a)) return 'brand';
  return 'neutral';
}

export function ActionBadge({ type }: { type: string }) {
  if (!type) return <span className="text-ink-3">—</span>;
  return <Badge tone={actionTone(type)}>{type}</Badge>;
}

/** "Display name (@user)", "@user", "#12" or "—". */
export function personLabel(username: unknown, displayName: unknown, id?: unknown): string {
  const u = decodeEntities(txt(username));
  const d = decodeEntities(txt(displayName));
  if (u && d && d !== u) return `${d} (@${u})`;
  if (u) return `@${u}`;
  if (d) return d;
  const i = txt(id);
  return i ? `#${i}` : '—';
}

export function LockedNotice({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <Notice tone="warning" className={clsx('flex items-start gap-2.5', className)}>
      <Lock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </Notice>
  );
}

/** Truncated cell text with the full value in a tooltip. */
export function Clip({ text, className }: { text: string; className?: string }) {
  if (!text) return <span className="text-ink-3">—</span>;
  return (
    <span title={text} className={clsx('block max-w-[28rem] truncate', className)}>
      {text}
    </span>
  );
}

/** Mirrors lib/admin-moderation-guards.js: granting these needs admin.superuser. */
export const PRIVILEGED_PERMISSIONS = new Set([
  'admin.access',
  'admin.terminal',
  'admin.superuser',
  'users.manage_roles',
  'roles.manage',
  'settings.manage',
  'settings.manage_secret',
]);
export const PROTECTED_ROLE_NAMES = new Set(['admin', 'super_admin', 'owner', 'staff']);
