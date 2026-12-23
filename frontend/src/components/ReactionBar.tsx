import { useMemo } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import NumberFlow from '@number-flow/react';
import clsx from 'clsx';
import { REACTIONS } from '../lib/types';
import type { useReactions } from '../lib/hooks';
import { pluralize } from '../lib/format';
import { EASE_OUT } from './controls';

/**
 * Six reaction types. As on the real 3Z0, you can hold several at once and
 * each one toggles on its own. Counts roll digit by digit (NumberFlow) and a
 * pick gets a small spring pop and burst. Reacting is occasional, so a little
 * delight is fine here; it would be noise on a hover.
 */
export function ReactionBar({ rx, compact = false }: { rx: ReturnType<typeof useReactions>; compact?: boolean }) {
  const reduce = useReducedMotion();
  const { counts, mine, total, toggle, burst, clearBurst } = rx;

  return (
    <div className={clsx('flex flex-wrap items-center gap-2', compact && 'gap-1.5')}>
      <div role="group" aria-label="Reactions" className="flex flex-wrap gap-1.5">
        {REACTIONS.map((r) => {
          const active = mine.includes(r.type);
          return (
            <button
              key={r.type}
              type="button"
              aria-pressed={active}
              aria-label={`${r.label}, ${counts[r.type]}`}
              title={r.label}
              onClick={() => toggle(r.type)}
              className={clsx(
                'pressable relative inline-flex h-9 items-center gap-1.5 rounded-full pl-2.5 pr-3 text-sm',
                'transition-[background-color,box-shadow,color] duration-200',
                active
                  ? 'bg-brand/15 text-ink ring-1 ring-brand-bright/60'
                  : 'bg-surface-2 text-ink-2 ring-1 ring-line hover:ring-line-strong',
              )}
            >
              <span className="relative grid size-5 place-items-center text-[17px] leading-none">
                <motion.span
                  key={active ? `on-${burst?.id ?? 0}` : 'off'}
                  initial={active && !reduce ? { scale: 0.55 } : false}
                  animate={{ scale: 1 }}
                  transition={{ type: 'spring', duration: 0.45, bounce: 0.4 }}
                >
                  {r.emoji}
                </motion.span>
                <AnimatePresence>
                  {burst?.type === r.type && <Burst key={burst.id} onDone={clearBurst} />}
                </AnimatePresence>
              </span>
              <NumberFlow
                value={counts[r.type]}
                format={{ notation: counts[r.type] >= 10_000 ? 'compact' : 'standard' }}
                className="tabular font-medium"
              />
            </button>
          );
        })}
      </div>
      {!compact && (
        <span className="ml-1 text-sm text-ink-3">
          <NumberFlow value={total} className="tabular text-ink-2" /> {pluralize(total, 'reaction')}
        </span>
      )}
    </div>
  );
}

function Burst({ onDone }: { onDone: () => void }) {
  const particles = useMemo(
    () =>
      Array.from({ length: 8 }, (_, i) => {
        const a = (i / 8) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
        const d = 18 + Math.random() * 8;
        return { x: Math.cos(a) * d, y: Math.sin(a) * d, s: 0.6 + Math.random() * 0.6 };
      }),
    [],
  );
  return (
    <span aria-hidden="true" className="pointer-events-none absolute inset-0">
      {particles.map((p, i) => (
        <motion.span
          key={i}
          className="absolute left-1/2 top-1/2 -ml-[2px] -mt-[2px] size-1 rounded-full bg-signal"
          initial={{ x: 0, y: 0, opacity: 1, scale: p.s }}
          animate={{ x: p.x, y: p.y, opacity: 0, scale: 0.3 }}
          transition={{ duration: 0.5, ease: EASE_OUT }}
          onAnimationComplete={i === 0 ? onDone : undefined}
        />
      ))}
    </span>
  );
}
