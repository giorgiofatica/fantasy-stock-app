/**
 * The 21 crest icons as DATA, on the 24 grid (the board's own drawing, path for path:
 * docs/design/screens/crest-set-1125.jsx). components/crests/CrestMark.tsx turns this into react-native-svg; the same data
 * lets tests-deno measure every symbol's ink against the shield's border (crestInset.test.ts), which a JSX tree cannot.
 * Paint is a TOKEN: 'ink' is the symbol's colour, 'field' the shield's own (a detail cut out of the symbol).
 */
import type { CrestIconKey } from './catalog';
import { chevronPath, star7Path } from './crestArt';

export type Paint = 'ink' | 'field' | 'none';

export type CrestShape =
  | { k: 'g'; transform?: string; children: CrestShape[] }
  | { k: 'path'; d: string; fill: Paint; stroke?: Paint; sw?: number; round?: boolean }
  | { k: 'rect'; x: number; y: number; w: number; h: number; rx?: number; fill: Paint }
  | { k: 'circle'; cx: number; cy: number; r: number; fill: Paint; stroke?: Paint; sw?: number }
  | { k: 'ellipse'; cx: number; cy: number; rx: number; ry: number; fill: Paint; stroke?: Paint; sw?: number; transform?: string };

const g = (children: CrestShape[], transform?: string): CrestShape => ({ k: 'g', transform, children });
/** A filled silhouette in ink. */
const F = (d: string): CrestShape => ({ k: 'path', d, fill: 'ink' });
/** A stroked line in ink, round caps and joins. */
const S = (d: string, sw = 2.6): CrestShape => ({ k: 'path', d, fill: 'none', stroke: 'ink', sw, round: true });
const R = (x: number, y: number, w: number, h: number, rx?: number): CrestShape => ({ k: 'rect', x, y, w, h, rx, fill: 'ink' });
const C = (cx: number, cy: number, r: number, fill: Paint, stroke?: Paint, sw?: number): CrestShape => ({ k: 'circle', cx, cy, r, fill, stroke, sw });
const E = (cx: number, cy: number, rx: number, ry: number, fill: Paint, stroke?: Paint, sw?: number, transform?: string): CrestShape => ({ k: 'ellipse', cx, cy, rx, ry, fill, stroke, sw, transform });

