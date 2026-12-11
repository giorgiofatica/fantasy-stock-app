/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { Text as RNText, StyleSheet, useWindowDimensions } from 'react-native';

import { type, TypeVariant } from '@/constants/tokens';
import { useTheme } from '@/components/sp/ThemeProvider';
import { formatMoney, MoneySign } from '@/components/sp/logic/money';
import { fontScaleKey } from '@/components/sp/logic/remeasureKey';
import { cappedTextProps } from '@/components/sp/logic/cappedType';

// Stockpile — <Money> (§9A, "One design, two themes", 2026-09-29). SOURCE OF TRUTH: DESIGN_DIRECTION §9A / §2.
// Non-negotiables: tabular-nums, never wraps, U+2212 minus before the
// currency, zero is neutral (never green/red). All of that lives in
// components/sp/logic/money.ts; this component is presentation only.

export type MoneySize = 'hero' | 'money' | 'score.xl' | 'score.lg' | 'score.md' | 'display' | 'title' | 'headline' | 'body' | 'callout' | 'caption';

export interface MoneyProps {
  value: number;
  size?: MoneySize;
  sign?: MoneySign;
  alignSign?: boolean;
  compact?: boolean;
  /** Colour the amount by gain/loss/zero (§9 color.data.*). Off by default —
   * most money on screen (holdings, prices) isn't a gain/loss figure. */
  colorBySign?: boolean;
  /** The number-fit result for this amount (components/sp/logic/numberFit.ts): the text to print and the ONE explicit size of the
   * group it belongs to. With it the amount draws at that size with font scaling off. Without it the amount keeps its own size, never
   * shrunk on a guess: <Money> does not know its box, so it neither shrinks nor clips (Copilot, PR #730). */
  fit?: { text: string; fontPt: number; lineHeight: number };
  testID?: string;
}

const DEFAULT_SIZE: MoneySize = 'body';

export function Money({
  value,
  size = DEFAULT_SIZE,
  sign,
  alignSign,
  compact,
  colorBySign = false,
  fit,
  testID,
}: MoneyProps) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const typeStyle = type[size as TypeVariant];

  const text = fit ? fit.text : formatMoney(value, { sign, alignSign, compact });
  // The size cap of the variant it draws (constants/tokens/type.ts maxScale: score.* 1.2-1.3x, hero/money 1.2x, display 1.6x):
  // <Money> had none, so at the largest text sizes its amount outgrew the box it sat in (number fit, 2026-12-11). Past the cap
  // it is an explicit size (cappedType.ts), the same as the sp Text primitive.
  const capped = cappedTextProps(typeStyle, fontScale, typeStyle.maxScale);

  let textColor: string;
  if (!colorBySign) {
    textColor = colors.text;
  } else if (value > 0) {
    textColor = colors.gain;
  } else if (value < 0) {
    textColor = colors.loss;
  } else {
    // Zero is neutral — never green, never red (§9A colors.zero).
    textColor = colors.zero;
  }

  return (
    <RNText
      // Remounts on a Dynamic Type change, or it keeps the old scale's box (remeasureKey.ts).
      key={fontScaleKey(fontScale)}
      testID={testID}
      style={[
        styles.base,
        {
          fontFamily: typeStyle.fontFamily,
          fontSize: typeStyle.fontSize,
          lineHeight: typeStyle.lineHeight,
          letterSpacing: typeStyle.letterSpacing,
          color: textColor,
        },
        fit ? { fontSize: fit.fontPt, lineHeight: fit.lineHeight } : capped.style,
      ]}
      allowFontScaling={fit ? false : capped.allowFontScaling}
      maxFontSizeMultiplier={fit ? undefined : capped.maxFontSizeMultiplier}
      numberOfLines={1}
      ellipsizeMode="clip"
    >
      {text}
    </RNText>
  );
}

const styles = StyleSheet.create({
  base: {
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
});
