/**
 * Hermetic tests for draft-order-notify/plan.ts. Run:
 *   deno test supabase/functions/draft-order-notify/plan.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import {
  blockerReason,
  CLAIM_KINDS,
  type ClaimBuyTrade,
  claimWonMessage,
  type ClaimRow,
  type ClaimWonFacts,
  decideClaimWon,
  decideNotice,
  DELIVERED_KINDS,
  easternDate,
  formatUsd,
  RENEWAL_KINDS,
  fairOrder,
  formatDraftDateTime,
  formatDraftTime,
  formatWeekdayTime,
  namesATime,
  noticeNamesATime,
  PUSH_TIME_ZONE,
  isDebouncing,
  MAX_PUSH_ATTEMPTS,
  nextPushStatus,
  type NoticeContext,
  ordinal,
  pushTitle,
  renewalNoticeMessage,
} from './plan.ts';

Deno.test('ordinal: 1st 2nd 3rd 4th, the teens, and the twenties', () => {
  const got = [1, 2, 3, 4, 10, 11, 12, 13, 14, 21, 22, 23, 24, 101, 111, 112, 113].map(ordinal);
  assertEquals(got, [
    '1st', '2nd', '3rd', '4th', '10th', '11th', '12th', '13th', '14th',
    '21st', '22nd', '23rd', '24th', '101st', '111th', '112th', '113th',
  ]);
});

Deno.test('formatDraftTime: plain ASCII space before AM/PM', () => {
  assertEquals(formatDraftTime('2026-10-10T13:05:00Z'), '9:05 AM ET');
});

Deno.test('nextPushStatus: definitive outcomes settle at once', () => {
  assertEquals(nextPushStatus('sent', 1), 'sent');
  assertEquals(nextPushStatus('no_token', 1), 'no_device');
  assertEquals(nextPushStatus('not_in_order', 1), 'skipped');
});

Deno.test('nextPushStatus: transient failures retry until the budget is spent, then fail', () => {
  for (const o of ['lookup_failed', 'expo_error', 'expo_ticket_error'] as const) {
    for (let a = 1; a < MAX_PUSH_ATTEMPTS; a++) assertEquals(nextPushStatus(o, a), 'pending', `${o} @${a}`);
    assertEquals(nextPushStatus(o, MAX_PUSH_ATTEMPTS), 'failed', o);
  }
});

const LEAGUE = { leagueName: 'Stock Scudetto', leagueId: 'lg-1' };

Deno.test('renewal invite and nudge: the 3c copy, verbatim', () => {
  const detail = { commissioner_name: 'Roberto B.', season_number: 2 };
  const want = 'Roberto B. is running it back. Are you in for Season 2?';
  assertEquals(renewalNoticeMessage({ kind: 'renewal_invite', detail, ...LEAGUE })?.body, want);
  assertEquals(renewalNoticeMessage({ kind: 'renewal_nudge', detail, ...LEAGUE })?.body, want);
  assertEquals(renewalNoticeMessage({ kind: 'renewal_invite', detail, ...LEAGUE })?.title, 'Stock Scudetto');
});

Deno.test('renewal reply: "running back" and "out", with the counts tail', () => {
  const m = renewalNoticeMessage({
    kind: 'renewal_reply', ...LEAGUE,
    detail: { subject_name: 'Gianluigi B.', response: 'in', season_number: 2, in: 4, out: 1, pending: 1 },
  });
  assertEquals(m?.body, 'Gianluigi B. is running back for Season 2. 4 running back · 1 out · 1 no reply yet.');
  const out = renewalNoticeMessage({
    kind: 'renewal_reply', ...LEAGUE,
    detail: { subject_name: 'Andrea P.', response: 'out', season_number: 2, in: 4, out: 2, pending: 0 },
  });
  assertEquals(out?.body, 'Andrea P. is out for Season 2. 4 running back · 2 out · 0 no reply yet.');
});

Deno.test('renewal removed: the new copy, pending Giorgio\'s OK', () => {
  const m = renewalNoticeMessage({
    kind: 'renewal_removed', ...LEAGUE,
    detail: { commissioner_name: 'Roberto B.', season_number: 2 },
  });
  assertEquals(m?.body, 'Roberto B. set up Season 2 of Stock Scudetto without you.');
});

Deno.test('season_set: the new copy, with the draft in ET; no date drops the sentence', () => {
  const withTime = renewalNoticeMessage({
    kind: 'season_set', ...LEAGUE,
    detail: { season_number: 2, draft_date: '2026-10-21T00:00:00Z' },
  });
  assertEquals(withTime?.body, 'Season 2 of Stock Scudetto is set. The draft is Tue, Oct 20 · 8:00 PM ET.');
  const noTime = renewalNoticeMessage({ kind: 'season_set', ...LEAGUE, detail: { season_number: 2 } });
  assertEquals(noTime?.body, 'Season 2 of Stock Scudetto is set.');
});

Deno.test('renewal data: the screen and kind are stable for the client router', () => {
  const m = renewalNoticeMessage({ kind: 'renewal_removed', ...LEAGUE, detail: { season_number: 2 } });
  assertEquals(m?.data, { type: 'renewal_removed', screen: 'league', league_id: 'lg-1' });
});

Deno.test('unknown kind: no message, and the row settles as skipped (never retried)', () => {
  assertEquals(renewalNoticeMessage({ kind: 'nonsense' as never, ...LEAGUE, detail: {} }), null);
  assertEquals(nextPushStatus('unknown_kind', 1), 'skipped');
});

// ---- draft auto-start pushes (20261111000000): the Design Lead's copy, verbatim ----

Deno.test('ET formatting: time, weekday+time, full date; hourCycle h12 pinned; DST both ways; noon/midnight', () => {
  assertEquals(formatDraftTime('2026-10-10T23:00:00Z'), '7:00 PM ET'); // EDT
  assertEquals(formatDraftTime('2026-12-01T00:30:00Z'), '7:30 PM ET'); // EST
  assertEquals(formatDraftTime('2026-10-10T16:00:00Z'), '12:00 PM ET'); // noon is 12, never 0 (h12, not h11)
  assertEquals(formatDraftTime('2026-10-11T04:00:00Z'), '12:00 AM ET'); // midnight
  assertEquals(formatWeekdayTime('2026-10-03T22:00:00Z'), 'Sat 6:00 PM ET');
  assertEquals(formatDraftDateTime('2026-10-04T23:00:00Z'), 'Sun, Oct 4 · 7:00 PM ET');
  // 2026 switches: Mar 8 (spring forward) and Nov 1 (fall back), on either side.
  assertEquals(formatDraftDateTime('2026-03-08T06:30:00Z'), 'Sun, Mar 8 · 1:30 AM ET'); // EST, before 2 AM
  assertEquals(formatDraftDateTime('2026-03-08T07:30:00Z'), 'Sun, Mar 8 · 3:30 AM ET'); // EDT, the gap skipped
  assertEquals(formatDraftDateTime('2026-11-01T05:30:00Z'), 'Sun, Nov 1 · 1:30 AM ET'); // EDT, first 1:30
  assertEquals(formatDraftDateTime('2026-11-01T06:30:00Z'), 'Sun, Nov 1 · 1:30 AM ET'); // EST, the repeat
  for (const s of [formatDraftTime('2026-10-10T23:00:00Z'), formatDraftDateTime('2026-10-04T23:00:00Z')]) {
    assertEquals(/[\u202f\u00a0]/.test(s), false, 'plain spaces only');
  }
});

const T = '2026-10-10T23:00:00Z'; // Sat 7:00 PM EDT; the room opens Sat 6:00 PM
function ctx(o: Partial<NoticeContext> = {}): NoticeContext {
  return {
    kind: 'draft_room_open', league_id: 'L1', user_id: 'u1', created_at: '2026-10-10T22:00:00Z',
    league_name: 'Serie A Traders', draft_status: 'not_started', draft_date: T, draft_order_mode: 'random',
    is_member: true, is_commissioner: false, commissioner_name: 'Roberto B.', position: 4, told_time_before: false,
    watch: { draft_date: T, blocked: false, blockers: [], room_opened_at: '2026-10-10T22:00:00Z' },
    postponement: null,
    ...o,
  };
}
const body = (c: NoticeContext) => {
  const d = decideNotice(c);
  return d.send ? d.message.body : `SKIP:${d.outcome}`;
};
const blocked = (blockers: unknown[]) => ({ draft_date: T, blocked: true, room_opened_at: null, blockers });
const sofia = [{ code: 'roster_reconfirm_required', departed: [{ userId: 'x', name: 'Sofia F.' }] }];

Deno.test('room open (everyone): verbatim, your position, routed to the draft', () => {
  assertEquals(decideNotice(ctx()), {
    send: true,
    message: {
      title: 'Serie A Traders',
      body: 'The draft room is open. You pick 4th. The draft starts at 7:00 PM ET.',
      data: { type: 'draft_room_open', screen: 'draft', league_id: 'L1' },
    },
  });
  assertEquals(body(ctx({ position: 1 })), 'The draft room is open. You pick 1st. The draft starts at 7:00 PM ET.');
  assertEquals(body(ctx({ position: 12 })), 'The draft room is open. You pick 12th. The draft starts at 7:00 PM ET.');
});

Deno.test('room open: skipped when it no longer holds (postponed, started, another time, not opened, left)', () => {
  assertEquals(body(ctx({ postponement: { postponed_from: T, stage: 'start', reason: 'x', blockers: [] } })), 'SKIP:superseded');
  assertEquals(body(ctx({ draft_status: 'in_progress' })), 'SKIP:superseded');
  assertEquals(body(ctx({ draft_date: '2026-10-11T23:00:00Z' })), 'SKIP:superseded'); // rescheduled since
  assertEquals(body(ctx({ watch: null })), 'SKIP:superseded');
  assertEquals(body(ctx({ position: null })), 'SKIP:not_in_order');
  assertEquals(body(ctx({ is_member: false })), 'SKIP:not_in_order');
});

Deno.test('started (everyone): verbatim; skipped if the draft never started', () => {
  assertEquals(body(ctx({ kind: 'draft_started', draft_status: 'in_progress', position: 2 })), 'The draft has started. You pick 2nd.');
  assertEquals(body(ctx({ kind: 'draft_started', draft_status: 'in_progress', position: 3 })), 'The draft has started. You pick 3rd.');
  assertEquals(body(ctx({ kind: 'draft_started' })), 'SKIP:superseded');
});

Deno.test('at risk (commissioner): verbatim with the first blocker and the room deadline; skipped once fixed', () => {
  const c = ctx({ kind: 'draft_at_risk', is_commissioner: true, watch: blocked(sofia) });
  assertEquals(body(c), "The draft room can't open yet: Sofia F. left the league. Fix it before Sat 6:00 PM ET, or the draft is postponed.");
  assertEquals(body({ ...c, watch: { ...blocked(sofia), blocked: false } }), 'SKIP:superseded'); // fixed before delivery
  assertEquals(body({ ...c, is_commissioner: false }), 'SKIP:superseded'); // the role changed hands
  assertEquals(body({ ...c, watch: { ...blocked(sofia), draft_date: '2026-10-11T23:00:00Z' } }), 'SKIP:superseded');
});

Deno.test('reminder (commissioner, T-2h, still blocked): verbatim', () => {
  const c = ctx({ kind: 'draft_at_risk_reminder', is_commissioner: true, watch: blocked(sofia) });
  assertEquals(body(c), "One hour left to fix your league. If it isn't ready by 6:00 PM ET, the draft is postponed.");
  assertEquals(body({ ...c, watch: { ...blocked(sofia), blocked: false } }), 'SKIP:superseded');
});

Deno.test('postponed: verbatim for members (names the commissioner) and for the commissioner (the time it was judged)', () => {
  const pp = { postponed_from: T, stage: 'room_open', reason: 'not_enough_members', blockers: [{ code: 'not_enough_members' }] };
  const c = ctx({ kind: 'draft_postponed', draft_date: null, postponement: pp, watch: null });
  assertEquals(body(c), 'The draft is postponed. Roberto B. will pick a new time.');
  assertEquals(body({ ...c, commissioner_name: null }), 'The draft is postponed. The commissioner will pick a new time.');
  assertEquals(body({ ...c, is_commissioner: true }),
    "The draft is postponed: the league wasn't ready at 6:00 PM ET. Fix it, then pick a new time.");
  assertEquals(body({ ...c, is_commissioner: true, postponement: { ...pp, stage: 'start' } }),
    "The draft is postponed: the league wasn't ready at 7:00 PM ET. Fix it, then pick a new time."); // judged at T
  assertEquals(body({ ...c, postponement: null }), 'SKIP:superseded'); // a new time was set before delivery
});

Deno.test('time set (everyone): the current time, full form; first-set variant; nothing if cleared/postponed/started', () => {
  const c = ctx({ kind: 'draft_time_set', draft_date: '2026-10-04T23:00:00Z', watch: null, told_time_before: true });
  assertEquals(body(c), 'The draft is now Sun, Oct 4 · 7:00 PM ET.');
  assertEquals(body({ ...c, told_time_before: false }), 'The draft is set for Sun, Oct 4 · 7:00 PM ET.');
  assertEquals(body({ ...c, draft_date: null }), 'SKIP:superseded');
  assertEquals(body({ ...c, draft_status: 'in_progress' }), 'SKIP:superseded');
  assertEquals(body({ ...c, postponement: { postponed_from: T, stage: 'start', reason: 'x', blockers: [] } }), 'SKIP:superseded');
});

Deno.test('time set debounce: held for 2 quiet minutes; other kinds never', () => {
  const now = new Date('2026-10-01T12:00:00Z');
  assertEquals(isDebouncing('draft_time_set', '2026-10-01T11:58:01Z', now), true);
  assertEquals(isDebouncing('draft_time_set', '2026-10-01T11:58:00Z', now), false);
  assertEquals(isDebouncing('draft_room_open', '2026-10-01T11:59:59Z', now), false);
});

Deno.test('blockerReason: every clause verbatim from the board strings box (PR #135), and its fallback', () => {
  const rc = (names: string[]) => [{ code: 'roster_reconfirm_required', departed: names.map((name) => ({ userId: name, name })) }];
  assertEquals(blockerReason(rc(['Sofia F.'])), 'Sofia F. left the league');
  assertEquals(blockerReason(rc(['Sofia F.', 'Ana P.'])), 'Sofia F. and Ana P. left the league');
  assertEquals(blockerReason(rc(['a', 'b', 'c'])), '3 managers left the league');
  assertEquals(blockerReason([{ code: 'playoff_teams_exceeds_members', playoffTeams: 8, members: 7 }]), '8 playoff teams, but 7 teams are in');
  assertEquals(blockerReason([{ code: 'playoff_teams_exceeds_members' }]), 'there are more playoff teams than teams');
  assertEquals(blockerReason([{ code: 'not_enough_members', have: 3, need: 4 }]), 'fewer than 4 teams have joined');
  assertEquals(blockerReason([{ code: 'slots_infeasible' }]), "some slots can't be filled");
  assertEquals(blockerReason([{ code: 'budget_infeasible' }]), "the budget can't fill every roster");
  assertEquals(blockerReason([{ code: 'no_stake_mode' }]), "the league's stakes aren't set");
  assertEquals(blockerReason([{ code: 'invalid_playoff_teams' }]), "the number of playoff teams isn't set");
  assertEquals(blockerReason([{ code: 'renewal_replies_pending' }]), 'not every Season 1 player has answered');
  for (const unknown of [[{ code: 'something_new' }], [], null]) {
    assertEquals(blockerReason(unknown), 'something in League settings needs fixing');
  }
});

Deno.test('nextPushStatus: superseded settles as skipped', () => {
  assertEquals(nextPushStatus('superseded', 1), 'skipped');
});

Deno.test('fairOrder: round-robin across leagues, capped per league, oldest-first within a league', () => {
  const rows = [
    ...Array.from({ length: 30 }, (_, i) => ({ league_id: 'noisy', n: i })),
    { league_id: 'quiet', n: 100 },
    { league_id: 'other', n: 200 },
  ];
  const out = fairOrder(rows, 50, 20);
  assertEquals(out.slice(0, 3).map((r) => r.league_id), ['noisy', 'quiet', 'other']); // the quiet ones are not starved
  assertEquals(out.filter((r) => r.league_id === 'noisy').length, 20);
  assertEquals(out.filter((r) => r.league_id === 'noisy').map((r) => r.n), Array.from({ length: 20 }, (_, i) => i));
  assertEquals(fairOrder(rows, 2, 20).length, 2);
});

Deno.test('pushTitle: control characters stripped, length capped, a fallback', () => {
  assertEquals(pushTitle('Serie A Traders'), 'Serie A Traders');
  assertEquals(pushTitle('Bad\u0000\u0007\nName'), 'Bad Name');
  assertEquals(pushTitle('x'.repeat(80)).length, 60);
  assertEquals(pushTitle(null), 'Your league');
  assertEquals(pushTitle('   '), 'Your league');
});

// ===========================================================================
// claim_won (20261211000000): the ONE claim push, a claim that FILLED.
// Approved words, verbatim (PRODUCT_RULES 2026-11-23): "AMGN is yours" /
// "$187.20 at the open · paid by selling DIS".
// ===========================================================================

const CL_LEAGUE = '11111111-1111-4111-8111-111111111111';
const CL_USER = '22222222-2222-4222-8222-222222222222';
const CL_OTHER = '33333333-3333-4333-8333-333333333333';
const CL_ID = '44444444-4444-4444-8444-444444444444';
const CL_BUY = '55555555-5555-4555-8555-555555555555';
/** 2026-11-24 09:31 ET, a minute after the open the claim filled at. */
const CL_NOW = new Date('2026-11-24T14:31:00Z');

