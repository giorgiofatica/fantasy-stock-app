import type { ReactNode } from 'react';
import { View } from 'react-native';
import Svg, { Circle, Ellipse, G, Path, Rect } from 'react-native-svg';

import { crestDef, type CrestIconKey, type CrestId } from '@/lib/crests/catalog';
import {
  CREST_GOLD,
  CREST_INK,
  CREST_OUTLINE,
  ICON_TRANSFORM,
  KIND_FIELD,
  LOCKED_OPACITY,
  RIM_TRANSFORM,
  SHIELD_PATH,
  STANDARD_BARS,
  STANDARD_BAR_COLOURS,
  STANDARD_OUTLINE,
  chevronPath,
  star7Path,
  toGrey,
} from '@/lib/crests/crestArt';

// Stockpile — <CrestMark>: one crest, drawn. The 21 icons are approved as drawn (PRODUCT_RULES, 2026-12-03); this is the
// board's own drawing (docs/design/screens/crest-set-1125.jsx) translated to react-native-svg, path for path, so nothing is
// redrawn here. One shield for everyone; its colour says the KIND (Firsts teal, In season brick, End of season plum,
// Across seasons forest); the icon, not the colour, tells two crests apart. An earned crest has the gold inner rim; the
// standard crest (everybody's) is the app icon's three green-to-teal bars on a white shield, with no rim.
//
// A LOCKED crest is drawn in grey at low opacity (the board's grayscale at about 0.4), so it reads without colour.
// The drawing is a fixed size: a crest is a picture, never text, so Dynamic Type cannot grow it past its box.

export interface CrestMarkProps {
  id: CrestId;
  size: number;
  /** A crest the manager does not hold yet: grey. */
  locked?: boolean;
  /** Read by VoiceOver; leave it off where the name already sits beside the crest. */
  accessibilityLabel?: string;
}

export function CrestMark({ id, size, locked = false, accessibilityLabel }: CrestMarkProps) {
  const def = crestDef(id);
  const standard = def.kind === 'standard';
  const tone = (c: string) => (locked ? toGrey(c) : c);
  const field = tone(KIND_FIELD[def.kind]);
  const ink = tone(CREST_INK);
  return (
    <View
      style={{ width: size, height: size, opacity: locked ? LOCKED_OPACITY : 1 }}
      accessible={accessibilityLabel !== undefined}
      accessibilityLabel={accessibilityLabel}
      accessibilityElementsHidden={accessibilityLabel === undefined}
      importantForAccessibility={accessibilityLabel === undefined ? 'no-hide-descendants' : 'yes'}
    >
      <Svg width={size} height={size} viewBox="0 0 24 24">
        <Path d={SHIELD_PATH} fill={field} />
        <G transform={ICON_TRANSFORM}>
          {standard
            ? STANDARD_BARS.map(([x, y, h], i) => <Rect key={x} x={x} y={y} width={4} height={h} rx={1.5} fill={tone(STANDARD_BAR_COLOURS[i])} />)
            // `icon` is a hoisted function declared below the component, so it is initialised long before render runs: no TDZ.
            // eslint-disable-next-line @typescript-eslint/no-use-before-define
            : icon(def.icon, ink, field)}
        </G>
        {standard ? null : <Path d={SHIELD_PATH} fill="none" stroke={tone(CREST_GOLD)} strokeWidth={1.5} transform={RIM_TRANSFORM} />}
        <Path d={SHIELD_PATH} fill="none" stroke={standard ? STANDARD_OUTLINE : CREST_OUTLINE} strokeWidth={standard ? 0.9 : 0.8} />
      </Svg>
    </View>
  );
}

