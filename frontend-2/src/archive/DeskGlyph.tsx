/**
 * One small mark per desk, drawn in the logo's grammar (0° and 45° lines,
 * rings at the ends), each a miniature of the desk's generated visual on the
 * cards. Still by default; its tile sets it moving on hover or when picked
 * (CSS in landing.css, off under reduced motion).
 */
import type { ReactElement } from 'react';
import clsx from 'clsx';
import type { VisualKind } from '../lib/files';

export type GlyphKind = VisualKind | 'all';

const DRAW: Record<GlyphKind, ReactElement> = {
  // The stack itself: every layer.
  all: (
    <>
      <path d="M16 5 27 10.5 16 16 5 10.5Z" />
      <path className="dg-l2" d="M5 15.5 16 21l11-5.5" />
      <path className="dg-l3" d="M5 20.5 16 26l11-5.5" />
    </>
  ),
  // Cybersecurity: a sweep across a scope.
  radar: (
    <>
      <circle cx="16" cy="16" r="11" opacity="0.4" />
      <circle cx="16" cy="16" r="6.5" opacity="0.65" />
      <g className="dg-sweep">
        <path d="M16 16 23.8 8.2" />
      </g>
      <circle className="dg-blip" cx="20.6" cy="11.4" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="16" cy="16" r="1.2" fill="currentColor" stroke="none" />
    </>
  ),
  // Technology: the logo's own trace.
  circuit: (
    <>
      <path d="M5 16h7l4-4h7" />
      <path d="m12 16 4 4h5" />
      <circle cx="5" cy="16" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="25.2" cy="12" r="2.2" />
      <circle cx="23.2" cy="20" r="2.2" />
      <path className="dg-pulse" d="M5 16h7l4-4h7" pathLength={1} />
    </>
  ),
  // Software engineering: work moving down three lanes.
  lanes: (
    <>
      <path d="M4 9.5h24M4 16h24M4 22.5h24" opacity="0.35" />
      <g className="dg-slide">
        <rect x="6" y="7.5" width="7" height="4" rx="1" />
        <rect x="15" y="14" width="9" height="4" rx="1" />
        <rect x="8.5" y="20.5" width="6" height="4" rx="1" />
      </g>
    </>
  ),
  // Networking: a packet between two hosts.
  packet: (
    <>
      <circle cx="6" cy="16" r="2.2" />
      <circle cx="26" cy="16" r="2.2" />
      <path d="M8.2 16h15.6" opacity="0.45" />
      <path d="M8.2 21.5h15.6" opacity="0.25" strokeDasharray="1.5 2" />
      <rect className="dg-packet" x="10" y="13.6" width="4.8" height="4.8" rx="1" fill="currentColor" stroke="none" />
    </>
  ),
  // Vulnerability research: a heap, one chunk spilling into the next.
  heap: (
    <>
      <rect x="5" y="6" width="22" height="20" rx="1.5" opacity="0.4" />
      <path d="M5 12.6h22M5 19.3h22M12 6v6.6M22 6v6.6M19 12.6v6.7M14 19.3V26" opacity="0.4" />
      <rect className="dg-blink" x="12" y="12.6" width="11.5" height="6.7" fill="currentColor" stroke="none" opacity="0.5" />
    </>
  ),
  // Exploit development: control flow, and the jump it wasn't meant to take.
  flow: (
    <>
      <rect x="4" y="5" width="9" height="6" rx="1" />
      <rect x="19" y="13" width="9" height="6" rx="1" />
      <rect x="4" y="21" width="9" height="6" rx="1" />
      <path d="M8.5 11v10" opacity="0.4" />
      <path className="dg-hijack" d="M13 8h3l3 3v2" pathLength={1} />
    </>
  ),
};

export function DeskGlyph({ kind, className }: { kind: GlyphKind; className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.3}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={clsx('dg', className)}
    >
      {DRAW[kind]}
    </svg>
  );
}
