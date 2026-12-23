/**
 * The intelligence-terminal vocabulary. Every article is filed: it gets a
 * stable designation (3Z0-VRS-4821), a desk (its category), and a layer of the
 * stack it belongs to. Works for any category string the API sends: known
 * desks map to fixed codes and layers, anything else gets a derived code and a
 * layer chosen from its name, so real content never breaks the scheme.
 */
import type { Post } from './types';
import { hashString } from './rng';

/** The five layers of the stack, top to bottom. */
export const LAYERS = [
  { key: 'surface', name: 'Surface', blurb: 'Products, platforms and the interfaces people touch' },
  { key: 'application', name: 'Application', blurb: 'Code, builds and the decisions inside them' },
  { key: 'network', name: 'Network', blurb: 'Protocols, packets and the paths between machines' },
  { key: 'memory', name: 'Memory', blurb: 'Where assumptions about data break down' },
  { key: 'kernel', name: 'Kernel', blurb: 'Privilege, execution and turning a bug into control' },
] as const;

export type VisualKind = 'radar' | 'heap' | 'flow' | 'circuit' | 'lanes' | 'packet';

interface Desk {
  code: string;
  layer: number;
  visual: VisualKind;
}

const DESKS: Record<string, Desk> = {
  // Surface — products, platforms, public writing
  Technology: { code: 'TEC', layer: 0, visual: 'circuit' },
  Blog: { code: 'BLG', layer: 0, visual: 'circuit' },
  Lifestyle: { code: 'LFE', layer: 0, visual: 'lanes' },
  // Application — systems people run day to day
  IT: { code: 'ITX', layer: 1, visual: 'lanes' },
  Design: { code: 'DSN', layer: 1, visual: 'lanes' },
  Careers: { code: 'CAR', layer: 1, visual: 'packet' },
  General: { code: 'GEN', layer: 1, visual: 'circuit' },
  'Software Engineering': { code: 'SWE', layer: 1, visual: 'lanes' },
  // Network — protocols, industrial paths
  Networking: { code: 'NET', layer: 2, visual: 'packet' },
  ICS: { code: 'ICS', layer: 2, visual: 'packet' },
  Finance: { code: 'FIN', layer: 2, visual: 'packet' },
  // Memory — where assumptions about data break
  Cybersecurity: { code: 'SEC', layer: 3, visual: 'radar' },
  malware: { code: 'MLW', layer: 3, visual: 'heap' },
  'Vulnerability Research': { code: 'VRS', layer: 3, visual: 'heap' },
  // Kernel — privilege and turning a bug into control
  'Exploit Development': { code: 'XDV', layer: 4, visual: 'flow' },
};

const VISUALS: VisualKind[] = ['radar', 'heap', 'flow', 'circuit', 'lanes', 'packet'];

export function deskOf(category: string): Desk {
  const known = DESKS[category];
  if (known) return known;
  const h = hashString(category.toLowerCase());
  const letters = category.replace(/[^a-z]/gi, '').toUpperCase();
  return {
    code: (letters.slice(0, 3) || 'GEN').padEnd(3, 'X'),
    layer: h % LAYERS.length,
    visual: VISUALS[h % VISUALS.length]!,
  };
}

export interface FileInfo {
  /** e.g. 3Z0-VRS-4821 */
  id: string;
  code: string;
  layer: number;
  layerName: string;
  visual: VisualKind;
  /** Short hex signature, shown like a checksum. */
  sig: string;
  isNew: boolean;
}

export function fileOf(post: Pick<Post, 'slug' | 'category' | 'publishedAt'>): FileInfo {
  // Multi-category posts ("Cybersecurity,IT,malware"): file ID under the first
  // desk, but place the file on the deepest matching layer so stack nodes
  // don't all pile on Surface when every featured post is tagged Technology.
  const cats = String(post.category || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const desks = (cats.length ? cats : ['General']).map(deskOf);
  const primary = desks[0]!;
  const desk = desks.reduce((deepest, d) => (d.layer > deepest.layer ? d : deepest), primary);
  const h = hashString(post.slug);
  const num = String((h % 9000) + 1000);
  const ageH = (Date.now() - new Date(post.publishedAt).getTime()) / 3_600_000;
  return {
    id: `3Z0-${primary.code}-${num}`,
    code: primary.code,
    layer: desk.layer,
    layerName: LAYERS[desk.layer]!.name,
    visual: desk.visual,
    sig: (h >>> 0).toString(16).padStart(8, '0').slice(0, 8),
    isNew: ageH >= 0 && ageH < 72,
  };
}

/**
 * Give each featured find its own board when several share a desk layer.
 * Keeps preferred order, fans collisions to the nearest free layer.
 */
export function spreadFindLayers(preferred: number[]): number[] {
  const n = LAYERS.length;
  const used = new Set<number>();
  return preferred.map((raw, i) => {
    const want = ((Math.trunc(raw) % n) + n) % n;
    if (!used.has(want)) {
      used.add(want);
      return want;
    }
    for (let d = 1; d < n; d++) {
      const up = (want + d) % n;
      const down = (want - d + n) % n;
      if (!used.has(up)) {
        used.add(up);
        return up;
      }
      if (!used.has(down)) {
        used.add(down);
        return down;
      }
    }
    const fallback = i % n;
    used.add(fallback);
    return fallback;
  });
}

/** 25 NOV 2026 — the dossier date format, used next to mono metadata. */
export function fileDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d
    .toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
    .toUpperCase();
}
