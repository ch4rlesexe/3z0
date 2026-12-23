/**
 * The research lab: how a 3Z0 file gets made, as a pinned sequence. The left
 * column is the method; the right is the instrument for the current step,
 * driven by scroll. Numbered, because it is a sequence.
 *
 * On phones and with reduced motion nothing is pinned: each step is shown with
 * its instrument already complete.
 */
import { useRef, useState, type CSSProperties } from 'react';
import clsx from 'clsx';
import { gsap, useGSAP } from './gsap';
import { useMobile, useReduced } from './util';
import { Capture, Disclosure, FlowTrace, HEX_FIELDS, HexView } from './instruments';

const STEPS = [
  {
    n: '01',
    name: 'Observe',
    title: 'Watch it work first',
    body: 'Captures, logs and traces. Before touching anything, learn what normal looks like.',
    tool: 'Capture · tcp/443',
  },
  {
    n: '02',
    name: 'Dissect',
    title: 'Read what is really there',
    body: 'Formats, protocols and code, byte by byte when it matters. Documentation describes intent; bytes describe behaviour.',
    tool: 'Hex view · ELF64 header',
  },
  {
    n: '03',
    name: 'Reproduce',
    title: 'Make it happen on demand',
    body: 'A suspicion becomes a finding when one minimal input triggers it, every time, on a clean machine.',
    tool: 'Trace · path to fault',
  },
  {
    n: '04',
    name: 'Disclose',
    title: 'Tell the right people first',
    body: 'Report privately, give the vendor time to fix it, then publish what everyone can learn from.',
    tool: 'Timeline · coordinated disclosure',
  },
] as const;

function Instrument({ i, hex }: { i: number; hex: number }) {
  if (i === 0) return <Capture />;
  if (i === 1) return <HexView active={hex} />;
  if (i === 2) return <FlowTrace />;
  return <Disclosure />;
}

function Panel({ i, hex, className, style, active = true }: { i: number; hex: number; className?: string; style?: CSSProperties; active?: boolean }) {
  return (
    <div className={clsx('lab-panel relative overflow-hidden rounded-md bg-surface/50 ring-1 ring-line max-md:overflow-visible', className)} style={style}>
      <div className="flex items-center gap-2 border-b border-line px-3 py-2.5 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-3 sm:gap-3 sm:px-4 sm:py-3 sm:text-[10.5px]">
        <span className={clsx('size-1.5 shrink-0 rounded-full', active ? 'bg-signal shadow-[0_0_8px_var(--signal)]' : 'bg-ink-3')} aria-hidden="true" />
        <span className="min-w-0 truncate">
          Instrument {STEPS[i]!.n} / {STEPS[i]!.tool}
        </span>
        <span className="ml-auto shrink-0">
          Step {i + 1}/{STEPS.length}
        </span>
      </div>
      {/* Desktop keeps a fixed board ratio. On phones HTML instruments (hex / timeline)
          size to their content; SVG boards keep an intrinsic ratio via the svg itself. */}
      <div
        className={clsx(
          'w-full p-3 sm:p-5',
          i === 1 || i === 3 ? 'max-md:min-h-0 md:aspect-[540/330]' : 'aspect-[540/330]',
        )}
      >
        <Instrument i={i} hex={hex} />
      </div>
    </div>
  );
}

