import { View } from 'react-native';

import { Text } from '@/components/sp/Text';
import { useAmountFit } from '@/components/sp/useAmountFit';

// Stockpile — the portfolio's plain hero value (a finished season's final value; a player's value): the amount on the number-fit ladder
// (own size, then 80%, then whole dollars; components/sp/logic/numberFit.ts) with an explicit size and font scaling off, never iOS's
// adjustsFontSizeToFit with a 0.7 floor, which with the number variants' "clip" silently lost trailing digits at AX5 (Copilot, PR #730).
// The room is the page's text column, measured here; until measured the amount keeps its own size. The label keeps the full amount.

export function FittedHeroValue({ text, accessibilityLabel, testID }: { text: string; accessibilityLabel: string; testID?: string }) {
  const fit = useAmountFit({ variant: 'money', texts: [text] });
  return (
    <View onLayout={fit.onLayout}>
      <Text variant="money" accessibilityRole="header" accessibilityLabel={accessibilityLabel} {...fit.textProps} style={fit.textStyle} testID={testID}>
        {fit.texts[0]}
      </Text>
    </View>
  );
}
