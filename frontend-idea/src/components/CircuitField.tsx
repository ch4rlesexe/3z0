/**
 * The hero's interactive circuit board, built from the logo's own grammar:
 * traces routed at 0° and 45° on a grid, each ending in a ring node.
 *
 * Layers, bottom to top (the expensive parts are all static):
 *   1. board canvas  - dim traces, painted once per resize
 *   2. lit canvas    - the same traces in the bright "signal" colour, painted
 *                      once, shown only through a CSS radial mask that follows
 *                      the pointer (moving a mask is cheap; compositing
 *                      canvases against each other every frame was not)
 *   3. fx canvas     - the only layer redrawn per frame: comet-tailed signals,
 *                      node flashes and click ripples
 *   4. vignette      - a static gradient overlay (not a mask on the canvases)
 *
 * Per-frame cost is kept low on purpose: one gradient stroke per signal, plain
 * source-over blending, no canvas-to-canvas draws. Smoothing is frame-rate
 * independent, so the light trails the same at 60 or 144 Hz. The loop pauses
 * offscreen; with prefers-reduced-motion you get the dim board and nothing moves.
 *
 * Deliveries: through `apiRef` the hero can ask for a signal to be sent to a
 * node in the open right-hand side of the board. When its head lands, the
 * callback gets the node's position, and the hero pins a post's tag there.
 */
import { useEffect, useRef } from 'react';
import { mulberry32 } from '../lib/rng';

export type Pt = { x: number; y: number };
export interface FieldApi {
  /** Sends a bright signal to a free node on the right; false if none can go now. */
  deliver: (onLand: (node: Pt, size: { w: number; h: number }) => void) => boolean;
}
interface Trace {
  pts: Pt[];
  cum: number[];
  total: number;
  start: Pt;
  end: Pt;
  glow: number;
}
interface Signal {
  trace: Trace;
  s: number;
  speed: number;
  tail: number;
  bright: number;
  onLand?: (node: Pt) => void;
}
interface Ripple {
  x: number;
  y: number;
  t: number;
}

const GRID = 26;
const NODE_R = 3.4;
const LIGHT_R = 190;
const MAX_SIGNALS = 26;

function cssVar(el: Element, name: string, fallback: string) {
  const v = getComputedStyle(el).getPropertyValue(name).trim();
  return v || fallback;
}

function hexToRgb(hex: string): [number, number, number] {
  const m = hex.replace('#', '');
  const full = m.length === 3 ? m.split('').map((c) => c + c).join('') : m;
  const n = parseInt(full.slice(0, 6), 16);
  return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [111, 208, 255];
}

function buildTraces(w: number, h: number, seed: number): Trace[] {
  const rand = mulberry32(seed);
  const cols = Math.floor(w / GRID);
  const rows = Math.floor(h / GRID);
  const ox = (w - cols * GRID) / 2;
  const oy = (h - rows * GRID) / 2;
  const used = new Set<number>();
  const key = (c: number, r: number) => r * 10_000 + c;
  const free = (c: number, r: number) => c >= 1 && r >= 1 && c < cols - 1 && r < rows - 1 && !used.has(key(c, r));
  const traces: Trace[] = [];
  const target = Math.floor((cols * rows) / 11);

  for (let attempt = 0; attempt < target * 6 && traces.length < target; attempt++) {
    let c = 1 + Math.floor(rand() * (cols - 2));
    let r = 1 + Math.floor(rand() * (rows - 2));
    if (!free(c, r)) continue;
    const dx = rand() < 0.72 ? 1 : -1; // bias rightward, like the logo's branches
    const dy = rand() < 0.5 ? 1 : -1;
    const plan: [number, number, number][] = [];
    if (rand() < 0.22) plan.push([0, dy, 1 + Math.floor(rand() * 4)]); // short vertical bus
    plan.push([dx, 0, 2 + Math.floor(rand() * 7)]);
    if (rand() < 0.7) plan.push([dx, dy, 1 + Math.floor(rand() * 4)]); // 45° bend
    plan.push([dx, 0, 1 + Math.floor(rand() * 6)]);

    const cells: [number, number][] = [[c, r]];
    const corners: [number, number][] = [[c, r]];
    let ok = true;
    for (const [sx, sy, len] of plan) {
      for (let i = 0; i < len; i++) {
        c += sx;
        r += sy;
        if (!free(c, r)) {
          ok = false;
          break;
        }
        cells.push([c, r]);
      }
      if (!ok) break;
      corners.push([c, r]);
    }
    if (!ok || cells.length < 5) continue;
    // Keep a one-cell halo around the end node so rings don't touch.
    for (const [cc, rr] of cells) used.add(key(cc, rr));
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) used.add(key(c + a, r + b));

    const pts = corners.map(([cc, rr]) => ({ x: ox + cc * GRID, y: oy + rr * GRID }));
    const cum = [0];
    for (let i = 1; i < pts.length; i++) {
      cum.push(cum[i - 1]! + Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y));
    }
    traces.push({ pts, cum, total: cum[cum.length - 1]!, start: pts[0]!, end: pts[pts.length - 1]!, glow: 0 });
  }
  return traces;
}