/** The 21 icons on a 24 grid: filled silhouettes in `ink`, with their details cut out in the shield's own `field`. */
function icon(key: CrestIconKey, ink: string, field: string): ReactNode {
  const F = (d: string) => <Path d={d} fill={ink} />;
  const S = (d: string, w = 2.6) => <Path d={d} fill="none" stroke={ink} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" />;
  switch (key) {
    case 'mark':
      return null; // the standard crest's bars are drawn by the caller, in the logo's greens
    case 'gavel':
      return (
        <G>
          <G transform="rotate(-45 12 11)">
            <Rect x={6} y={4} width={11} height={5.2} rx={1.2} fill={ink} />
            <Rect x={10.3} y={8.4} width={2.4} height={11} rx={1.1} fill={ink} />
          </G>
          <Rect x={2.5} y={19} width={10} height={2.6} rx={1.1} fill={ink} />
        </G>
      );
    case 'flag':
      return (
        <G>
          <Rect x={4.5} y={2.5} width={2.2} height={19} rx={1.1} fill={ink} />
          {F('M6.7 3.6 H19.5 L16.4 8 L19.5 12.4 H6.7 Z')}
        </G>
      );
    case 'hook':
      return (
        <G>
          {S('M15 7.5 V14 A5 5 0 1 1 5 14 L5 11.5')}
          {S('M5 11.5 L7.8 14', 2.4)}
          <Circle cx={15} cy={4.6} r={2.2} fill="none" stroke={ink} strokeWidth={2} />
        </G>
      );
    case 'whistle':
      return (
        <G>
          {F('M9 8.2 H20.5 V13.2 H14.6 A5.8 5.8 0 1 1 9 8.2 Z')}
          <Circle cx={9} cy={14} r={2} fill={field} />
          <Circle cx={5} cy={6.4} r={1.8} fill="none" stroke={ink} strokeWidth={1.6} />
        </G>
      );
    case 'rings':
      return (
        <G>
          <Circle cx={8.8} cy={12} r={5.2} fill="none" stroke={ink} strokeWidth={2.6} />
          <Circle cx={15.2} cy={12} r={5.2} fill="none" stroke={ink} strokeWidth={2.6} />
        </G>
      );
    case 'bull':
      return (
        <G>
          {F('M2.4 5.2 C2.6 8.6 5.2 10.4 8.2 10 L8.6 8.2 C6 8.4 3.8 7.4 2.4 5.2 Z')}
          {F('M21.6 5.2 C21.4 8.6 18.8 10.4 15.8 10 L15.4 8.2 C18 8.4 20.2 7.4 21.6 5.2 Z')}
          {F('M7.2 10 L4 11.4 L7.5 12.8 Z')}
          {F('M16.8 10 L20 11.4 L16.5 12.8 Z')}
          {F('M8 8 H16 C16.8 8 17.2 8.6 17 9.4 L15.6 18.6 C15.4 20 14.4 21 13 21 H11 C9.6 21 8.6 20 8.4 18.6 L7 9.4 C6.8 8.6 7.2 8 8 8 Z')}
          <Circle cx={9.7} cy={12.4} r={0.95} fill={field} />
          <Circle cx={14.3} cy={12.4} r={0.95} fill={field} />
          <Ellipse cx={10.8} cy={18.3} rx={0.8} ry={0.9} fill={field} />
          <Ellipse cx={13.2} cy={18.3} rx={0.8} ry={0.9} fill={field} />
        </G>
      );
    case 'bolt':
      return F('M13.5 2 L5 13.5 H11 L10 22 L19 10 H13 Z');
    case 'dog':
      return (
        <G>
          {F('M7.2 7.4 C4.2 6.8 2.6 9.4 3 13.6 C3.3 16.4 5.6 16.6 6.6 14.4 L7.6 9.6 Z')}
          {F('M16.8 7.4 C19.8 6.8 21.4 9.4 21 13.6 C20.7 16.4 18.4 16.6 17.4 14.4 L16.4 9.6 Z')}
          <Ellipse cx={12} cy={12.6} rx={5.6} ry={6.6} fill={ink} stroke={field} strokeWidth={1} />
          <Circle cx={9.6} cy={11.2} r={1.05} fill={field} />
          <Circle cx={14.4} cy={11.2} r={1.05} fill={field} />
          <Ellipse cx={12} cy={15.2} rx={1.7} ry={1.2} fill={field} />
        </G>
      );
    case 'bearFace':
      return (
        <G>
          <Circle cx={5.6} cy={6.6} r={2.9} fill={ink} />
          <Circle cx={18.4} cy={6.6} r={2.9} fill={ink} />
          <Ellipse cx={12} cy={13} rx={8.4} ry={7.4} fill={ink} stroke={field} strokeWidth={1} />
          <Circle cx={8.7} cy={11} r={1.2} fill={field} />
          <Circle cx={15.3} cy={11} r={1.2} fill={field} />
          <Ellipse cx={12} cy={14} rx={2} ry={1.4} fill={field} />
          <Path d="M8.4 16.2 Q12 20.2 15.6 16.2" fill="none" stroke={field} strokeWidth={1.5} strokeLinecap="round" />
        </G>
      );
    case 'cup':
      return (
        <G>
          {F('M7 3 H17 V9 A5 5 0 0 1 7 9 Z')}
          {S('M7 5 H4.6 C4.6 8.8 5.8 10.6 7.8 11', 2)}
          {S('M17 5 H19.4 C19.4 8.8 18.2 10.6 16.2 11', 2)}
          <Rect x={11} y={13.6} width={2} height={4} fill={ink} />
          <Rect x={7.5} y={17.4} width={9} height={3.2} rx={1} fill={ink} />
        </G>
      );
    case 'medal':
      return (
        <G>
          {F('M6.6 2 H10.4 L13.2 9.2 H9.4 Z')}
          {F('M17.4 2 H13.6 L10.8 9.2 H14.6 Z')}
          <Circle cx={12} cy={15.2} r={5.8} fill={ink} />
          <Circle cx={12} cy={15.2} r={3.4} fill="none" stroke={field} strokeWidth={1.3} />
        </G>
      );
    case 'ladder':
      return (
        <G>
          <Rect x={5.6} y={2.5} width={2.4} height={19} rx={1} fill={ink} />
          <Rect x={16} y={2.5} width={2.4} height={19} rx={1} fill={ink} />
          <Rect x={7.6} y={6} width={8.8} height={2.2} fill={ink} />
          <Rect x={7.6} y={10.6} width={8.8} height={2.2} fill={ink} />
          <Rect x={7.6} y={15.2} width={8.8} height={2.2} fill={ink} />
        </G>
      );
    case 'seed':
      return (
        <G>
          <Ellipse cx={12} cy={17.6} rx={4.8} ry={3.4} fill={ink} />
          <Rect x={11.1} y={9} width={1.8} height={7} fill={ink} />
          {F('M11.4 11.4 C8 11.8 5.4 9.6 5.2 6 C8.8 6 11.2 8.2 11.4 11.4 Z')}
          {F('M12.6 9.8 C13 6.2 15.8 3.9 19.2 4.1 C19 7.7 16.2 10 12.6 9.8 Z')}
        </G>
      );
    case 'summit':
      return (
        <G>
          {F('M1.5 20.5 L9 6.5 L13 13 L16 9 L22.5 20.5 Z')}
          <Path d="M9 6.5 L11.1 10.4 L9.9 9.6 L8.6 10.8 L7.4 9.6 Z" fill={field} />
        </G>
      );
    case 'diamond':
      return (
        <G>
          {F('M7 4 H17 L21 9 L12 21 L3 9 Z')}
          <Path d="M3.6 9 H20.4 M9.2 4.2 L11.4 9 M14.8 4.2 L12.6 9 M11.4 9 L12 20" fill="none" stroke={field} strokeWidth={1} />
        </G>
      );
    case 'spoon':
      return (
        <G>
          <Ellipse cx={8} cy={8.2} rx={4.2} ry={5.6} transform="rotate(-42 8 8.2)" fill={ink} />
          {S('M10.6 11 L19.6 20.2', 2.8)}
        </G>
      );
    case 'repeat':
      return (
        <G>
          {S('M4.8 11.4 V9.6 A3.6 3.6 0 0 1 8.4 6 H17.6', 2.4)}
          {S('M15.2 3 L18.6 6 L15.2 9', 2.4)}
          {S('M19.2 12.6 V14.4 A3.6 3.6 0 0 1 15.6 18 H6.4', 2.4)}
          {S('M8.8 21 L5.4 18 L8.8 15', 2.4)}
        </G>
      );
    case 'chevrons':
      return (
        <G transform="translate(0 -0.4) scale(1 0.92)">
          {F(chevronPath(0))}
          {F(chevronPath(6))}
          {F(chevronPath(12))}
        </G>
      );
    case 'globe':
      return (
        <G>
          <Circle cx={12} cy={12} r={8.6} fill="none" stroke={ink} strokeWidth={2.2} />
          <Ellipse cx={12} cy={12} rx={3.6} ry={8.6} fill="none" stroke={ink} strokeWidth={1.8} />
          <Path d="M3.6 12 H20.4 M5 7.8 H19 M5 16.2 H19" fill="none" stroke={ink} strokeWidth={1.6} />
        </G>
      );
    case 'star7':
      return F(star7Path());
  }
}
