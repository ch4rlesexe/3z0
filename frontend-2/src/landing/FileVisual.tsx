/**
 * A technical visual for every file, generated from its seed and its desk:
 *   radar   (Cybersecurity)          a threat scope with contacts
 *   heap    (Vulnerability Research) a memory map where one chunk overflows
 *   flow    (Exploit Development)    a control-flow graph with a hijacked path
 *   circuit (Technology)             the logo's own trace grammar
 *   lanes   (Software Engineering)   branch lanes and merges
 *   packet  (Networking)             an RFC-style header with one field lit
 * Posts with a real cover image get that image instead, in a blue duotone.
 * No stock photography, and no two files look alike.
 */
import { useMemo, type ReactElement } from 'react';
import clsx from 'clsx';
import type { Post } from '../lib/types';
import { fileOf, type VisualKind } from '../lib/files';
import { mulberry32 } from '../lib/rng';
import { CoverArt, FadeImg } from '../components/Art';

const W = 400;
const H = 250;
const LINE = 'var(--brand-bright)';
const HOT = 'var(--signal)';
const INK = 'var(--ink-3)';
const mono = { fontFamily: 'var(--font-mono)', fontSize: 7.5, letterSpacing: '0.06em' } as const;

function Radar({ r }: { r: () => number }) {
  const cx = W * 0.62;
  const cy = H * 0.52;
  const blips = Array.from({ length: 7 }, (_, i) => {
    const a = r() * Math.PI * 2;
    const d = 26 + r() * 88;
    return { x: cx + Math.cos(a) * d, y: cy + Math.sin(a) * d, hot: i < 2, id: (0x1000 + Math.floor(r() * 0xefff)).toString(16) };
  });
  return (
    <g>
      {[30, 60, 90, 120].map((rad) => (
        <circle key={rad} cx={cx} cy={cy} r={rad} fill="none" stroke={LINE} strokeOpacity={0.22} strokeWidth={0.75} />
      ))}
      <path d={`M${cx - 130} ${cy}H${cx + 130}M${cx} ${cy - 130}V${cy + 130}`} stroke={LINE} strokeOpacity={0.18} strokeWidth={0.75} />
      <g className="fv-sweep" style={{ transformOrigin: `${cx}px ${cy}px` }}>
        <path d={`M${cx} ${cy}L${cx + 120} ${cy - 8}A120 120 0 0 0 ${cx + 92} ${cy - 77}Z`} fill="url(#fv-sweep)" />
        <path d={`M${cx} ${cy}L${cx + 120} ${cy - 8}`} stroke={HOT} strokeOpacity={0.7} strokeWidth={1} />
      </g>
      {blips.map((b) => (
        <g key={b.id}>
          <circle cx={b.x} cy={b.y} r={b.hot ? 3.2 : 2} fill={b.hot ? HOT : LINE} fillOpacity={b.hot ? 1 : 0.6} />
          {b.hot && <circle cx={b.x} cy={b.y} r={8} fill="none" stroke={HOT} strokeOpacity={0.5} strokeWidth={0.75} />}
          {b.hot && (
            <text x={b.x + 12} y={b.y + 3} fill={INK} style={mono}>
              {`0x${b.id}`}
            </text>
          )}
        </g>
      ))}
      <text x={18} y={26} fill={INK} style={mono}>
        SCOPE / ACTIVE CONTACTS {blips.filter((b) => b.hot).length}
      </text>
    </g>
  );
}

function Heap({ r }: { r: () => number }) {
  const rows = 6;
  const x0 = 78;
  const rowH = 26;
  const y0 = 46;
  const hotRow = 2 + Math.floor(r() * 2);
  const out: ReactElement[] = [];
  for (let row = 0; row < rows; row++) {
    let x = x0;
    const y = y0 + row * rowH;
    const addr = (0x5590_0000 + row * 0x40 + Math.floor(r() * 16) * 0x10).toString(16);
    out.push(
      <text key={`a${row}`} x={18} y={y + 13} fill={INK} style={mono}>
        {`0x${addr}`}
      </text>,
    );
    let col = 0;
    while (x < W - 24) {
      const w = Math.min(W - 24 - x, 24 + Math.floor(r() * 5) * 16);
      const hot = row === hotRow && col === 1;
      out.push(
        <g key={`${row}-${col}`}>
          <rect x={x + 1} y={y + 2} width={w - 2} height={rowH - 6} rx={2} fill={hot ? HOT : LINE} fillOpacity={hot ? 0.16 : 0.05} stroke={hot ? HOT : LINE} strokeOpacity={hot ? 0.9 : 0.28} strokeWidth={0.75} />
          <rect x={x + 1} y={y + 2} width={6} height={rowH - 6} fill={hot ? HOT : LINE} fillOpacity={hot ? 0.6 : 0.2} />
        </g>,
      );
      if (hot) {
        // The overflow: writes run past the chunk's end into its neighbour.
        out.push(
          <g key="ovf">
            <path d={`M${x + w - 10} ${y + rowH / 2 - 1}h34`} stroke={HOT} strokeWidth={1.2} strokeDasharray="3 3" />
            <path d={`M${x + w + 22} ${y + rowH / 2 - 5}l6 4-6 4`} fill="none" stroke={HOT} strokeWidth={1.2} />
            <text x={x} y={y - 4} fill={HOT} style={mono}>
              OVERFLOW +0x{(8 + Math.floor(r() * 24)).toString(16)}
            </text>
          </g>,
        );
      }
      x += w;
      col++;
    }
  }
  return (
    <g>
      <text x={18} y={26} fill={INK} style={mono}>
        HEAP / ARENA 0
      </text>
      {out}
    </g>
  );
}

