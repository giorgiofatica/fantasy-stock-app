// supabase/functions/quote/index.ts
// Normalized latest-price endpoint for in-app quotes (single or batch).
// Uses Stockpile's own server-side Alpaca keys (ALPACA_API_KEY / ALPACA_API_SECRET) —
// the same app-wide data-vendor path as ticker-quotes. No per-user broker credentials.
// Gateway verify_jwt=true is NOT a sign-in check (the public anon JWT passes
// it), so the handler requires a real user via getUser, then a FAIL-CLOSED
// per-user rate limit (_shared/market-guard.ts). Ruling 2026-10-08: nothing
// scrapable.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { capSymbolList, checkRateLimits, refusalFor, REFUSAL, resolveUser } from '../_shared/market-guard.ts';
// The price STATE (_shared/price-state.ts, price spec sections 3-4): the price shown here is the
// price a fill would use, with its state, time and official closes (_shared/quote-answer.ts).
import { alpacaGetter, readPriceContext } from '../_shared/price-state.ts';
import { batchQuote, ClosesCache, contextCache, legacyAlpacaGetter, type QuoteDeps, singleQuote } from '../_shared/quote-answer.ts';
// The ticker format the codebase already uses (symbols-search, enrich-symbols): checked before any supplier call.
import { ALPACA_TICKER_RE } from '../enrich-symbols/price-batch.ts';

function isAllowedOrigin(origin: string): boolean {
  if (!origin) return false;
  // Allow any vercel.app subdomain (production and previews)
  if (origin.endsWith('.vercel.app') && origin.startsWith('https://')) return true;
  // Allow localhost for development
  if (origin.startsWith('http://localhost:')) return true;
  return false;
}

function getCorsHeaders(req: Request) {
  const origin = req.headers.get('Origin') || '';
  const allowedOrigin = isAllowedOrigin(origin) ? origin : 'https://fantasy-stock-app.vercel.app';
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  };
}

const DEFAULT_CORS = {
  'Access-Control-Allow-Origin': 'https://fantasy-stock-app.vercel.app',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
};

const json = (b: unknown, s = 200, req?: Request) => {
  const headers = req ? getCorsHeaders(req) : DEFAULT_CORS;
  return new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json', ...headers } });
};

// Per-user calls per minute. Mobile batches: Home polls one batch every 30 s,
// all-matchups is one batch per week view, the rest are single symbols. 120/min
// is far above that; a scraper gets 120 calls, not unlimited.
// WEB CAVEAT (latent while APP_PAUSED): web Dashboard (utils/stockData.js
// fetchQuotesInBatch) and Leaderboard (context/PriceContext.jsx fetchPrices)
// make ONE call PER SYMBOL across a whole league -- 192+ calls for a 16x12
// league -- which exceeds 120/min. Before APP_PAUSED=false, move both to the
// batch form ({ symbols: [...] }, up to MAX_BATCH_SYMBOLS per call).
export const QUOTE_LIMIT_PER_MIN = 120;
// Batch cap. The largest real batch is useAllMatchups: every symbol held in one
// league-week. leagues_num_participants_range caps a league at 16 teams and
// Create offers at most 12 rounds, so 16 x 12 = 192 drafted symbols, plus the
// week's traded-in symbols. 250 covers that; ~50 would silently drop prices on
// the all-matchups screen of any league bigger than about 4 teams x 12 rounds.
// Overflow is reported in truncatedSymbols, never silently dropped.
export const MAX_BATCH_SYMBOLS = 250;

// Simple in-memory cache for quotes (survives across requests in the same worker)
const quoteCache = new Map<string, { data: any; timestamp: number }>();
const CACHE_TTL_MS = 30 * 1000; // 30 seconds

function getCachedQuote(symbol: string): any | null {
  const cached = quoteCache.get(symbol.toUpperCase());
  if (cached && (Date.now() - cached.timestamp) < CACHE_TTL_MS) {
    return cached.data;
  }
  return null;
}

function setCachedQuote(symbol: string, data: any): void {
  quoteCache.set(symbol.toUpperCase(), { data, timestamp: Date.now() });
  // Clean up old entries periodically (keep cache size reasonable)
  if (quoteCache.size > 100) {
    const now = Date.now();
    for (const [key, value] of quoteCache.entries()) {
      if (now - value.timestamp > CACHE_TTL_MS) {
        quoteCache.delete(key);
      }
    }
  }
}

function env(k: string) { return Deno.env.get(k) ?? ''; }

