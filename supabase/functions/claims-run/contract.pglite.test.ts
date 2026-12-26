// The two halves against each other: the real run (run.ts, plan.ts, deps.ts through the real client) on the
// real claims_run_day, claims_run_state and commit_claims_run of 20270103000000_claims_wait_at_open.sql, on
// the whole migration chain. Only the price supplier is a stand-in. The other suites here use a world that
// answers as that migration should; this one shows that it does.
//
// Skipped while that migration (and its fixture, supabase/tests/claims_wait_harness.ts) is not in the tree.
//   deno test --frozen --allow-read --allow-env --allow-sys --allow-run supabase/functions/claims-run/contract.pglite.test.ts
import { assertEquals } from 'jsr:@std/assert';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { FAKE_ENV, Rest } from '../../tests/sim/harness.ts';
import { installVirtualClock } from '../../tests/virtual_clock.ts';
import { makeRunDeps } from './deps.ts';
import { deepQuote, FakeSupplier } from './fake_supplier.ts';
import { runClaimsJob } from './run.ts';

const HARNESS = new URL('../../tests/claims_wait_harness.ts', import.meta.url);
const MIGRATION = new URL('../../migrations/20270103000000_claims_wait_at_open.sql', import.meta.url);
const here = (u: URL) => { try { return Deno.statSync(u).isFile; } catch { return false; } };

const WED = '2027-02-03';
/** An instant of Wednesday 2027-02-03 by its Eastern wall clock (UTC-5). */
const et = (hms: string, day = WED) => new Date(Date.parse(`${day}T${hms.length === 5 ? `${hms}:00` : hms}Z`) + 5 * 3600e3).toISOString();

