/**
 * The stack: five circuit boards, one per layer of a system (surface,
 * application, network, memory, kernel), drawn in the logo's grammar —
 * traces at 0° and 45° on a grid, each ending in a ring node.
 *
 * Cheap by construction:
 *  - All five layers share one geometry per kind (traces, nodes, grid, heads,
 *    vias), so the whole structure is five draw calls plus dust. A layer's
 *    height comes from a uniform array, so separating the layers on scroll is
 *    a uniform update, not a geometry rebuild.
 *  - Light travelling along a trace is computed in the shaders from the
 *    distance along the line and the clock. Nothing is re-uploaded per frame.
 *  - The loop runs only while the stage is on screen, and draws at most ~60
 *    frames a second; everything moves by time, so it looks the same at 144 Hz.
 *
 * The page drives it with one number, the story progress (0–1), and reads back
 * screen positions for the DOM labels that are pinned to the structure.
 */
import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  LineSegments,
  PerspectiveCamera,
  Points,
  Scene,
  ShaderMaterial,
  Vector3,
  WebGLRenderer,
} from 'three';
import { mulberry32 } from '../../lib/rng';
import { CELL, LAYER_COUNT, buildBoards } from './board';

export { LAYER_COUNT };
const NODE_R = 0.1;
/* Signal timing, shared by every shader so heads, tails and node flashes agree. */
const SPEED = 2.4; // world units per second
const GAP = 7.0; // rest distance between two passes on the same trace

export interface Anchor {
  x: number;
  y: number;
  /** 0–1: how present the anchor should be at the current progress. */
  o: number;
}

export interface StackFrame {
  /** One per layer: right edge of the board on screen, at the board's height. */
  layers: Anchor[];
  /** One per discovery node. */
  finds: Anchor[];
}

/** 'lost': the GPU dropped the context (it may come back); 'failed': a shader would not compile. */
export type StackStatus = 'ok' | 'lost' | 'failed';

export interface StackOptions {
  canvas: HTMLCanvasElement;
  mobile: boolean;
  reduced: boolean;
  /** Layer index for each discovery node (the featured files' layers). */
  findLayers: number[];
  ground: string;
  base: string;
  hot: string;
  onFrame?: (f: StackFrame) => void;
  onStatus?: (s: StackStatus) => void;
}

export interface StackApi {
  setProgress: (p: number) => void;
  setPointer: (x: number, y: number) => void;
  setActive: (on: boolean) => void;
  resize: (w: number, h: number) => void;
  dispose: () => void;
}

/* ─── Shaders ──────────────────────────────────────────────────────── */

const COMMON = /* glsl */ `
  uniform float uLayerY[${LAYER_COUNT}];
  uniform float uIllum[${LAYER_COUNT}];
  uniform float uReveal[${LAYER_COUNT}];
  uniform float uTime;
  uniform float uFogNear;
  uniform float uFogFar;
  float litAt(int li, vec2 xz) {
    float wave = 1.0 - smoothstep(uReveal[li] - 1.4, uReveal[li], length(xz));
    return uIllum[li] * wave;
  }
  float fogAt(float depth) {
    return clamp(1.0 - (depth - uFogNear) / (uFogFar - uFogNear), 0.18, 1.0);
  }
  float headAt(float seed, float len) {
    float period = len + ${GAP.toFixed(1)};
    return mod(uTime * ${SPEED.toFixed(2)} + seed * period, period);
  }
`;

const TRACE_VERT = /* glsl */ `
  ${COMMON}
  attribute float aLayer;
  attribute float aDist;
  attribute float aLen;
  attribute float aSeed;
  varying float vDist;
  varying float vLen;
  varying float vSeed;
  varying float vLit;
  varying float vFog;
  void main() {
    int li = int(aLayer + 0.5);
    vec3 p = position;
    p.y += uLayerY[li];
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    vDist = aDist;
    vLen = aLen;
    vSeed = aSeed;
    vLit = litAt(li, position.xz);
    vFog = fogAt(-mv.z);
  }
`;

