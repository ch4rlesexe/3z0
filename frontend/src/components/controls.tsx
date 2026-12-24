import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Bookmark, BookmarkCheck } from 'lucide-react';
import clsx from 'clsx';

export const EASE_OUT = [0.23, 1, 0.32, 1] as const;

/* ─── ClipTabs ─────────────────────────────────────────────────────────
   The duplicate-list technique (emil-design-eng, "Tabs with perfect colour
   transitions"): render the tabs twice, style the copy as active, clip the
   copy to the active tab, animate the clip. The text colour change is a
   reveal, so it is perfectly in sync with the pill — no timed colour fade.
─────────────────────────────────────────────────────────────────────── */
export function ClipTabs<T extends string>({
  items,
  value,
  onChange,
  label,
  className,
}: {
  items: readonly { value: T; label: ReactNode }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  className?: string;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const [clip, setClip] = useState('inset(0 100% 0 0 round 999px)');
  const [ready, setReady] = useState(false);

  const measure = useCallback(() => {
    const list = listRef.current;
    const btn = list?.querySelector<HTMLElement>(`[data-value="${CSS.escape(value)}"]`);
    if (!list || !btn) return;
    const left = btn.offsetLeft;
    const right = list.scrollWidth - (btn.offsetLeft + btn.offsetWidth);
    setClip(`inset(0 ${right}px 0 ${left}px round 999px)`);
  }, [value]);

  useLayoutEffect(() => {
    measure();
  }, [measure]);

  useEffect(() => {
    // Enable the transition only after the first measurement, so the pill
    // doesn't sweep in from the left edge on mount.
    const id = requestAnimationFrame(() => setReady(true));
    const ro = new ResizeObserver(measure);
    if (listRef.current) ro.observe(listRef.current);
    document.fonts?.ready.then(measure).catch(() => {});
    return () => {
      cancelAnimationFrame(id);
      ro.disconnect();
    };
  }, [measure]);

  // On narrow screens the list scrolls; glide the chosen tab into view.
  // Compares against the previous value (not a "first run" flag, which StrictMode's
  // double-invoked effects defeat) and scrolls only the strip itself, sideways.
  // scrollIntoView would also scroll the page vertically to reach the tabs.
  const prevValue = useRef(value);
  useEffect(() => {
    if (prevValue.current === value) return;
    prevValue.current = value;
    const strip = listRef.current?.parentElement?.parentElement;
    const btn = listRef.current?.querySelector<HTMLElement>(`[data-value="${CSS.escape(value)}"]`);
    if (!strip || !btn || strip.scrollWidth <= strip.clientWidth) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    strip.scrollTo({
      left: btn.offsetLeft - (strip.clientWidth - btn.offsetWidth) / 2,
      behavior: reduced ? 'auto' : 'smooth',
    });
  }, [value]);

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const idx = items.findIndex((i) => i.value === value);
    const next =
      e.key === 'ArrowRight' ? (idx + 1) % items.length : e.key === 'ArrowLeft' ? (idx - 1 + items.length) % items.length : -1;
    if (next < 0) return;
    e.preventDefault();
    onChange(items[next]!.value);
    listRef.current?.querySelector<HTMLElement>(`[data-value="${CSS.escape(items[next]!.value)}"]`)?.focus();
  };

  const tabClass = 'whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-medium';
  return (
    <div className={clsx('relative -mx-1 overflow-x-auto px-1 [scrollbar-width:none]', className)}>
      <div className="relative w-max">
        <div ref={listRef} role="tablist" aria-label={label} className="flex gap-1">
          {items.map((it) => (
            <button
              key={it.value}
              type="button"
              role="tab"
              aria-selected={it.value === value}
              tabIndex={it.value === value ? 0 : -1}
              data-value={it.value}
              onClick={() => onChange(it.value)}
              onKeyDown={onKeyDown}
              className={clsx(tabClass, 'pressable text-ink-3 transition-colors duration-150 hover:text-ink-2')}
            >
              {it.label}
            </button>
          ))}
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex gap-1"
          style={{
            clipPath: clip,
            transition: ready ? 'clip-path 260ms var(--ease-out)' : 'none',
          }}
        >
          {items.map((it) => (
            <span key={it.value} className={clsx(tabClass, 'bg-ink text-bg')}>
              {it.label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ─── SwapLabel: blur crossfade between two labels ───────────────────
   "Use blur to mask imperfect transitions" — the old and new label read as
   one object morphing instead of two overlapping. Exit faster than enter.
─────────────────────────────────────────────────────────────────────── */
export function SwapLabel({ id, children }: { id: string; children: ReactNode }) {
  const reduce = useReducedMotion();
  return (
    <AnimatePresence mode="popLayout" initial={false}>
      <motion.span
        key={id}
        className="inline-flex items-center gap-1.5"
        initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6, filter: 'blur(4px)' }}
        animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
        exit={reduce ? { opacity: 0, transition: { duration: 0.1 } } : { opacity: 0, y: -6, filter: 'blur(4px)', transition: { duration: 0.14, ease: EASE_OUT } }}
        transition={{ duration: 0.2, ease: EASE_OUT }}
      >
        {children}
      </motion.span>
    </AnimatePresence>
  );
}

/* ─── FollowButton ─────────────────────────────────────────────────── */
export function FollowButton({
  following,
  onToggle,
  size = 'md',
}: {
  following: boolean;
  onToggle: () => void;
  size?: 'sm' | 'md';
}) {
  const [hover, setHover] = useState(false);
  const canHover = typeof window !== 'undefined' && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  const label = following ? (hover && canHover ? 'Unfollow' : 'Following') : 'Follow';
  return (
    <button
      type="button"
      aria-pressed={following}
      onClick={() => {
        onToggle();
        setHover(false);
      }}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      className={clsx(
        'pressable relative inline-grid place-items-center overflow-hidden rounded-full font-medium',
        'transition-[background-color,color,box-shadow] duration-200',
        size === 'sm' ? 'h-8 min-w-[96px] px-3 text-[13px]' : 'h-9 min-w-[112px] px-4 text-sm',
        following
          ? clsx('text-ink ring-1 ring-line-strong', label === 'Unfollow' && 'text-danger ring-danger/40')
          : 'bg-ink text-bg',
      )}
    >
      <SwapLabel id={label}>{label}</SwapLabel>
    </button>
  );
}

/* ─── HoldToDelete ─────────────────────────────────────────────────────
   Asymmetric timing: slow and linear while the user is deciding (1.2s),
   snappy ease-out on release (200ms). clip-path reveal, no layout work.
─────────────────────────────────────────────────────────────────────── */
export function HoldToDelete({ onConfirm, label = 'Hold to delete' }: { onConfirm: () => void; label?: string }) {
  const [holding, setHolding] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const HOLD_MS = 1200;

  const start = () => {
    setHolding(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      setHolding(false);
      onConfirm();
    }, HOLD_MS);
  };
  const cancel = () => {
    setHolding(false);
    window.clearTimeout(timer.current);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <button
      type="button"
      onPointerDown={(e) => {
        if (e.button === 0) start();
      }}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
          e.preventDefault();
          start();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === 'Enter' || e.key === ' ') cancel();
      }}
      onContextMenu={(e) => e.preventDefault()}
      aria-label={`${label}. Press and hold to confirm.`}
      className="pressable relative h-7 select-none overflow-hidden rounded-full px-2.5 text-xs font-medium text-ink-3 ring-1 ring-line-strong"
    >
      <span>{label}</span>
      <span
        aria-hidden="true"
        className="absolute inset-0 grid place-items-center bg-danger text-white"
        style={{
          clipPath: holding ? 'inset(0 0 0 0)' : 'inset(0 100% 0 0)',
          transition: holding ? `clip-path ${HOLD_MS}ms linear` : 'clip-path 200ms var(--ease-out)',
        }}
      >
        {label}
      </span>
    </button>
  );
}