Deno.test({
  name: "the run's own plans, through the real commit",
  ignore: !(here(HARNESS) && here(MIGRATION)),
  sanitizeResources: false,
  sanitizeOps: false,
  async fn(t) {
    const { A, B, C, LG, claimsWaitDb } = await import(HARNESS.href);
    const clock = installVirtualClock(et('08:00'));
    try {
      const h = await claimsWaitDb(3);
      const rest = new Rest(h.db);
      const admin = createClient(FAKE_ENV.SUPABASE_URL, FAKE_ENV.SB_SECRET_KEY_INTERNAL, {
        auth: { persistSession: false, autoRefreshToken: false },
        global: {
          fetch: (async (input: Request | URL | string, init?: RequestInit) => {
            const req = new Request(input, init);
            const raw = await req.text();
            return rest.handle(req.method, new URL(req.url), req.headers, raw ? JSON.parse(raw) : undefined);
          }) as typeof fetch,
        },
      });
      let sup = new FakeSupplier();
      let duringRead = () => {};
      const run = async () => {
        let row: unknown[] = [];
        const deps = makeRunDeps(admin, 'k', 's', () => new Date(Date.now()), (u) => { duringRead(); return sup.fetch(u); });
        const r = await runClaimsJob(deps, (status, _a, message, work) => { row = [status, message, work]; return Promise.resolve(); });
        assertEquals(rest.gaps, [], 'every request is one the database can answer');
        return { row, results: r.leagues.map((l) => l.result), leagues: r.leagues };
      };
      const claims = async (lg: string) =>
        (await h.q(`select symbol, right(user_id::text, 2) u, status, stage, wait_reason why, reason from claims where league_id = $1 order by symbol, user_id`, [lg]))
          // deno-lint-ignore no-explicit-any
          .map((c: any) => `${c.u} ${c.symbol}: ${c.status === 'pending' ? `${c.stage} ${c.why}` : [c.status, c.reason].filter(Boolean).join(' ')}`);
      const at = (hms: string, day?: string) => { clock.set(et(hms, day)); sup.asked = []; };

      const L = LG(1);
      await t.step('the 9:30 opening: holds the league 3 minutes, then fills what has a price and leaves the rest waiting', async () => {
        await h.claim(L, C, 'XA', WED);
        await h.claim(L, A, 'XB', WED, 'AAA');
        await h.claim(L, A, 'XC', WED, 'AAA');
        await h.claim(L, B, 'XB', WED);
        for (const s of ['XA', 'XC', 'AAA']) sup.bars[s] = [{ t: et('09:30'), o: { XA: 50, XC: 60, AAA: 110 }[s]! }];
        at('09:31');
        assertEquals((await run()).results, ['deferred']);
        assertEquals(await h.runRow(L, WED), undefined);
        at('09:33:01');
        const r = await run();
        assertEquals([r.results, r.row[0], r.row[2]], [['committed'], 'success', 1]);
        const ahead = (await h.state(L, WED)).order.findIndex((o: { user_id: string }) => o.user_id === A) < (await h.state(L, WED)).order.findIndex((o: { user_id: string }) => o.user_id === B);
        assertEquals(await claims(L), ['c3 XA: won', `a1 XB: waiting ${ahead ? 'price' : 'claim_ahead'}`, `b2 XB: waiting ${ahead ? 'claim_ahead' : 'price'}`, 'a1 XC: waiting own_claim']);
        const row = await h.runRow(L, WED);
        assertEquals([row.claims_won, row.claims_waiting, row.wait_passes, row.wait_detail.no_price.map((x: { symbol: string }) => x.symbol)], [1, 3, 0, ['XB']]);
        assertEquals((await h.runDay()).waiting, [L]);
      });

      await t.step('a wait pass that finds nothing is the heartbeat; one whose read failed is a bad pass', async () => {
        at('09:34');
        assertEquals((await run()).row[0], 'success');
        sup.refuse = () => ({ status: 503 });
        at('09:35');
        const r = await run();
        assertEquals([r.results, r.row[0]], [['committed'], 'failed']);
        sup.refuse = () => null;
        const row = await h.runRow(L, WED);
        assertEquals([row.wait_passes, row.wait_bad_passes, row.wait_bad_since !== null, row.wait_detail.fetch_failed.length > 0], [2, 1, true, true]);
      });

      await t.step('the price appears: one fill, the rival loses, the fallback is void, and the notice says it was late', async () => {
        sup.trades = { XB: { p: 32.5, t: et('09:59:30') }, XC: { p: 61, t: et('09:50') }, AAA: { p: 111, t: et('09:55') } };
        at('10:00');
        // Whoever is ahead for XB gets it.
        const first = (await h.state(L, WED)).order.find((o: { user_id: string }) => o.user_id === A || o.user_id === B).user_id;
        const r = await run();
        assertEquals([r.results, r.row[0], r.row[2]], [['committed'], 'success', 3]);
        assertEquals(await claims(L), first === A
          ? ['c3 XA: won', 'a1 XB: won', 'b2 XB: lost waiver_order', 'a1 XC: void sale_used']
          : ['c3 XA: won', 'a1 XB: lost waiver_order', 'b2 XB: won', 'a1 XC: won']);
        const won = await h.one(`select outcome from claims where league_id = $1 and symbol = 'XB' and status = 'won'`, [L]);
        assertEquals([won.outcome.fill, won.outcome.price_source, Date.parse(won.outcome.priced_at), typeof won.outcome.waited_since], ['late', 'last_trade', Date.parse(et('09:59:30')), 'string']);
        assertEquals((await h.one(`select count(*)::int n from trades where league_id = $1 and symbol = 'XB'`, [L])).n, 1);
        at('10:01');
        assertEquals((await run()).row, ['success', 'no claims due', 0]);
      });

      await t.step('a claim still queued when its league has run is taken by the next pass', async () => {
        const id = await h.claim(L, C, 'XD', WED);
        sup.trades.XD = { p: 12, t: et('10:01:30') };
        at('10:02');
        assertEquals((await run()).row[2], 1);
        assertEquals((await h.claimRow(id)).status, 'won');
      });

      await t.step('the evening opening under extended: live quotes only; the window closing under a pass writes nothing', async () => {
        clock.set(et('16:30'));
        await h.schedule('extended');
        const [M, THU] = [LG(2), '2027-02-04'];
        sup = new FakeSupplier();
        await h.claim(M, B, 'XE', THU);
        await h.claim(M, C, 'XF', THU);
        sup.quotes.overnight.XE = deepQuote(100, 100.5, et('21:00:01'));
        sup.trades.XF = { p: 5, t: et('21:00:01') };
        at('21:00:02');
        const r = await run();
        assertEquals([r.results, r.row[0], r.row[2]], [['committed'], 'success', 1]);
        assertEquals(await claims(M), ['b2 XE: won', 'c3 XF: waiting price']);
        const won = await h.one(`select outcome from claims where league_id = $1 and symbol = 'XE'`, [M]);
        assertEquals([won.outcome.fill, won.outcome.price_source], ['open', 'quote_mid']);

        at('19:59:58', THU);
        const before = await h.runRow(M, THU);
        sup.quotes.overnight.XF = deepQuote(5, 5.02, et('19:59:58', THU));
        duringRead = () => { clock.set(et('20:00:01', THU)); };
        const closed = await run();
        duringRead = () => {};
        assertEquals([closed.results, closed.row[0], closed.row[2]], [['closed'], 'success', 0]);
        assertEquals([await claims(M), await h.runRow(M, THU)], [['b2 XE: won', 'c3 XF: waiting price'], before]);
      });
    } finally {
      clock.restore();
    }
  },
});
