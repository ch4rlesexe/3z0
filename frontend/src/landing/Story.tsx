/**
 * Scenes 1–4: one sticky stage, scrubbed by one ScrollTrigger timeline.
 *
 *  progress  scene            what happens
 *  0.00–.16  Initialization   the identity, the headline; the top board wakes
 *  0.16–.42  Connectivity     camera closes in, light floods the top board and
 *                             flows down the vias into the layers below
 *  0.42–.72  Discovery        the stack separates; the camera descends beneath
 *                             the surface; each layer is named
 *  0.72–1.0  Intelligence     three nodes light up: the featured files, tagged
 *                             with the same IDs their cards carry below
 *
 * The timeline's (smoothed) progress drives both the DOM text and the WebGL
 * camera, so the two can never drift apart. Scrolling stays native.
 * With reduced motion there is no scrubbing: the structure is drawn once and
 * the scene texts are ordinary sections.
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import clsx from 'clsx';
import type { Post } from '../lib/types';
import { LogoMark } from '../components/Art';
import { Link, paths } from '../lib/router';
import { LAYERS, fileOf, spreadFindLayers } from '../lib/files';
import { timeAgo } from '../lib/format';
import { gsap, useGSAP } from './gsap';
import { cssColor, scrollToId, useMobile, useReduced } from './util';
import type { StackApi, StackFrame, StackStatus } from './stage/StackScene';
import { StackStill, type StackStillApi } from './stage/StackStill';

/** WebGL can be switched off with ?webgl=off, to see the fallback on any machine. */
const forceStill = () => new URLSearchParams(window.location.search).get('webgl') === 'off';

const v = (vars: Record<string, string>) => vars as CSSProperties;

const SCENES = [
  {
    n: 2,
    tag: '02 / Connectivity',
    title: 'Nothing runs alone.',
    body: 'One page load touches a resolver, a cache, a kernel and a network card. Follow a single request and the whole structure lights up.',
    at: [0.17, 0.36],
  },
  {
    n: 3,
    tag: '03 / Discovery',
    title: 'The interesting part is underneath.',
    body: 'Below the interface sit protocols, memory and the kernel. That is where we work: taking systems apart to see how they behave, and how they fail.',
    at: [0.45, 0.66],
  },
  {
    n: 4,
    tag: '04 / Intelligence',
    title: 'Every layer leaves a record.',
    body: 'Each investigation becomes a file: what we found, how we found it, and what it means for the people who run these systems.',
    at: [0.76, 0.95],
  },
] as const;

/** Which layer the camera is level with, for the depth readout. */
function depthAt(p: number): number {
  if (p < 0.44) return 0;
  if (p < 0.52) return 1;
  if (p < 0.6) return 2;
  if (p < 0.67) return 3;
  if (p < 0.84) return 4;
  return -1;
}

