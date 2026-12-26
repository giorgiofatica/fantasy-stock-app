// TEST CODE (imported by the claims-run tests only): the price supplier, as a fetch. It answers the
// requests claims-run makes from the trades, quotes and bars a test gives it, and keeps every address
// asked. An address it does not know throws.
export interface Trade { p: number; t: string }
/** `t`: the minute's start; `c`: its close. */
export interface SipBar { t: string; o: number; c: number }
export interface Quote { bp: number; ap: number; bs?: number; as?: number; t: string }

export class FakeSupplier {
  asked: URL[] = [];
  trades: Record<string, Trade> = {};
  quotes: Record<'iex' | 'overnight', Record<string, unknown>> = { iex: {}, overnight: {} };
  bars: Record<string, Array<{ t: string; o: number }>> = {};
  /** Every all-exchange minute bar, any order. */
  sip: Record<string, SipBar[]> = {};
  /** A symbol that makes any request naming it answer 400. */
  bad = new Set<string>();
  /** A status (and body) to answer instead, or null to answer normally. */
  refuse: (url: URL) => { status: number; body?: string } | null = () => null;

  fetch = (address: string): Promise<Response> => {
    const url = new URL(address);
    this.asked.push(url);
    const no = this.refuse(url);
    if (no) return Promise.resolve(new Response(no.body ?? '{"message":"no"}', { status: no.status }));
    const reply = (b: unknown) => Promise.resolve(new Response(JSON.stringify(b)));
    const symbols = url.searchParams.get('symbols')?.split(',') ?? [];
    if (symbols.some((s) => this.bad.has(s))) return Promise.resolve(new Response('{"message":"invalid symbol"}', { status: 400 }));
    const only = (from: Record<string, unknown>) => Object.fromEntries(symbols.filter((s) => s in from).map((s) => [s, from[s]]));
    const at = (k: string) => Date.parse(url.searchParams.get(k) ?? '');
    const within = <T extends { t: string }>(xs: T[]) => xs.filter((x) => Date.parse(x.t) >= at('start') && Date.parse(x.t) <= at('end'));

    const path = url.pathname.replace('/v2/stocks/', '');
    const feed = url.searchParams.get('feed');
    if (path === 'trades/latest' && feed === 'iex') return reply({ trades: only(this.trades) });
    if (path === 'quotes/latest' && (feed === 'iex' || feed === 'overnight')) return reply({ quotes: only(this.quotes[feed]) });
    if (path === 'bars' && feed === 'iex') {
      return reply({ bars: Object.fromEntries(symbols.map((s) => [s, within(this.bars[s] ?? [])]).filter(([, b]) => b.length)), next_page_token: null });
    }
    const one = path.match(/^([^/]+)\/bars$/);
    if (one && feed === 'sip' && url.searchParams.get('timeframe') === '1Min' && url.searchParams.get('sort') === 'desc') {
      const list = within(this.sip[one[1]] ?? []).sort((a, b) => Date.parse(b.t) - Date.parse(a.t)).slice(0, Number(url.searchParams.get('limit')));
      return reply({ symbol: one[1], bars: list.length ? list : null, next_page_token: null });
    }
    throw new Error(`the fake supplier does not answer ${address}`);
  };

  /** The requests whose path ends so, as their symbols (or the one stock in the path). */
  askedFor(end: string, feed?: string): string[] {
    return this.asked.filter((u) => u.pathname.endsWith(end) && (!feed || u.searchParams.get('feed') === feed))
      .map((u) => u.searchParams.get('symbols') ?? u.pathname.split('/').at(-2)!);
  }
}

export const deepQuote = (bp: number, ap: number, t: string): Quote => ({ bp, ap, bs: 500, as: 500, t });
