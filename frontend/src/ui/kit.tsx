/**
 * Shared building blocks for the working screens (account, writing, admin).
 * Same tokens and shapes as the reader: one dark ground, the logo blue as the
 * only saturated colour, Geist text, serif titles, mono eyebrows, pill buttons.
 *
 * Keep these dumb: no data fetching, no routing. Pages compose them.
 */
import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { AlertTriangle, ChevronLeft, ChevronRight, Inbox, Loader2, Search, X } from 'lucide-react';
import clsx from 'clsx';

/* ─── Type ─────────────────────────────────────────────────────────── */

export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={clsx('font-mono text-[11px] uppercase tracking-[0.2em] text-signal', className)}>{children}</p>;
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  className,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header className={clsx('flex flex-wrap items-end justify-between gap-4', className)}>
      <div className="min-w-0">
        {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
        <h1 className="display mt-2 text-4xl text-ink sm:text-[2.6rem]">{title}</h1>
        {description && <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-ink-2">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function SectionTitle({ children, hint, className }: { children: ReactNode; hint?: ReactNode; className?: string }) {
  return (
    <div className={clsx('mb-4', className)}>
      <h2 className="text-[17px] font-medium tracking-tight text-ink">{children}</h2>
      {hint && <p className="mt-1 text-[13.5px] leading-relaxed text-ink-3">{hint}</p>}
    </div>
  );
}

/* ─── Buttons ──────────────────────────────────────────────────────── */

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-solid' | 'brand';
export type ButtonSize = 'sm' | 'md' | 'lg';

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-ink text-bg hover:bg-white',
  secondary: 'text-ink-2 ring-1 ring-line-strong hover:bg-surface-2 hover:text-ink',
  ghost: 'text-ink-2 hover:bg-surface-2 hover:text-ink',
  danger: 'text-[#ff8f93] ring-1 ring-danger/40 bg-danger/10 hover:bg-danger/20',
  'danger-solid': 'bg-danger text-white hover:brightness-110',
  brand: 'bg-brand text-white hover:bg-brand-bright',
};
const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-[13px] gap-1.5',
  md: 'h-10 px-4 text-sm gap-2',
  lg: 'h-11 px-5 text-[15px] gap-2',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  busy?: boolean;
  icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', busy, icon, className, children, disabled, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={clsx(
        'pressable inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-full font-medium transition-[background-color,color,box-shadow,filter] duration-150 disabled:cursor-not-allowed disabled:opacity-55',
        BUTTON_VARIANTS[variant],
        BUTTON_SIZES[size],
        className,
      )}
      {...rest}
    >
      {busy ? <Loader2 className="size-4 animate-spin" /> : icon}
      {children}
    </button>
  );
});

