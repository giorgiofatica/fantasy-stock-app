/**
 * A finished week's words (the winner band that printed them went on 2026-12-12; VoiceOver still says them).
 * Run: `cd apps/mobile/tests-deno && deno test .`
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { buildFinalBanner } from '../lib/game/finalBanner.ts';
import { SOURCES } from './sourceManifest.generated.ts';

const base = { week: 6, youName: 'Roberto B.', oppName: 'Gianluigi B.', isPlayoff: false };

Deno.test('a win: your name, and the board\'s "W · 5–1"', () => {
  const m = buildFinalBanner({ ...base, result: 'W', record: { wins: 5, losses: 1, ties: 0 } });
  assertEquals(m.outcome, 'won');
  assertEquals(m.text, 'Roberto B. wins Week 6');
  assertEquals(m.recordText, 'W · 5–1');
  assertEquals(m.a11yLabel, 'Roberto B. wins Week 6. Win, record 5–1.');
});

Deno.test('a loss names the winner and says L', () => {
  const m = buildFinalBanner({ ...base, result: 'L', record: { wins: 4, losses: 2, ties: 0 } });
  assertEquals(m.outcome, 'lost');
  assertEquals(m.text, 'Gianluigi B. wins Week 6');
  assertEquals(m.recordText, 'L · 4–2');
});

Deno.test('a tie says T, and the record shows its ties', () => {
  const m = buildFinalBanner({ ...base, result: 'T', record: { wins: 4, losses: 1, ties: 1 } });
  assertEquals(m.outcome, 'tied');
  assertEquals(m.text, 'Tied in Week 6');
  assertEquals(m.recordText, 'T · 4–1–1');
});

Deno.test('a playoff game or an unknown record shows the letter only, never a guessed record', () => {
  assertEquals(buildFinalBanner({ ...base, result: 'W', record: { wins: 9, losses: 5, ties: 0 }, isPlayoff: true }).recordText, 'W');
  assertEquals(buildFinalBanner({ ...base, result: 'L', record: null }).recordText, 'L');
});

Deno.test('the band is gone (2026-12-12): its words and the record are still said (source guard)', () => {
  assertEquals(SOURCES['components/game/FinalBanner.tsx'], undefined);
  assert(SOURCES['components/game/FinishedWeek.tsx'].includes('spoken={model.a11yLabel}'));
  assert(SOURCES['app/(tabs)/matchup.tsx'].includes('spoken={words.a11yLabel}'), 'the no-opponent fallback too');
  assert(SOURCES['app/(tabs)/matchup.tsx'].includes('record: derived.myRecord,'));
});
