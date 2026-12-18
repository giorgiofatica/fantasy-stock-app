/**
 * The one statement at the top of the sell-to-buy list (plan 2026-12-17, step 3; board #call-sell-to-buy, approved "yes to all").
 * Every row of the plan's table, in its order, with the two budget cases. The statement is ONE line of words, never a title with a line under it.
 * Run with: cd apps/mobile/tests-deno && deno test .
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { SOURCES } from './sourceManifest.generated.ts';
import { swapStatement, statementText, type StatementInput } from '../lib/money/swapStatement.ts';

const BASE: StatementInput = { symbol: 'TEO', afterClose: false, closedWhilePicked: false, nothing: null, movedBack: false, movedRoom: false, budgetOver: false, gatedNoFit: false };
const say = (over: Partial<StatementInput>) => statementText({ ...BASE, ...over });

Deno.test('every slot held: "Slots full. Sell one to buy {symbol}.", and "... to claim {symbol}." after the close', () => {
  assertEquals(say({}), 'Slots full. Sell one to buy TEO.');
  assertEquals(say({ afterClose: true }), 'Slots full. Sell one to claim TEO.');
});

Deno.test('budget, the stock costs more than what is left: "Sell one to afford {symbol}.", slots full or not', () => {
  assertEquals(say({ symbol: 'AMD', budgetOver: true }), 'Sell one to afford AMD.');
  assertEquals(say({ symbol: 'AMD', budgetOver: true, afterClose: true }), 'Sell one to afford AMD.');
});

Deno.test('budget, slots full and the stock is affordable: the "Slots full." line with all the stocks (budgetOver false)', () => {
  assertEquals(say({ symbol: 'AMD', budgetOver: false }), 'Slots full. Sell one to buy AMD.');
});

Deno.test('tiers or categories, an open slot but none it fits: "Sell one to make room for {symbol}."', () => {
  assertEquals(say({ gatedNoFit: true }), 'Sell one to make room for TEO.');
});

Deno.test('nothing can be sold: no sale covers it, no slot fits it, or he holds nothing to sell (the app\'s own budget line)', () => {
  assertEquals(say({ symbol: 'MSFT', nothing: 'cover' }), 'No single sale covers MSFT.');
  assertEquals(say({ symbol: 'MSFT', nothing: 'room' }), 'MSFT fits none of your slots.');
  // BUILD 2 + the Orchestrator's ruling: he holds nothing to sell ('budget'): the existing line, not "No single sale covers".
  assertEquals(say({ symbol: 'MSFT', nothing: 'budget' }), 'MSFT costs more than your remaining budget.');
  assertEquals(say({ symbol: 'MSFT', nothing: 'budget', afterClose: true }), 'MSFT costs more than your remaining budget.');
});

Deno.test('sent back because the slot no longer fits (no_eligible_slot): "Sell one to make room for {symbol}." even with every slot held', () => {
  assertEquals(say({ symbol: 'AMD', movedRoom: true }), 'Sell one to make room for AMD.');
  // none left: the slot line says so, as with the price
  assertEquals(say({ symbol: 'AMD', movedRoom: true, nothing: 'room' }), 'AMD fits none of your slots.');
  // the price moving and the slot moving are different refusals; the price one is the notes' first row
  assertEquals(say({ symbol: 'AMD', movedRoom: true, movedBack: true }), 'Sell another to afford AMD.');
});

Deno.test('sent back because the price moved: "Sell another to afford {symbol}."', () => {
  assertEquals(say({ symbol: 'AMD', movedBack: true }), 'Sell another to afford AMD.');
});

Deno.test('the market closed while a stock was picked: "Market closed. Claim {symbol}."', () => {
  assertEquals(say({ closedWhilePicked: true }), 'Market closed. Claim TEO.');
});

Deno.test('the order: closed beats nothing-to-sell beats moved beats afford beats make-room beats slots-full', () => {
  const all = { closedWhilePicked: true, nothing: 'cover' as const, movedBack: true, budgetOver: true, gatedNoFit: true };
  assertEquals(say(all), 'Market closed. Claim TEO.');
  assertEquals(say({ ...all, closedWhilePicked: false }), 'No single sale covers TEO.');
  assertEquals(say({ ...all, closedWhilePicked: false, nothing: null }), 'Sell another to afford TEO.');
  assertEquals(say({ ...all, closedWhilePicked: false, nothing: null, movedBack: false }), 'Sell one to afford TEO.');
  assertEquals(say({ ...all, closedWhilePicked: false, nothing: null, movedBack: false, budgetOver: false }), 'Sell one to make room for TEO.');
});

Deno.test('nothing to sell AND moved back: nothing wins ("when nothing is left" the board says the slot line)', () => {
  assertEquals(say({ symbol: 'AMD', movedBack: true, nothing: 'room' }), 'AMD fits none of your slots.');
});

Deno.test('the sentences are returned apart, so a break falls between them first; the symbol is always in the statement', () => {
  assertEquals(swapStatement({ ...BASE }), ['Slots full.', 'Sell one to buy TEO.']);
  assertEquals(swapStatement({ ...BASE, closedWhilePicked: true }), ['Market closed.', 'Claim TEO.']);
  for (const over of [{}, { budgetOver: true }, { gatedNoFit: true }, { nothing: 'cover' as const }, { nothing: 'room' as const }, { nothing: 'budget' as const }, { movedBack: true }, { movedRoom: true }, { closedWhilePicked: true }]) {
    assert(say(over).includes('TEO'), JSON.stringify(over));
  }
});

Deno.test('a symbol is upper-cased; no em dash, no second line of copy, no title', () => {
  assertEquals(say({ symbol: 'teo' }), 'Slots full. Sell one to buy TEO.');
  for (const over of [{}, { budgetOver: true }, { nothing: 'cover' as const }, { closedWhilePicked: true }]) assert(!say(over).includes('—') && !say(over).includes('\n'));
});

// ── "Not known yet: keep the statement's row empty at its height. Never show one that then changes." (BUILD 2) ──
import { statementKnown } from '../lib/money/swapStatement.ts';

Deno.test('statementKnown: nothing is said while the server is still answering', () => {
  assertEquals(statementKnown({ waiting: true, budgetLeague: false, price: 100, budgetLeft: null }), false);
  assertEquals(statementKnown({ waiting: false, budgetLeague: false, price: null, budgetLeft: null }), true, 'not a budget league: the price decides nothing');
});

Deno.test('statementKnown: a budget league also needs the price and what is left, or "Slots full." would flip to "Sell one to afford"', () => {
  assertEquals(statementKnown({ waiting: false, budgetLeague: true, price: null, budgetLeft: 500 }), false);
  assertEquals(statementKnown({ waiting: false, budgetLeague: true, price: 100, budgetLeft: null }), false);
  assertEquals(statementKnown({ waiting: false, budgetLeague: true, price: 100, budgetLeft: 500 }), true);
  assertEquals(statementKnown({ waiting: true, budgetLeague: true, price: 100, budgetLeft: 500 }), false);
});

Deno.test('statementKnown: a non-finite price is not known', () => {
  assertEquals(statementKnown({ waiting: false, budgetLeague: true, price: Number.NaN, budgetLeft: 500 }), false);
});

import { priceUnreadable } from '../lib/money/swapStatement.ts';

Deno.test('priceUnreadable: a budget league whose sheet has FINISHED reading and has no usable price (a read that failed is not "not known yet")', () => {
  assertEquals(priceUnreadable({ budgetLeague: true, pending: false, price: null }), true);
  assertEquals(priceUnreadable({ budgetLeague: true, pending: false, price: 0 }), true);
  assertEquals(priceUnreadable({ budgetLeague: true, pending: false, price: Number.NaN }), true);
  assertEquals(priceUnreadable({ budgetLeague: true, pending: true, price: null }), false, 'the sheet is still reading: the row stays empty');
  assertEquals(priceUnreadable({ budgetLeague: true, pending: false, price: 418.92 }), false);
  assertEquals(priceUnreadable({ budgetLeague: false, pending: false, price: null }), false, 'only a budget league needs the price for its statement');
});

Deno.test('the composer says the existing no-price line as its statement, holds Claim, and offers the sheet\'s own re-read (source guard)', () => {
  const src = SOURCES['components/money/ClaimComposer.tsx'].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert(src.includes("const priceFailed = priceUnreadable({ budgetLeague: stakeMode === 'budget_cap', pending, price });"));
  assert(src.includes('const sentences = priceFailed ? [COPY.cantPriceSymbol(symbol)] : !known ? [] :'));
  assert(src.includes('sending || waiting || dropPending || priceFailed)'), 'Claim stays disabled');
  assert(src.includes('{priceFailed && onRetryPrice ?'), 'Try again re-reads the price');
  assert(SOURCES['components/money/StockSheetBody.tsx'].includes('onRetryPrice: data.refresh,'), 'the sheet already has the re-read');
});

Deno.test('a failed price read shows its line even with no list (an open spot: no drops to draw) (source guard, PR #745 review)', () => {
  const src = SOURCES['components/money/ClaimComposer.tsx'].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert(src.includes('{listShown || priceFailed ? ('), 'the statement row is drawn whenever the price read failed, not only with a list');
});

Deno.test('a rebuilt list (no_eligible_slot) asks sale_fit again in a tier or category league (source guard, PR #745 review)', () => {
  const src = SOURCES['components/money/ClaimComposer.tsx'].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  const retryAt = src.indexOf('const retryFit = () =>');
  const askAgain = src.indexOf("if (refreshToken > 0 && SERVER_FIT_LIVE && rows.mode === 'gated') retryFit();");
  assert(retryAt >= 0 && askAgain > retryAt, 'the re-ask sits after retryFit and runs on the refresh token');
});