function claimFacts(over: { claim?: Partial<ClaimRow>; trade?: Partial<ClaimBuyTrade>; isMember?: boolean; now?: Date; row?: Partial<ClaimWonFacts['row']> } = {}): ClaimWonFacts {
  return {
    row: { league_id: CL_LEAGUE, user_id: CL_USER, ...over.row },
    claim: {
      id: CL_ID, league_id: CL_LEAGUE, user_id: CL_USER, symbol: 'AMGN', sell_symbol: 'DIS', funded_by: 'sale',
      status: 'won', run_date: '2026-11-24', buy_trade_id: CL_BUY, outcome: { fill: 'open' }, ...over.claim,
    },
    trade: { id: CL_BUY, league_id: CL_LEAGUE, user_id: CL_USER, symbol: 'AMGN', action: 'buy', price: 187.2, ...over.trade },
    isMember: over.isMember ?? true,
    now: over.now ?? CL_NOW,
  };
}

Deno.test('claim_won: exactly the approved title and body, to the League tab', () => {
  const d = decideClaimWon(claimFacts());
  assertEquals(d, {
    send: true,
    message: {
      title: 'AMGN is yours',
      body: '$187.20 at the open · paid by selling DIS',
      data: { type: 'claim_won', screen: 'league', league_id: CL_LEAGUE },
    },
  });
});

