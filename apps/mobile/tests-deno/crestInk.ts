/**
 * Test support (not a test): measure a crest symbol's INK against the shield's border, on the 24 grid, with no renderer.
 * lib/crests/crestIcons.ts is the drawing as data; this flattens every shape to boundary points (strokes padded by half
 * their width, round caps and joins assumed, which can only over-state the ink), places them with the icon's own
 * transform, and measures the distance to the gold rim's inner edge (the standard crest: its outline's). The shield is
 * convex, so the symbol's nearest approach to its border is always on the ink's boundary: sampling the boundary is exact.
 */
import { RIM_TRANSFORM, SHIELD_PATH, iconFit, ICON_SCALE, ICON_CENTRE_Y } from '../lib/crests/crestArt.ts';
import { crestIconShapes, type CrestShape } from '../lib/crests/crestIcons.ts';
import type { CrestIconKey } from '../lib/crests/catalog.ts';

export type Pt = [number, number];
type Mat = [number, number, number, number, number, number]; // a b c d e f: x' = ax + cy + e, y' = bx + dy + f
const I: Mat = [1, 0, 0, 1, 0, 0];
const mul = (m: Mat, n: Mat): Mat => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const apply = (m: Mat, [x, y]: Pt): Pt => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const scaleOf = (m: Mat) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));

/** An SVG transform list: translate(x y) scale(x [y]) rotate(a [cx cy]), applied left to right as SVG does. */
export function parseTransform(t: string | undefined): Mat {
  let m = I;
  for (const [, name, args] of (t ?? '').matchAll(/(translate|scale|rotate)\(([^)]*)\)/g)) {
    const a = args.trim().split(/[\s,]+/).map(Number);
    let n: Mat = I;
    if (name === 'translate') n = [1, 0, 0, 1, a[0], a[1] ?? 0];
    else if (name === 'scale') n = [a[0], 0, 0, a[1] ?? a[0], 0, 0];
    else {
      const r = (a[0] * Math.PI) / 180;
      const [c, s] = [Math.cos(r), Math.sin(r)];
      const [cx, cy] = [a[1] ?? 0, a[2] ?? 0];
      n = [c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy];
    }
    m = mul(m, n);
  }
  return m;
}

const STEP = 0.04; // grid units between samples

function densify(a: Pt, b: Pt, out: Pt[]) {
  const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / STEP));
  for (let i = 1; i <= n; i++) out.push([a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]);
}

/** An SVG path (absolute M L H V C Q A Z) as sample points along it, closed subpaths included. */
export function flattenPath(d: string): Pt[] {
  const tok = d.match(/[MLHVCQAZ]|-?\d*\.?\d+(?:e-?\d+)?/gi) ?? [];
  const out: Pt[] = [];
  let i = 0;
  let cur: Pt = [0, 0];
  let start: Pt = [0, 0];
  let cmd = '';
  const num = () => Number(tok[i++]);
  while (i < tok.length) {
    if (/[A-Za-z]/.test(tok[i])) cmd = tok[i++];
    const from = cur;
    switch (cmd.toUpperCase()) {
      case 'M': cur = [num(), num()]; start = cur; out.push(cur); cmd = 'L'; break;
      case 'L': cur = [num(), num()]; densify(from, cur, out); break;
      case 'H': cur = [num(), from[1]]; densify(from, cur, out); break;
      case 'V': cur = [from[0], num()]; densify(from, cur, out); break;
      case 'Z': cur = start; densify(from, cur, out); break;
      case 'C': {
        const [p1, p2, p3]: Pt[] = [[num(), num()], [num(), num()], [num(), num()]];
        const n = 80;
        for (let k = 1; k <= n; k++) {
          const t = k / n, u = 1 - t;
          out.push([0, 1].map((j) => u * u * u * from[j] + 3 * u * u * t * p1[j] + 3 * u * t * t * p2[j] + t * t * t * p3[j]) as Pt);
        }
        cur = p3; break;
      }
      case 'Q': {
        const [p1, p2]: Pt[] = [[num(), num()], [num(), num()]];
        const n = 60;
        for (let k = 1; k <= n; k++) {
          const t = k / n, u = 1 - t;
          out.push([0, 1].map((j) => u * u * from[j] + 2 * u * t * p1[j] + t * t * p2[j]) as Pt);
        }
        cur = p2; break;
      }
      case 'A': {
        const [rx0, ry0, rot, large, sweep, x, y] = [num(), num(), num(), num(), num(), num(), num()];
        cur = [x, y];
        out.push(...arcPoints(from, cur, rx0, ry0, rot, large === 1, sweep === 1));
        break;
      }
      default: throw new Error(`path command ${cmd} not supported: ${d}`);
    }
  }
  return out;
}

