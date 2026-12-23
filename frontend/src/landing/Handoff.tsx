/**
 * The hand-off from the stack to the files. As the featured cards rise into
 * view, each file ID lifts off its node and travels into its card, trailing a
 * trace routed at 0° and 45° (the logo's grammar), then hands over to the
 * card's own ID. It is a pure function of scroll position, so scrolling back
 * up sends the IDs back to their nodes.
 *
 * Wide screens only (the tags are not shown on phones), never with reduced
 * motion, and only while the WebGL stage is live (the still has no nodes).
 * Everywhere else the cards simply show their IDs.
 *
 * Per frame, and only inside the hand-off window: read the rects first, then
 * write transforms. Nothing goes through React state.
 */
import { useEffect, useRef } from 'react';
import type { Post } from '../lib/types';
import { fileOf } from '../lib/files';
import { useMedia, useReduced } from './util';

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** An octilinear route from a to b: a straight run, one 45° run, a straight run. */
function route(ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const d = Math.min(Math.abs(dx), Math.abs(dy));
  const sx = Math.sign(dx);
  const sy = Math.sign(dy);
  const f = (n: number) => n.toFixed(1);
  if (Math.abs(dy) >= Math.abs(dx)) {
    const rest = (Math.abs(dy) - d) / 2;
    return `M${f(ax)} ${f(ay)}V${f(ay + sy * rest)}L${f(ax + sx * d)} ${f(ay + sy * (rest + d))}V${f(by)}`;
  }
  const rest = (Math.abs(dx) - d) / 2;
  return `M${f(ax)} ${f(ay)}H${f(ax + sx * rest)}L${f(ax + sx * (rest + d))} ${f(ay + sy * d)}H${f(bx)}`;
}

