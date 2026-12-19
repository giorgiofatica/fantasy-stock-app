// supabase/functions/ticker-quotes/index.ts
// Quotes for the web ticker tape (anonymous) and for signed-in mobile screens
// (usePortfolio, the stock sheet), on the shared server-side Alpaca key.
//
// verify_jwt = false (config.toml explains why: the web ticker can render before
// <Protected> resolves), so THIS HANDLER is the whole boundary. Ruling
// 2026-10-08, nothing scrapable:
//   * a real signed-in user (getUser) may quote any symbol, under a fail-closed
//     per-user limit;
//   * an anonymous caller may quote ONLY the ticker tape's own symbols
//     (TICKER_SYMBOLS, pinned equal to apps/web/src/Ticker.jsx by a test), under
//     a fail-closed per-IP limit AND a global anonymous ceiling (the IP header
//     may be forgeable);
//   * anything else is 401, before any cache read or Alpaca call.
// Alpaca error text is never returned.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { checkRateLimits, clientIp, refusalFor, REFUSAL, resolveUser } from '../_shared/market-guard.ts';
// The price STATE (_shared/price-state.ts, price spec sections 3-4), shared with quote and every
// fill; the reply, with its state, time and official closes, is _shared/quote-answer.ts's.
import { alpacaGetter, readPriceContext } from '../_shared/price-state.ts';
import { ClosesCache, contextCache, legacyAlpacaGetter, singleQuote } from '../_shared/quote-answer.ts';
// The ticker format the codebase already uses (symbols-search, enrich-symbols): checked before any supplier call.
import { ALPACA_TICKER_RE } from '../enrich-symbols/price-batch.ts';

/** EXACTLY the web ticker tape's SYMBOLS (apps/web/src/Ticker.jsx); a test
 * fails if the two drift. The only symbols an anonymous caller can quote. */
export const TICKER_SYMBOLS: readonly string[] = [
  'AAPL', 'MSFT', 'GOOGL', 'AMZN', 'TSLA', 'META', 'NVDA', 'NFLX', 'V',
  'JPM', 'UNH', 'HD', 'MA', 'DIS', 'PFE', 'T', 'KO', 'PEP', 'INTC', 'CRM', 'BABA',
];
// Per IP per minute, anonymous. The tape fetches 10 symbols once a minute per
// open tab; 60 allows six tabs behind one address.
export const ANON_LIMIT_PER_IP_PER_MIN = 60;
// ALL anonymous callers together, per minute. The client IP comes from the
// first x-forwarded-for hop, which a caller may be able to forge -- so a
// rotating fake IP must not multiply the anonymous budget. 600/min is sixty
// open tabs of the tape (which is not even rendered while APP_PAUSED).
export const ANON_LIMIT_GLOBAL_PER_MIN = 600;
// Per user per minute, signed in. usePortfolio quotes each held symbol (3 at a
// time, 2-minute cache) and each stock-sheet open is one call.
export const USER_LIMIT_PER_MIN = 120;

let requestOrigin = '';

function isAllowedOrigin(origin: string): boolean {
  if (!origin) return false;
  // Allow any vercel.app subdomain (production and previews)
  if (origin.endsWith('.vercel.app') && origin.startsWith('https://')) return true;
  if (origin.startsWith('http://localhost:')) return true;
  return false;
}

function getCorsHeaders() {
  const allowedOrigin = isAllowedOrigin(requestOrigin) ? requestOrigin : 'https://fantasy-stock-app.vercel.app';
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  };
}

const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json', ...getCorsHeaders() } });

function env(k: string) { return Deno.env.get(k) ?? ''; }

// Per instance: the window/calendar context for a few seconds, and each symbol's official closes for hours
// (_shared/quote-answer.ts LOAD note).
const priceContext = contextCache();
const closesCache = new ClosesCache();