// Per instance: the window/calendar context for a few seconds, and each symbol's official closes for hours
// (_shared/quote-answer.ts LOAD note).
const priceContext = contextCache();
const closesCache = new ClosesCache();

// deno-lint-ignore no-explicit-any
function quoteDeps(admin: any, key: string, secret: string): QuoteDeps {
  return {
    context: () => priceContext(Date.now(), () => readPriceContext(admin, new Date(), { withCloses: true })),
    now: () => new Date(),
    get: alpacaGetter(key, secret),
    legacyGet: legacyAlpacaGetter(key, secret),
    cache: { get: getCachedQuote, set: setCachedQuote },
    closesCache,
  };
}

Deno.serve(async (req) => {
  // Helper to return JSON with proper CORS headers for this request
  const respond = (b: unknown, s = 200) => json(b, s, req);

  if (req.method === 'OPTIONS') return new Response('ok', { headers: getCorsHeaders(req) });

  // A real signed-in user, then the per-user limit -- before any cache read or
  // Alpaca call, so a refused caller learns nothing and spends nothing.
  const SUPABASE_URL = env('SUPABASE_URL');
  const user = await resolveUser(SUPABASE_URL, env('SB_PUBLISHABLE_KEY'), req.headers.get('Authorization'));
  if (!user) return respond(REFUSAL.not_authenticated.body, REFUSAL.not_authenticated.status);
  const admin = createClient(SUPABASE_URL, env('SB_SECRET_KEY_INTERNAL'));
  const verdict = await checkRateLimits(admin, 'quote', [{ subject: `user:${user.id}`, limit: QUOTE_LIMIT_PER_MIN }]);
  if (verdict !== 'ok') {
    const r = refusalFor(verdict);
    return respond(r.body, r.status);
  }

  // Server-side Alpaca keys (app-wide read-only market data — no per-user credentials)
  const ALPACA_KEY = env('ALPACA_API_KEY');
  const ALPACA_SECRET = env('ALPACA_API_SECRET');

  if (!ALPACA_KEY || !ALPACA_SECRET) {
    return respond({ error: 'server_config_error', message: 'Server missing Alpaca keys' }, 500);
  }

  try {
    // GET ?symbol= or POST {symbol} or POST {symbols: [...]}
    let symbol = '';
    let symbols: string[] = [];
    let truncatedSymbols: string[] = [];
    if (req.method === 'GET') {
      const u = new URL(req.url);
      symbol = (u.searchParams.get('symbol') || '').trim().toUpperCase();
    } else if (req.method === 'POST') {
      const b = await req.json().catch(() => ({}));
      // Support both single symbol and array of symbols
      if (Array.isArray(b?.symbols)) {
        ({ symbols, truncated: truncatedSymbols } = capSymbolList(b.symbols, MAX_BATCH_SYMBOLS));
      } else {
        symbol = String(b?.symbol || '').trim().toUpperCase();
      }
    } else {
      return respond({ error: 'method_not_allowed' }, 405);
    }

    // Handle multi-symbol request: { prices, states, as_of, closes, errors?, truncatedSymbols? }
    // A symbol not in ticker form is never sent to the supplier (security review F6): it is reported in
    // `errors` as { step: 'invalid_symbol', status: 400 }, per symbol, and the rest are priced as usual.
    if (symbols.length > 0) {
      const valid = symbols.filter((s) => ALPACA_TICKER_RE.test(s));
      const body = await batchQuote(valid, truncatedSymbols, quoteDeps(admin, ALPACA_KEY, ALPACA_SECRET));
      const invalid = symbols.filter((s) => !ALPACA_TICKER_RE.test(s));
      if (invalid.length > 0) {
        const errors = { ...((body.errors as Record<string, unknown> | undefined) ?? {}) };
        for (const s of invalid) errors[s] = { step: 'invalid_symbol', status: 400 };
        body.errors = errors;
      }
      return respond(body);
    }

    // Not a ticker (e.g. `.`, `..`, a path or a query string): the existing bad-request reply, before any
    // cache read or supplier call (security review F6).
    if (!symbol || !ALPACA_TICKER_RE.test(symbol)) return respond({ error: 'missing_symbol' }, 400);

    const reply = await singleQuote(symbol, quoteDeps(admin, ALPACA_KEY, ALPACA_SECRET));
    return respond(reply.body, reply.status);
  } catch (e) {
    return respond({ error: 'unhandled', message: 'An unexpected error occurred. Please try again.' }, 500);
  }
});
