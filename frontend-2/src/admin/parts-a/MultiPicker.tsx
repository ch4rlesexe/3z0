/**
 * Pick several users or posts to filter a list by. The choice is a draft
 * while the popup is open and is applied when it closes, so ticking five
 * names costs one list reload, not five (the admin list endpoints share a
 * 25-requests-a-minute limit).
 */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Popover } from '@base-ui/react/popover';
import clsx from 'clsx';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { adminGet, qs } from '../api';
import { Spinner } from '../../ui/kit';
import { decode, errMsg } from './util';

export type PickerKind = 'users' | 'posts';

export interface PickerOption {
  id: string;
  label: string;
  sub?: string;
}

const cache = new Map<string, { at: number; data: PickerOption[] }>();
const TTL = 60_000;

async function fetchOptions(kind: PickerKind, q: string): Promise<PickerOption[]> {
  const url =
    kind === 'users'
      ? `/api/admin/users${qs({ limit: q ? 100 : 50, search: q, sort: 'newest' })}`
      : `/api/admin/posts${qs({ limit: 50, search: q })}`;
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < TTL) return hit.data;
  const d = await adminGet<{ users?: Record<string, unknown>[]; posts?: Record<string, unknown>[] }>(url);
  const data: PickerOption[] =
    kind === 'users'
      ? (d.users ?? []).map((u) => ({
          id: String(u.id),
          label: decode(u.username),
          sub: decode(u.display_name || [u.first_name, u.last_name].filter(Boolean).join(' ')) || undefined,
        }))
      : (d.posts ?? []).map((p) => ({ id: String(p.id), label: decode(p.title) || 'Untitled', sub: decode(p.slug) || undefined }));
  cache.set(url, { at: Date.now(), data });
  return data;
}

