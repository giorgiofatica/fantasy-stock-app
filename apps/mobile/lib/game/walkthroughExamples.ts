/**
 * The example names and numbers in the walkthroughs' own pictures (the Design Lead's board, approved by Giorgio 2026-12-10:
 * docs/design/screens/walkthrough-fill-1210.jsx). Examples only, never anyone's real holdings or prices; the pictures are
 * hidden from VoiceOver. Pure, so tests-deno pins what each picture draws.
 */

/** The three stocks of the buy (+) and sell (−) pictures: the first in full, the others faded. */
export const LIST_ROWS = [
  { sym: 'AMGN', name: 'Amgen', price: '$187.20' },
  { sym: 'KO', name: 'Coca-Cola', price: '$62.14' },
  { sym: 'NVDA', name: 'NVIDIA', price: '$186.42' },
] as const;

/** The three claims. */
export const CLAIM_SYMBOLS = ['AMGN', 'SHOP', 'KO'] as const;

/** The queue beside the clock at 0:00: the first in full, the others faded. */
export const QUEUE_SYMBOLS = ['NVDA', 'AMD', 'AMGN'] as const;

/** The drop that pays for a claim. `amount` is drawn in Equal stakes only ("Its whole sale goes into the new one"). */
export const SWAP = {
  out: { sym: 'DIS', name: 'Walt Disney' },
  in: { sym: 'AMGN', name: 'Amgen' },
  amount: '$2,012.40',
} as const;

/** Equal stakes: the sale, then the slot keeping its cash. */
export const SALE = { sym: 'NVDA', name: 'NVIDIA', amount: '$2,194.91', slot: 'NVDA slot' } as const;
