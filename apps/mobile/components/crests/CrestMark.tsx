import type { ReactNode } from 'react';
import { View } from 'react-native';
import Svg, { Circle, Ellipse, G, Path, Rect } from 'react-native-svg';

import { useTheme } from '@/components/sp/ThemeProvider';
import { crestDef, type CrestId } from '@/lib/crests/catalog';
import {
  CREST_GOLD,
  CREST_INK,
  CREST_OUTLINE,
  KIND_FIELD,
  LOCKED_OPACITY,
  RIM_TRANSFORM,
  SHIELD_PATH,
  STANDARD_BARS,
  iconTransform,
  standardArt,
  toGrey,
} from '@/lib/crests/crestArt';
import { crestIconShapes, type CrestShape, type Paint } from '@/lib/crests/crestIcons';

// Stockpile — <CrestMark>: one crest, drawn. The 21 icons are approved as drawn (PRODUCT_RULES, 2026-12-03); this is the
// board's own drawing (docs/design/screens/crest-set-1125.jsx) translated to react-native-svg, path for path, so nothing is
// redrawn here. One shield for everyone; its colour says the KIND (Firsts teal, In season brick, End of season plum,
// Across seasons forest); the icon, not the colour, tells two crests apart. An earned crest has the gold inner rim; the
// standard crest (everybody's) is three bars with no rim, in White or in Navy (crestArt.ts STANDARD_ART). Navy's edge
// follows the app's theme, which is read here so no caller has to pass it.
//
// A LOCKED crest is drawn in grey at low opacity (the board's grayscale at about 0.4), so it reads without colour.
// The drawing is a fixed size: a crest is a picture, never text, so Dynamic Type cannot grow it past its box.
// The icons are data (lib/crests/crestIcons.ts) so a test can measure each one's ink against the border; every symbol keeps
// 1.5 grid units inside it (crestArt.ts CREST_INSET_MIN, his "yes" 2026-12-11).

export interface CrestMarkProps {
  id: CrestId;
  size: number;
  /** A crest the manager does not hold yet: grey. */
  locked?: boolean;
  /** Read by VoiceOver; leave it off where the name already sits beside the crest. */
  accessibilityLabel?: string;
}

export function CrestMark({ id, size, locked = false, accessibilityLabel }: CrestMarkProps) {
  const { resolvedTheme } = useTheme();
  const def = crestDef(id);
  const art = standardArt(id);
  const tone = (c: string) => (locked ? toGrey(c) : c);
  const field = tone(art ? art.field : KIND_FIELD[def.kind as keyof typeof KIND_FIELD]);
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
        <G transform={iconTransform(def.icon)}>
          {art
            ? STANDARD_BARS.map(([x, y, h], i) => <Rect key={x} x={x} y={y} width={4} height={h} rx={1.5} fill={tone(art.bars[i])} />)
            // `drawShape` is a hoisted function declared below the component, so it is initialised long before render runs: no TDZ.
            // eslint-disable-next-line @typescript-eslint/no-use-before-define
            : crestIconShapes(def.icon).map((shape, i) => drawShape(shape, i, ink, field))}
        </G>
        {art ? null : <Path d={SHIELD_PATH} fill="none" stroke={tone(CREST_GOLD)} strokeWidth={1.5} transform={RIM_TRANSFORM} />}
        <Path d={SHIELD_PATH} fill="none" stroke={art ? tone(art.edge[resolvedTheme]) : CREST_OUTLINE} strokeWidth={art ? 0.9 : 0.8} />
      </Svg>
    </View>
  );
}

/** One shape of an icon's data as its react-native-svg element: 'ink' is the symbol's colour, 'field' the shield's own. */
function drawShape(shape: CrestShape, key: number, ink: string, field: string): ReactNode {
  const paint = (p: Paint | undefined) => (p === 'ink' ? ink : p === 'field' ? field : 'none');
  switch (shape.k) {
    case 'g':
      return (
        <G key={key} transform={shape.transform}>
          {shape.children.map((c, i) => drawShape(c, i, ink, field))}
        </G>
      );
    case 'path':
      return (
        <Path
          key={key}
          d={shape.d}
          fill={paint(shape.fill)}
          stroke={shape.stroke ? paint(shape.stroke) : undefined}
          strokeWidth={shape.sw}
          strokeLinecap={shape.round ? 'round' : undefined}
          strokeLinejoin={shape.round ? 'round' : undefined}
        />
      );
    case 'rect':
      return <Rect key={key} x={shape.x} y={shape.y} width={shape.w} height={shape.h} rx={shape.rx} fill={paint(shape.fill)} />;
    case 'circle':
      return <Circle key={key} cx={shape.cx} cy={shape.cy} r={shape.r} fill={paint(shape.fill)} stroke={shape.stroke ? paint(shape.stroke) : undefined} strokeWidth={shape.sw} />;
    case 'ellipse':
      return (
        <Ellipse
          key={key}
          cx={shape.cx}
          cy={shape.cy}
          rx={shape.rx}
          ry={shape.ry}
          fill={paint(shape.fill)}
          stroke={shape.stroke ? paint(shape.stroke) : undefined}
          strokeWidth={shape.sw}
          transform={shape.transform}
        />
      );
  }
}