/** SVG's endpoint arc parameterisation (spec F.6.5), sampled. */
function arcPoints(p0: Pt, p1: Pt, rx: number, ry: number, rotDeg: number, large: boolean, sweep: boolean): Pt[] {
  const phi = (rotDeg * Math.PI) / 180;
  const [c, s] = [Math.cos(phi), Math.sin(phi)];
  const dx = (p0[0] - p1[0]) / 2, dy = (p0[1] - p1[1]) / 2;
  const x1 = c * dx + s * dy, y1 = -s * dx + c * dy;
  const lam = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / den));
  const cxp = (k * rx * y1) / ry, cyp = (-k * ry * x1) / rx;
  const cx = c * cxp - s * cyp + (p0[0] + p1[0]) / 2, cy = s * cxp + c * cyp + (p0[1] + p1[1]) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const th1 = ang(1, 0, (x1 - cxp) / rx, (y1 - cyp) / ry);
  let dth = ang((x1 - cxp) / rx, (y1 - cyp) / ry, (-x1 - cxp) / rx, (-y1 - cyp) / ry);
  if (!sweep && dth > 0) dth -= 2 * Math.PI;
  if (sweep && dth < 0) dth += 2 * Math.PI;
  const n = Math.max(8, Math.ceil((Math.abs(dth) * Math.max(rx, ry)) / STEP));
  const out: Pt[] = [];
  for (let j = 1; j <= n; j++) {
    const th = th1 + (dth * j) / n;
    const [ex, ey] = [rx * Math.cos(th), ry * Math.sin(th)];
    out.push([c * ex - s * ey + cx, s * ex + c * ey + cy]);
  }
  return out;
}

const ellipsePoints = (cx: number, cy: number, rx: number, ry: number): Pt[] =>
  Array.from({ length: 720 }, (_, j) => [cx + rx * Math.cos((j / 720) * 2 * Math.PI), cy + ry * Math.sin((j / 720) * 2 * Math.PI)] as Pt);

const roundedRectPath = (x: number, y: number, w: number, h: number, rx0 = 0) => {
  const r = Math.min(rx0, w / 2, h / 2);
  if (r <= 0) return `M${x} ${y} H${x + w} V${y + h} H${x} Z`;
  return `M${x + r} ${y} H${x + w - r} A${r} ${r} 0 0 1 ${x + w} ${y + r} V${y + h - r} A${r} ${r} 0 0 1 ${x + w - r} ${y + h} H${x + r} A${r} ${r} 0 0 1 ${x} ${y + h - r} V${y + r} A${r} ${r} 0 0 1 ${x + r} ${y} Z`;
};

/** A sample of a symbol's ink: a point on its boundary, and how far the ink reaches beyond it (half a stroke). */
export interface InkSample { p: Pt; pad: number }

function collect(shapes: CrestShape[], m: Mat, out: InkSample[]) {
  for (const s of shapes) {
    if (s.k === 'g') { collect(s.children, mul(m, parseTransform(s.transform)), out); continue; }
    const mm = s.k === 'ellipse' ? mul(m, parseTransform(s.transform)) : m;
    const add = (pts: Pt[], pad: number) => { for (const p of pts) out.push({ p: apply(mm, p), pad: pad * scaleOf(mm) }); };
    let outline: Pt[];
    if (s.k === 'path') outline = flattenPath(s.d);
    else if (s.k === 'rect') outline = flattenPath(roundedRectPath(s.x, s.y, s.w, s.h, s.rx));
    else if (s.k === 'circle') outline = ellipsePoints(s.cx, s.cy, s.r, s.r);
    else outline = ellipsePoints(s.cx, s.cy, s.rx, s.ry);
    // Only INK counts: a shape or stroke in the shield's own colour is a cut-out, not part of the symbol.
    if (s.fill === 'ink') add(outline, 0);
    if (s.k !== 'rect' && s.stroke === 'ink') add(outline, (s.sw ?? 1) / 2);
  }
}

/** Every ink sample of `key`'s symbol, in the shield's 24-grid coordinates, placed by the icon's own fit. */
export function inkOf(key: CrestIconKey, fit: { s: number; y: number } = iconFit(key)): InkSample[] {
  const { s, y } = fit;
  const place: Mat = mul(mul([1, 0, 0, 1, 12, y], [s, 0, 0, s, 0, 0]), [1, 0, 0, 1, -12, -12]);
  const out: InkSample[] = [];
  if (key === 'mark') {
    // The standard crest's three bars (BrandBars' geometry, rx 1.5, 4 wide).
    for (const [x, by, h] of [[3.5, 12, 8], [10, 8, 12], [16.5, 4, 16]]) {
      for (const p of flattenPath(roundedRectPath(x, by, 4, h, 1.5))) out.push({ p: apply(place, p), pad: 0 });
    }
    return out;
  }
  collect(crestIconShapes(key), place, out);
  return out;
}

const SHIELD = flattenPath(SHIELD_PATH);
const RIM = (() => { const m = parseTransform(RIM_TRANSFORM); return SHIELD.map((p) => apply(m, p)); })();

function inside(poly: Pt[], [x, y]: Pt): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
function distToPoly(poly: Pt[], [x, y]: Pt): number {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j], [bx, by] = poly[i];
    const [vx, vy] = [bx - ax, by - ay];
    const t = Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy || 1)));
    best = Math.min(best, Math.hypot(x - (ax + t * vx), y - (ay + t * vy)));
  }
  return best;
}

/** Grid units from the symbol's ink to the border's inner edge: the gold rim's (its stroke 1.5, scaled with it) for an
 * earned crest, the outline's (0.9) for the standard one. Negative: the ink crosses it. */
export function inkClearance(key: CrestIconKey, fit?: { s: number; y: number }): number {
  const standard = key === 'mark';
  const poly = standard ? SHIELD : RIM;
  const half = standard ? 0.45 : (1.5 * 0.88) / 2;
  let min = Infinity;
  for (const { p, pad } of inkOf(key, fit)) {
    const d = distToPoly(poly, p);
    min = Math.min(min, (inside(poly, p) ? d : -d) - half - pad);
  }
  return min;
}

/** The default fit every icon had before the six were fitted: ICON_SCALE at ICON_CENTRE_Y. */
export const DEFAULT_FIT = { s: ICON_SCALE, y: ICON_CENTRE_Y };