// Simple in-memory cache for ticker quotes (longer TTL since it's display only)
const quoteCache = new Map<string, { data: any; timestamp: number }>();
const CACHE_TTL_MS = 60 * 1000; // 60 seconds for ticker

function getCachedQuote(symbol: string): any | null {
  const cached = quoteCache.get(symbol.toUpperCase());
  if (cached && (Date.now() - cached.timestamp) < CACHE_TTL_MS) {
    return cached.data;
  }
  return null;
}

function setCachedQuote(symbol: string, data: any): void {
  quoteCache.set(symbol.toUpperCase(), { data, timestamp: Date.now() });
  // Clean up old entries periodically
  if (quoteCache.size > 50) {
    const now = Date.now();
    for (const [key, value] of quoteCache.entries()) {
      if (now - value.timestamp > CACHE_TTL_MS) {
        quoteCache.delete(key);
      }
    }
  }
}

Deno.serve(async (req) => {
  requestOrigin = req.headers.get('Origin') || '';

  if (req.method === 'OPTIONS') return new Response('ok', { headers: getCorsHeaders() });

  // Server-side Alpaca keys (for read-only market data)
  const ALPACA_KEY = env('ALPACA_API_KEY');
  const ALPACA_SECRET = env('ALPACA_API_SECRET');

  if (!ALPACA_KEY || !ALPACA_SECRET) {
    return json({ error: 'server_config_error', message: 'Server missing Alpaca keys' }, 500);
  }

  try {
    // GET ?symbol= or POST {symbol}
    let symbol = '';
    if (req.method === 'GET') {
      const u = new URL(req.url);
      symbol = (u.searchParams.get('symbol') || '').trim().toUpperCase();
    } else if (req.method === 'POST') {
      const b = await req.json().catch(() => ({}));
      symbol = String(b?.symbol || '').trim().toUpperCase();
    } else {
      return json({ error: 'method_not_allowed' }, 405);
    }

    // Not a ticker (e.g. `.`, `..`, a path or a query string): the existing bad-request reply, before the
    // guard, the cache and any supplier call (security review F6).
    if (!symbol || !ALPACA_TICKER_RE.test(symbol)) return json({ error: 'missing_symbol' }, 400);

    // The guard, before the cache and before Alpaca.
    const SUPABASE_URL = env('SUPABASE_URL');
    const user = await resolveUser(SUPABASE_URL, env('SB_PUBLISHABLE_KEY'), req.headers.get('Authorization'));
    if (!user && !TICKER_SYMBOLS.includes(symbol)) {
      return json(REFUSAL.not_authenticated.body, REFUSAL.not_authenticated.status);
    }
    const admin = createClient(SUPABASE_URL, env('SB_SECRET_KEY_INTERNAL'));
    const verdict = user
      ? await checkRateLimits(admin, 'ticker-quotes', [{ subject: `user:${user.id}`, limit: USER_LIMIT_PER_MIN }])
      : await checkRateLimits(admin, 'ticker-quotes-anon', [
        { subject: `ip:${clientIp(req) || 'unknown'}`, limit: ANON_LIMIT_PER_IP_PER_MIN },
        { subject: 'all', limit: ANON_LIMIT_GLOBAL_PER_MIN },
      ]);
    if (verdict !== 'ok') {
      const r = refusalFor(verdict);
      return json(r.body, r.status);
    }

    const reply = await singleQuote(symbol, {
      context: () => priceContext(Date.now(), () => readPriceContext(admin, new Date(), { withCloses: true })),
      now: () => new Date(),
      get: alpacaGetter(ALPACA_KEY, ALPACA_SECRET),
      legacyGet: legacyAlpacaGetter(ALPACA_KEY, ALPACA_SECRET),
      cache: { get: getCachedQuote, set: setCachedQuote },
      closesCache,
    });
    return json(reply.body, reply.status);
  } catch (e) {
    console.error('ticker-quotes error:', e);
    return json({ error: 'unhandled', message: 'An unexpected error occurred.' }, 500);
  }
});
