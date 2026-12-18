/**
 * "Claims are being processed. Try again in a minute." breaks between its sentences, never inside (sell-to-buy BUILD 8; Design Lead 12-17,
 * seen at the largest text: "Try / again in a minute."). Display only: the words and every accessibilityLabel stay plain.
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { SOURCES } from './sourceManifest.generated.ts';
import { NBSP, keepSentences } from '../lib/game/keepDots.ts';
import { CLAIM_COPY, keepClaimsProcessing } from '../lib/claims/copy.ts';

Deno.test('keepSentences: each sentence keeps its own words together; the space BETWEEN sentences stays breakable', () => {
  assertEquals(keepSentences('Claims are being processed. Try again in a minute.'), `Claims${NBSP}are${NBSP}being${NBSP}processed. Try${NBSP}again${NBSP}in${NBSP}a${NBSP}minute.`);
  assertEquals(keepSentences('One sentence only.'), `One${NBSP}sentence${NBSP}only.`);
  assertEquals(keepSentences(''), '');
});

Deno.test('keepClaimsProcessing: only that one line is touched; every other line is returned as it came', () => {
  assertEquals(keepClaimsProcessing(CLAIM_COPY.claimsProcessing), keepSentences(CLAIM_COPY.claimsProcessing));
  assertEquals(keepClaimsProcessing("Market's closed. Opens Mon 6:30 AM PT."), "Market's closed. Opens Mon 6:30 AM PT.");
  assertEquals(keepClaimsProcessing('MSFT is $418.92. Your open slot takes stocks priced $400 or more.'), 'MSFT is $418.92. Your open slot takes stocks priced $400 or more.');
});

Deno.test('every place the processed line is drawn runs it through keepClaimsProcessing (source guard)', () => {
  const strip = (f: string) => SOURCES[f].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert(strip('components/money/SwapConfirm.tsx').includes('keepClaimsProcessing('), 'the swap confirm');
  assert(strip('components/money/TradeReviewPanel.tsx').includes('keepClaimsProcessing('), 'the plain buy and sell review');
  assert(strip('components/stocks/ClaimsList.tsx').includes('keepClaimsProcessing('), 'a cancel or reorder that raced the lock');
});