Deno.test('claim_won: the price is the buy trade\'s, as PostgREST returns numeric (number or string)', () => {
  const asString = decideClaimWon(claimFacts({ trade: { price: '187.20' } }));
  assertEquals(asString.send && asString.message.body, '$187.20 at the open · paid by selling DIS');
  const big = decideClaimWon(claimFacts({ trade: { price: 1234.5 } }));
  assertEquals(big.send && big.message.body, '$1,234.50 at the open · paid by selling DIS');
});

Deno.test('formatUsd: two decimals always, thousands separated', () => {
  assertEquals([187.2, 5, 0.5, 1234.5, 98765.432].map(formatUsd), ['$187.20', '$5.00', '$0.50', '$1,234.50', '$98,765.43']);
});

Deno.test('claimWonMessage: the words only (no league name, nothing caller-supplied)', () => {
  assertEquals(claimWonMessage('SHOP', 142.8, 'DIS', CL_LEAGUE, true).title, 'SHOP is yours');
  assertEquals(claimWonMessage('SHOP', 142.8, 'DIS', CL_LEAGUE, true).body, '$142.80 at the open · paid by selling DIS');
  assertEquals(claimWonMessage('SHOP', 142.8, null, CL_LEAGUE, true).body, '$142.80 at the open');
});