const TRACE_FRAG = /* glsl */ `
  uniform vec3 uBase;
  uniform vec3 uHot;
  uniform float uTime;
  uniform float uActivity;
  uniform float uGain;
  varying float vDist;
  varying float vLen;
  varying float vSeed;
  varying float vLit;
  varying float vFog;
  void main() {
    float period = vLen + ${GAP.toFixed(1)};
    float head = mod(uTime * ${SPEED.toFixed(2)} + vSeed * period, period);
    float behind = head - vDist;
    float pulse = (behind > 0.0 && behind < 2.6) ? exp(-behind * 1.7) : 0.0;
    pulse *= uActivity * vLit;
    float base = 0.1 + 0.55 * vLit;
    vec3 col = uBase * base + uHot * pulse * 1.5;
    gl_FragColor = vec4(col * vFog * uGain, 1.0);
  }
`;

const GRID_VERT = /* glsl */ `
  ${COMMON}
  attribute float aLayer;
  attribute float aBright;
  varying float vLit;
  varying float vBright;
  varying float vFog;
  void main() {
    int li = int(aLayer + 0.5);
    vec3 p = position;
    p.y += uLayerY[li];
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    vLit = litAt(li, position.xz);
    vBright = aBright;
    vFog = fogAt(-mv.z);
  }
`;

const GRID_FRAG = /* glsl */ `
  uniform vec3 uBase;
  uniform float uGain;
  varying float vLit;
  varying float vBright;
  varying float vFog;
  void main() {
    float a = vBright * (0.07 + 0.32 * vLit);
    gl_FragColor = vec4(uBase * a * vFog * uGain, 1.0);
  }
`;

const NODE_VERT = /* glsl */ `
  ${COMMON}
  attribute float aLayer;
  attribute float aKind;
  attribute float aLen;
  attribute float aSeed;
  uniform float uPx;
  uniform float uMaxPt;
  varying float vLit;
  varying float vKind;
  varying float vFlash;
  varying float vFog;
  void main() {
    int li = int(aLayer + 0.5);
    vec3 p = position;
    p.y += uLayerY[li];
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    float after = headAt(aSeed, aLen) - aLen;
    vFlash = (aKind > 0.5 && after > 0.0 && after < 1.6) ? exp(-after * 2.4) : 0.0;
    vLit = litAt(li, position.xz);
    vKind = aKind;
    vFog = fogAt(-mv.z);
    float size = aKind > 0.5 ? 0.22 : 0.1;
    // Capped, so rings close to the camera stay small and the boards stay legible.
    gl_PointSize = min(uPx * size * (1.0 + vFlash * 0.6) / -mv.z, uMaxPt * (1.0 + vFlash * 0.6));
  }
`;

const NODE_FRAG = /* glsl */ `
  uniform vec3 uBase;
  uniform vec3 uHot;
  uniform float uActivity;
  uniform float uGain;
  varying float vLit;
  varying float vKind;
  varying float vFlash;
  varying float vFog;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    float ring = smoothstep(0.5, 0.62, d) * (1.0 - smoothstep(0.82, 0.98, d));
    float dot = 1.0 - smoothstep(0.2, 0.75, d);
    float shape = vKind > 0.5 ? ring : dot;
    float flash = vFlash * uActivity * vLit;
    vec3 col = uBase * shape * (0.08 + 0.55 * vLit) + uHot * (shape * flash * 1.6 + (1.0 - d) * flash * 0.5);
    gl_FragColor = vec4(col * vFog * uGain, 1.0);
  }
`;