export function IconButton({
  label,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={clsx(
        'pressable grid size-8 shrink-0 place-items-center rounded-full text-ink-3 transition-colors duration-150 hover:bg-surface-2 hover:text-ink disabled:opacity-50',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

/* ─── Fields ───────────────────────────────────────────────────────── */

export const fieldClass =
  'w-full rounded-xl bg-surface-2 px-3.5 text-[15px] text-ink outline-none ring-1 ring-line transition-shadow duration-150 placeholder:text-ink-3 focus:ring-2 focus:ring-brand-bright disabled:opacity-60';

function FieldShell({
  label,
  hint,
  error,
  htmlFor,
  children,
  className,
  trailing,
}: {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  htmlFor?: string;
  children: ReactNode;
  className?: string;
  trailing?: ReactNode;
}) {
  return (
    <div className={clsx('block', className)}>
      {(label || trailing) && (
        <div className="mb-1.5 flex items-baseline justify-between gap-3">
          {label && (
            <label htmlFor={htmlFor} className="text-[13px] text-ink-2">
              {label}
            </label>
          )}
          {trailing && <span className="text-[12px] text-ink-3">{trailing}</span>}
        </div>
      )}
      {children}
      {error ? (
        <p role="alert" className="mt-1.5 text-[12.5px] text-danger">
          {error}
        </p>
      ) : hint ? (
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-3">{hint}</p>
      ) : null}
    </div>
  );
}

type TextFieldProps = InputHTMLAttributes<HTMLInputElement> & {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  trailing?: ReactNode;
  wrapperClassName?: string;
};

export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(function TextField(
  { label, hint, error, trailing, wrapperClassName, className, id, ...rest },
  ref,
) {
  const auto = useId();
  const fid = id ?? auto;
  return (
    <FieldShell label={label} hint={hint} error={error} htmlFor={fid} className={wrapperClassName} trailing={trailing}>
      <input ref={ref} id={fid} aria-invalid={error ? true : undefined} className={clsx(fieldClass, 'h-11', className)} {...rest} />
    </FieldShell>
  );
});

type TextAreaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  trailing?: ReactNode;
  wrapperClassName?: string;
};

export const TextArea = forwardRef<HTMLTextAreaElement, TextAreaProps>(function TextArea(
  { label, hint, error, trailing, wrapperClassName, className, id, rows = 4, ...rest },
  ref,
) {
  const auto = useId();
  const fid = id ?? auto;
  return (
    <FieldShell label={label} hint={hint} error={error} htmlFor={fid} className={wrapperClassName} trailing={trailing}>
      <textarea
        ref={ref}
        id={fid}
        rows={rows}
        aria-invalid={error ? true : undefined}
        className={clsx(fieldClass, 'py-2.5 leading-relaxed', className)}
        {...rest}
      />
    </FieldShell>
  );
});

type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  wrapperClassName?: string;
  options?: { value: string; label: ReactNode; disabled?: boolean }[];
};

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { label, hint, error, wrapperClassName, className, id, options, children, ...rest },
  ref,
) {
  const auto = useId();
  const fid = id ?? auto;
  return (
    <FieldShell label={label} hint={hint} error={error} htmlFor={fid} className={wrapperClassName}>
      <select ref={ref} id={fid} className={clsx(fieldClass, 'h-11 cursor-pointer pr-8', className)} {...rest}>
        {options
          ? options.map((o) => (
              <option key={o.value} value={o.value} disabled={o.disabled}>
                {o.label as string}
              </option>
            ))
          : children}
      </select>
    </FieldShell>
  );
});

export function Checkbox({
  label,
  hint,
  checked,
  onChange,
  disabled,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={clsx('flex items-start gap-3', className)}>
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 size-4 shrink-0 cursor-pointer accent-[var(--brand-bright)]"
      />
      <label htmlFor={id} className="cursor-pointer text-sm text-ink-2">
        <span className="text-ink">{label}</span>
        {hint && <span className="mt-0.5 block text-[12.5px] text-ink-3">{hint}</span>}
      </label>
    </div>
  );
}

/** An on/off switch with a label, for settings. */
export function Switch({
  label,
  hint,
  checked,
  onChange,
  disabled,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={clsx('flex items-start justify-between gap-4', className)}>
      <label htmlFor={id} className="min-w-0 cursor-pointer">
        <span className="block text-sm text-ink">{label}</span>
        {hint && <span className="mt-0.5 block text-[12.5px] leading-relaxed text-ink-3">{hint}</span>}
      </label>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={clsx(
          'relative mt-0.5 h-6 w-10 shrink-0 rounded-full transition-colors duration-200 disabled:opacity-50',
          checked ? 'bg-brand' : 'bg-surface-3 ring-1 ring-line-strong',
        )}
      >
        <span
          className={clsx(
            'absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform duration-200 [transition-timing-function:var(--ease-out)]',
            checked && 'translate-x-4',
          )}
        />
      </button>
    </div>
  );
}