Deno.test('claim_won: never sent for a claim or buy that is not the recipient\'s own', () => {
  const cases: [string, ClaimWonFacts][] = [
    ['no claim row', { ...claimFacts(), claim: null }],
    ['claim of another manager', claimFacts({ claim: { user_id: CL_OTHER } })],
    ['notice addressed to another manager', claimFacts({ row: { user_id: CL_OTHER } })],
    ['claim in another league', claimFacts({ claim: { league_id: CL_OTHER } })],
    ['claim not won', claimFacts({ claim: { status: 'lost' } })],
    ['won claim with no buy', claimFacts({ claim: { buy_trade_id: null } })],
    ['no trade row', { ...claimFacts(), trade: null }],
    ['trade is not the claim\'s buy', claimFacts({ trade: { id: CL_OTHER } })],
    ['trade by another manager', claimFacts({ trade: { user_id: CL_OTHER } })],
    ['trade in another league', claimFacts({ trade: { league_id: CL_OTHER } })],
    ['trade of another stock', claimFacts({ trade: { symbol: 'DIS' } })],
    ['trade is a sell', claimFacts({ trade: { action: 'sell' } })],
    ['price not a positive number', claimFacts({ trade: { price: 'abc' } })],
  ];
  for (const [why, f] of cases) assertEquals(decideClaimWon(f), { send: false, outcome: 'superseded' }, why);
});

