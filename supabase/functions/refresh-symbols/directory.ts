// supabase/functions/refresh-symbols/directory.ts
//
// Download of the two nasdaqtrader.com symbol-directory files, with a timeout.
//
// WHY A TIMEOUT: refresh-symbols runs on the :00 cron tick and pg_net posts are
// head-of-line blocking — one hung request delays every later cron post. The
// cron's own pg_net timeout is 180 s (20261108000000_cron_explicit_timeouts), so
// the download must give up well inside that, leaving room for the chunked
// upsert of ~12k rows.
//
// WHY 30 s: each file is ~1 MB and the two download concurrently, so a healthy
// run takes ~1-2 s; 30 s is >10x that (generous for a slow day) while leaving
// ~150 s of the 180 s budget for the upsert. The signal also bounds reading the
// body, not just the headers.
//
// A timeout is a FAILURE, never an empty list: the caller must return a non-2xx
// and write nothing.
export const SYMBOL_DIRECTORY_TIMEOUT_MS = 30_000;

export const NASDAQ_LISTED_URL = 'https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt';
export const OTHER_LISTED_URL = 'https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt';

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export type DirectoryResult =
  | { ok: true; nasdaq: string; other: string }
  | { ok: false; error: string; status: number };

async function fetchText(
  label: string,
  url: string,
  fetchFn: FetchFn,
  timeoutMs: number,
): Promise<{ ok: true; text: string } | { ok: false; error: string; status: number }> {
  try {
    const res = await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return { ok: false, error: `fetch ${label} failed (HTTP ${res.status})`, status: 502 };
    return { ok: true, text: await res.text() };
  } catch (e) {
    const name = (e as { name?: string } | null)?.name;
    if (name === 'TimeoutError' || name === 'AbortError') {
      return { ok: false, error: `fetch ${label} timed out after ${timeoutMs} ms`, status: 504 };
    }
    return { ok: false, error: `fetch ${label} failed (network error)`, status: 502 };
  }
}

export async function fetchSymbolDirectories(
  fetchFn: FetchFn = fetch,
  timeoutMs: number = SYMBOL_DIRECTORY_TIMEOUT_MS,
): Promise<DirectoryResult> {
  const [a, b] = await Promise.all([
    fetchText('nasdaqlisted', NASDAQ_LISTED_URL, fetchFn, timeoutMs),
    fetchText('otherlisted', OTHER_LISTED_URL, fetchFn, timeoutMs),
  ]);
  if (!a.ok) return a;
  if (!b.ok) return b;
  return { ok: true, nasdaq: a.text, other: b.text };
}