export function Research() {
  const root = useRef<HTMLElement>(null);
  const stack = useRef<HTMLDivElement>(null);
  const bars = useRef<(HTMLSpanElement | null)[]>([]);
  const [step, setStep] = useState(0);
  const [hex, setHex] = useState(0);
  const reduced = useReduced();
  const mobile = useMobile();
  const pinned = !reduced && !mobile;

  useGSAP(
    () => {
      if (!pinned) return;
      const tl = gsap.timeline({
        scrollTrigger: { trigger: root.current, start: 'top top', end: 'bottom bottom', scrub: 0.5 },
        onUpdate() {
          const x = tl.progress() * STEPS.length;
          const s = Math.min(STEPS.length - 1, Math.floor(x));
          // Each step completes at 80% of its share of the scroll, then holds.
          const t = Math.min(1, (x - s) * 1.25);
          const panels = stack.current?.children;
          if (panels) {
            for (let i = 0; i < panels.length; i++) {
              (panels[i] as HTMLElement).style.setProperty('--t', i < s ? '1' : i > s ? '0' : t.toFixed(3));
            }
          }
          bars.current.forEach((b, i) => b?.style.setProperty('--t', i < s ? '1' : i > s ? '0' : t.toFixed(3)));
          setStep(s);
          if (s === 1) setHex(Math.min(HEX_FIELDS - 1, Math.floor(t * HEX_FIELDS)));
        },
      });
      tl.to({}, { duration: 1 });
    },
    { scope: root, dependencies: [pinned] },
  );

  return (
    <section ref={root} id="research" aria-labelledby="research-title" className={clsx('relative', pinned && 'scroll-mt-[-88px] h-[440svh]')}>
      <div className={clsx('relative', pinned ? 'sticky top-0 flex h-[100svh] items-center overflow-hidden' : 'py-24')}>
        <div aria-hidden="true" className="lab-grid pointer-events-none absolute inset-0" />
        <div className="relative mx-auto grid w-full max-w-6xl grid-cols-1 gap-12 px-5 sm:px-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-center lg:gap-16">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-signal">05 / Research</p>
            <h2 id="research-title" className="display mt-4 text-[clamp(2.1rem,8vw,4.6rem)] uppercase leading-[0.95] text-ink">
              Understand what lies beneath.
            </h2>
            <p className="mt-5 max-w-[44ch] text-[15px] leading-relaxed text-ink-2 sm:mt-6 sm:text-[16px]">
              Independent research, done in the open. Every file follows the same method, whether the subject is a protocol, a parser or a kernel driver.
            </p>

            {pinned ? (
              <ol className="mt-10 border-l border-line">
                {STEPS.map((s, i) => {
                  const on = i === step;
                  return (
                    <li key={s.n} className={clsx('relative py-3 pl-6 transition-colors duration-300', on ? 'text-ink' : 'text-ink-3')}>
                      <span
                        aria-hidden="true"
                        className={clsx('absolute -left-px top-0 h-full w-px origin-top bg-signal transition-transform duration-500 ease-out', on ? 'scale-y-100' : 'scale-y-0')}
                      />
                      <div className="flex items-baseline gap-3 font-mono text-[11px] uppercase tracking-[0.16em]">
                        <span className={on ? 'text-signal' : ''}>{s.n}</span>
                        <span>{s.name}</span>
                      </div>
                      <div className={clsx('grid transition-[grid-template-rows,opacity] duration-500 ease-out', on ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0')}>
                        <div className="overflow-hidden">
                          <p className="pt-2 text-[17px] font-medium text-ink">{s.title}</p>
                          <p className="mt-1 max-w-[40ch] text-[14.5px] leading-relaxed text-ink-2">{s.body}</p>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            ) : null}
          </div>

          {pinned ? (
            <div>
              <div ref={stack} className="grid">
                {STEPS.map((s, i) => (
                  <Panel
                    key={s.n}
                    i={i}
                    hex={hex}
                    active={i === step}
                    className={clsx('col-start-1 row-start-1 transition-[opacity,transform] duration-500 ease-out', i === step ? 'opacity-100' : 'pointer-events-none translate-y-2 opacity-0')}
                    style={{ '--t': '0' } as CSSProperties}
                  />
                ))}
              </div>
              <div className="mt-4 grid grid-cols-4 gap-2" aria-hidden="true">
                {STEPS.map((s, i) => (
                  <span key={s.n} className="relative h-px overflow-hidden bg-line-strong">
                    <span
                      ref={(el) => {
                        bars.current[i] = el;
                      }}
                      className="lab-bar absolute inset-0 origin-left bg-signal"
                    />
                  </span>
                ))}
              </div>
            </div>
          ) : (
            <ol className="grid grid-cols-1 gap-10 sm:gap-14">
              {STEPS.map((s, i) => (
                <li key={s.n}>
                  <div className="flex items-baseline gap-3 font-mono text-[11px] uppercase tracking-[0.16em] text-ink-3">
                    <span className="text-signal">{s.n}</span>
                    <span>{s.name}</span>
                  </div>
                  <p className="mt-2 text-[17px] font-medium text-ink sm:text-[18px]">{s.title}</p>
                  <p className="mt-1 max-w-[46ch] text-[14.5px] leading-relaxed text-ink-2 sm:text-[15px]">{s.body}</p>
                  <Panel i={i} hex={i === 1 ? HEX_FIELDS - 1 : 0} className="mt-5" style={{ '--t': '1' } as CSSProperties} />
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </section>
  );
}