Deno.test('claim_won: a manager who left the league is not told', () => {
  assertEquals(decideClaimWon(claimFacts({ isMember: false })), { send: false, outcome: 'not_in_order' });
});

Deno.test('claim_won: sent on the run\'s own Eastern day only ("the next morning"), never late', () => {
  // 23:59 ET on the run day (04:59Z next day): still that day.
  assertEquals(decideClaimWon(claimFacts({ now: new Date('2026-11-25T04:59:00Z') })).send, true);
  // 00:01 ET the day after: too late, "at the open" would mislead.
  assertEquals(decideClaimWon(claimFacts({ now: new Date('2026-11-25T05:01:00Z') })), { send: false, outcome: 'superseded' });
  // A row from days ago (written before this function knew the kind) is not sent either.
  assertEquals(decideClaimWon(claimFacts({ now: new Date('2026-11-28T15:00:00Z') })), { send: false, outcome: 'superseded' });
  assertEquals(easternDate(new Date('2026-11-25T04:59:00Z')), '2026-11-24');
  assertEquals(easternDate(new Date('2026-07-01T03:59:00Z')), '2026-06-30'); // EDT
});

// 20261219000000 (trading-hours switch, PR 2): a claim's run_date is its TRADING DAY. The push is
// dropped only when the Eastern date of now is LATER than run_date, no longer when it merely differs.

/** The UTC instant of an Eastern wall-clock time on `date` (EST or EDT, whichever the day has). */
function etInstant(date: string, hh: number, mm: number): Date {
  const [y, m, d] = date.split('-').map(Number);
  const hour = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  for (const off of [4, 5]) {
    const c = new Date(Date.UTC(y, m - 1, d, hh + off, mm));
    if (easternDate(c) === date && hour.format(c) === `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`) return c;
  }
  throw new Error(`no ET instant ${date} ${hh}:${mm}`);
}

Deno.test('claim_won: under regular the "not later than" check answers exactly as "equals" did, at every instant a won claim can be pushed', () => {
  // A won claim exists only after its run, which under `regular` is at its run date's 9:30 ET open.
  // Every weekday of a 13.5-month span (both clock changes inside it), every 15 minutes from the
  // run to four days later: the new decision equals the old rule (send iff the Eastern date of now
  // EQUALS run_date) at every instant.
  let compared = 0, sent = 0;
  for (let t = Date.UTC(2026, 9, 26); t <= Date.UTC(2027, 11, 10); t += 864e5) {
    const runDate = new Date(t).toISOString().slice(0, 10);
    const dow = new Date(t).getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const run = etInstant(runDate, 9, 30).getTime();
    for (let now = run; now <= run + 4 * 864e5; now += 15 * 60_000) {
      const f = claimFacts({ claim: { run_date: runDate }, now: new Date(now) });
      const oldSend = easternDate(f.now) === runDate;
      const d = decideClaimWon(f);
      assertEquals(d.send, oldSend, `${runDate} @ ${new Date(now).toISOString()}`);
      if (!d.send) assertEquals(d, { send: false, outcome: 'superseded' });
      compared++;
      if (d.send) sent++;
    }
  }
  assertEquals(compared > 100_000 && sent > 10_000, true, `${compared} compared, ${sent} sent`);
});

Deno.test('claim_won: under extended, Monday\'s run at Sunday 21:00 pushes that evening; still never later than the run date', () => {
  const monday = '2026-12-07';
  const at = (date: string, hh: number, mm: number) => decideClaimWon(claimFacts({ claim: { run_date: monday }, now: etInstant(date, hh, mm) }));
  // Sunday 21:05 ET: Monday's window opened at 21:00, the run filled the claim. "Equals" dropped it.
  assertEquals(at('2026-12-06', 21, 5).send, true);
  assertEquals(easternDate(etInstant('2026-12-06', 21, 5)) === monday, false, 'the old rule would have dropped it');
  assertEquals(at('2026-12-06', 23, 59).send, true);
  assertEquals(at('2026-12-07', 0, 0).send, true);
  assertEquals(at('2026-12-07', 23, 59).send, true);
  // Tuesday: later than the run date, too late as before.
  assertEquals(at('2026-12-08', 0, 0), { send: false, outcome: 'superseded' });
  assertEquals(at('2026-12-10', 12, 0), { send: false, outcome: 'superseded' });
});