export function Story({ posts, finds }: { posts: Post[] | null; finds: Post[] }) {
  const root = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const layerEls = useRef<(HTMLDivElement | null)[]>([]);
  const findEls = useRef<(HTMLDivElement | null)[]>([]);
  const depthEl = useRef<HTMLSpanElement>(null);
  const api = useRef<StackApi | null>(null);
  const stillApi = useRef<StackStillApi | null>(null);
  const progress = useRef(0);
  const depth = useRef(0);
  const reduced = useReduced();
  // 'pending' while three.js loads; 'off' shows the animated SVG fallback (no GPU).
  const [gl, setGl] = useState<'pending' | 'ok' | 'off'>('pending');
  const mobile = useMobile();
  const findKey = finds.map((p) => p.slug).join('|');

  // Label widths, measured once and again on resize, never inside the frame loop.
  const labelW = useRef<number[]>([]);
  const measureLabels = () => {
    labelW.current = layerEls.current.map((el) => el?.offsetWidth ?? 0);
  };

  const paint = (f: StackFrame) => {
    const w = stage.current?.clientWidth ?? 1;
    if (!labelW.current.length) measureLabels();
    f.layers.forEach((a, i) => {
      const el = layerEls.current[i];
      if (!el) return;
      // Beside the board's right edge, but never past the side of the screen.
      const x = Math.min(a.x + 14, w - (labelW.current[i] ?? 0) - 20);
      el.style.opacity = a.o.toFixed(3);
      el.style.visibility = a.o > 0.01 ? 'visible' : 'hidden';
      el.style.transform = `translate3d(${x.toFixed(1)}px, ${a.y.toFixed(1)}px, 0)`;
    });
    f.finds.forEach((a, i) => {
      const el = findEls.current[i];
      if (!el) return;
      const side = a.x > w * 0.6 ? 'left' : 'right';
      if (el.dataset.side !== side) el.dataset.side = side;
      el.style.opacity = a.o.toFixed(3);
      el.style.visibility = a.o > 0.01 ? 'visible' : 'hidden';
      el.style.transform = `translate3d(${a.x.toFixed(1)}px, ${a.y.toFixed(1)}px, 0)`;
    });
  };

  const showDepth = (p: number) => {
    const d = depthAt(p);
    if (d === depth.current || !depthEl.current) return;
    depth.current = d;
    depthEl.current.textContent = d < 0 ? 'All layers' : `L${d} / ${LAYERS[d]!.name}`;
  };

  // When the SVG fallback mounts (or WebGL drops), sync it to the current scroll position.
  useEffect(() => {
    if (gl !== 'off') return;
    stillApi.current?.setProgress(reduced ? 0.5 : progress.current);
  }, [gl, reduced]);

  // The WebGL scene is a separate chunk: the headline paints before three.js arrives.
  useEffect(() => {
    const c = canvas.current;
    const s = stage.current;
    if (!c || !s) return;
    let alive = true;
    let cleanup = () => {};
    if (forceStill()) {
      setGl('off');
      return;
    }
    setGl('pending');
    import('./stage/StackScene')
      .then(({ createStackScene }) => {
      if (!alive) return;
      let scene: StackApi;
      let failed = false;
      const onStatus = (st: StackStatus) => {
        if (!alive) return;
        // A lost context may come back; a shader that won't compile won't.
        setGl(st === 'ok' ? 'ok' : 'off');
        if (st === 'failed') {
          failed = true;
          cleanup();
        }
      };
      try {
        scene = createStackScene({
          canvas: c,
          mobile,
          reduced,
          findLayers: spreadFindLayers(finds.map((p) => fileOf(p).layer)),
          ground: cssColor('--bg', '#07090c'),
          base: cssColor('--brand-bright', '#2aa3ec'),
          hot: cssColor('--signal', '#6fd0ff'),
          onFrame: paint,
          onStatus,
        });
      } catch {
        // No WebGL2 here (an old device, or a blocklisted GPU).
        setGl('off');
        return;
      }
      api.current = scene;
      const r = s.getBoundingClientRect();
      scene.resize(r.width, r.height);
      scene.setProgress(reduced ? 0.5 : progress.current);
      const ro = new ResizeObserver(([e]) => {
        if (!e) return;
        measureLabels();
        scene.resize(e.contentRect.width, e.contentRect.height);
      });
      ro.observe(s);
      const io = new IntersectionObserver(([e]) => scene.setActive(!!e?.isIntersecting), { threshold: 0 });
      io.observe(s);
      const onMove = (e: PointerEvent) => {
        if (e.pointerType === 'touch') return;
        scene.setPointer((e.clientX / window.innerWidth) * 2 - 1, -((e.clientY / window.innerHeight) * 2 - 1));
      };
      window.addEventListener('pointermove', onMove, { passive: true });
      let disposed = false;
      cleanup = () => {
        if (disposed) return;
        disposed = true;
        ro.disconnect();
        io.disconnect();
        window.removeEventListener('pointermove', onMove);
        scene.dispose();
        api.current = null;
      };
      // A shader can fail during the first render, before cleanup existed.
      if (failed) cleanup();
      else setGl((g) => (g === 'off' ? g : 'ok'));
      })
      .catch(() => alive && setGl('off')); // the 3D chunk failed to load
    return () => {
      alive = false;
      cleanup();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mobile, reduced, findKey]);

  useGSAP(
    () => {
      if (reduced) return;
      const tl = gsap.timeline({
        defaults: { ease: 'none' },
        scrollTrigger: { trigger: root.current, start: 'top top', end: 'bottom bottom', scrub: 0.7 },
        onUpdate() {
          const p = tl.progress();
          progress.current = p;
          api.current?.setProgress(p);
          stillApi.current?.setProgress(p);
          showDepth(p);
        },
      });
      tl.to({}, { duration: 1 }, 0); // the timeline is exactly 1 long: position = progress
      // Scene text fades by opacity only (never visibility), so screen readers
      // can read every scene in order wherever the scroll is.
      tl.to('[data-scene="1"]', { opacity: 0, y: -90, duration: 0.09, ease: 'power1.in' }, 0.03);
      tl.to('[data-cue]', { autoAlpha: 0, duration: 0.03 }, 0.01);
      tl.fromTo('[data-veil]', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.06 }, 0.13);
      tl.to('[data-veil]', { autoAlpha: 0, duration: 0.05 }, 0.95);
      // The status line steps back before the stage scrolls away under the files.
      tl.to('[data-hud]', { opacity: 0, duration: 0.04 }, 0.95);
      for (const s of SCENES) {
        const sel = `[data-scene="${s.n}"]`;
        tl.fromTo(sel, { opacity: 0, y: 70 }, { opacity: 1, y: 0, duration: 0.06, ease: 'power2.out' }, s.at[0]);
        tl.to(sel, { opacity: 0, y: -70, duration: 0.06, ease: 'power2.in' }, s.at[1]);
      }
    },
    { scope: root, dependencies: [reduced] },
  );

  const latest = posts?.length ? [...posts].sort((a, b) => +new Date(b.publishedAt) - +new Date(a.publishedAt))[0] : null;

  return (
    <section
      ref={root}
      id="top"
      aria-label="Introduction"
      className={clsx('relative', !reduced && 'h-[520svh] max-md:h-[430svh]')}
    >
      <div ref={stage} data-gl={gl} className={clsx('top-0 h-[100svh] overflow-hidden', reduced ? 'relative' : 'sticky')}>
        <canvas
          key={`${mobile}-${reduced}`}
          ref={canvas}
          aria-hidden="true"
          className={clsx('enter-fade absolute inset-0 size-full', gl === 'off' && 'invisible')}
          style={v({ '--dur': '1600ms' })}
        />
        {gl === 'off' && (
          <StackStill
            mobile={mobile}
            apiRef={stillApi}
            initialProgress={reduced ? 0.5 : progress.current}
            className="enter-fade absolute inset-0 size-full"
          />
        )}
        {/* Atmosphere: a low blue light under the structure, and a vignette. */}
        <div aria-hidden="true" className="atmos pointer-events-none absolute inset-0" />
        {/* A soft veil behind the scene text on the left (desktop) or bottom (phones). */}
        <div aria-hidden="true" data-veil className="veil pointer-events-none absolute inset-0" style={{ visibility: 'hidden' }} />

        {/* Scene 1: identity and headline */}
        <div data-scene="1" className="absolute inset-0 flex flex-col items-center justify-center px-5 pb-[14svh] text-center">
          <LogoMark draw className="enter-fade size-16 text-brand-bright drop-shadow-[0_0_24px_rgb(42_163_236/0.45)] sm:size-[84px]" />
          <h1 className="display mt-8 text-[clamp(3.1rem,9vw,8.8rem)] uppercase leading-[0.9] tracking-[-0.01em] text-ink">
            <span className="line-mask">
              <span className="line" style={v({ '--delay': '250ms' })}>
                Think beyond{' '}
              </span>
            </span>
            <span className="line-mask">
              <span className="line" style={v({ '--delay': '380ms' })}>
                the surface.
              </span>
            </span>
          </h1>
          <p className="enter mt-7 max-w-[40ch] text-[17px] leading-relaxed text-ink-2 sm:text-lg" style={v({ '--delay': '650ms' })}>
            Exploring the systems, technologies, and vulnerabilities shaping our digital world.
          </p>
        </div>

        {/* Scenes 2–4 (with reduced motion they are ordinary sections below instead) */}
        {!reduced && SCENES.map((s) => (
          <div
            key={s.n}
            data-scene={s.n}
            className="pointer-events-none absolute inset-0 flex items-center max-md:items-end"
            style={{ opacity: 0 }}
          >
            <div className="mx-auto w-full max-w-6xl px-5 max-md:pb-24 sm:px-6">
              <div className="max-w-[30rem]">
                <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-signal">{s.tag}</p>
                <h2 className="display mt-4 text-[clamp(2.4rem,5vw,4.5rem)] leading-[1.02] text-ink">{s.title}</h2>
                <p className="mt-5 max-w-[38ch] text-[16px] leading-relaxed text-ink-2 sm:text-[17px]">{s.body}</p>
              </div>
            </div>
          </div>
        ))}

        {/* Layer names: WebGL pins them to projected board edges; SVG fallback uses a fixed right rail. */}
        {gl === 'ok' && LAYERS.map((l, i) => (
          <div
            key={l.key}
            ref={(el) => {
              layerEls.current[i] = el;
            }}
            aria-hidden="true"
            className="pointer-events-none absolute left-0 top-0 flex -translate-y-1/2 items-center gap-3 will-change-transform"
            style={{ opacity: 0, visibility: 'hidden' }}
          >
            <span className="h-px w-6 bg-signal/50" />
            <span>
              <span className="block font-mono text-[11px] uppercase tracking-[0.16em] text-ink">
                <span className="text-signal">L{i}</span> {l.name}
              </span>
              <span className="mt-0.5 hidden max-w-[24ch] text-[12px] leading-snug text-ink-3 lg:block">{l.blurb}</span>
            </span>
          </div>
        ))}
        {gl === 'off' && !reduced && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-[18%] right-4 hidden w-[11rem] flex-col justify-between py-2 sm:flex lg:right-8"
            data-still-layers
          >
            {LAYERS.map((l, i) => (
              <div key={l.key} className="flex items-center gap-2 opacity-70">
                <span className="h-px w-4 bg-signal/40" />
                <span className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-ink-2">
                  <span className="text-signal">L{i}</span> {l.name}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* The featured files, pinned to their nodes. Same IDs as the cards below. */}
        {gl !== 'off' && finds.map((p, i) => {
          const f = fileOf(p);
          return (
            <div
              key={p.slug}
              ref={(el) => {
                findEls.current[i] = el;
              }}
              data-side="right"
              className="find-tag absolute left-0 top-0 max-md:hidden"
              style={{ opacity: 0, visibility: 'hidden' }}
            >
              <span className="find-lead" aria-hidden="true" />
              <Link to={paths.post(p.slug)} className="find-chip" data-find-chip={p.slug}>
                <span data-find-id={p.slug} className="font-mono text-[11px] uppercase tracking-[0.14em] text-signal">
                  {f.id}
                </span>
                <span className="truncate text-[13px] font-medium text-ink">{p.title}</span>
              </Link>
            </div>
          );
        })}

        {/* HUD: status, depth, and the way down. */}
        <div data-hud className="pointer-events-none absolute inset-x-0 bottom-0">
          <div className="mx-auto flex max-w-6xl items-end justify-between gap-4 px-5 pb-6 font-mono text-[10.5px] uppercase tracking-[0.16em] text-ink-3 sm:px-6">
            <p className="enter-fade hidden items-center gap-2 sm:flex" style={v({ '--delay': '1100ms' })}>
              <span className="size-1.5 rounded-full bg-signal shadow-[0_0_10px_var(--signal)]" aria-hidden="true" />
              {posts ? `Index · ${posts.length} files` : 'Index · loading'}
              {latest && <span className="text-ink-3/80">· latest {timeAgo(latest.publishedAt)}</span>}
            </p>
            <div
              data-cue
              className="enter-fade pointer-events-auto absolute bottom-6 left-1/2 flex -translate-x-1/2 flex-col items-center gap-3"
              style={v({ '--delay': '1300ms' })}
            >
              <span className="scroll-line" aria-hidden="true" />
              <span>Scroll to descend</span>
              <a
                href="#index"
                onClick={(e) => {
                  e.preventDefault();
                  scrollToId('index');
                }}
                className="normal-case tracking-normal text-ink-3 underline decoration-line-strong underline-offset-4 transition-colors hover:text-ink"
              >
                Skip to the articles
              </a>
            </div>
            <p className="enter-fade hidden text-right sm:block" style={v({ '--delay': '1100ms' })}>
              Depth <span ref={depthEl} className="ml-2 text-ink-2">L0 / Surface</span>
            </p>
          </div>
        </div>
      </div>

      {/* Reduced motion: the scene texts as plain sections under the still structure. */}
      {reduced && (
        <div className="mx-auto max-w-6xl space-y-24 px-5 py-24 sm:px-6">
          {SCENES.map((s) => (
            <div key={s.n} className="max-w-[34rem]">
              <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-signal">{s.tag}</p>
              <h2 className="display mt-4 text-[clamp(2.4rem,5vw,4.2rem)] leading-[1.02] text-ink">{s.title}</h2>
              <p className="mt-5 text-[17px] leading-relaxed text-ink-2">{s.body}</p>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
