/**
 * Crests: the numbers behind the drawing (colours, the shield outline, the paths that are computed). Pure, for tests-deno;
 * components/crests/CrestMark.tsx draws them. Every value is read off the board that drew the set:
 * docs/design/screens/crest-set-1125.jsx (the 21 icons, colour by kind) and crest-bars-1225.jsx (the standard crest in White
 * and in Navy, 2026-12-25). The drawings are approved as drawn; nothing here is a redraw.
 */
import type { CrestIconKey, CrestId, CrestKind } from './catalog';

/** One shield outline for everyone, on a 24 grid. */
export const SHIELD_PATH = 'M12 1.2 L21.6 4.4 V11 C21.6 16.8 17.4 20.9 12 23 C6.6 20.9 2.4 16.8 2.4 11 V4.4 Z';

/** The shield's field by kind (his ruling 2026-11-30: "color by kind"). The standard crest is not here: its colours go by
 * crest (STANDARD_ART). None is the "you" blue. The colour only says the KIND: the icon tells one crest from another, so nothing depends on it. */
export const KIND_FIELD: Record<Exclude<CrestKind, 'standard'>, string> = {
  first: '#13706D',
  in_season: '#A0402C',
  end_of_season: '#5E3B8E',
  across_seasons: '#2E5E3A',
};

/** The icon's ink, and the earned crest's gold inner rim (the standard crest has no rim). */
export const CREST_INK = '#F3E6C8';
export const CREST_GOLD = '#F0C44C';
export const CREST_OUTLINE = 'rgba(0,0,0,.35)';

/** The standard crest's three bars: x, y, height on the 24 grid (BrandBars' geometry), short to tall. */
export const STANDARD_BARS: readonly (readonly [number, number, number])[] = [[3.5, 12, 8], [10, 8, 12], [16.5, 4, 16]];

export interface StandardArt {
  /** The shield. */
  field: string;
  /** The three bars, short to tall. */
  bars: readonly [string, string, string];
  /** The shield's edge, by the app's theme. */
  edge: { readonly light: string; readonly dark: string };
}

/** The standard crest's two colourings, as drawn (2026-12-25). Only Navy's edge depends on the theme: brighter in Dark,
 * where its shield is the page's own colour. */
export const STANDARD_ART: Record<'standard' | 'standard_navy', StandardArt> = {
  standard: { field: '#FFFFFF', bars: ['#505B72', '#505B72', '#00708E'], edge: { light: 'rgba(0,0,0,.28)', dark: 'rgba(0,0,0,.28)' } },
  standard_navy: { field: '#060A1F', bars: ['#98A8C5', '#98A8C5', '#35EEFF'], edge: { light: '#58698C', dark: '#98A8C5' } },
};

/** The colours of a standard crest, or null for an earned one. */
export function standardArt(id: CrestId): StandardArt | null {
  return id === 'standard' || id === 'standard_navy' ? STANDARD_ART[id] : null;
}

/** The icon sits in the shield at 0.56 scale, centred a little low; the rim is the shield at 0.88. */
export const ICON_SCALE = 0.56;
export const ICON_CENTRE_Y = 12.3;

/** The rule (his "yes", 2026-12-11, #call-crest-inset): a symbol's ink stays at least this many grid units (of 24) inside the
 * shield's border — the gold rim's inner edge; the standard crest, its outline's — at every size. That is 1.25 pt at the
 * smallest crest (20 pt) and 6.5 pt at the largest (104 pt). */
export const CREST_INSET_MIN = 1.5;

/** The six symbols that broke the rule at the default fit (all low in the shield, where it narrows) are drawn smaller and a
 * little higher: `s` the scale, `dy` the lift off the centre (docs/design/screens/crest-inset-1211.jsx FIT, measured there:
 * the largest scale that meets the rule). Every other icon keeps ICON_SCALE at ICON_CENTRE_Y. */
export const ICON_FIT: Partial<Record<CrestIconKey, { s: number; dy: number }>> = {
  summit: { s: 0.47, dy: -1 },
  gavel: { s: 0.49, dy: -1 },
  spoon: { s: 0.52, dy: -1 },
  chevrons: { s: 0.52, dy: -1 },
  flag: { s: 0.55, dy: -0.75 },
  ladder: { s: 0.56, dy: -0.5 },
};

/** Where an icon's drawing sits in the shield: its scale, and the y it is centred on. */
export function iconFit(key: CrestIconKey): { s: number; y: number } {
  const f = ICON_FIT[key];
  return f ? { s: f.s, y: Math.round((ICON_CENTRE_Y + f.dy) * 100) / 100 } : { s: ICON_SCALE, y: ICON_CENTRE_Y };
}

/** The SVG transform that places `key`'s 24-grid drawing in the shield. */
export function iconTransform(key: CrestIconKey): string {
  const { s, y } = iconFit(key);
  return `translate(12 ${y}) scale(${s}) translate(-12 -12)`;
}
export const RIM_TRANSFORM = 'translate(12 12.1) scale(0.88) translate(-12 -12.1)';

/** The seven-point star (every Mag 7 stock), computed on the 24 grid. */
export function star7Path(): string {
  const pts: string[] = [];
  for (let i = 0; i < 14; i++) {
    const r = i % 2 ? 4.1 : 9.6;
    const a = -Math.PI / 2 + (i * Math.PI) / 7;
    pts.push(`${(12 + r * Math.cos(a)).toFixed(2)} ${(12.6 + r * Math.sin(a)).toFixed(2)}`);
  }
  return `M${pts.join(' L')} Z`;
}

/** One chevron of the three (Veteran), `dy` down. */
export function chevronPath(dy: number): string {
  return `M4 ${8.8 + dy} L12 ${3 + dy} L20 ${8.8 + dy} V${12 + dy} L12 ${6.2 + dy} L4 ${12 + dy} Z`;
}

/** A hex colour (#RRGGBB) as its grey, by luminance: a locked crest is drawn in grey, in the board's own way
 * (grayscale(1) at about 0.4 opacity), so it never competes with a held one and reads without colour. */
export function toGrey(hex: string): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return hex;
  const [r, g, b] = [m[1], m[2], m[3]].map((h) => parseInt(h, 16));
  const y = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  const h = y.toString(16).padStart(2, '0');
  return `#${h}${h}${h}`;
}

/** The opacity of a locked crest. */
export const LOCKED_OPACITY = 0.42;