Deno.test('claim_won: a run_date that is not an ISO date is refused (fail closed, as "equals" was)', () => {
  for (const bad of ['', '2026-11-2', '2026/11/24', 'zzzz', ' 2026-11-24', '2026-11-24T00:00:00Z', null, undefined, 20261124]) {
    assertEquals(decideClaimWon(claimFacts({ claim: { run_date: bad as unknown as string } })), { send: false, outcome: 'superseded' }, String(bad));
  }
  // ... while the well-formed run date of the same claim is sent (the refusal is the shape, nothing else).
  assertEquals(decideClaimWon(claimFacts()).send, true);
});

Deno.test('claim_won: an unpadded or short-year run_date is refused, so string order can never send a stale push', () => {
  // String comparison is date order ONLY for zero-padded YYYY-MM-DD. '2026-12-10' > '2026-12-3' is
  // FALSE, so a looser shape (e.g. /^\d{2,4}-\d{1,2}-\d{1,2}$/) would SEND a push a week late.
  const later = etInstant('2026-12-10', 12, 0);
  for (const bad of ['2026-12-3', '2026-1-03', '2026-1-3', '26-12-03', '026-12-03', '20261-12-03', '2026-012-03', '2026-12-003']) {
    assertEquals(decideClaimWon(claimFacts({ claim: { run_date: bad }, now: later })), { send: false, outcome: 'superseded' }, bad);
  }
  // On the run day itself too: the shape alone refuses it.
  assertEquals(decideClaimWon(claimFacts({ claim: { run_date: '2026-11-3' }, now: etInstant('2026-11-03', 9, 31) })), { send: false, outcome: 'superseded' });
  // Control: the padded date, a week later, is refused by the day check; on its day it is sent.
  assertEquals(decideClaimWon(claimFacts({ claim: { run_date: '2026-12-03' }, now: later })), { send: false, outcome: 'superseded' });
  assertEquals(decideClaimWon(claimFacts({ claim: { run_date: '2026-12-03' }, now: etInstant('2026-12-03', 9, 31) })).send, true);
});

Deno.test('claim_won: a cash-paid fill is the approved line with the sale cut, and nothing else', () => {
  const d = decideClaimWon(claimFacts({ claim: { funded_by: 'cash', sell_symbol: null } }));
  assertEquals(d, {
    send: true,
    message: {
      title: 'AMGN is yours',
      body: '$187.20 at the open',
      data: { type: 'claim_won', screen: 'league', league_id: CL_LEAGUE },
    },
  });
});

Deno.test('claim_won: funding that contradicts itself is never worded (skipped inconsistent_claim)', () => {
  const cases: [string, Partial<ClaimRow>][] = [
    ['paid by a sale, but no stock sold', { funded_by: 'sale', sell_symbol: null }],
    ['paid by a sale, empty stock', { funded_by: 'sale', sell_symbol: '' }],
    ['paid from cash, but a stock sold', { funded_by: 'cash', sell_symbol: 'DIS' }],
    ['a funding this function does not know', { funded_by: 'credit', sell_symbol: null }],
  ];
  for (const [why, claim] of cases) {
    assertEquals(decideClaimWon(claimFacts({ claim })), { send: false, outcome: 'inconsistent_claim' }, why);
  }
  assertEquals(nextPushStatus('inconsistent_claim', 1), 'skipped');
});

Deno.test('claim_won: a cash-paid fill passes the same guards as a sale-paid one', () => {
  const cash = { funded_by: 'cash', sell_symbol: null };
  assertEquals(decideClaimWon(claimFacts({ claim: { ...cash, user_id: CL_OTHER } })), { send: false, outcome: 'superseded' });
  assertEquals(decideClaimWon(claimFacts({ claim: cash, trade: { user_id: CL_OTHER } })), { send: false, outcome: 'superseded' });
  assertEquals(decideClaimWon(claimFacts({ claim: cash, isMember: false })), { send: false, outcome: 'not_in_order' });
  assertEquals(decideClaimWon(claimFacts({ claim: cash, now: new Date('2026-11-25T05:01:00Z') })), { send: false, outcome: 'superseded' });
});

Deno.test('kind lists: claim_won is the one claim kind and joins no existing list', () => {
  assertEquals([...CLAIM_KINDS], ['claim_won']);
  assertEquals([...DELIVERED_KINDS], ['draft_room_open', 'draft_started', 'draft_at_risk', 'draft_at_risk_reminder', 'draft_postponed', 'draft_time_set']);
  assertEquals([...RENEWAL_KINDS], ['renewal_invite', 'renewal_reply', 'renewal_nudge', 'renewal_removed', 'season_set']);
  // The existing deciders never word a claim notice.
  assertEquals(renewalNoticeMessage({ kind: 'claim_won' as never, leagueName: 'L', leagueId: CL_LEAGUE, detail: {} }), null);
  assertEquals(decideNotice(ctx({ kind: 'claim_won', is_member: true })), { send: false, outcome: 'superseded' });
});

// ===========================================================================
// Local time W2: a push names a time in the RECIPIENT's zone; none stored (or an unknown one) says ET
// ===========================================================================