/* ─── BookmarkButton ───────────────────────────────────────────────── */
export function BookmarkButton({
  active,
  onToggle,
  className,
}: {
  active: boolean;
  onToggle: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={active ? 'Remove bookmark' : 'Bookmark'}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onToggle();
      }}
      className={clsx(
        'pressable grid size-9 place-items-center rounded-full transition-colors duration-150',
        active ? 'text-signal' : 'text-ink-3 hover:text-ink',
        className,
      )}
    >
      <SwapLabel id={active ? 'on' : 'off'}>
        {active ? <BookmarkCheck className="size-[18px]" /> : <Bookmark className="size-[18px]" />}
      </SwapLabel>
    </button>
  );
}

/* ─── Reveal: fades and rises once when scrolled into view ─────────── */
export function Reveal({ children, className, delay = 0 }: { children: ReactNode; className?: string; delay?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!('IntersectionObserver' in window)) {
      setShown(true);
      return;
    }
    const io = new IntersectionObserver(
      ([e]) => {
        if (e?.isIntersecting) {
          setShown(true);
          io.disconnect();
        }
      },
      { rootMargin: '0px 0px -8% 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      className={clsx('reveal', shown && 'is-in', className)}
      style={delay ? ({ '--delay': `${delay}ms` } as CSSProperties) : undefined}
    >
      {children}
    </div>
  );
}

/* ─── Small shared pieces ──────────────────────────────────────────── */
export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="whitespace-nowrap rounded-md border border-line-strong bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-ink-3">
      {children}
    </kbd>
  );
}

export function Pill({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={clsx(
        'inline-flex h-6 items-center gap-1.5 rounded-full border border-line px-2.5 text-[12px] font-medium leading-none text-ink-2',
        className,
      )}
    >
      {children}
    </span>
  );
}