/** One icon's drawing. 'mark' (the standard crest) is drawn by the caller, in the logo's greens: no shapes here. */
export function crestIconShapes(key: CrestIconKey): CrestShape[] {
  switch (key) {
    case 'mark':
      return [];
    case 'gavel':
      return [g([g([R(6, 4, 11, 5.2, 1.2), R(10.3, 8.4, 2.4, 11, 1.1)], 'rotate(-45 12 11)'), R(2.5, 19, 10, 2.6, 1.1)])];
    case 'flag':
      return [R(4.5, 2.5, 2.2, 19, 1.1), F('M6.7 3.6 H19.5 L16.4 8 L19.5 12.4 H6.7 Z')];
    case 'hook':
      return [S('M15 7.5 V14 A5 5 0 1 1 5 14 L5 11.5'), S('M5 11.5 L7.8 14', 2.4), C(15, 4.6, 2.2, 'none', 'ink', 2)];
    case 'whistle':
      return [F('M9 8.2 H20.5 V13.2 H14.6 A5.8 5.8 0 1 1 9 8.2 Z'), C(9, 14, 2, 'field'), C(5, 6.4, 1.8, 'none', 'ink', 1.6)];
    case 'rings':
      return [C(8.8, 12, 5.2, 'none', 'ink', 2.6), C(15.2, 12, 5.2, 'none', 'ink', 2.6)];
    case 'bull':
      return [
        F('M2.4 5.2 C2.6 8.6 5.2 10.4 8.2 10 L8.6 8.2 C6 8.4 3.8 7.4 2.4 5.2 Z'),
        F('M21.6 5.2 C21.4 8.6 18.8 10.4 15.8 10 L15.4 8.2 C18 8.4 20.2 7.4 21.6 5.2 Z'),
        F('M7.2 10 L4 11.4 L7.5 12.8 Z'),
        F('M16.8 10 L20 11.4 L16.5 12.8 Z'),
        F('M8 8 H16 C16.8 8 17.2 8.6 17 9.4 L15.6 18.6 C15.4 20 14.4 21 13 21 H11 C9.6 21 8.6 20 8.4 18.6 L7 9.4 C6.8 8.6 7.2 8 8 8 Z'),
        C(9.7, 12.4, 0.95, 'field'),
        C(14.3, 12.4, 0.95, 'field'),
        E(10.8, 18.3, 0.8, 0.9, 'field'),
        E(13.2, 18.3, 0.8, 0.9, 'field'),
      ];
    case 'bolt':
      return [F('M13.5 2 L5 13.5 H11 L10 22 L19 10 H13 Z')];
    case 'dog':
      return [
        F('M7.2 7.4 C4.2 6.8 2.6 9.4 3 13.6 C3.3 16.4 5.6 16.6 6.6 14.4 L7.6 9.6 Z'),
        F('M16.8 7.4 C19.8 6.8 21.4 9.4 21 13.6 C20.7 16.4 18.4 16.6 17.4 14.4 L16.4 9.6 Z'),
        E(12, 12.6, 5.6, 6.6, 'ink', 'field', 1),
        C(9.6, 11.2, 1.05, 'field'),
        C(14.4, 11.2, 1.05, 'field'),
        E(12, 15.2, 1.7, 1.2, 'field'),
      ];
    case 'bearFace':
      return [
        C(5.6, 6.6, 2.9, 'ink'),
        C(18.4, 6.6, 2.9, 'ink'),
        E(12, 13, 8.4, 7.4, 'ink', 'field', 1),
        C(8.7, 11, 1.2, 'field'),
        C(15.3, 11, 1.2, 'field'),
        E(12, 14, 2, 1.4, 'field'),
        { k: 'path', d: 'M8.4 16.2 Q12 20.2 15.6 16.2', fill: 'none', stroke: 'field', sw: 1.5, round: true },
      ];
    case 'cup':
      return [F('M7 3 H17 V9 A5 5 0 0 1 7 9 Z'), S('M7 5 H4.6 C4.6 8.8 5.8 10.6 7.8 11', 2), S('M17 5 H19.4 C19.4 8.8 18.2 10.6 16.2 11', 2), R(11, 13.6, 2, 4), R(7.5, 17.4, 9, 3.2, 1)];
    case 'medal':
      return [F('M6.6 2 H10.4 L13.2 9.2 H9.4 Z'), F('M17.4 2 H13.6 L10.8 9.2 H14.6 Z'), C(12, 15.2, 5.8, 'ink'), C(12, 15.2, 3.4, 'none', 'field', 1.3)];
    case 'ladder':
      return [R(5.6, 2.5, 2.4, 19, 1), R(16, 2.5, 2.4, 19, 1), R(7.6, 6, 8.8, 2.2), R(7.6, 10.6, 8.8, 2.2), R(7.6, 15.2, 8.8, 2.2)];
    case 'seed':
      return [
        E(12, 17.6, 4.8, 3.4, 'ink'),
        R(11.1, 9, 1.8, 7),
        F('M11.4 11.4 C8 11.8 5.4 9.6 5.2 6 C8.8 6 11.2 8.2 11.4 11.4 Z'),
        F('M12.6 9.8 C13 6.2 15.8 3.9 19.2 4.1 C19 7.7 16.2 10 12.6 9.8 Z'),
      ];
    case 'summit':
      return [F('M1.5 20.5 L9 6.5 L13 13 L16 9 L22.5 20.5 Z'), { k: 'path', d: 'M9 6.5 L11.1 10.4 L9.9 9.6 L8.6 10.8 L7.4 9.6 Z', fill: 'field' }];
    case 'diamond':
      return [F('M7 4 H17 L21 9 L12 21 L3 9 Z'), { k: 'path', d: 'M3.6 9 H20.4 M9.2 4.2 L11.4 9 M14.8 4.2 L12.6 9 M11.4 9 L12 20', fill: 'none', stroke: 'field', sw: 1 }];
    case 'spoon':
      return [E(8, 8.2, 4.2, 5.6, 'ink', undefined, undefined, 'rotate(-42 8 8.2)'), S('M10.6 11 L19.6 20.2', 2.8)];
    case 'repeat':
      return [S('M4.8 11.4 V9.6 A3.6 3.6 0 0 1 8.4 6 H17.6', 2.4), S('M15.2 3 L18.6 6 L15.2 9', 2.4), S('M19.2 12.6 V14.4 A3.6 3.6 0 0 1 15.6 18 H6.4', 2.4), S('M8.8 21 L5.4 18 L8.8 15', 2.4)];
    case 'chevrons':
      return [g([F(chevronPath(0)), F(chevronPath(6)), F(chevronPath(12))], 'translate(0 -0.4) scale(1 0.92)')];
    case 'globe':
      return [
        C(12, 12, 8.6, 'none', 'ink', 2.2),
        E(12, 12, 3.6, 8.6, 'none', 'ink', 1.8),
        { k: 'path', d: 'M3.6 12 H20.4 M5 7.8 H19 M5 16.2 H19', fill: 'none', stroke: 'ink', sw: 1.6 },
      ];
    case 'star7':
      return [F(star7Path())];
  }
}