function Flow({ r }: { r: () => number }) {
  const levels = [1, 2, 3, 2, 1];
  const blocks: { x: number; y: number; id: string }[][] = levels.map((n, li) =>
    Array.from({ length: n }, (_, i) => ({
      x: 40 + li * 72,
      y: H / 2 + (i - (n - 1) / 2) * 52 + (r() - 0.5) * 6,
      id: `loc_${(0x401000 + li * 0x60 + i * 0x18).toString(16)}`,
    })),
  );
  const path = blocks.map((lv) => lv[Math.floor(r() * lv.length)]!);
  const edges: ReactElement[] = [];
  blocks.forEach((lv, li) => {
    if (li === blocks.length - 1) return;
    for (const a of lv)
      for (const b of blocks[li + 1]!) {
        const hot = path[li] === a && path[li + 1] === b;
        const mx = (a.x + 44 + b.x) / 2;
        edges.push(
          <path
            key={`${a.id}-${b.id}`}
            d={`M${a.x + 44} ${a.y}H${mx - 8}L${mx + 8} ${b.y}H${b.x}`}
            fill="none"
            stroke={hot ? HOT : LINE}
            strokeOpacity={hot ? 1 : 0.22}
            strokeWidth={hot ? 1.3 : 0.75}
          />,
        );
      }
  });
  return (
    <g>
      <text x={18} y={26} fill={INK} style={mono}>
        CFG / HIJACKED PATH
      </text>
      {edges}
      {blocks.flat().map((b) => {
        const hot = path.includes(b);
        return (
          <g key={b.id}>
            <rect x={b.x} y={b.y - 9} width={44} height={18} rx={2} fill={hot ? HOT : LINE} fillOpacity={hot ? 0.14 : 0.05} stroke={hot ? HOT : LINE} strokeOpacity={hot ? 0.95 : 0.3} strokeWidth={0.75} />
            <rect x={b.x + 5} y={b.y - 2} width={hot ? 26 : 18} height={1.5} fill={hot ? HOT : LINE} fillOpacity={0.6} />
            <rect x={b.x + 5} y={b.y + 2} width={14} height={1.5} fill={hot ? HOT : LINE} fillOpacity={0.4} />
          </g>
        );
      })}
      <text x={W - 16} y={path[path.length - 1]!.y + 24} textAnchor="end" fill={HOT} style={mono}>
        RIP CONTROLLED
      </text>
    </g>
  );
}

function Lanes({ r }: { r: () => number }) {
  const lanes = 4;
  const ys = Array.from({ length: lanes }, (_, i) => 70 + i * 40);
  const commits: ReactElement[] = [];
  const paths: ReactElement[] = [];
  ys.forEach((y, i) => {
    const start = i === 0 ? 24 : 40 + Math.floor(r() * 80);
    const end = i === 0 ? W - 24 : start + 120 + Math.floor(r() * 140);
    const hot = i === 1;
    let d = `M${start} ${y}H${Math.min(end, W - 24)}`;
    if (i > 0) d = `M${start - 30} ${ys[0]}L${start} ${y}H${Math.min(end, W - 50)}L${Math.min(end, W - 50) + 30} ${ys[0]}`;
    paths.push(<path key={`l${i}`} d={d} fill="none" stroke={hot ? HOT : LINE} strokeOpacity={hot ? 0.95 : 0.35} strokeWidth={hot ? 1.3 : 0.9} />);
    for (let x = start + 18; x < Math.min(end, W - 50); x += 34 + Math.floor(r() * 20)) {
      commits.push(<circle key={`c${i}-${x}`} cx={x} cy={y} r={hot ? 3.2 : 2.6} fill="var(--bg)" stroke={hot ? HOT : LINE} strokeOpacity={hot ? 1 : 0.6} strokeWidth={1.1} />);
    }
  });
  return (
    <g>
      <text x={18} y={26} fill={INK} style={mono}>
        GRAPH / MAIN ← BUILD-REPRO
      </text>
      {paths}
      {commits}
      <text x={24} y={H - 18} fill={INK} style={mono}>
        {Array.from({ length: 3 }, () => Math.floor(r() * 0xfffffff).toString(16).padStart(7, '0')).join('  ')}
      </text>
    </g>
  );
}

