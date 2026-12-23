import { useEffect, useMemo, useRef, useState } from 'react';
import { mulberry32 } from '../lib/rng';
import { initials } from '../lib/format';
import type { Author } from '../lib/types';
import clsx from 'clsx';

/* ─── Logo: the 3Z0 circuit mark, redrawn as strokes so it can animate ─ */
export function LogoMark({ className, draw = false }: { className?: string; draw?: boolean }) {
  const paths = [
    'M27 13 V18 Q27 21 24 21 H19 Q16 21 16 24 V40 Q16 43 19 43 H24 Q27 43 27 46 V51',
    'M21 27 H33 L39.6 20.4',
    'M21 32 H42.6',
    'M21 37 H33 L39.6 43.6',
  ];
  const nodes: [number, number][] = [
    [27, 9.6],
    [42, 18],
    [46, 32],
    [42, 46],
    [27, 54.4],
  ];
  return (
    <svg viewBox="8 4 46 56" className={className} fill="none" aria-hidden="true">
      <g stroke="currentColor" strokeWidth={3.4} strokeLinecap="round" strokeLinejoin="round">
        {paths.map((d, i) => (
          <path
            key={d}
            d={d}
            pathLength={1}
            className={draw ? 'logo-draw' : undefined}
            style={draw ? { animationDelay: `${120 + i * 90}ms` } : undefined}
          />
        ))}
        {nodes.map(([x, y], i) => (
          <circle
            key={i}
            cx={x}
            cy={y}
            r={3.4}
            className={draw ? 'logo-node' : undefined}
            style={draw ? { animationDelay: `${420 + i * 60}ms` } : undefined}
          />
        ))}
      </g>
    </svg>
  );
}

/* ─── Cover art: seeded circuit compositions ───────────────────────── */
type Path = { d: string; end: [number, number]; hot: boolean };