const zbody = (c: NoticeContext, zone?: string) => {
  const d = decideNotice(c, zone);
  return d.send ? d.message.body : `SKIP:${d.outcome}`;
};

Deno.test('local time: a push to a Pacific phone names a PT time; no zone on file names ET', () => {
  // T = Sat 7:00 PM EDT = 4:00 PM PDT; the room opens an hour earlier.
  assertEquals(zbody(ctx(), 'America/Los_Angeles'), 'The draft room is open. You pick 4th. The draft starts at 4:00 PM PT.');
  assertEquals(zbody(ctx()), 'The draft room is open. You pick 4th. The draft starts at 7:00 PM ET.');
  assertEquals(zbody(ctx(), 'America/New_York'), 'The draft room is open. You pick 4th. The draft starts at 7:00 PM ET.');
});

Deno.test('local time: an unknown or malformed zone falls back to ET (never throws, never names a made-up zone)', () => {
  for (const bad of ['Mars/Olympus', '', 'not a zone', 'America/Los_Angeles; drop']) {
    assertEquals(zbody(ctx(), bad), 'The draft room is open. You pick 4th. The draft starts at 7:00 PM ET.', JSON.stringify(bad));
  }
});

Deno.test('local time: every time-naming kind follows the recipient (PT), and says ET without a zone', () => {
  const PT = 'America/Los_Angeles';
  const atRisk = ctx({ kind: 'draft_at_risk', is_commissioner: true, watch: blocked(sofia) });
  assertEquals(zbody(atRisk, PT), "The draft room can't open yet: Sofia F. left the league. Fix it before Sat 3:00 PM PT, or the draft is postponed.");
  assertEquals(zbody(atRisk), "The draft room can't open yet: Sofia F. left the league. Fix it before Sat 6:00 PM ET, or the draft is postponed.");
  const reminder = ctx({ kind: 'draft_at_risk_reminder', is_commissioner: true, watch: blocked(sofia) });
  assertEquals(zbody(reminder, PT), "One hour left to fix your league. If it isn't ready by 3:00 PM PT, the draft is postponed.");
  const pp = { postponed_from: T, stage: 'room_open', reason: 'not_enough_members', blockers: [{ code: 'not_enough_members' }] };
  const postponed = ctx({ kind: 'draft_postponed', draft_date: null, postponement: pp, watch: null, is_commissioner: true });
  assertEquals(zbody(postponed, PT), "The draft is postponed: the league wasn't ready at 3:00 PM PT. Fix it, then pick a new time.");
  const timeSet = ctx({ kind: 'draft_time_set', draft_date: '2026-10-04T23:00:00Z', watch: null, told_time_before: true });
  assertEquals(zbody(timeSet, PT), 'The draft is now Sun, Oct 4 · 4:00 PM PT.');
  assertEquals(zbody({ ...timeSet, told_time_before: false }, PT), 'The draft is set for Sun, Oct 4 · 4:00 PM PT.');
  assertEquals(zbody({ ...timeSet, told_time_before: false }), 'The draft is set for Sun, Oct 4 · 7:00 PM ET.');
});

Deno.test('local time: a half-hour zone and a date crossing name the recipient\'s own label and day', () => {
  // T = Sat 23:00Z: in Kolkata it is already Sunday 4:30 AM; the room (22:00Z) is Sunday 3:30 AM.
  assertEquals(zbody(ctx(), 'Asia/Kolkata'), 'The draft room is open. You pick 4th. The draft starts at 4:30 AM GMT+5:30.');
  const atRisk = ctx({ kind: 'draft_at_risk', is_commissioner: true, watch: blocked(sofia) });
  assertEquals(zbody(atRisk, 'Asia/Kolkata'), "The draft room can't open yet: Sofia F. left the league. Fix it before Sun 3:30 AM GMT+5:30, or the draft is postponed.");
  const timeSet = ctx({ kind: 'draft_time_set', draft_date: '2026-10-04T23:00:00Z', watch: null, told_time_before: true });
  assertEquals(zbody(timeSet, 'Europe/London'), 'The draft is now Mon, Oct 5 · 12:00 AM GMT+1.'); // London is on BST, and it is already Monday there
});

Deno.test('local time: the kinds that name no time are the same for every zone', () => {
  const started = ctx({ kind: 'draft_started', draft_status: 'in_progress', position: 2 });
  assertEquals(zbody(started, 'America/Los_Angeles'), 'The draft has started. You pick 2nd.');
  const pp = { postponed_from: T, stage: 'room_open', reason: 'x', blockers: [] };
  const members = ctx({ kind: 'draft_postponed', draft_date: null, postponement: pp, watch: null });
  assertEquals(zbody(members, 'America/Los_Angeles'), zbody(members));
});

Deno.test('local time: the zone follows the DST of the instant, in the recipient\'s own zone', () => {
  // Late autumn: the draft is in PST (UTC-8) while the market is in EST (UTC-5).
  const c = ctx({ kind: 'draft_time_set', draft_date: '2026-12-01T00:30:00Z', watch: null, told_time_before: true });
  assertEquals(zbody(c, 'America/Los_Angeles'), 'The draft is now Mon, Nov 30 · 4:30 PM PT.');
  assertEquals(zbody(c), 'The draft is now Mon, Nov 30 · 7:30 PM ET.');
  // Arizona has no daylight saving: in October it reads MT while Denver is an hour ahead of it in clock time.
  assertEquals(formatDraftTime('2026-10-10T23:00:00Z', 'America/Phoenix'), '4:00 PM MT');
  assertEquals(formatDraftTime('2026-10-10T23:00:00Z', 'America/Denver'), '5:00 PM MT');
});