export function SearchInput({
  value,
  onChange,
  placeholder = 'Search',
  className,
  debounceMs = 250,
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
  debounceMs?: number;
  autoFocus?: boolean;
}) {
  const [draft, setDraft] = useState(value);
  const first = useRef(true);
  useEffect(() => setDraft(value), [value]);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = window.setTimeout(() => {
      if (draft !== value) onChange(draft);
    }, debounceMs);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);
  return (
    <div className={clsx('relative', className)}>
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
      <input
        type="search"
        value={draft}
        autoFocus={autoFocus}
        onChange={(e) => setDraft(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className={clsx(fieldClass, 'h-10 pl-9 text-sm')}
      />
    </div>
  );
}

/* ─── Surfaces ─────────────────────────────────────────────────────── */

export function Card({
  children,
  className,
  padded = true,
  as: Tag = 'section',
}: {
  children: ReactNode;
  className?: string;
  padded?: boolean;
  as?: 'section' | 'div' | 'article' | 'aside';
}) {
  return (
    <Tag className={clsx('rounded-2xl bg-surface ring-1 ring-line shadow-[var(--shadow)]', padded && 'p-5 sm:p-6', className)}>
      {children}
    </Tag>
  );
}

export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'brand';

const TONES: Record<Tone, string> = {
  neutral: 'bg-surface-3 text-ink-2',
  success: 'bg-[#3ccf91]/14 text-[#7ee2b5]',
  warning: 'bg-[#f5b544]/14 text-[#f8cd7c]',
  danger: 'bg-danger/14 text-[#ff8f93]',
  brand: 'bg-brand/18 text-signal',
};

export function Badge({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 font-mono text-[11px] tracking-[0.04em]',
        TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Map common status words from the API to badge tones. */
export function statusTone(status: string | null | undefined): Tone {
  const s = String(status || '').toLowerCase();
  if (/^(published|approved|active|open|resolved|enabled|accepted|online|success|completed)$/.test(s)) return 'success';
  if (/^(draft|pending|muted|review|in_progress|waiting|warning|awaiting)$/.test(s)) return 'warning';
  if (/^(hidden|banned|rejected|deleted|blocked|failed|error|closed_rejected|suspended|spam)$/.test(s)) return 'danger';
  if (/^(scheduled|new|info)$/.test(s)) return 'brand';
  return 'neutral';
}

export function StatTile({
  label,
  value,
  hint,
  icon,
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  className?: string;
}) {
  return (
    // Phones: icon stacks above the text so a 2-up grid leaves room for the number.
    <Card className={clsx('flex flex-col items-start gap-3 sm:flex-row sm:gap-4', className)}>
      {icon && <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand/15 text-signal">{icon}</div>}
      <div className="w-full min-w-0 sm:w-auto">
        <p className="break-words font-mono text-[11px] uppercase tracking-[0.16em] text-ink-3">{label}</p>
        <p className="mt-1 break-words text-[24px] font-medium leading-none tracking-tight text-ink tabular sm:text-[28px]">{value}</p>
        {hint && <p className="mt-1.5 break-words text-[12.5px] text-ink-3">{hint}</p>}
      </div>
    </Card>
  );
}

/* ─── States ───────────────────────────────────────────────────────── */

export function Spinner({ className, label = 'Loading' }: { className?: string; label?: string }) {
  return <Loader2 role="status" aria-label={label} className={clsx('size-5 animate-spin text-ink-3', className)} />;
}

export function LoadingBlock({ rows = 4, className }: { rows?: number; className?: string }) {
  return (
    <div className={clsx('animate-pulse space-y-3', className)} aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-10 rounded-xl bg-surface-2" style={{ opacity: 1 - i * 0.12 }} />
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  children,
  icon,
  action,
  className,
}: {
  title: ReactNode;
  children?: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={clsx('flex flex-col items-center justify-center px-6 py-14 text-center', className)}>
      <div className="grid size-11 place-items-center rounded-2xl bg-surface-2 text-ink-3">{icon ?? <Inbox className="size-5" />}</div>
      <p className="mt-4 text-[15px] text-ink">{title}</p>
      {children && <p className="mt-1 max-w-sm text-[13.5px] leading-relaxed text-ink-3">{children}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry, className }: { message: ReactNode; onRetry?: () => void; className?: string }) {
  return (
    <div role="alert" className={clsx('flex flex-col items-center justify-center px-6 py-12 text-center', className)}>
      <div className="grid size-11 place-items-center rounded-2xl bg-danger/12 text-[#ff8f93]">
        <AlertTriangle className="size-5" />
      </div>
      <p className="mt-4 max-w-md text-[14px] text-ink-2">{message}</p>
      {onRetry && (
        <Button className="mt-5" size="sm" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function Notice({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <div
      className={clsx(
        'rounded-xl px-4 py-3 text-[13.5px] leading-relaxed ring-1',
        tone === 'danger' && 'bg-danger/10 text-[#ffb1b4] ring-danger/30',
        tone === 'warning' && 'bg-[#f5b544]/10 text-[#f8cd7c] ring-[#f5b544]/30',
        tone === 'success' && 'bg-[#3ccf91]/10 text-[#7ee2b5] ring-[#3ccf91]/30',
        tone === 'brand' && 'bg-brand/12 text-signal ring-brand/30',
        tone === 'neutral' && 'bg-surface-2 text-ink-2 ring-line',
        className,
      )}
    >
      {children}
    </div>
  );
}

/* ─── Tabs ─────────────────────────────────────────────────────────── */

export function Tabs<T extends string>({
  value,
  onChange,
  items,
  className,
  label = 'Sections',
}: {
  value: T;
  onChange: (v: T) => void;
  items: { value: T; label: ReactNode; count?: number }[];
  className?: string;
  label?: string;
}) {
  return (
    <div role="tablist" aria-label={label} className={clsx('relative flex max-w-full gap-1 overflow-x-auto rounded-full bg-surface p-1 ring-1 ring-line', className)}>
      {items.map((it) => {
        const on = it.value === value;
        return (
          <button
            key={it.value}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(it.value)}
            className={clsx(
              'inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-[13px] transition-colors duration-150',
              on ? 'bg-ink text-bg' : 'text-ink-2 hover:text-ink',
            )}
          >
            {it.label}
            {typeof it.count === 'number' && (
              <span className={clsx('font-mono text-[11px] tabular', on ? 'text-bg/70' : 'text-ink-3')}>{it.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* ─── Table ────────────────────────────────────────────────────────── */

export interface Column<T> {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  className?: string;
  headerClassName?: string;
  /** Hide below this breakpoint to keep small screens readable. */
  hideBelow?: 'sm' | 'md' | 'lg';
}

const HIDE: Record<NonNullable<Column<unknown>['hideBelow']>, string> = {
  sm: 'hidden sm:table-cell',
  md: 'hidden md:table-cell',
  lg: 'hidden lg:table-cell',
};

export function DataTable<T>({
  rows,
  columns,
  rowKey,
  loading,
  error,
  onRetry,
  empty,
  onRowClick,
  selectable,
  selected,
  onSelectedChange,
  className,
  dense,
}: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  loading?: boolean;
  error?: ReactNode;
  onRetry?: () => void;
  empty?: ReactNode;
  onRowClick?: (row: T) => void;
  selectable?: boolean;
  selected?: Set<string>;
  onSelectedChange?: (next: Set<string>) => void;
  className?: string;
  dense?: boolean;
}) {
  const allKeys = useMemo(() => rows.map(rowKey), [rows, rowKey]);
  const allOn = selectable && allKeys.length > 0 && allKeys.every((k) => selected?.has(k));
  const toggleAll = () => {
    if (!onSelectedChange) return;
    onSelectedChange(allOn ? new Set() : new Set(allKeys));
  };
  const toggle = (k: string) => {
    if (!onSelectedChange || !selected) return;
    const next = new Set(selected);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    onSelectedChange(next);
  };
  const pad = dense ? 'px-3 py-2' : 'px-4 py-3';

  return (
    <div className={clsx('overflow-hidden rounded-2xl bg-surface ring-1 ring-line', className)}>
      {/* relative: sr-only (absolute) cells must be clipped by this scroller, not stretch the page. */}
      <div className="relative overflow-x-auto">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-line">
              {selectable && (
                <th className={clsx(pad, 'w-10')}>
                  <input
                    type="checkbox"
                    aria-label="Select all"
                    checked={!!allOn}
                    onChange={toggleAll}
                    className="size-4 cursor-pointer accent-[var(--brand-bright)]"
                  />
                </th>
              )}
              {columns.map((c) => (
                <th
                  key={c.key}
                  scope="col"
                  className={clsx(
                    pad,
                    'whitespace-nowrap font-mono text-[11px] font-normal uppercase tracking-[0.14em] text-ink-3',
                    c.hideBelow && HIDE[c.hideBelow],
                    c.headerClassName,
                  )}
                >
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading && rows.length === 0 ? (
              Array.from({ length: 5 }, (_, i) => (
                <tr key={`sk-${i}`} className="border-b border-line last:border-0">
                  <td colSpan={columns.length + (selectable ? 1 : 0)} className={pad}>
                    <div className="h-5 animate-pulse rounded bg-surface-2" style={{ opacity: 1 - i * 0.15 }} />
                  </td>
                </tr>
              ))
            ) : error ? (
              <tr>
                <td colSpan={columns.length + (selectable ? 1 : 0)}>
                  <ErrorState message={error} onRetry={onRetry} />
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length + (selectable ? 1 : 0)}>{empty ?? <EmptyState title="Nothing here yet" />}</td>
              </tr>
            ) : (
              rows.map((row) => {
                const k = rowKey(row);
                return (
                  <tr
                    key={k}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    className={clsx(
                      'border-b border-line transition-colors duration-100 last:border-0 hover:bg-surface-2/60',
                      onRowClick && 'cursor-pointer',
                      selected?.has(k) && 'bg-brand/8',
                    )}
                  >
                    {selectable && (
                      <td className={pad} onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          aria-label="Select row"
                          checked={!!selected?.has(k)}
                          onChange={() => toggle(k)}
                          className="size-4 cursor-pointer accent-[var(--brand-bright)]"
                        />
                      </td>
                    )}
                    {columns.map((c) => (
                      <td key={c.key} className={clsx(pad, 'align-middle text-ink', c.hideBelow && HIDE[c.hideBelow], c.className)}>
                        {c.cell(row)}
                      </td>
                    ))}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function Pagination({
  page,
  pages,
  total,
  onChange,
  className,
}: {
  page: number;
  pages: number;
  total?: number;
  onChange: (p: number) => void;
  className?: string;
}) {
  if (pages <= 1 && !total) return null;
  return (
    <nav aria-label="Pagination" className={clsx('flex flex-wrap items-center justify-between gap-3 text-sm', className)}>
      <span className="whitespace-nowrap font-mono text-[11px] uppercase tracking-[0.14em] text-ink-3">
        Page {page} of {Math.max(1, pages)}
        {typeof total === 'number' && ` · ${total.toLocaleString()} total`}
      </span>
      <div className="flex items-center gap-1">
        <IconButton label="Previous page" disabled={page <= 1} onClick={() => onChange(page - 1)}>
          <ChevronLeft className="size-4" />
        </IconButton>
        <IconButton label="Next page" disabled={page >= pages} onClick={() => onChange(page + 1)}>
          <ChevronRight className="size-4" />
        </IconButton>
      </div>
    </nav>
  );
}

/* ─── Dialogs ──────────────────────────────────────────────────────── */

export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  size = 'md',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}) {
  const width = { sm: 'w-[min(420px,calc(100vw-24px))]', md: 'w-[min(560px,calc(100vw-24px))]', lg: 'w-[min(760px,calc(100vw-24px))]', xl: 'w-[min(1040px,calc(100vw-24px))]' }[size];
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop fixed inset-0 z-50 bg-black/60" />
        <Dialog.Popup
          className={clsx(
            'dialog-popup fixed left-1/2 top-1/2 z-50 flex max-h-[min(88dvh,900px)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-3xl bg-surface shadow-[var(--shadow-pop)] outline-none',
            width,
          )}
        >
          <div className="flex items-start justify-between gap-4 px-6 pt-6">
            <div className="min-w-0">
              <Dialog.Title className="display text-[1.75rem] text-ink">{title}</Dialog.Title>
              {description && <Dialog.Description className="mt-1 text-[14px] leading-relaxed text-ink-2">{description}</Dialog.Description>}
            </div>
            <Dialog.Close
              aria-label="Close"
              className="pressable -mr-2 grid size-8 shrink-0 place-items-center rounded-full text-ink-3 transition-colors duration-150 hover:bg-surface-2 hover:text-ink"
            >
              <X className="size-4" />
            </Dialog.Close>
          </div>
          {children && <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>}
          {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-6 py-4">{footer}</div>}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

interface ConfirmOptions {
  title: ReactNode;
  body?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  /** Ask for free text (a reason); the value is passed to the resolver. */
  input?: { label: string; placeholder?: string; required?: boolean; multiline?: boolean; defaultValue?: string };
  /** Require typing this exact text to enable the confirm button. */
  typeToConfirm?: string;
}

type ConfirmFn = (opts: ConfirmOptions) => Promise<{ ok: boolean; value: string }>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

/** Wrap a screen once; then `const confirm = useConfirm()` anywhere inside. */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<(ConfirmOptions & { resolve: (r: { ok: boolean; value: string }) => void }) | null>(null);
  const [value, setValue] = useState('');
  const [typed, setTyped] = useState('');

  const confirm = useCallback<ConfirmFn>(
    (opts) =>
      new Promise((resolve) => {
        setValue(opts.input?.defaultValue ?? '');
        setTyped('');
        setState({ ...opts, resolve });
      }),
    [],
  );

  const close = (ok: boolean) => {
    if (!state) return;
    state.resolve({ ok, value });
    setState(null);
  };

  const blocked =
    !!state &&
    ((state.input?.required && !value.trim()) || (state.typeToConfirm != null && typed.trim() !== state.typeToConfirm));

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <Modal
        open={!!state}
        onOpenChange={(o) => {
          if (!o) close(false);
        }}
        size="sm"
        title={state?.title ?? ''}
        description={typeof state?.body === 'string' ? state.body : undefined}
        footer={
          <>
            <Button variant="ghost" onClick={() => close(false)}>
              {state?.cancelLabel ?? 'Cancel'}
            </Button>
            <Button variant={state?.tone === 'danger' ? 'danger-solid' : 'primary'} disabled={blocked} onClick={() => close(true)}>
              {state?.confirmLabel ?? 'Confirm'}
            </Button>
          </>
        }
      >
        {state && (typeof state.body !== 'string' || state.input || state.typeToConfirm) ? (
          <div className="space-y-4">
            {typeof state.body !== 'string' && state.body}
            {state.input &&
              (state.input.multiline ? (
                <TextArea label={state.input.label} placeholder={state.input.placeholder} value={value} onChange={(e) => setValue(e.target.value)} rows={3} />
              ) : (
                <TextField label={state.input.label} placeholder={state.input.placeholder} value={value} onChange={(e) => setValue(e.target.value)} />
              ))}
            {state.typeToConfirm != null && (
              <TextField
                label={
                  <>
                    Type <span className="font-mono text-ink">{state.typeToConfirm}</span> to confirm
                  </>
                }
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoComplete="off"
              />
            )}
          </div>
        ) : null}
      </Modal>
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): ConfirmFn {
  const fn = useContext(ConfirmContext);
  if (!fn) throw new Error('useConfirm outside ConfirmProvider');
  return fn;
}

/* ─── Data hooks ───────────────────────────────────────────────────── */

export interface AsyncState<T> {
  data: T | undefined;
  error: string | null;
  loading: boolean;
  reload: () => void;
  setData: (fn: T | ((prev: T | undefined) => T)) => void;
}

/**
 * Load something when `deps` change. Keeps the previous data while
 * reloading, ignores stale responses, and exposes reload/setData for
 * optimistic updates.
 */
export function useAsync<T>(load: () => Promise<T>, deps: unknown[]): AsyncState<T> {
  const [data, setDataState] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    loadRef
      .current()
      .then((d) => {
        if (alive) setDataState(d);
      })
      .catch((e: unknown) => {
        if (alive) setError(e instanceof Error ? e.message : 'Something went wrong.');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  const setData = useCallback((fn: T | ((prev: T | undefined) => T)) => {
    setDataState((prev) => (typeof fn === 'function' ? (fn as (p: T | undefined) => T)(prev) : fn));
  }, []);
  return { data, error, loading, reload, setData };
}

/** A value that settles `ms` after it stops changing. */
export function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}

/* ─── Small formatting helpers ─────────────────────────────────────── */

export function formatDateTime(v: unknown): string {
  if (v == null || v === '') return '—';
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function formatDate(v: unknown): string {
  if (v == null || v === '') return '—';
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function Avatar({
  src,
  name,
  size = 32,
  className,
}: {
  src?: string | null;
  name: string;
  size?: number;
  className?: string;
}) {
  const [broken, setBroken] = useState(false);
  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
  const style = { width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.38)) };
  if (src && !broken) {
    return (
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        onError={() => setBroken(true)}
        className={clsx('shrink-0 rounded-full object-cover ring-1 ring-line-strong', className)}
        style={style}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={clsx('grid shrink-0 place-items-center rounded-full bg-surface-3 font-medium text-ink-2 ring-1 ring-line-strong', className)}
      style={style}
    >
      {letters || '?'}
    </span>
  );
}
