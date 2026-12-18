/**
 * Hermetic tests for the symbol-directory download (see ./directory.ts).
 *
 * The download used to be a bare `Promise.all([fetch(a), fetch(b)])` with no
 * AbortSignal. refresh-symbols runs on the :00 cron tick and pg_net posts are
 * head-of-line blocking, so a hung nasdaqtrader.com connection delayed every
 * later cron post. A timeout must also surface as a FAILED download, never as
 * an empty list.
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { fetchSymbolDirectories, SYMBOL_DIRECTORY_TIMEOUT_MS } from './directory.ts';

const ok = (body: string) => Promise.resolve(new Response(body));

// A fetch that never resolves on its own: settles only when the caller's
// AbortSignal fires (what a hung TCP connection looks like to us).
function hangingFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    const signal = init?.signal;
    if (!signal) return; // no signal => hangs forever (the pre-fix behaviour)
    signal.addEventListener('abort', () => reject(signal.reason));
  });
}

Deno.test('timeout is generous but well inside the 180 s pg_net timeout', () => {
  assert(SYMBOL_DIRECTORY_TIMEOUT_MS >= 10_000);
  assert(SYMBOL_DIRECTORY_TIMEOUT_MS <= 60_000);
});

Deno.test('both fetches carry an AbortSignal', async () => {
  const signals: (AbortSignal | null | undefined)[] = [];
  const r = await fetchSymbolDirectories((_u, init) => {
    signals.push(init?.signal);
    return ok('x|y');
  });
  assertEquals(r.ok, true);
  assertEquals(signals.length, 2);
  assert(signals.every((s) => s instanceof AbortSignal));
});

Deno.test('a hung download fails (not an empty list) once the timeout fires', async () => {
  const r = await fetchSymbolDirectories(hangingFetch, 20);
  assertEquals(r.ok, false);
  if (!r.ok) {
    assertEquals(r.status, 504);
    assert(r.error.includes('timed out'));
  }
});

Deno.test('a thrown AbortError is a failure', async () => {
  const r = await fetchSymbolDirectories(() => Promise.reject(new DOMException('aborted', 'AbortError')));
  assertEquals(r.ok, false);
  if (!r.ok) assertEquals(r.status, 504);
});

Deno.test('a network error is a failure', async () => {
  const r = await fetchSymbolDirectories(() => Promise.reject(new TypeError('connection reset')));
  assertEquals(r.ok, false);
  if (!r.ok) assertEquals(r.status, 502);
});

Deno.test('a non-2xx response is a failure naming the file', async () => {
  const r = await fetchSymbolDirectories((u) =>
    String(u).includes('otherlisted') ? Promise.resolve(new Response('no', { status: 503 })) : ok('a|b')
  );
  assertEquals(r.ok, false);
  if (!r.ok) {
    assertEquals(r.status, 502);
    assert(r.error.includes('otherlisted'));
  }
});

Deno.test('success returns both bodies', async () => {
  const r = await fetchSymbolDirectories((u) => ok(String(u).includes('nasdaqlisted') ? 'N' : 'O'));
  assertEquals(r, { ok: true, nasdaq: 'N', other: 'O' });
});

// Headers arrive, then the BODY stalls (Copilot, #753): the same signal must bound
// res.text(), so a stalled body is a 504 too, never a hang or an empty list. Real
// fetch errors the body stream with the signal's reason; this stream does the same.
function stalledBodyFetch(_input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const signal = init?.signal;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('Symbol|Security Name\n'));
      signal?.addEventListener('abort', () => controller.error(signal.reason));
    },
  });
  return Promise.resolve(new Response(body));
}

Deno.test('a body that stalls after the headers fails with 504 once the timeout fires', async () => {
  const r = await fetchSymbolDirectories(stalledBodyFetch, 20);
  assertEquals(r.ok, false);
  if (!r.ok) {
    assertEquals(r.status, 504);
    assert(r.error.includes('timed out'), r.error);
  }
});
