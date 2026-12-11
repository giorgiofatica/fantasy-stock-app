import { useCallback, useState } from 'react';
import { useWindowDimensions, type LayoutChangeEvent } from 'react-native';

import { type, type TypeVariant } from '@/constants/tokens';
import { faceOfFamily, faceOfWeight, fitAmounts, ownSize, type FitResult } from '@/components/sp/logic/numberFit';

// Stockpile — useAmountFit: the number-fit ladder (components/sp/logic/numberFit.ts) for one group of amounts that share a
// size, as a hook. The caller gives the group's amounts in full form; it gets back the ONE size and what to print, and puts the
// size on its Texts as an explicit fontSize with font scaling off (`textStyle`, `textProps`): the fitted size already includes
// the phone's text scale and the variant's cap. Never `adjustsFontSizeToFit` (an unlaid-out frame shrinks it to ~40%).
//
// The room: pass `room` when the caller knows its box (a fixed-width tile), else put `onLayout` on a view as wide as the room
// for the letters (the box less its padding, which is >= NUMBER_GAP a side). Until a width is known the amounts render at their
// own size, never shrunk on a guess; the first layout pass then settles it.

export interface AmountFitOptions {
  variant: TypeVariant;
  /** The group's amounts in FULL form (with cents), the strings the screen would print. */
  texts: readonly string[];
  /** The size, when the caller's style overrides the variant's (a season tile's 12pt score). */
  basePt?: number;
  /** The line height at `basePt`, when the caller's style overrides it. */
  baseLineHeight?: number;
  /** The caller's fontWeight, when it picks another Archivo face than the variant's (a tile's 700). */
  weight?: string | number;
  /** The Dynamic Type ceiling, when the caller's cap is not the variant's. */
  maxScale?: number;
  /** The room for the letters, in points, when known; else measured through `onLayout`. */
  room?: number | null;
  /** The amounts are compared (a game's two totals): a near tie keeps its cents. */
  compare?: boolean;
  /** false: nothing to drop (a percent); it only shrinks. */
  dropCents?: boolean;
}

export interface AmountFit extends FitResult {
  /** Put on the view whose width is the room for the letters. */
  onLayout: (e: LayoutChangeEvent) => void;
  /** The room the fit used: null until measured. */
  room: number | null;
  /** The explicit size and line height, in points. */
  textStyle: { fontSize: number; lineHeight: number };
  /** Spread on the Text: font scaling OFF (the size is already scaled), one line, clipped never "…". */
  textProps: { allowFontScaling: false; numberOfLines: 1; ellipsizeMode: 'clip' };
}

const TEXT_PROPS = { allowFontScaling: false, numberOfLines: 1, ellipsizeMode: 'clip' } as const;

export function useAmountFit({ variant, texts, basePt, baseLineHeight, weight, maxScale, room: roomProp, compare, dropCents }: AmountFitOptions): AmountFit {
  const { fontScale } = useWindowDimensions();
  const [measured, setMeasured] = useState<number | null>(null);
  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    setMeasured((prev) => (prev !== null && Math.abs(prev - w) < 0.5 ? prev : w));
  }, []);
  const style = type[variant];
  const cap = maxScale ?? style.maxScale;
  const ownPt = ownSize(basePt ?? style.fontSize, fontScale, cap);
  const room = roomProp !== undefined ? roomProp : measured;
  const result = fitAmounts({
    texts,
    room,
    ownPt,
    face: faceOfWeight(weight, faceOfFamily(style.fontFamily)),
    letterSpacing: style.letterSpacing,
    compare,
    dropCents,
  });
  const ownLine = ownSize(baseLineHeight ?? style.lineHeight, fontScale, cap);
  const textStyle = { fontSize: result.fontPt, lineHeight: Math.round(ownLine * (result.fontPt / ownPt)) };
  return { ...result, onLayout, room, textStyle, textProps: TEXT_PROPS };
}