const HEAD_VERT = /* glsl */ `
  ${COMMON}
  attribute float aLayer;
  attribute float aLen;
  attribute float aSeed;
  attribute float aN;
  attribute vec4 aC01;
  attribute vec4 aC23;
  attribute vec2 aC4;
  attribute vec4 aCum;
  uniform float uPx;
  uniform float uMaxPt;
  uniform float uActivity;
  varying float vAlpha;
  varying float vFog;
  vec2 pt(int i) {
    if (i == 0) return aC01.xy;
    if (i == 1) return aC01.zw;
    if (i == 2) return aC23.xy;
    if (i == 3) return aC23.zw;
    return aC4;
  }
  float cumAt(int i) {
    if (i == 0) return 0.0;
    if (i == 1) return aCum.x;
    if (i == 2) return aCum.y;
    if (i == 3) return aCum.z;
    return aCum.w;
  }
  void main() {
    float head = headAt(aSeed, aLen);
    float d = clamp(head, 0.0, aLen);
    int n = int(aN + 0.5);
    vec2 p = aC01.xy;
    for (int i = 1; i < 5; i++) {
      if (i >= n) break;
      float c0 = cumAt(i - 1);
      float c1 = cumAt(i);
      if (d <= c1 || i == n - 1) {
        float k = clamp((d - c0) / max(c1 - c0, 0.0001), 0.0, 1.0);
        p = mix(pt(i - 1), pt(i), k);
        break;
      }
    }
    int li = int(aLayer + 0.5);
    vec4 mv = modelViewMatrix * vec4(p.x, uLayerY[li], p.y, 1.0);
    gl_Position = projectionMatrix * mv;
    float on = (head > 0.0 && head < aLen) ? 1.0 : 0.0;
    vAlpha = on * uActivity * litAt(li, p);
    vFog = fogAt(-mv.z);
    gl_PointSize = min(uPx * 0.42 / -mv.z, uMaxPt * 1.8);
  }
`;

const HEAD_FRAG = /* glsl */ `
  uniform vec3 uHot;
  uniform float uGain;
  varying float vAlpha;
  varying float vFog;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0 || vAlpha < 0.01) discard;
    float core = 1.0 - smoothstep(0.0, 0.28, d);
    float halo = pow(1.0 - d, 2.2) * 0.55;
    gl_FragColor = vec4(uHot * (core + halo) * vAlpha * vFog * uGain, 1.0);
  }
`;

/* Vias: vertical light between layers. aT is 0 at the upper board, 1 at the lower. */
const VIA_VERT = /* glsl */ `
  ${COMMON}
  attribute float aFrom;
  attribute float aT;
  attribute float aSeed;
  varying float vT;
  varying float vSeed;
  varying float vFog;
  void main() {
    int a = int(aFrom + 0.5);
    float y = mix(uLayerY[a], uLayerY[a + 1], aT);
    vec4 mv = modelViewMatrix * vec4(position.x, y, position.z, 1.0);
    gl_Position = projectionMatrix * mv;
    vT = aT;
    vSeed = aSeed;
    vFog = fogAt(-mv.z);
  }
`;

const VIA_FRAG = /* glsl */ `
  uniform vec3 uBase;
  uniform vec3 uHot;
  uniform float uTime;
  uniform float uVias;
  uniform float uGain;
  varying float vT;
  varying float vSeed;
  varying float vFog;
  void main() {
    float head = fract(uTime * 0.45 + vSeed);
    float behind = head - vT;
    float pulse = (behind > 0.0 && behind < 0.35) ? exp(-behind * 9.0) : 0.0;
    vec3 col = uBase * 0.16 + uHot * pulse * 1.4;
    gl_FragColor = vec4(col * uVias * vFog * uGain, 1.0);
  }
`;

const FIND_VERT = /* glsl */ `
  ${COMMON}
  attribute float aLayer;
  attribute float aSeed;
  uniform float uPx;
  uniform float uMaxPt;
  uniform float uFind;
  varying float vPulse;
  varying float vFog;
  void main() {
    int li = int(aLayer + 0.5);
    vec4 mv = modelViewMatrix * vec4(position.x, uLayerY[li], position.z, 1.0);
    gl_Position = projectionMatrix * mv;
    vPulse = 0.5 + 0.5 * sin(uTime * 2.2 + aSeed * 6.283);
    vFog = fogAt(-mv.z);
    gl_PointSize = min(uPx * (0.9 + vPulse * 0.25) / -mv.z, uMaxPt * 6.0) * uFind;
  }
`;

