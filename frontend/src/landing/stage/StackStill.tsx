/**
 * The stack as an SVG drawing when WebGL isn't available (VMs, blocklisted
 * GPUs, lost context, ?webgl=off). Same boards as the 3D scene. Scroll
 * progress still separates the layers — no three.js, no GPU required.
 */
import { useEffect, useMemo, useRef, type MutableRefObject } from 'react';
import clsx from 'clsx';
import { CELL, LAYER_COUNT, buildBoards } from './board';

const ISO_X = Math.cos(Math.PI / 6);
const ISO_Y = Math.sin(Math.PI / 6) * 0.82;

/** Match StackScene SPACING keys: compact early, open during discovery. */
const SPACING: [number, number][] = [
  [0, 0.78],
  [0.42, 0.85],
  [0.7, 2.6],
  [1, 2.6],
];

function smooth(a: number, b: number, t: number) {
  if (t <= a) return 0;
  if (t >= b) return 1;
  const x = (t - a) / (b - a);
  return x * x * (3 - 2 * x);
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

function track(keys: [number, number][], p: number) {
  for (let i = 0; i < keys.length - 1; i++) {
    const [p0, v0] = keys[i]!;
    const [p1, v1] = keys[i + 1]!;
    if (p <= p1) return lerp(v0, v1, smooth(p0, p1, p));
  }
  return keys[keys.length - 1]![1];
}

/** Extra vertical gap in SVG px once the stack is fully open. */
function splitPx(mobile: boolean, p: number) {
  const s = track(SPACING, p);
  // Map spacing 0.78→2.6 onto 0→open gap.
  const t = Math.max(0, (s - 0.78) / (2.6 - 0.78));
  return t * (mobile ? 52 : 88);
}

export type StackStillApi = {
  setProgress: (p: number) => void;
};

function draw(mobile: boolean) {
  const { cells, half, traces } = buildBoards(mobile);
  const W = mobile ? 600 : 1600;
  const H = 1000;
  const S = mobile ? 21 : 36;
  const gap = 2.1 * S;
  const cx = W / 2;
  const top = mobile ? 560 : 470;
  const P = (x: number, z: number, l: number) =>
    [cx + (x - z) * ISO_X * S, top + l * gap + (x + z) * ISO_Y * S] as const;
  const f = (n: number) => n.toFixed(1);

  const layers = Array.from({ length: LAYER_COUNT }, (_, l) => {
    const c = [P(-half, -half, l), P(half, -half, l), P(half, half, l), P(-half, half, l)];
    const frame = `M${c.map(([x, y]) => `${f(x)} ${f(y)}`).join('L')}Z`;
    let grid = '';
    for (let i = 2; i < cells; i += 2) {
      const v = i * CELL - half;
      const [a, b] = [P(v, -half, l), P(v, half, l)];
      const [d, e] = [P(-half, v, l), P(half, v, l)];
      grid += `M${f(a[0])} ${f(a[1])}L${f(b[0])} ${f(b[1])}M${f(d[0])} ${f(d[1])}L${f(e[0])} ${f(e[1])}`;
    }
    let trace = '';
    let hot = '';
    let rings = '';
    const mine = traces.filter((t) => t.layer === l);
    mine.forEach((t, i) => {
      const dpath = t.pts
        .map(([x, z], k) => {
          const [sx, sy] = P(x, z, l);
          return `${k ? 'L' : 'M'}${f(sx)} ${f(sy)}`;
        })
        .join('');
      if (i % 9 === 0) hot += dpath;
      else trace += dpath;
      const [ex, ey] = P(t.pts[t.pts.length - 1]![0], t.pts[t.pts.length - 1]![1], l);
      const r = mobile ? 2.2 : 3.2;
      rings += `M${f(ex - r)} ${f(ey)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
    });
    // Anchor at the board centre so translateY opens the stack cleanly.
    const [, cy] = P(0, 0, l);
    return { frame, grid, trace, hot, rings, fade: 1 - l * 0.13, cy, layer: l };
  });

  let vias = '';
  for (let l = 0; l < LAYER_COUNT - 1; l++) {
    traces
      .filter((t) => t.layer === l)
      .filter((_, i) => i % 7 === 3)
      .forEach((t) => {
        const [x, z] = t.pts[t.pts.length - 1]!;
        const [ax, ay] = P(x, z, l);
        const [, by] = P(x, z, l + 1);
        vias += `M${f(ax)} ${f(ay)}V${f(by)}`;
      });
  }
  return { W, H, layers, vias, glow: { cx, cy: top + gap * 2, rx: S * 14, ry: S * 7 } };
}

export function StackStill({
  mobile,
  className,
  apiRef,
  initialProgress = 0,
}: {
  mobile: boolean;
  className?: string;
  apiRef?: MutableRefObject<StackStillApi | null>;
  initialProgress?: number;
}) {
  const d = useMemo(() => draw(mobile), [mobile]);
  const layerEls = useRef<(SVGGElement | null)[]>([]);
  const viasEl = useRef<SVGPathElement | null>(null);
  const glowEl = useRef<SVGEllipseElement | null>(null);

  useEffect(() => {
    const apply = (p: number) => {
      const open = splitPx(mobile, p);
      const gain = 0.55 + 0.45 * (1 - smooth(0.9, 1, p));
      d.layers.forEach((layer, i) => {
        const el = layerEls.current[i];
        if (!el) return;
        // Top board (l=0) moves up, deeper boards move down — same idea as WebGL layerY.
        const dy = (layer.layer - 2) * open;
        el.setAttribute('transform', `translate(0 ${dy.toFixed(2)})`);
        el.setAttribute('opacity', String((layer.fade * gain).toFixed(3)));
      });
      if (viasEl.current) {
        // Compact vias only read when the stack is still closed.
        const vo = Math.max(0, 1 - open / (mobile ? 40 : 70));
        viasEl.current.setAttribute('stroke-opacity', (0.28 * vo).toFixed(3));
      }
      if (glowEl.current) {
        glowEl.current.setAttribute('opacity', String((0.85 + 0.15 * smooth(0.14, 0.34, p)).toFixed(3)));
      }
    };

    if (apiRef) apiRef.current = { setProgress: apply };
    apply(initialProgress);
    return () => {
      if (apiRef) apiRef.current = null;
    };
  }, [apiRef, d.layers, initialProgress, mobile]);

  return (
    <svg
      viewBox={`0 0 ${d.W} ${d.H}`}
      preserveAspectRatio="xMidYMax slice"
      aria-hidden="true"
      className={clsx('stack-still', className)}
    >
      <defs>
        <radialGradient id="still-glow">
          <stop offset="0%" stopColor="var(--brand)" stopOpacity="0.32" />
          <stop offset="100%" stopColor="var(--brand)" stopOpacity="0" />
        </radialGradient>
        <filter id="still-bloom" x="-10%" y="-10%" width="120%" height="120%">
          <feGaussianBlur stdDeviation="3" />
        </filter>
      </defs>
      <ellipse
        ref={glowEl}
        cx={d.glow.cx}
        cy={d.glow.cy}
        rx={d.glow.rx}
        ry={d.glow.ry}
        fill="url(#still-glow)"
      />
      <path
        ref={viasEl}
        d={d.vias}
        stroke="var(--signal)"
        strokeOpacity="0.28"
        strokeWidth="1"
        strokeDasharray="2 5"
        fill="none"
      />
      {/* Bottom board first so upper boards paint on top. */}
      {[...d.layers].reverse().map((l, i) => {
        const idx = LAYER_COUNT - 1 - i;
        return (
          <g
            key={l.layer}
            ref={(el) => {
              layerEls.current[idx] = el;
            }}
            opacity={l.fade}
          >
            <path d={l.grid} stroke="var(--brand-bright)" strokeOpacity="0.07" strokeWidth="0.75" fill="none" />
            <path d={l.frame} stroke="var(--brand-bright)" strokeOpacity="0.45" strokeWidth="1" fill="none" />
            <path d={l.trace} stroke="var(--brand-bright)" strokeOpacity="0.5" strokeWidth="1.1" fill="none" strokeLinejoin="round" strokeLinecap="round" />
            <path d={l.rings} stroke="var(--brand-bright)" strokeOpacity="0.6" strokeWidth="1" fill="none" />
            <path d={l.hot} stroke="var(--signal)" strokeOpacity="0.55" strokeWidth="3" fill="none" filter="url(#still-bloom)" />
            <path d={l.hot} stroke="var(--signal)" strokeWidth="1.3" fill="none" strokeLinejoin="round" strokeLinecap="round" />
          </g>
        );
      })}
    </svg>
  );
}