export function MultiPicker({
  kind,
  label,
  value,
  onChange,
  className,
}: {
  kind: PickerKind;
  /** e.g. "Posts"; used for the button and screen readers. */
  label: string;
  value: string[];
  onChange: (ids: string[]) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string[]>(value);
  const [find, setFind] = useState('');
  const [options, setOptions] = useState<PickerOption[]>([]);
  const [known, setKnown] = useState<Map<string, PickerOption>>(new Map());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const noun = kind === 'users' ? 'user' : 'post';

  const remember = (opts: PickerOption[]) =>
    setKnown((prev) => {
      const next = new Map(prev);
      for (const o of opts) next.set(o.id, o);
      return next;
    });

  // Names for ids that arrived in the URL, so the button can say who is picked.
  const valueKey = value.join(',');
  useEffect(() => {
    if (!value.length || value.every((id) => known.has(id))) return;
    let alive = true;
    fetchOptions(kind, '')
      .then((opts) => alive && remember(opts))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, valueKey]);

  // Options: the recent list, or a server search from 3 characters (users and posts both search server-side).
  const q = find.trim();
  useEffect(() => {
    if (!open) return;
    let alive = true;
    const remote = q.length >= 3 ? q : '';
    const t = window.setTimeout(
      () => {
        setLoading(true);
        setError(null);
        fetchOptions(kind, remote)
          .then((opts) => {
            if (!alive) return;
            setOptions(opts);
            remember(opts);
          })
          .catch((e) => alive && setError(errMsg(e, `Could not load ${noun}s.`)))
          .finally(() => alive && setLoading(false));
      },
      remote ? 400 : 0,
    );
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, kind, q.length >= 3 ? q : '']);

  const needle = q.toLowerCase();
  const filtered =
    needle.length >= 2
      ? options.filter((o) => o.label.toLowerCase().includes(needle) || (o.sub ?? '').toLowerCase().includes(needle))
      : options;
  // Picked items stay at the top even when the current list doesn't include them.
  const pickedFirst: PickerOption[] = [
    ...draft.map((id) => known.get(id) ?? { id, label: `${kind === 'users' ? 'User' : 'Post'} #${id}` }),
    ...filtered.filter((o) => !draft.includes(o.id)),
  ];

  const toggle = (id: string) => setDraft((d) => (d.includes(id) ? d.filter((x) => x !== id) : [...d, id]));
  const commit = (ids: string[]) => {
    if (ids.join(',') !== value.join(',')) onChange(ids);
  };
  const onOpenChange = (o: boolean) => {
    setOpen(o);
    if (o) setDraft(value);
    else {
      commit(draft);
      setFind('');
    }
  };

  const move = (from: HTMLElement | null, dir: 1 | -1) => {
    const items = [...(list.current?.querySelectorAll<HTMLElement>('[data-opt]') ?? [])];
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

  const summary =
    value.length === 0
      ? `All ${label.toLowerCase()}`
      : value.length === 1
        ? (known.get(value[0]!)?.label ?? `1 ${noun}`)
        : `${value.length} ${noun}s`;

  return (
    <div className={clsx('flex min-w-0', className)}>
      <Popover.Root open={open} onOpenChange={onOpenChange}>
        <Popover.Trigger
          aria-label={`${label}: ${summary}. Change`}
          className={clsx(
            'pressable flex h-10 min-w-0 flex-1 items-center gap-2 rounded-xl bg-surface-2 px-3 text-left text-sm outline-none ring-1 transition-shadow duration-150 focus-visible:ring-2 focus-visible:ring-brand-bright',
            value.length ? 'text-ink ring-signal/45' : 'text-ink-2 ring-line',
            value.length && 'rounded-r-none',
          )}
        >
          <span className="min-w-0 flex-1 truncate">{summary}</span>
          <ChevronDown className="size-4 shrink-0 text-ink-3" aria-hidden="true" />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner sideOffset={6} align="start" className="z-50">
            <Popover.Popup
              initialFocus={input}
              className="popup w-[min(20rem,calc(100vw-2rem))] overflow-hidden rounded-xl bg-surface shadow-[var(--shadow-pop)] outline-none ring-1 ring-line-strong"
            >
              <div className="border-b border-line p-1.5">
                <label className="flex h-9 items-center gap-2 rounded-lg px-2.5 focus-within:bg-surface-2">
                  <Search className="size-3.5 shrink-0 text-ink-3" aria-hidden="true" />
                  <span className="sr-only">Find a {noun}</span>
                  <input
                    ref={input}
                    value={find}
                    onChange={(e) => setFind(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        move(null, 1);
                      }
                    }}
                    placeholder={kind === 'users' ? 'Find a user' : 'Find a post'}
                    autoComplete="off"
                    spellCheck={false}
                    className="min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-3"
                  />
                  {loading && <Spinner className="size-3.5" />}
                </label>
              </div>
              <div ref={list} role="group" aria-label={label} className="thin-scroll max-h-72 overflow-y-auto p-1.5">
                {error ? (
                  <p role="alert" className="px-2.5 py-3 text-[13px] text-[#ff8f93]">
                    {error}
                  </p>
                ) : pickedFirst.length === 0 ? (
                  <p className="px-2.5 py-3 text-[13px] text-ink-3">{loading ? 'Loading…' : `No ${noun}s match.`}</p>
                ) : (
                  pickedFirst.map((o) => {
                    const on = draft.includes(o.id);
                    return (
                      <button
                        key={o.id}
                        type="button"
                        data-opt=""
                        aria-pressed={on}
                        onClick={() => toggle(o.id)}
                        onKeyDown={onItemKey}
                        className={clsx(
                          'grid w-full grid-cols-[1rem_minmax(0,1fr)] items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13.5px] outline-none hover:bg-surface-2 focus-visible:bg-surface-2',
                          on ? 'text-ink' : 'text-ink-2',
                        )}
                      >
                        <span className="text-signal">{on && <Check className="size-3.5" strokeWidth={2.5} aria-hidden="true" />}</span>
                        <span className="min-w-0">
                          <span className="block truncate">{o.label}</span>
                          {o.sub && <span className="block truncate text-[12px] text-ink-3">{o.sub}</span>}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-line p-1.5">
                <button
                  type="button"
                  onClick={() => setDraft([])}
                  disabled={!draft.length}
                  className="h-8 rounded-lg px-2.5 text-[13px] text-ink-3 hover:bg-surface-2 hover:text-ink disabled:opacity-40"
                >
                  Clear
                </button>
                <span className="font-mono text-[11px] text-ink-3">{draft.length} picked</span>
                <button
                  type="button"
                  onClick={() => onOpenChange(false)}
                  className="h-8 rounded-full bg-ink px-3 text-[13px] font-medium text-bg hover:bg-white"
                >
                  Apply
                </button>
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      {value.length > 0 && (
        <button
          type="button"
          onClick={() => onChange([])}
          aria-label={`Clear the ${label.toLowerCase()} filter`}
          title="Clear"
          className="pressable -ml-px grid h-10 w-9 shrink-0 place-items-center rounded-r-xl bg-surface-2 text-ink-3 ring-1 ring-signal/45 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-bright"
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
