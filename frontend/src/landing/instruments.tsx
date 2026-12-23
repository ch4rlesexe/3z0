/**
 * The research lab's four instruments. Each takes a local progress `t` (0–1)
 * through a CSS custom property, so scrolling never re-renders React; only a
 * step that changes a discrete state (the hex view's active field) updates
 * state, and only when that index changes.
 *
 * The content is real: a TCP + TLS 1.3 opening, the first 64 bytes of an
 * x86-64 ELF header with correct field decodes, a control-flow graph of an
 * integer-wrap bug, and a coordinated-disclosure timeline.
 */
import { useEffect, useState, type CSSProperties } from 'react';
import clsx from 'clsx';

const v = (vars: Record<string, string | number>) => vars as CSSProperties;
const mono = { fontFamily: 'var(--font-mono)' } as const;

/* ─── 01 Observe: a capture of one connection opening ──────────────── */
const MESSAGES = [
  { dir: 1, label: 'SYN', note: 'seq=0' },
  { dir: -1, label: 'SYN, ACK', note: 'seq=0 ack=1' },
  { dir: 1, label: 'ACK', note: 'ack=1' },
  { dir: 1, label: 'ClientHello', note: 'key_share · SNI' },
  { dir: -1, label: 'ServerHello', note: 'key_share' },
  { dir: -1, label: '{Certificate, Finished}', note: 'encrypted' },
  { dir: 1, label: '{Finished}', note: 'encrypted' },
];