function Packet({ r }: { r: () => number }) {
  const x0 = 24;
  const w = W - 48;
  const rowH = 28;
  const y0 = 56;
  const rows: [string, number][][] = [
    [['VER', 4], ['IHL', 4], ['DSCP', 8], ['TOTAL LENGTH', 16]],
    [['IDENTIFICATION', 16], ['FLG', 3], ['FRAGMENT OFFSET', 13]],
    [['TTL', 8], ['PROTO', 8], ['HEADER CHECKSUM', 16]],
    [['SOURCE ADDRESS', 32]],
    [['DESTINATION ADDRESS', 32]],
  ];
  const hot = Math.floor(r() * rows.length);
  return (
    <g>
      <text x={18} y={26} fill={INK} style={mono}>
        IPV4 / HEADER
      </text>
      {[0, 8, 16, 24, 31].map((b) => (
        <text key={b} x={x0 + (b / 32) * w} y={46} fill={INK} style={mono}>
          {b}
        </text>
      ))}
      {rows.map((row, ri) => {
        let bit = 0;
        return row.map(([name, bits], ci) => {
          const x = x0 + (bit / 32) * w;
          const fw = (bits / 32) * w;
          bit += bits;
          const isHot = ri === hot && ci === 0;
          return (
            <g key={`${ri}-${name}`}>
              <rect x={x + 0.5} y={y0 + ri * rowH} width={fw - 1} height={rowH - 4} fill={isHot ? HOT : LINE} fillOpacity={isHot ? 0.15 : 0.04} stroke={isHot ? HOT : LINE} strokeOpacity={isHot ? 0.95 : 0.3} strokeWidth={0.75} />
              <text x={x + 6} y={y0 + ri * rowH + 15} fill={isHot ? HOT : INK} style={mono}>
                {name}
              </text>
            </g>
          );
        });
      })}
    </g>
  );
}

function Drawing({ kind, seed }: { kind: VisualKind; seed: number }) {
  const body = useMemo(() => {
    const r = mulberry32(seed);
    switch (kind) {
      case 'radar':
        return <Radar r={r} />;
      case 'heap':
        return <Heap r={r} />;
      case 'flow':
        return <Flow r={r} />;
      case 'lanes':
        return <Lanes r={r} />;
      case 'packet':
        return <Packet r={r} />;
      default:
        return null;
    }
  }, [kind, seed]);
  if (kind === 'circuit') return <CoverArt seed={seed} className="size-full" />;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice" className="size-full" aria-hidden="true">
      <defs>
        <radialGradient id="fv-glow" cx="62%" cy="55%" r="65%">
          <stop offset="0%" stopColor="var(--brand)" stopOpacity="0.28" />
          <stop offset="100%" stopColor="var(--brand)" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="fv-sweep" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="var(--signal)" stopOpacity="0" />
          <stop offset="100%" stopColor="var(--signal)" stopOpacity="0.22" />
        </linearGradient>
        <pattern id="fv-dots" width="16" height="16" patternUnits="userSpaceOnUse">
          <circle cx="1" cy="1" r="0.7" fill="var(--brand-bright)" fillOpacity="0.16" />
        </pattern>
      </defs>
      <rect width={W} height={H} fill="#05090f" />
      <rect width={W} height={H} fill="url(#fv-dots)" />
      <rect width={W} height={H} fill="url(#fv-glow)" />
      {body}
    </svg>
  );
}

export function FileVisual({ post, className }: { post: Post; className?: string }) {
  const f = fileOf(post);
  return (
    <div className={clsx('fv relative overflow-hidden bg-[#05090f]', className)}>
      <div className="fv-move absolute inset-[-4%]">
        {post.coverUrl ? (
          <div className="fv-photo relative size-full">
            <FadeImg src={post.coverUrl} className="size-full object-cover" />
          </div>
        ) : (
          <Drawing kind={f.visual} seed={post.coverSeed} />
        )}
      </div>
      <div aria-hidden="true" className="fv-scan pointer-events-none absolute inset-0" />
    </div>
  );
}
