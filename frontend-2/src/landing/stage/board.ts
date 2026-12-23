/**
 * The boards of the stack, as plain data: traces routed at 0° and 45° on a
 * grid, each ending in a ring, five layers deep. Shared by the WebGL scene and
 * by the still drawing shown when WebGL isn't available, so both show the
 * same structure. No three.js in here.
 */
import { mulberry32 } from '../../lib/rng';

export const LAYER_COUNT = 5;
export const CELL = 0.5;

export type V2 = [number, number];
export interface Trace {
  pts: V2[];
  cum: number[];
  len: number;
  layer: number;
  seed: number;
}

export function buildLayer(layer: number, cells: number, rand: () => number, density: number): Trace[] {
  const used = new Set<number>();
  const key = (c: number, r: number) => r * 1000 + c;
  const free = (c: number, r: number) => c >= 1 && r >= 1 && c < cells && r < cells && !used.has(key(c, r));
  const traces: Trace[] = [];
  const target = Math.floor((cells * cells) / density);
  const half = (cells * CELL) / 2;

  for (let attempt = 0; attempt < target * 8 && traces.length < target; attempt++) {
    let c = 1 + Math.floor(rand() * (cells - 1));
    let r = 1 + Math.floor(rand() * (cells - 1));
    if (!free(c, r)) continue;
    const a = rand() < 0.5 ? 1 : -1;
    const b = rand() < 0.5 ? 1 : -1;
    const alongX = rand() < 0.55;
    // [dc, dr, length]: the primary axis alternates per trace for variety.
    const step = (along: number, across: number, len: number): [number, number, number] =>
      alongX ? [along, across, len] : [across, along, len];
    const plan: [number, number, number][] = [];
    if (rand() < 0.25) plan.push(step(0, b, 1 + Math.floor(rand() * 3)));
    plan.push(step(a, 0, 2 + Math.floor(rand() * 6)));
    if (rand() < 0.7) plan.push(step(a, b, 1 + Math.floor(rand() * 3)));
    plan.push(step(a, 0, 1 + Math.floor(rand() * 5)));

    const cellsOn: V2[] = [[c, r]];
    const corners: V2[] = [[c, r]];
    let ok = true;
    for (const [dc, dr, len] of plan) {
      for (let i = 0; i < len; i++) {
        c += dc;
        r += dr;
        if (!free(c, r)) {
          ok = false;
          break;
        }
        cellsOn.push([c, r]);
      }
      if (!ok) break;
      corners.push([c, r]);
    }
    if (!ok || cellsOn.length < 4) continue;
    for (const [cc, rr] of cellsOn) used.add(key(cc, rr));
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) used.add(key(c + i, r + j));

    const pts = corners.map(([cc, rr]) => [cc * CELL - half, rr * CELL - half] as V2);
    const cum = [0];
    for (let i = 1; i < pts.length; i++) {
      cum.push(cum[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]));
    }
    traces.push({ pts, cum, len: cum[cum.length - 1]!, layer, seed: rand() });
  }
  return traces;
}

/**
 * All five boards. Deeper layers are denser: complexity grows the further down
 * you go. The returned generator continues the same seeded sequence, so callers
 * that need more randomness (vias, for instance) stay deterministic.
 */
export function buildBoards(mobile: boolean) {
  const cells = mobile ? 18 : 24;
  const half = (cells * CELL) / 2;
  const rand = mulberry32(0x3a0c0de);
  const traces: Trace[] = [];
  for (let l = 0; l < LAYER_COUNT; l++) {
    const density = (mobile ? 16 : 14) - l * 1.2;
    traces.push(...buildLayer(l, cells, rand, density));
  }
  return { cells, half, traces, rand };
}