const FIND_FRAG = /* glsl */ `
  uniform vec3 uHot;
  uniform float uFind;
  uniform float uGain;
  varying float vPulse;
  varying float vFog;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    float ring = smoothstep(0.34, 0.42, d) * (1.0 - smoothstep(0.5, 0.58, d));
    float outer = smoothstep(0.78, 0.84, d) * (1.0 - smoothstep(0.9, 0.98, d)) * (0.35 + 0.65 * vPulse);
    float core = 1.0 - smoothstep(0.0, 0.16, d);
    float halo = pow(1.0 - d, 3.0) * 0.4;
    gl_FragColor = vec4(uHot * (ring + outer * 0.7 + core + halo) * uFind * vFog * uGain, 1.0);
  }
`;

const DUST_VERT = /* glsl */ `
  uniform float uTime;
  uniform float uPx;
  attribute float aSeed;
  varying float vA;
  void main() {
    vec3 p = position;
    p.y += sin(uTime * 0.15 + aSeed * 30.0) * 0.35;
    p.x += cos(uTime * 0.11 + aSeed * 17.0) * 0.25;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    vA = 0.25 + 0.75 * fract(aSeed * 7.31);
    gl_PointSize = uPx * 0.05 / -mv.z;
  }
`;

const DUST_FRAG = /* glsl */ `
  uniform vec3 uBase;
  uniform float uDust;
  varying float vA;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    gl_FragColor = vec4(uBase * (1.0 - d) * vA * uDust, 1.0);
  }
`;

/* ─── Timeline helpers ─────────────────────────────────────────────── */

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Piecewise interpolation through keyframes, eased between each pair. */
function track(keys: [number, number][], p: number) {
  if (p <= keys[0]![0]) return keys[0]![1];
  for (let i = 1; i < keys.length; i++) {
    const [p1, v1] = keys[i]!;
    const [p0, v0] = keys[i - 1]!;
    if (p <= p1) return lerp(v0, v1, smooth(p0, p1, p));
  }
  return keys[keys.length - 1]![1];
}

/* Camera path through the scenes (story progress → value). Scene windows:
   initialization 0–.16, connectivity .16–.42, discovery .42–.72, intelligence .72–1. */
/* The camera closes in on the top board, then pulls back as the layers
   separate into an exploded view, and lowers its aim down the stack: the
   descent "beneath the surface" happens by looking down through the layers,
   never from inside them, where the boards would read edge-on. */
const CAM_R: [number, number][] = [[0, 23], [0.16, 21.5], [0.42, 15.5], [0.58, 29], [0.72, 33], [0.86, 32], [1, 33]];
const CAM_Y: [number, number][] = [[0, 12.5], [0.16, 11], [0.42, 8.6], [0.58, 11], [0.72, 8], [0.86, 8.5], [1, 9]];
const CAM_AZ: [number, number][] = [[0, 0.62], [0.16, 0.72], [0.42, 1.02], [0.58, 1.28], [0.72, 1.5], [1, 1.82]];
// Early on the camera aims above the stack, so it sits low in the frame, under the headline.
const AIM_Y: [number, number][] = [[0, 3.4], [0.16, 2.4], [0.42, 0.6], [0.58, -0.4], [0.72, -1.4], [0.86, -0.8], [1, -0.6]];
const SPACING: [number, number][] = [[0, 0.78], [0.42, 0.85], [0.7, 2.6], [1, 2.6]];
/* Lens shift: while the scene text sits on the left, the stack moves right (desktop) or up (phones). */
const SHIFT: [number, number][] = [[0, 0], [0.13, 0], [0.24, 0.14], [0.45, 0.14], [0.6, 0.1], [0.88, 0.1], [1, 0.06]];

/* ─── The scene ────────────────────────────────────────────────────── */