function pointAt(t: Trace, s: number): Pt {
  const d = Math.max(0, Math.min(t.total, s));
  let i = 1;
  while (i < t.cum.length - 1 && t.cum[i]! < d) i++;
  const a = t.pts[i - 1]!;
  const b = t.pts[i]!;
  const seg = t.cum[i]! - t.cum[i - 1]! || 1;
  const k = (d - t.cum[i - 1]!) / seg;
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
}

/** The polyline of a trace between two distances, including any corners inside it. */
function between(t: Trace, d0: number, d1: number): Pt[] {
  const a = Math.max(0, d0);
  const b = Math.min(t.total, d1);
  const out = [pointAt(t, a)];
  for (let i = 1; i < t.pts.length - 1; i++) {
    if (t.cum[i]! > a && t.cum[i]! < b) out.push(t.pts[i]!);
  }
  out.push(pointAt(t, b));
  return out;
}

function drawBoard(ctx: CanvasRenderingContext2D, traces: Trace[], color: string, width: number, fillNodes: boolean) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  for (const t of traces) {
    // Stop the trace at the ring's edge, like the logo.
    const last = t.pts[t.pts.length - 1]!;
    const prev = t.pts[t.pts.length - 2]!;
    const len = Math.hypot(last.x - prev.x, last.y - prev.y) || 1;
    ctx.moveTo(t.pts[0]!.x, t.pts[0]!.y);
    for (let i = 1; i < t.pts.length - 1; i++) ctx.lineTo(t.pts[i]!.x, t.pts[i]!.y);
    ctx.lineTo(last.x - ((last.x - prev.x) / len) * NODE_R, last.y - ((last.y - prev.y) / len) * NODE_R);
  }
  ctx.stroke();
  for (const t of traces) {
    ctx.beginPath();
    ctx.arc(t.end.x, t.end.y, NODE_R, 0, Math.PI * 2);
    ctx.stroke();
    if (fillNodes) {
      ctx.beginPath();
      ctx.arc(t.end.x, t.end.y, 1.3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(t.start.x, t.start.y, 1.6, 0, Math.PI * 2);
    ctx.fill();
  }
}

const VIGNETTE =
  'radial-gradient(120% 90% at 60% 40%, transparent 0%, color-mix(in srgb, var(--bg) 8%, transparent) 35%, color-mix(in srgb, var(--bg) 40%, transparent) 60%, color-mix(in srgb, var(--bg) 78%, transparent) 80%, var(--bg) 100%)';
const LIGHT_MASK = `radial-gradient(closest-side, rgba(0,0,0,0.95), rgba(0,0,0,0.45) 45%, rgba(0,0,0,0))`;

export function CircuitField({
  theme,
  className,
  apiRef,
}: {
  theme: string;
  className?: string;
  apiRef?: { current: FieldApi | null };
}) {
  const boardRef = useRef<HTMLCanvasElement>(null);
  const litRef = useRef<HTMLCanvasElement>(null);
  const litWrapRef = useRef<HTMLDivElement>(null);
  const fxRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const board = boardRef.current;
    const lit = litRef.current;
    const litWrap = litWrapRef.current;
    const fx = fxRef.current;
    const host = (fx?.closest('[data-circuit-host]') as HTMLElement | null) ?? fx?.parentElement;
    if (!board || !lit || !litWrap || !fx || !host) return;
    const ctx = fx.getContext('2d');
    const bctx = board.getContext('2d');
    const lctx = lit.getContext('2d');
    if (!ctx || !bctx || !lctx) return;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let w = 0;
    let h = 0;
    let dpr = 1;
    let traces: Trace[] = [];
    let signals: Signal[] = [];
    let ripples: Ripple[] = [];
    let rgb: [number, number, number] = [111, 208, 255];
    let raf = 0;
    let running = false;
    let last = 0;
    let spawnAcc = 0;
    const pointer = { x: 0, y: 0, inside: false };
    const light = { x: 0, y: 0, a: 0 };

    const placeLight = () => {
      const x = light.x - LIGHT_R;
      const y = light.y - LIGHT_R;
      litWrap.style.maskPosition = `${x}px ${y}px`;
      litWrap.style.webkitMaskPosition = `${x}px ${y}px`;
      litWrap.style.opacity = String(reduced ? 0 : light.a);
    };

    const layout = () => {
      const rect = host.getBoundingClientRect();
      w = Math.max(1, Math.floor(rect.width));
      h = Math.max(1, Math.floor(rect.height));
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      for (const c of [board, lit, fx]) {
        c.width = Math.floor(w * dpr);
        c.height = Math.floor(h * dpr);
        c.style.width = `${w}px`;
        c.style.height = `${h}px`;
      }
      traces = buildTraces(w, h, 0x3a0 + Math.round(w / 100));
      signals = [];
      const root = document.documentElement;
      const trace = cssVar(root, '--trace', 'rgba(42,163,236,0.16)');
      const signal = cssVar(root, '--signal', '#6fd0ff');
      rgb = hexToRgb(signal);
      for (const [c2, color, width, fill] of [
        [bctx, trace, 1.25, false],
        [lctx, signal, 1.5, true],
      ] as const) {
        c2.setTransform(dpr, 0, 0, dpr, 0, 0);
        c2.clearRect(0, 0, w, h);
        drawBoard(c2, traces, color, width, fill);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      light.x = pointer.x = w * 0.62;
      light.y = pointer.y = h * 0.45;
      placeLight();
    };

    const spawn = (trace: Trace, fast = false) => {
      signals.push({
        trace,
        s: 0,
        speed: fast ? 300 + Math.random() * 180 : 90 + Math.random() * 110,
        tail: fast ? 70 : 46,
        bright: fast ? 1 : 0.75,
      });
    };

    const nearest = (x: number, y: number, radius: number, limit: number) =>
      traces
        .map((t) => ({ t, d: Math.min(Math.hypot(t.start.x - x, t.start.y - y), Math.hypot(t.end.x - x, t.end.y - y)) }))
        .filter((o) => o.d < radius)
        .sort((a, b) => a.d - b.d)
        .slice(0, limit)
        .map((o) => o.t);

    const rgba = (a: number) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      // A decorative layer doesn't need to redraw at 144 or 240 Hz. Everything
      // here is time-based, so ~60 fps looks the same with a fraction of the work.
      if (last && now - last < 15) return;
      const dt = Math.min(0.05, (now - (last || now)) / 1000);
      last = now;

      // Frame-rate independent smoothing: the same feel at 60, 120 or 144 Hz.
      const k = 1 - Math.exp(-dt * 8);
      light.x += (pointer.x - light.x) * k;
      light.y += (pointer.y - light.y) * k;
      light.a += ((pointer.inside ? 1 : 0.35) - light.a) * (1 - Math.exp(-dt * 3.9));
      placeLight();

      // Ambient signals; bias spawns toward the light when the pointer is in.
      spawnAcc += dt;
      if (spawnAcc > 0.18 && signals.length < MAX_SIGNALS && traces.length) {
        spawnAcc = 0;
        const near = pointer.inside && Math.random() < 0.55 ? nearest(light.x, light.y, 280, 12) : [];
        const pool = near.length ? near : traces;
        spawn(pool[Math.floor(Math.random() * pool.length)]!);
      }

      ctx.clearRect(0, 0, w, h);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Signals: one gradient-stroked polyline for the tail, one dot for the head.
      const alive: Signal[] = [];
      for (const sg of signals) {
        sg.s += sg.speed * dt;
        // A delivery lands when its head reaches the node, not when the tail clears it.
        if (sg.onLand && sg.s >= sg.trace.total) {
          sg.trace.glow = 1;
          const cb = sg.onLand;
          sg.onLand = undefined;
          cb(sg.trace.end);
        }
        if (sg.s >= sg.trace.total + sg.tail) {
          sg.trace.glow = 1;
          continue;
        }
        alive.push(sg);
        const head = Math.min(sg.s, sg.trace.total);
        const tailStart = sg.s - sg.tail;
        if (tailStart < sg.trace.total && head > tailStart) {
          const pts = between(sg.trace, tailStart, head);
          const a = pts[0]!;
          const b = pts[pts.length - 1]!;
          if (a.x !== b.x || a.y !== b.y) {
            const g = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
            g.addColorStop(0, rgba(0));
            g.addColorStop(1, rgba(sg.bright));
            ctx.strokeStyle = g;
            ctx.lineWidth = 1.7;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i]!.x, pts[i]!.y);
            ctx.stroke();
          }
        }
        if (sg.s <= sg.trace.total) {
          const p = pointAt(sg.trace, head);
          ctx.fillStyle = rgba(0.2 * sg.bright);
          ctx.beginPath();
          ctx.arc(p.x, p.y, 5.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = rgba(sg.bright);
          ctx.beginPath();
          ctx.arc(p.x, p.y, 1.8, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      signals = alive;

      // Nodes flash when a signal lands, then decay (time-based, not per-frame).
      const decay = Math.exp(-dt * 4.35);
      for (const t of traces) {
        if (t.glow < 0.02) {
          t.glow = 0;
          continue;
        }
        ctx.strokeStyle = rgba(t.glow * 0.9);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(t.end.x, t.end.y, NODE_R + (1 - t.glow) * 7, 0, Math.PI * 2);
        ctx.stroke();
        t.glow *= decay;
      }

      // Click ripples: ease-out radius, linear fade.
      ripples = ripples.filter((rp) => {
        rp.t += dt / 0.75;
        if (rp.t >= 1) return false;
        const e = 1 - (1 - rp.t) ** 3;
        ctx.strokeStyle = rgba((1 - rp.t) * 0.5);
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(rp.x, rp.y, 8 + e * 150, 0, Math.PI * 2);
        ctx.stroke();
        return true;
      });
    };

    const start = () => {
      if (running || reduced) return;
      running = true;
      last = 0;
      raf = requestAnimationFrame(frame);
    };
    const stop = () => {
      running = false;
      cancelAnimationFrame(raf);
    };

    const toLocal = (e: PointerEvent) => {
      const rect = host.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top, rect };
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const p = toLocal(e);
      pointer.x = p.x;
      pointer.y = p.y;
      pointer.inside = p.x >= 0 && p.y >= 0 && p.x <= p.rect.width && p.y <= p.rect.height;
    };
    const onLeave = () => {
      pointer.inside = false;
    };
    const onDown = (e: PointerEvent) => {
      if ((e.target as Element).closest('a,button,input,textarea,select,[role="button"]')) return;
      if (reduced) return;
      const p = toLocal(e);
      ripples.push({ x: p.x, y: p.y, t: 0 });
      for (const t of nearest(p.x, p.y, 240, 10)) spawn(t, true);
      pointer.x = p.x;
      pointer.y = p.y;
    };

    // Deliveries go to nodes in the empty right-hand part of the hero, on traces
    // long enough for the signal to be seen travelling, and never twice in a row
    // to the same neighbourhood. A tag (up to TAG_W wide) opens rightwards from
    // its node, or leftwards near the edge; either way it must stay clear of the
    // left 55% of the hero, where the headline and copy are.
    const TAG_W = 390;
    let lastDrop: Pt | null = null;
    const deliver: FieldApi['deliver'] = (onLand) => {
      if (!running || reduced || !traces.length) return false;
      const pool = traces.filter(
        (t) =>
          t.end.x > w * 0.58 &&
          t.end.x < w * 0.94 &&
          (t.end.x + TAG_W <= w || t.end.x - TAG_W >= w * 0.55) &&
          t.end.y > h * 0.2 &&
          t.end.y < h * 0.76 &&
          t.total > 110 &&
          (!lastDrop || Math.hypot(t.end.x - lastDrop.x, t.end.y - lastDrop.y) > 220),
      );
      const t = pool[Math.floor(Math.random() * pool.length)];
      if (!t) return false;
      lastDrop = t.end;
      const size = { w, h };
      signals.push({ trace: t, s: 0, speed: 230, tail: 96, bright: 1, onLand: (node) => onLand(node, size) });
      return true;
    };
    if (apiRef) apiRef.current = { deliver };

    layout();
    const ro = new ResizeObserver(() => layout());
    ro.observe(host);
    const io = new IntersectionObserver(([entry]) => (entry?.isIntersecting ? start() : stop()), { threshold: 0 });
    io.observe(host);
    host.addEventListener('pointermove', onMove);
    host.addEventListener('pointerleave', onLeave);
    host.addEventListener('pointerdown', onDown);

    return () => {
      stop();
      if (apiRef) apiRef.current = null;
      ro.disconnect();
      io.disconnect();
      host.removeEventListener('pointermove', onMove);
      host.removeEventListener('pointerleave', onLeave);
      host.removeEventListener('pointerdown', onDown);
    };
  }, [theme, apiRef]);

  return (
    <div aria-hidden="true" className={className}>
      <canvas ref={boardRef} className="absolute left-0 top-0" />
      <div
        ref={litWrapRef}
        className="absolute inset-0 opacity-0"
        style={{
          maskImage: LIGHT_MASK,
          WebkitMaskImage: LIGHT_MASK,
          maskRepeat: 'no-repeat',
          WebkitMaskRepeat: 'no-repeat',
          maskSize: `${LIGHT_R * 2}px ${LIGHT_R * 2}px`,
          WebkitMaskSize: `${LIGHT_R * 2}px ${LIGHT_R * 2}px`,
        }}
      >
        <canvas ref={litRef} className="absolute left-0 top-0" />
      </div>
      <canvas ref={fxRef} className="absolute left-0 top-0" />
      <div className="absolute inset-0" style={{ background: VIGNETTE }} />
    </div>
  );
}