function makeCover(seed: number) {
  const r = mulberry32(seed);
  const G = 20;
  const cols = 20;
  const rows = 12;
  const used = new Set<string>();
  const paths: Path[] = [];
  const style = Math.floor(r() * 3); // 0 board, 1 bus, 2 sparse
  const target = style === 2 ? 7 : 16;

  if (style === 1) {
    // A big logo-like bus on the left with branches to the right.
    const bx = 3 + Math.floor(r() * 3);
    const top = 2;
    const bottom = rows - 2;
    let d = `M${bx * G} ${top * G} V${bottom * G}`;
    paths.push({ d, end: [bx * G, top * G], hot: false });
    for (let row = top + 1; row < bottom; row += 2) {
      if (r() < 0.25) continue;
      const len = 4 + Math.floor(r() * 9);
      const bend = r() < 0.5 ? 0 : r() < 0.5 ? -1 : 1;
      const midX = (bx + Math.floor(len * 0.6)) * G;
      const endX = (bx + len) * G;
      const endY = (row + bend * 1.5) * G;
      d = bend
        ? `M${bx * G} ${row * G} H${midX} L${midX + Math.abs(bend) * 1.5 * G} ${endY} H${endX}`
        : `M${bx * G} ${row * G} H${endX}`;
      paths.push({ d, end: [endX, endY], hot: false });
    }
  } else {
    for (let attempt = 0; attempt < 200 && paths.length < target; attempt++) {
      let c = 1 + Math.floor(r() * (cols - 6));
      let row = 1 + Math.floor(r() * (rows - 2));
      const dy = r() < 0.5 ? 1 : -1;
      const segs: [number, number, number][] = [
        [1, 0, 2 + Math.floor(r() * 5)],
        ...(r() < 0.65 ? [[1, dy, 1 + Math.floor(r() * 3)] as [number, number, number]] : []),
        [1, 0, 1 + Math.floor(r() * 4)],
      ];
      const cells: string[] = [`${c},${row}`];
      const pts: [number, number][] = [[c, row]];
      let ok = !used.has(cells[0]!);
      for (const [sx, sy, len] of segs) {
        for (let i = 0; i < len && ok; i++) {
          c += sx;
          row += sy;
          const k = `${c},${row}`;
          if (c >= cols - 1 || row < 1 || row >= rows - 1 || used.has(k)) ok = false;
          else cells.push(k);
        }
        pts.push([c, row]);
      }
      if (!ok) continue;
      cells.forEach((k) => used.add(k));
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) used.add(`${c + a},${row + b}`);
      const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x * G} ${y * G}`).join(' ');
      paths.push({ d, end: [c * G, row * G], hot: false });
    }
  }
  // Light up one or two traces: the "signal".
  const hotCount = 1 + Math.floor(r() * 2);
  for (let i = 0; i < hotCount && paths.length; i++) paths[Math.floor(r() * paths.length)]!.hot = true;
  const angle = Math.floor(r() * 360);
  const glowX = 20 + Math.floor(r() * 60);
  const glowY = 15 + Math.floor(r() * 70);
  return { paths, angle, glowX, glowY };
}

export function CoverArt({ seed, className }: { seed: number; className?: string }) {
  const art = useMemo(() => makeCover(seed), [seed]);
  const id = `c${seed}`;
  return (
    <svg viewBox="0 0 400 240" preserveAspectRatio="xMidYMid slice" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={`${id}-bg`} gradientTransform={`rotate(${art.angle} .5 .5)`}>
          <stop offset="0" stopColor="#06121c" />
          <stop offset="1" stopColor="#0b1a28" />
        </linearGradient>
        <radialGradient id={`${id}-glow`} cx={`${art.glowX}%`} cy={`${art.glowY}%`} r="65%">
          <stop offset="0" stopColor="#0080c8" stopOpacity="0.55" />
          <stop offset="0.4" stopColor="#0080c8" stopOpacity="0.16" />
          <stop offset="1" stopColor="#0080c8" stopOpacity="0" />
        </radialGradient>
        <pattern id={`${id}-dots`} width="20" height="20" patternUnits="userSpaceOnUse">
          <circle cx="10" cy="10" r="0.9" fill="#ffffff" fillOpacity="0.07" />
        </pattern>
      </defs>
      <rect width="400" height="240" fill={`url(#${id}-bg)`} />
      <rect width="400" height="240" fill={`url(#${id}-glow)`} />
      <rect width="400" height="240" fill={`url(#${id}-dots)`} />
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        {art.paths.map((p, i) => (
          <g key={i}>
            <path d={p.d} stroke={p.hot ? '#6fd0ff' : '#2aa3ec'} strokeOpacity={p.hot ? 0.95 : 0.28} strokeWidth={p.hot ? 2.2 : 1.6} />
            {p.hot && (
              <path d={p.d} stroke="#ffffff" strokeWidth={2.4} className="cover-pulse" pathLength={100} />
            )}
            <circle
              cx={p.end[0]}
              cy={p.end[1]}
              r={4.2}
              stroke={p.hot ? '#6fd0ff' : '#2aa3ec'}
              strokeOpacity={p.hot ? 1 : 0.4}
              strokeWidth={p.hot ? 2.2 : 1.6}
              fill={p.hot ? '#6fd0ff' : 'none'}
              fillOpacity={p.hot ? 0.25 : 0}
            />
          </g>
        ))}
      </g>
    </svg>
  );
}

/* ─── Images fade in once decoded, instead of popping into place ───── */
export function FadeImg({ src, className }: { src: string; className?: string }) {
  const [loaded, setLoaded] = useState(false);
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    setLoaded(!!ref.current?.complete && (ref.current?.naturalWidth ?? 0) > 0);
  }, [src]);
  return (
    <img
      ref={ref}
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      onLoad={() => setLoaded(true)}
      onError={() => setLoaded(true)}
      className={clsx(className, 'transition-opacity duration-500 ease-out', loaded ? 'opacity-100' : 'opacity-0')}
    />
  );
}

/* ─── Avatar ───────────────────────────────────────────────────────── */
export function Avatar({ user, size = 32, className }: { user: Author; size?: number; className?: string }) {
  return (
    <span
      className={clsx(
        'relative inline-grid shrink-0 place-items-center overflow-hidden rounded-full bg-surface-3 font-medium text-ink-2 ring-1 ring-line-strong',
        className,
      )}
      style={{ width: size, height: size, fontSize: Math.max(10, size * 0.38) }}
    >
      <span aria-hidden="true">{initials(user.displayName)}</span>
      {user.avatarUrl && <FadeImg src={user.avatarUrl} className="absolute inset-0 size-full object-cover" />}
    </span>
  );
}