export function Handoff({ files }: { files: Post[] }) {
  const reduced = useReduced();
  const wide = useMedia('(min-width: 1024px)');
  const flyers = useRef<(HTMLSpanElement | null)[]>([]);
  const traces = useRef<(SVGPathElement | null)[]>([]);
  const wires = useRef<(SVGPathElement | null)[]>([]);
  const slugs = files.map((p) => p.slug);
  const key = slugs.join('|');

  useEffect(() => {
    const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
    const sel = (attr: string, slug: string) => `[${attr}="${CSS.escape(slug)}"]`;

    // Put every element we touch back the way the page renders it.
    const reset = () => {
      for (const s of slugs) {
        q(sel('data-card-id', s))?.style.removeProperty('opacity');
        q(sel('data-find-id', s))?.style.removeProperty('opacity');
        q(sel('data-find-chip', s))?.style.removeProperty('opacity');
      }
      flyers.current.forEach((f) => f?.style.setProperty('opacity', '0'));
      traces.current.forEach((t) => t?.style.setProperty('opacity', '0'));
      wires.current.forEach((w) => w?.style.setProperty('opacity', '0'));
    };
    if (reduced || !wide || !slugs.length) {
      reset();
      return;
    }

    // Font-size ratio target/source per file, refreshed on resize (the brief's ID scales with the viewport).
    let ratios: number[] = [];
    const measure = () => {
      ratios = slugs.map((s) => {
        const src = q(sel('data-find-id', s));
        const tgt = q(sel('data-card-id', s));
        if (!src || !tgt) return 1;
        return parseFloat(getComputedStyle(tgt).fontSize) / Math.max(1, parseFloat(getComputedStyle(src).fontSize));
      });
    };

    let raf = 0;
    const frame = () => {
      raf = 0;
      const live = q('[data-gl]')?.dataset.gl === 'ok';
      const lead = q(sel('data-card', slugs[0]!));
      if (!live || !lead) {
        reset();
        return;
      }
      const vh = window.innerHeight;
      // 0 when the lead card's top is near the bottom of the screen, 1 once it is in the upper quarter.
      const m = clamp01((0.95 * vh - lead.getBoundingClientRect().top) / (0.7 * vh));
      if (!ratios.length) measure();

      // Reads.
      const geo = slugs.map((s) => {
        const src = q(sel('data-find-id', s));
        const tgt = q(sel('data-card-id', s));
        const node = src?.closest<HTMLElement>('.find-tag') ?? null;
        return {
          src,
          tgt,
          chip: q(sel('data-find-chip', s)),
          s: src?.getBoundingClientRect(),
          t: tgt?.getBoundingClientRect(),
          n: node?.getBoundingClientRect(),
        };
      });

      // Writes.
      const e = easeInOut(m);
      const flying = m > 0 && m < 1;
      geo.forEach((g, i) => {
        const fl = flyers.current[i];
        const tr = traces.current[i];
        const wi = wires.current[i];
        if (!fl || !tr || !wi || !g.src || !g.tgt || !g.s || !g.t || !g.n) return;
        // The tag gives up its ID as soon as the hand-off starts; its title fades soon after.
        g.src.style.opacity = m > 0 ? '0' : '';
        if (g.chip) g.chip.style.opacity = m > 0 ? (1 - clamp01(m * 4)).toFixed(3) : '';
        // The card's own ID takes over in the last tenth.
        g.tgt.style.opacity = m >= 1 ? '' : clamp01((m - 0.9) / 0.1).toFixed(3);
        if (!flying) {
          fl.style.opacity = '0';
          tr.style.opacity = '0';
          wi.style.opacity = '0';
          return;
        }
        const sc = lerp(1, ratios[i] ?? 1, e);
        const h = g.s.height * sc;
        const x = lerp(g.s.left, g.t.left, e);
        const cy = lerp(g.s.top + g.s.height / 2, g.t.top + g.t.height / 2, e);
        fl.style.transform = `translate3d(${x.toFixed(1)}px, ${(cy - h / 2).toFixed(1)}px, 0) scale(${sc.toFixed(4)})`;
        fl.style.opacity = (1 - clamp01((m - 0.9) / 0.1)).toFixed(3);
        // The wire: the whole route from the node, faint. The signal: only its
        // last stretch, bright, like a comet running in behind the ID.
        const d = route(g.n.left, g.n.top, x - 8, cy);
        wi.setAttribute('d', d);
        tr.setAttribute('d', d);
        const len = tr.getTotalLength();
        const tail = Math.min(len, 150);
        tr.style.strokeDasharray = `${tail.toFixed(1)} ${(len + 10).toFixed(1)}`;
        tr.style.strokeDashoffset = (-(len - tail)).toFixed(1);
        tr.style.opacity = (clamp01(m * 10) * (1 - clamp01((m - 0.85) / 0.15))).toFixed(3);
        wi.style.strokeDashoffset = (1 - clamp01(m * 4)).toFixed(3);
        wi.style.opacity = (clamp01(m * 8) * (1 - clamp01((m - 0.7) / 0.3)) * 0.22).toFixed(3);
      });

      // Keep following while in flight: the nodes drift with the camera even without scrolling.
      if (flying) raf = requestAnimationFrame(frame);
    };

    const kick = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };
    const onResize = () => {
      ratios = [];
      kick();
    };
    kick();
    window.addEventListener('scroll', kick, { passive: true });
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', kick);
      window.removeEventListener('resize', onResize);
      reset();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduced, wide, key]);

  if (!files.length) return null;
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[35] hidden lg:block">
      <svg className="absolute inset-0 size-full overflow-visible">
        {files.map((p, i) => (
          <path
            key={`w-${p.slug}`}
            ref={(el) => {
              wires.current[i] = el;
            }}
            pathLength={1}
            className="handoff-wire"
          />
        ))}
        {files.map((p, i) => (
          <path
            key={p.slug}
            ref={(el) => {
              traces.current[i] = el;
            }}
            className="handoff-trace"
          />
        ))}
      </svg>
      {files.map((p, i) => (
        <span
          key={p.slug}
          ref={(el) => {
            flyers.current[i] = el;
          }}
          className="handoff-flyer"
        >
          {fileOf(p).id}
        </span>
      ))}
    </div>
  );
}