export function createStackScene(opts: StackOptions): StackApi {
  const { canvas, mobile, reduced } = opts;
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  const dprCap = mobile ? 1.25 : 1.75;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
  renderer.setClearColor(new Color(opts.ground), 1);
  // Report trouble instead of rendering a black rectangle: the page swaps in
  // the still drawing while the GPU is unavailable.
  renderer.debug.onShaderError = () => opts.onStatus?.('failed');
  const onLost = (e: Event) => {
    e.preventDefault(); // allows the browser to restore the context
    opts.onStatus?.('lost');
  };
  const onRestored = () => opts.onStatus?.('ok');
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);

  const scene = new Scene();
  const camera = new PerspectiveCamera(mobile ? 42 : 32, 1, 0.1, 200);
  const stack = new Group();
  scene.add(stack);

  const { cells, half, traces, rand } = buildBoards(mobile);

  /* Shared uniforms: one object per name, referenced by every material. */
  const layerY = new Array<number>(LAYER_COUNT).fill(0);
  const illum = new Array<number>(LAYER_COUNT).fill(0);
  const reveal = new Array<number>(LAYER_COUNT).fill(0);
  const U = {
    uLayerY: { value: layerY },
    uIllum: { value: illum },
    uReveal: { value: reveal },
    uTime: { value: 0 },
    uFogNear: { value: 10 },
    uFogFar: { value: 40 },
    uBase: { value: new Color(opts.base) },
    uHot: { value: new Color(opts.hot) },
    uActivity: { value: 0 },
    uVias: { value: 0 },
    uFind: { value: 0 },
    uDust: { value: 0 },
    uGain: { value: 0 },
    uPx: { value: 1 },
    uMaxPt: { value: 14 },
  };
  const material = (vertexShader: string, fragmentShader: string) =>
    new ShaderMaterial({
      uniforms: U,
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: AdditiveBlending,
    });
  const disposables: { dispose: () => void }[] = [];
  const add = <T extends LineSegments | Points>(obj: T) => {
    obj.frustumCulled = false; // heights come from uniforms; bounds would be wrong
    stack.add(obj);
    disposables.push(obj.geometry, obj.material as ShaderMaterial);
    return obj;
  };

  /* Traces (stopping at the ring's edge, like the logo). */
  {
    const pos: number[] = [];
    const layer: number[] = [];
    const dist: number[] = [];
    const len: number[] = [];
    const seed: number[] = [];
    for (const t of traces) {
      for (let i = 1; i < t.pts.length; i++) {
        const a = t.pts[i - 1]!;
        let b = t.pts[i]!;
        if (i === t.pts.length - 1) {
          const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
          b = [b[0] - ((b[0] - a[0]) / L) * NODE_R, b[1] - ((b[1] - a[1]) / L) * NODE_R];
        }
        pos.push(a[0], 0, a[1], b[0], 0, b[1]);
        layer.push(t.layer, t.layer);
        dist.push(t.cum[i - 1]!, t.cum[i]!);
        len.push(t.len, t.len);
        seed.push(t.seed, t.seed);
      }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    g.setAttribute('aLayer', new Float32BufferAttribute(layer, 1));
    g.setAttribute('aDist', new Float32BufferAttribute(dist, 1));
    g.setAttribute('aLen', new Float32BufferAttribute(len, 1));
    g.setAttribute('aSeed', new Float32BufferAttribute(seed, 1));
    add(new LineSegments(g, material(TRACE_VERT, TRACE_FRAG)));
  }

  /* Grid, board frame, corner marks and edge ticks: the fine technical detail. */
  {
    const pos: number[] = [];
    const layer: number[] = [];
    const bright: number[] = [];
    const seg = (l: number, x1: number, z1: number, x2: number, z2: number, b: number) => {
      pos.push(x1, 0, z1, x2, 0, z2);
      layer.push(l, l);
      bright.push(b, b);
    };
    for (let l = 0; l < LAYER_COUNT; l++) {
      for (let i = 2; i < cells; i += 2) {
        const v = i * CELL - half;
        seg(l, v, -half, v, half, 0.32);
        seg(l, -half, v, half, v, 0.32);
      }
      seg(l, -half, -half, half, -half, 1);
      seg(l, half, -half, half, half, 1);
      seg(l, half, half, -half, half, 1);
      seg(l, -half, half, -half, -half, 1);
      const m = half + 0.35;
      const k = 0.6;
      for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        seg(l, sx * m, sz * m, sx * (m - k), sz * m, 1.6);
        seg(l, sx * m, sz * m, sx * m, sz * (m - k), 1.6);
      }
      for (let i = 1; i < cells; i++) {
        const v = i * CELL - half;
        const t = i % 4 === 0 ? 0.22 : 0.1;
        seg(l, v, half, v, half + t, 0.9);
        seg(l, half, v, half + t, v, 0.9);
      }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    g.setAttribute('aLayer', new Float32BufferAttribute(layer, 1));
    g.setAttribute('aBright', new Float32BufferAttribute(bright, 1));
    add(new LineSegments(g, material(GRID_VERT, GRID_FRAG)));
  }

  /* Nodes: a ring where each trace lands, a dot where it starts. */
  const rings: { x: number; z: number; layer: number }[] = [];
  {
    const pos: number[] = [];
    const layer: number[] = [];
    const kind: number[] = [];
    const len: number[] = [];
    const seed: number[] = [];
    for (const t of traces) {
      const s = t.pts[0]!;
      const e = t.pts[t.pts.length - 1]!;
      pos.push(s[0], 0, s[1], e[0], 0, e[1]);
      layer.push(t.layer, t.layer);
      kind.push(0, 1);
      len.push(t.len, t.len);
      seed.push(t.seed, t.seed);
      rings.push({ x: e[0], z: e[1], layer: t.layer });
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    g.setAttribute('aLayer', new Float32BufferAttribute(layer, 1));
    g.setAttribute('aKind', new Float32BufferAttribute(kind, 1));
    g.setAttribute('aLen', new Float32BufferAttribute(len, 1));
    g.setAttribute('aSeed', new Float32BufferAttribute(seed, 1));
    add(new Points(g, material(NODE_VERT, NODE_FRAG)));
  }

  /* Signal heads: one point per trace, positioned along it in the shader. */
  {
    const pos: number[] = [];
    const layer: number[] = [];
    const len: number[] = [];
    const seed: number[] = [];
    const n: number[] = [];
    const c01: number[] = [];
    const c23: number[] = [];
    const c4: number[] = [];
    const cum: number[] = [];
    for (const t of traces) {
      const P = (i: number) => t.pts[Math.min(i, t.pts.length - 1)]!;
      const C = (i: number) => t.cum[Math.min(i, t.cum.length - 1)]!;
      pos.push(P(0)[0], 0, P(0)[1]);
      layer.push(t.layer);
      len.push(t.len);
      seed.push(t.seed);
      n.push(Math.min(5, t.pts.length));
      c01.push(P(0)[0], P(0)[1], P(1)[0], P(1)[1]);
      c23.push(P(2)[0], P(2)[1], P(3)[0], P(3)[1]);
      c4.push(P(4)[0], P(4)[1]);
      cum.push(C(1), C(2), C(3), C(4));
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    g.setAttribute('aLayer', new Float32BufferAttribute(layer, 1));
    g.setAttribute('aLen', new Float32BufferAttribute(len, 1));
    g.setAttribute('aSeed', new Float32BufferAttribute(seed, 1));
    g.setAttribute('aN', new Float32BufferAttribute(n, 1));
    g.setAttribute('aC01', new Float32BufferAttribute(c01, 4));
    g.setAttribute('aC23', new Float32BufferAttribute(c23, 4));
    g.setAttribute('aC4', new Float32BufferAttribute(c4, 2));
    g.setAttribute('aCum', new Float32BufferAttribute(cum, 4));
    add(new Points(g, material(HEAD_VERT, HEAD_FRAG)));
  }

  /* Vias between neighbouring layers, dropped from rings of the upper board. */
  {
    const pos: number[] = [];
    const from: number[] = [];
    const t01: number[] = [];
    const seed: number[] = [];
    const perGap = mobile ? 5 : 9;
    for (let l = 0; l < LAYER_COUNT - 1; l++) {
      const pool = rings.filter((r) => r.layer === l);
      for (let i = 0; i < perGap && pool.length; i++) {
        const r = pool.splice(Math.floor(rand() * pool.length), 1)[0]!;
        const s = rand();
        pos.push(r.x, 0, r.z, r.x, 0, r.z);
        from.push(l, l);
        t01.push(0, 1);
        seed.push(s, s);
      }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    g.setAttribute('aFrom', new Float32BufferAttribute(from, 1));
    g.setAttribute('aT', new Float32BufferAttribute(t01, 1));
    g.setAttribute('aSeed', new Float32BufferAttribute(seed, 1));
    add(new LineSegments(g, material(VIA_VERT, VIA_FRAG)));
  }

  /* Discovery nodes: the featured files, one ring each on its own layer. */
  const finds: { x: number; z: number; layer: number }[] = [];
  {
    const pos: number[] = [];
    const layer: number[] = [];
    const seed: number[] = [];
    opts.findLayers.forEach((l, i) => {
      const li = Math.max(0, Math.min(LAYER_COUNT - 1, l));
      // Mid-board rings read best: not hidden at the rim, not lost in the middle.
      const pool = rings.filter((r) => r.layer === li && Math.hypot(r.x, r.z) > half * 0.25 && Math.hypot(r.x, r.z) < half * 0.7);
      const pick = pool[Math.floor(mulberry32(0x51f + i * 977)() * pool.length)] ?? { x: 0, z: 0, layer: li };
      finds.push({ x: pick.x, z: pick.z, layer: li });
      pos.push(pick.x, 0, pick.z);
      layer.push(li);
      seed.push(i / 3);
    });
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    g.setAttribute('aLayer', new Float32BufferAttribute(layer, 1));
    g.setAttribute('aSeed', new Float32BufferAttribute(seed, 1));
    add(new Points(g, material(FIND_VERT, FIND_FRAG)));
  }

  /* Dust: a few hundred faint motes for depth. */
  if (!mobile) {
    const count = 320;
    const pos: number[] = [];
    const seed: number[] = [];
    for (let i = 0; i < count; i++) {
      pos.push((rand() - 0.5) * 34, (rand() - 0.5) * 18, (rand() - 0.5) * 34);
      seed.push(rand());
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new Float32BufferAttribute(seed, 1));
    const dust = new Points(g, material(DUST_VERT, DUST_FRAG));
    dust.frustumCulled = false;
    scene.add(dust);
    disposables.push(g, dust.material as ShaderMaterial);
  }

  /* ─── State and frame ──────────────────────────────────────────── */
  let width = 1;
  let height = 1;
  let progress = reduced ? 0.5 : 0;
  let running = false;
  let raf = 0;
  let last = 0;
  let clock = 0;
  let intro = reduced ? 1 : 0;
  const pointer = { x: 0, y: 0, sx: 0, sy: 0 };

  const layerAnchors: Anchor[] = Array.from({ length: LAYER_COUNT }, () => ({ x: 0, y: 0, o: 0 }));
  const findAnchors: Anchor[] = finds.map(() => ({ x: 0, y: 0, o: 0 }));
  const frameOut: StackFrame = { layers: layerAnchors, finds: findAnchors };
  const v = new Vector3();
  const aim = new Vector3();

  const project = (x: number, y: number, z: number) => {
    v.set(x, y, z).applyMatrix4(stack.matrixWorld).project(camera);
    return { x: (v.x * 0.5 + 0.5) * width, y: (-v.y * 0.5 + 0.5) * height, behind: v.z > 1 };
  };

  const apply = () => {
    const p = progress;
    const ease = intro * intro * (3 - 2 * intro);

    // Layers: compact stack that separates during discovery.
    const s = track(SPACING, p);
    for (let i = 0; i < LAYER_COUNT; i++) layerY[i] = (2 - i) * s;

    // Light: the top board wakes on load, then floods outward during
    // connectivity, and flows down layer by layer.
    for (let i = 0; i < LAYER_COUNT; i++) {
      // On load the top board half-wakes from its centre and the rest of the
      // stack is a faint outline; scrolling then floods everything with light.
      const wake = i === 0 ? 0.46 * ease : 0.16 * ease;
      const on = i === 0 ? smooth(0.14, 0.3, p) : smooth(0.26 + i * 0.05, 0.36 + i * 0.05, p);
      illum[i] = Math.max(wake, on);
      reveal[i] = i === 0 ? lerp(half * 0.85 * ease, half * 1.6, smooth(0.14, 0.34, p)) : lerp(half * 1.6 * ease, half * 1.6, on);
    }
    U.uActivity.value = reduced ? 0 : lerp(0.18 * ease, 1, smooth(0.14, 0.3, p));
    U.uVias.value = smooth(0.24, 0.42, p);
    U.uFind.value = smooth(0.74, 0.84, p);
    U.uDust.value = 0.35 * ease;
    U.uGain.value = ease * lerp(1, 0.55, smooth(0.9, 1, p));

    // Camera on an orbit around the stack, plus a little pointer parallax.
    const r = track(CAM_R, p);
    const y = track(CAM_Y, p);
    const az = track(CAM_AZ, p) + (reduced ? 0 : Math.sin(clock * 0.08) * 0.03);
    const aspect = width / Math.max(1, height);
    const fit = mobile ? Math.max(1, Math.pow(1.6 / aspect, 0.42)) : Math.max(1, Math.pow(1.45 / aspect, 0.6));
    camera.position.set(Math.cos(az) * r * fit, y * fit, Math.sin(az) * r * fit);
    if (!reduced) {
      camera.position.x += pointer.sx * 0.9;
      camera.position.y += pointer.sy * 0.6;
    }
    aim.set(0, track(AIM_Y, p), 0);
    camera.lookAt(aim);
    const shift = track(SHIFT, p);
    if (mobile) camera.setViewOffset(width, height, 0, height * shift * 0.9, width, height);
    else camera.setViewOffset(width, height, -width * shift, 0, width, height);
    U.uFogNear.value = r * fit * 0.55;
    U.uFogFar.value = r * fit * 1.9;
  };

  const anchors = () => {
    stack.updateMatrixWorld();
    camera.updateMatrixWorld();
    const p = progress;
    const labelsOn = smooth(0.5, 0.58, p) * (1 - smooth(0.72, 0.78, p));
    for (let i = 0; i < LAYER_COUNT; i++) {
      let maxX = -Infinity;
      for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        const c = project(sx * half, layerY[i]!, sz * half);
        if (c.x > maxX) maxX = c.x;
      }
      const ctr = project(0, layerY[i]!, 0);
      const a = layerAnchors[i]!;
      a.x = maxX;
      a.y = ctr.y;
      a.o = ctr.behind ? 0 : labelsOn;
    }
    const findsOn = smooth(0.78, 0.86, p);
    finds.forEach((f, i) => {
      const c = project(f.x, layerY[f.layer]!, f.z);
      const a = findAnchors[i]!;
      a.x = c.x;
      a.y = c.y;
      a.o = c.behind ? 0 : findsOn;
    });
  };

  const render = () => {
    apply();
    renderer.render(scene, camera);
    anchors();
    opts.onFrame?.(frameOut);
  };

  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    if (last && now - last < 15) return;
    const dt = Math.min(0.05, (now - (last || now)) / 1000);
    last = now;
    clock += dt;
    U.uTime.value = clock;
    if (intro < 1) intro = Math.min(1, intro + dt / 2.4);
    const k = 1 - Math.exp(-dt * 5);
    pointer.sx += (pointer.x - pointer.sx) * k;
    pointer.sy += (pointer.y - pointer.sy) * k;
    render();
  };

  const api: StackApi = {
    setProgress(p) {
      progress = clamp01(p);
      if (!running) render();
    },
    setPointer(x, y) {
      pointer.x = x;
      pointer.y = y;
    },
    setActive(on) {
      if (reduced) {
        render();
        return;
      }
      if (on && !running) {
        running = true;
        last = 0;
        raf = requestAnimationFrame(frame);
      } else if (!on && running) {
        running = false;
        cancelAnimationFrame(raf);
      }
    },
    resize(w, h) {
      width = Math.max(1, Math.floor(w));
      height = Math.max(1, Math.floor(h));
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      // Point sizes are in world units; scale them to pixels for this viewport.
      U.uPx.value = (height * renderer.getPixelRatio()) / (2 * Math.tan((camera.fov * Math.PI) / 360));
      U.uMaxPt.value = 15 * renderer.getPixelRatio();
      render();
    },
    dispose() {
      running = false;
      cancelAnimationFrame(raf);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      for (const d of disposables) d.dispose();
      renderer.dispose();
    },
  };
  return api;
}
