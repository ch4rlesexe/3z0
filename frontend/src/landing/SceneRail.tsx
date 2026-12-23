/**
 * A quiet scene navigator on the right edge (wide screens): one tick per
 * scene, the current one lit and named. Click a tick to travel there. It is
 * orientation, not decoration: the story is several screens long and this is
 * how you see where you are in it.
 */
import { useEffect, useState } from 'react';
import clsx from 'clsx';

type Stop = { label: string; story?: number; id?: string };
const STOPS: Stop[] = [
  { label: 'Initialization', story: 0 },
  { label: 'Connectivity', story: 0.27 },
  { label: 'Discovery', story: 0.57 },
  { label: 'Intelligence', id: 'intelligence' },
  { label: 'Research', id: 'research' },
  { label: 'Explore', id: 'index' },
];

function storyBounds() {
  const el = document.getElementById('top');
  if (!el) return null;
  const top = el.getBoundingClientRect().top + window.scrollY;
  return { top, span: Math.max(1, el.offsetHeight - window.innerHeight) };
}

export function SceneRail() {
  const [active, setActive] = useState(0);
  const [visible, setVisible] = useState(true);
  // Inside the story the scene text already names the scene, and the layer
  // labels need the right edge, so the rail shows ticks only.
  const [inStory, setInStory] = useState(true);

  useEffect(() => {
    let raf = 0;
    const measure = () => {
      raf = 0;
      const b = storyBounds();
      const y = window.scrollY;
      const mid = y + window.innerHeight * 0.45;
      let a = 0;
      setInStory(!!b && y < b.top + b.span - 4);
      if (b && y < b.top + b.span) {
        const p = (y - b.top) / b.span;
        a = p < 0.16 ? 0 : p < 0.42 ? 1 : p < 0.72 ? 2 : 3;
      } else {
        a = 3;
        for (let i = 3; i < STOPS.length; i++) {
          const el = document.getElementById(STOPS[i]!.id!);
          if (el && el.getBoundingClientRect().top + y <= mid) a = i;
        }
      }
      setActive(a);
      // Step aside once the index has been read and the footer arrives.
      const foot = document.querySelector('footer');
      setVisible(!foot || foot.getBoundingClientRect().top > window.innerHeight * 0.7);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, []);

  const go = (s: Stop) => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const behavior = reduce ? 'auto' : 'smooth';
    if (s.id) {
      document.getElementById(s.id)?.scrollIntoView({ behavior, block: 'start' });
      return;
    }
    const b = storyBounds();
    if (b) window.scrollTo({ top: b.top + b.span * (s.story ?? 0), behavior });
  };

  return (
    <nav
      aria-label="Scenes"
      className={clsx(
        'fixed right-5 top-1/2 z-30 hidden -translate-y-1/2 transition-opacity duration-300 xl:block',
        visible ? 'opacity-100' : 'pointer-events-none opacity-0',
      )}
    >
      <ol className="flex flex-col items-end gap-1">
        {STOPS.map((s, i) => {
          const on = i === active;
          return (
            <li key={s.label}>
              <button
                type="button"
                onClick={() => go(s)}
                aria-current={on ? 'step' : undefined}
                className="group flex items-center gap-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.18em]"
              >
                <span
                  className={clsx(
                    'transition-[opacity,transform,color] duration-300',
                    on && !inStory
                      ? 'translate-x-0 text-ink opacity-100'
                      : 'translate-x-1 text-ink-3 opacity-0 group-hover:translate-x-0 group-hover:opacity-100',
                  )}
                >
                  <span className={on ? 'text-signal' : ''}>{String(i + 1).padStart(2, '0')}</span> {s.label}
                </span>
                <span
                  aria-hidden="true"
                  className={clsx('h-px transition-[width,background-color] duration-300', on ? 'w-7 bg-signal' : 'w-3.5 bg-ink-3 group-hover:w-5 group-hover:bg-ink-2')}
                />
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