Deno.test('local time: an unreadable instant throws (the row retries) rather than sending a push with a hole in it', () => {
  let threw = false;
  try { formatDraftTime('not a date', 'America/Los_Angeles'); } catch (e) { threw = e instanceof RangeError; }
  assertEquals(threw, true);
});

Deno.test('local time: the claim\'s trading day stays on the MARKET clock, whatever the recipient\'s zone', () => {
  // 2026-11-25 04:59Z is still Nov 24 in New York (11:59 PM EST), though it is already Nov 25 in London and Kolkata.
  assertEquals(easternDate(new Date('2026-11-25T04:59:00Z')), '2026-11-24');
  assertEquals(easternDate(new Date('2026-11-25T05:00:00Z')), '2026-11-25');
  assertEquals(PUSH_TIME_ZONE, 'America/New_York');
});

Deno.test('namesATime: exactly the kinds whose words carry a time', () => {
  for (const k of ['draft_room_open', 'draft_at_risk', 'draft_at_risk_reminder', 'draft_postponed', 'draft_time_set', 'season_set']) {
    assertEquals(namesATime(k), true, k);
  }
  for (const k of ['draft_started', 'claim_won', 'renewal_invite', 'renewal_reply', 'renewal_nudge', 'renewal_removed', 'nonsense']) {
    assertEquals(namesATime(k), false, k);
  }
});

Deno.test('noticeNamesATime: a member\'s postponed notice names no time; the commissioner\'s does; other kinds follow namesATime', () => {
  assertEquals(noticeNamesATime({ kind: 'draft_postponed', is_commissioner: false }), false);
  assertEquals(noticeNamesATime({ kind: 'draft_postponed', is_commissioner: true }), true);
  for (const k of ['draft_room_open', 'draft_at_risk', 'draft_at_risk_reminder', 'draft_time_set']) {
    for (const c of [true, false]) assertEquals(noticeNamesATime({ kind: k, is_commissioner: c }), true, `${k} ${c}`);
  }
  for (const c of [true, false]) assertEquals(noticeNamesATime({ kind: 'draft_started', is_commissioner: c }), false);
});

Deno.test('local time: season_set to a Pacific recipient names PT; no zone names ET; the other renewal kinds ignore the zone', () => {
  const season = { kind: 'season_set' as const, ...LEAGUE, detail: { season_number: 2, draft_date: '2026-10-21T00:00:00Z' } };
  assertEquals(renewalNoticeMessage(season, 'America/Los_Angeles')?.body, 'Season 2 of Stock Scudetto is set. The draft is Tue, Oct 20 · 5:00 PM PT.');
  assertEquals(renewalNoticeMessage(season)?.body, 'Season 2 of Stock Scudetto is set. The draft is Tue, Oct 20 · 8:00 PM ET.');
  assertEquals(renewalNoticeMessage(season, 'Mars/Olympus')?.body, 'Season 2 of Stock Scudetto is set. The draft is Tue, Oct 20 · 8:00 PM ET.');
  const invite = { kind: 'renewal_invite' as const, ...LEAGUE, detail: { season_number: 2, commissioner_name: 'Roberto B.' } };
  assertEquals(renewalNoticeMessage(invite, 'America/Los_Angeles'), renewalNoticeMessage(invite));
});

Deno.test('claim_won: a late fill is pushed the same day without "at the open"', () => {
  const at = new Date('2026-11-24T19:00:00Z'); // 2:00 PM ET, hours after the open
  const body = (over: Partial<ClaimRow>) => {
    const d = decideClaimWon(claimFacts({ claim: { outcome: { fill: 'late' }, ...over }, now: at }));
    assert(d.send);
    assertEquals(d.message.title, 'AMGN is yours');
    return d.message.body;
  };
  assertEquals(body({}), '$187.20 · paid by selling DIS');
  assertEquals(body({ funded_by: 'cash', sell_symbol: null }), '$187.20');
});

Deno.test('claim_won: an open fill\'s push keeps "at the open"', () => {
  const d = decideClaimWon(claimFacts({ claim: { outcome: { fill: 'open' } } }));
  assert(d.send);
  assertEquals([d.message.title, d.message.body], ['AMGN is yours', '$187.20 at the open · paid by selling DIS']);
});

Deno.test('claim_won: a fill nothing records as the open\'s never says "at the open" (missing, null, wrong shape)', () => {
  const cases: unknown[] = [
    undefined, null, {}, { fill: null }, { fill: 'late' }, { fill: 'OPEN' }, { fill: true }, { fill: ['open'] },
    'open', ['open'], 7,
  ];
  for (const outcome of cases) {
    const d = decideClaimWon(claimFacts({ claim: { outcome: outcome as ClaimRow['outcome'] } }));
    assert(d.send);
    assertEquals([d.message.title, d.message.body], ['AMGN is yours', '$187.20 · paid by selling DIS'], JSON.stringify(outcome));
  }
});