export function Capture() {
  const L = 92;
  const R = 448;
  const top = 64;
  const gap = 32;
  return (
    <svg viewBox="0 0 540 330" className="size-full" aria-hidden="true">
      <text x={L} y={34} textAnchor="middle" fill="var(--ink-2)" fontSize="11" style={mono} letterSpacing="0.12em">
        CLIENT
      </text>
      <text x={R} y={34} textAnchor="middle" fill="var(--ink-2)" fontSize="11" style={mono} letterSpacing="0.12em">
        SERVER :443
      </text>
      <path d={`M${L} 46V318M${R} 46V318`} stroke="var(--line-strong)" strokeDasharray="2 4" />
      {MESSAGES.map((m, i) => {
        const y = top + i * gap;
        const x1 = m.dir > 0 ? L : R;
        const x2 = m.dir > 0 ? R - 6 : L + 6;
        const enc = m.note === 'encrypted';
        return (
          <g key={m.label} className="cap-msg" style={v({ '--i': i, '--n': MESSAGES.length })}>
            <path d={`M${x1} ${y}H${x2}`} pathLength={1} className="cap-line" stroke={enc ? 'var(--signal)' : 'var(--brand-bright)'} strokeWidth="1.2" />
            <path
              d={m.dir > 0 ? `M${x2 - 6} ${y - 4}l6 4-6 4` : `M${x2 + 6} ${y - 4}l-6 4 6 4`}
              fill="none"
              stroke={enc ? 'var(--signal)' : 'var(--brand-bright)'}
              strokeWidth="1.2"
              className="cap-head"
            />
            <text x={(L + R) / 2} y={y - 7} textAnchor="middle" fill={enc ? 'var(--signal)' : 'var(--ink)'} fontSize="11.5" style={mono} className="cap-text">
              {m.label}
            </text>
            <text x={m.dir > 0 ? R + 10 : L - 10} y={y + 4} textAnchor={m.dir > 0 ? 'start' : 'end'} fill="var(--ink-3)" fontSize="9.5" style={mono} className="cap-text">
              {m.note}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/* ─── 02 Dissect: the first 64 bytes of an x86-64 ELF executable ───── */
const HEX = [
  '7f 45 4c 46 02 01 01 00 00 00 00 00 00 00 00 00',
  '03 00 3e 00 01 00 00 00 60 10 00 00 00 00 00 00',
  '40 00 00 00 00 00 00 00 e8 36 00 00 00 00 00 00',
  '00 00 00 00 40 00 38 00 0d 00 40 00 1f 00 1e 00',
].map((r) => r.split(' '));

const FIELDS = [
  { from: 0x00, to: 0x03, name: 'e_ident[EI_MAG]', value: '\\x7f E L F: this is an ELF file' },
  { from: 0x04, to: 0x04, name: 'EI_CLASS', value: '2: 64-bit objects' },
  { from: 0x05, to: 0x05, name: 'EI_DATA', value: '1: little-endian' },
  { from: 0x07, to: 0x07, name: 'EI_OSABI', value: '0: System V ABI' },
  { from: 0x10, to: 0x11, name: 'e_type', value: '3: ET_DYN, position-independent' },
  { from: 0x12, to: 0x13, name: 'e_machine', value: '0x3e: AMD x86-64' },
  { from: 0x18, to: 0x1f, name: 'e_entry', value: '0x1060: where execution starts' },
  { from: 0x20, to: 0x27, name: 'e_phoff', value: '0x40: program headers follow' },
];

export const HEX_FIELDS = FIELDS.length;

export function HexView({ active: index }: { active: number }) {
  const active = Math.min(FIELDS.length - 1, Math.max(0, index));
  const f = FIELDS[active]!;
  return (
    <div className="flex size-full flex-col justify-center gap-3 px-1 sm:gap-6 sm:px-6" style={mono}>
      <div className="grid gap-1 text-[11px] leading-tight sm:gap-1.5 sm:text-[13px] sm:leading-normal">
        {HEX.map((row, ri) => (
          <div key={ri} className="flex items-start gap-2 sm:items-center sm:gap-3">
            <span className="w-8 shrink-0 pt-0.5 text-ink-3 sm:w-10 sm:pt-0">{(ri * 16).toString(16).padStart(4, '0')}</span>
            <span className="flex flex-wrap gap-x-[0.35em] gap-y-0.5 sm:gap-x-[0.55em]">
              {row.map((b, ci) => {
                const off = ri * 16 + ci;
                const on = off >= f.from && off <= f.to;
                const seen = FIELDS.slice(0, active).some((x) => off >= x.from && off <= x.to);
                return (
                  <span
                    key={ci}
                    className={clsx(
                      'rounded-[2px] px-[1px] transition-colors duration-200',
                      on ? 'bg-signal/20 text-signal' : seen ? 'text-ink-2' : 'text-ink-3/70',
                    )}
                  >
                    {b}
                  </span>
                );
              })}
            </span>
          </div>
        ))}
      </div>
      <div className="border-t border-line pt-3 sm:pt-4">
        <div className="text-[10.5px] uppercase tracking-[0.16em] text-ink-3 sm:text-[11px]">
          offset 0x{f.from.toString(16).padStart(2, '0')}
          {f.to !== f.from && `–0x${f.to.toString(16).padStart(2, '0')}`} · field {active + 1} of {FIELDS.length}
        </div>
        <div className="mt-1.5 text-[13px] text-signal sm:mt-2 sm:text-[14px]">{f.name}</div>
        <div className="mt-1 font-sans text-[14px] leading-snug text-ink sm:text-[15px]">{f.value}</div>
      </div>
    </div>
  );
}

/* ─── 03 Reproduce: the path to an integer-wrap overflow ───────────── */
const BLOCKS = [
  { id: 'entry', x: 40, y: 34, w: 156, label: 'parse_header(buf)' },
  { id: 'small', x: 24, y: 120, w: 128, label: 'copy_small()' },
  { id: 'quota', x: 214, y: 120, w: 150, label: 'check_quota(n)' },
  { id: 'reject', x: 384, y: 206, w: 112, label: 'reject()' },
  { id: 'alloc', x: 170, y: 206, w: 196, label: 'malloc(n * size)' },
  { id: 'copy', x: 170, y: 286, w: 196, label: 'memcpy(dst, src, n…)' },
];
const EDGES = [
  { d: 'M90 52V120', hot: false, note: 'len ≤ 64' },
  { d: 'M150 52V86H289V120', hot: true, note: 'len > 64' },
  { d: 'M330 138V172H440V206', hot: false, note: 'over quota' },
  { d: 'M268 138V206', hot: true, note: 'ok' },
  { d: 'M268 224V286', hot: true, note: 'wraps to 0x10' },
];

export function FlowTrace() {
  let hotIndex = 0;
  return (
    <svg viewBox="0 0 520 330" className="size-full" aria-hidden="true">
      {EDGES.map((e) => {
        const i = e.hot ? hotIndex++ : -1;
        return (
          <g key={e.d}>
            <path d={e.d} fill="none" stroke="var(--line-strong)" strokeWidth="1" />
            {e.hot && <path d={e.d} fill="none" pathLength={1} stroke="var(--signal)" strokeWidth="1.6" className="flow-hot" style={v({ '--i': i, '--n': 3 })} />}
          </g>
        );
      })}
      {BLOCKS.map((b) => {
        const vuln = b.id === 'alloc';
        const crash = b.id === 'copy';
        return (
          <g key={b.id} className={clsx(vuln && 'flow-vuln', crash && 'flow-crash')}>
            <rect x={b.x} y={b.y} width={b.w} height={18} rx={2} fill="var(--surface)" stroke={vuln || crash ? 'var(--danger)' : 'var(--line-strong)'} strokeOpacity={vuln || crash ? 0.8 : 1} />
            <text x={b.x + 9} y={b.y + 12.5} fill={vuln || crash ? 'var(--ink)' : 'var(--ink-2)'} fontSize="10.5" style={mono}>
              {b.label}
            </text>
          </g>
        );
      })}
      <text x={276} y={258} fill="var(--signal)" fontSize="9.5" style={mono}>
        n = 0x40000004 → n × 4 wraps to 0x10
      </text>
      <g className="flow-crash-mark">
        <text x={376} y={299} fill="var(--danger)" fontSize="11" style={mono} letterSpacing="0.12em">
          SIGSEGV
        </text>
        <text x={376} y={314} fill="var(--ink-3)" fontSize="9.5" style={mono}>
          heap write past a 0x10-byte chunk
        </text>
      </g>
    </svg>
  );
}

/* ─── 04 Disclose: coordinated disclosure, day by day ──────────────── */
const DAYS = [
  { day: 0, label: 'Report sent privately' },
  { day: 2, label: 'Vendor acknowledges' },
  { day: 38, label: 'Fix released' },
  { day: 45, label: 'Write-up published' },
  { day: 90, label: 'Deadline, not needed' },
];

export function Disclosure() {
  return (
    <div className="flex size-full flex-col justify-center px-1 sm:px-6">
      {/* Phones: vertical rail — the horizontal day plot overlaps itself under ~400px. */}
      <ol className="relative flex flex-col gap-3.5 border-l border-line-strong pl-4 sm:hidden">
        <span aria-hidden="true" className="disc-fill absolute left-0 top-0 h-full w-px origin-top bg-signal" />
        {DAYS.map((d, i) => {
          const last = i === DAYS.length - 1;
          const at = d.day / 90;
          return (
            <li key={d.day} className="disc-node relative" style={v({ '--at': at })}>
              <span
                aria-hidden="true"
                className={clsx(
                  'absolute -left-[21px] top-1.5 block size-[10px] rounded-full border bg-bg',
                  last ? 'border-ink-3' : 'border-signal',
                )}
              />
              <div className="font-mono text-[11px] uppercase tracking-[0.16em] text-signal">Day {d.day}</div>
              <div className={clsx('mt-0.5 font-sans text-[13.5px] leading-snug', last ? 'text-ink-3' : 'text-ink')}>{d.label}</div>
            </li>
          );
        })}
      </ol>

      {/* Desktop / tablet: original day plot */}
      <div className="relative hidden sm:block">
        <div className="h-px w-full bg-line-strong" />
        <div className="disc-fill absolute left-0 top-0 h-px w-full origin-left bg-signal" />
        {DAYS.map((d, i) => {
          const pos = d.day / 90;
          const last = i === DAYS.length - 1;
          return (
            <div key={d.day} className="disc-node absolute top-0" style={v({ left: `${pos * 100}%`, '--at': pos })}>
              <span className={clsx('absolute -left-[5px] -top-[5px] block size-[10px] rounded-full border bg-bg', last ? 'border-ink-3' : 'border-signal')} />
              <div
                className={clsx(
                  'absolute w-[9.5rem] font-mono',
                  i % 2 ? 'top-5' : 'bottom-5',
                  pos > 0.85 ? 'right-0 text-right' : pos < 0.05 ? 'left-0' : '-translate-x-1/2 text-center',
                )}
              >
                <div className="text-[11px] uppercase tracking-[0.16em] text-signal">Day {d.day}</div>
                <div className={clsx('mt-1 font-sans text-[13.5px] leading-snug', last ? 'text-ink-3' : 'text-ink')}>{d.label}</div>
              </div>
            </div>
          );
        })}
      </div>
      <p className="mt-5 max-w-[46ch] text-[14px] leading-relaxed text-ink-2 sm:mt-28">
        Findings go to the vendor first. We publish once a fix ships or the deadline passes, so the write-up helps defenders instead of attackers.
      </p>
    </div>
  );
}

/** Animates a value to 1 the first time the element is seen (for unpinned layouts). */
export function useSeen(ref: React.RefObject<HTMLElement | null>, enabled: boolean) {
  const [seen, setSeen] = useState(!enabled);
  useEffect(() => {
    if (!enabled) {
      setSeen(true);
      return;
    }
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => {
      if (e?.isIntersecting) {
        setSeen(true);
        io.disconnect();
      }
    }, { rootMargin: '0px 0px -20% 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, enabled]);
  return seen;
}
