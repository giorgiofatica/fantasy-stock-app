/**
 * The intro cards' "One line" scene (Giorgio, 2026-12-09: "B, put it in build 18"; board #call-intro-cards, B). ONE chart
 * line through all three cards: it draws, splits into you and a friend, the two race to Friday's close and yours gets "W".
 * The logic (geometry, timings, what each card shows, Reduce Motion) is pure in introSceneLogic.ts; these tests read it
 * directly, and read the pager / sheet sources for the wiring that cannot run under Deno.
 *
 *   cd apps/mobile/tests-deno && deno test intro-cards-one-line.test.ts
 */
import { assert, assertAlmostEquals, assertEquals, assertFalse } from 'jsr:@std/assert';
import {
  CARDS,
  DRAW_DELAY_MS,
  DRAW_MS,
  DIM_TO,
  EMPTY_FRAME,
  FINISH_X,
  FRIEND_PATH,
  FRIEND_SHARE,
  FRIEND_TABLE,
  PITCH_BANDS,
  PITCH_W,
  SCENE_FOOTER_GAP,
  SCENE_H,
  SCENE_MIN_H,
  SCENE_TITLE_GAP,
  SCENE_W,
  TITLE_FADE_AT,
  W_FROM,
  YOU_PATH,
  YOU_SHARE,
  YOU_TABLE,
  buildLineTable,
  finishSquares,
  fitSceneHeight,
  hashMarks,
  initials,
  panOffset,
  parsePath,
  pitchBands,
  planTransition,
  pointAt,
  restFrame,
  ringLook,
  titleLook,
  wOpacity,
} from '../components/shell/onboarding/introSceneLogic.ts';
import { INTRO, ONBOARDING_CARDS } from '../components/shell/onboarding/sampleData.ts';
import { SOURCES } from './sourceManifest.generated.ts';

const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
const src = (p: string) => strip(SOURCES[p]);

// ── Giorgio's copy and the scene's names ─────────────────────────────────────────────────────────────────────

Deno.test('the three card lines are Giorgio\'s, verbatim, and there is a scene frame for each', () => {
  assertEquals([...ONBOARDING_CARDS], ['Fantasy football, but with stocks.', 'Draft real stocks. Face one friend each week.', "Best performance by Friday's close wins."]);
  assertEquals(ONBOARDING_CARDS.length, CARDS);
  assertEquals([INTRO.ticker, initials(INTRO.you), initials(INTRO.friend)], ['NVDA', 'RB', 'GB']);
});

// ── The paths and the table a head rides ────────────────────────────────────────────────────────────────────

Deno.test('the paths parse into cubics that join end to end, and the friend leaves YOUR line at x 460', () => {
  for (const d of [YOU_PATH, FRIEND_PATH]) {
    const segs = parsePath(d);
    assert(segs.length >= 4);
    for (let i = 1; i < segs.length; i++) assertEquals(segs[i][0], segs[i - 1][3], 'each cubic starts where the last ended');
  }
  const you = parsePath(YOU_PATH);
  assertEquals(you[0][0], [0, 318]);
  assertEquals(you[you.length - 1][3], [FINISH_X, 88]);
  assertEquals(parsePath(FRIEND_PATH)[0][0], [460, 204], 'the split is on YOUR line');
  assertEquals(parsePath(FRIEND_PATH).at(-1)![3], [FINISH_X, 302]);
});

Deno.test('a path with an unsupported command is refused, never guessed at', () => {
  let threw = false;
  try {
    parsePath('M 0 0 L 10 10');
  } catch {
    threw = true;
  }
  assert(threw);
});

Deno.test('the line table is evenly spaced by length: the head moves at an even pace', () => {
  for (const t of [YOU_TABLE, FRIEND_TABLE]) {
    assert(t.length > 500 && t.length < 2000);
    const gaps = t.x.slice(1).map((x, i) => Math.hypot(x - t.x[i], t.y[i + 1] - t.y[i]));
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    for (const g of gaps) assert(Math.abs(g - mean) / mean < 0.08, `gap ${g} vs ${mean}`);
  }
  assertEquals(pointAt(YOU_TABLE, 0), [0, 318]);
  const [ex, ey] = pointAt(YOU_TABLE, 1);
  assertAlmostEquals(ex, FINISH_X, 0.5);
  assertAlmostEquals(ey, 88, 0.5);
  assertEquals(pointAt(YOU_TABLE, -3), pointAt(YOU_TABLE, 0), 'clamped below');
  assertEquals(pointAt(YOU_TABLE, 9), pointAt(YOU_TABLE, 1), 'clamped above');
  const mid = pointAt(YOU_TABLE, 0.5);
  assert(mid[0] > 0 && mid[0] < FINISH_X);
});

Deno.test('the table of a straight line is exact (the sampler itself)', () => {
  const t = buildLineTable('M 0 0 C 0 0, 100 0, 100 0', 11);
  assertAlmostEquals(t.length, 100, 0.5);
  assertAlmostEquals(t.x[5], 50, 1.5);
  assertAlmostEquals(t.y[5], 0, 0.001);
});

Deno.test('the split point is on your line, reached during card 2 (between the 30 % and 64 % stops); the friend runs on from it', () => {
  const t = YOU_TABLE;
  const at = t.x.findIndex((x, i) => Math.hypot(x - 460, t.y[i] - 204) < 3);
  assert(at > 0, 'your line passes through the friend line\'s start');
  const share = at / (t.x.length - 1);
  assert(share > YOU_SHARE[0] && share < YOU_SHARE[1], `split at ${share}`);
  const [fx, fy] = pointAt(FRIEND_TABLE, FRIEND_SHARE[1]);
  assert(fx > 460 && fx < FINISH_X && fy > 200 && fy < 320);
});

// ── What each card shows once settled (also the Reduce Motion frames) ────────────────────────────────────────

Deno.test('the finished frames: draws 30/64/100 % you and 0/40/100 % friend; stock on card 1, initials after; W only on card 3', () => {
  assertEquals([...YOU_SHARE], [0.3, 0.64, 1]);
  assertEquals([...FRIEND_SHARE], [0, 0.4, 1]);
  const [a, b, c] = [0, 1, 2].map(restFrame);
  assertEquals([a.you, a.friend, a.chip, a.disc, a.friendHead], [0.3, 0, 1, 0, 0]);
  assertEquals([b.you, b.friend, b.chip, b.disc, b.friendHead], [0.64, 0.4, 0, 1, 1]);
  assertEquals([c.you, c.friend, c.chip, c.disc, c.friendHead], [1, 1, 0, 1, 1]);
  assertEquals([a.w, b.w, c.w], [W_FROM, W_FROM, 1], 'the W is card 3 only');
  assertEquals([a.dim, b.dim, c.dim], [1, 1, DIM_TO], 'the friend dims once yours has won');
  for (const f of [a, b, c]) assertEquals(f.ring, 0, 'the burst is motion only: a finished frame has no ring');
  assertEquals(restFrame(-4), a);
  assertEquals(restFrame(9), c);
});

Deno.test('Reduce Motion: every card is its finished frame, at once, forward or back, first show or not', () => {
  for (const from of [null, 0, 1, 2]) {
    for (const to of [0, 1, 2]) assertEquals(planTransition(from, to, true), { kind: 'rest', frame: restFrame(to) });
  }
});

Deno.test('going back, or opening on a later card, shows the finished frame with no replay', () => {
  assertEquals(planTransition(2, 1, false), { kind: 'rest', frame: restFrame(1) });
  assertEquals(planTransition(1, 0, false), { kind: 'rest', frame: restFrame(0) });
  assertEquals(planTransition(1, 1, false), { kind: 'rest', frame: restFrame(1) });
  assertEquals(planTransition(null, 2, false), { kind: 'rest', frame: restFrame(2) }, 'a capture opened on card 3');
});

Deno.test('card 1 opens empty and draws your line, then the stock chip pops in', () => {
  const t = planTransition(null, 0, false);
  assert(t.kind === 'play');
  assertEquals(t.start, EMPTY_FRAME);
  const you = t.cues.find((c) => c.prop === 'you')!;
  assertEquals([you.to, you.delay, you.duration], [0.3, DRAW_DELAY_MS, DRAW_MS]);
  assert(t.cues.some((c) => c.prop === 'chip' && c.to === 1));
  assertFalse(t.cues.some((c) => c.prop === 'friend' || c.prop === 'ring' || c.prop === 'w'), 'no friend, ring or W on card 1');
});

Deno.test('card 2: the stock becomes your initials, the friend joins and both lines run on from where they were', () => {
  const t = planTransition(0, 2 - 1, false);
  assert(t.kind === 'play');
  assertEquals(t.start, restFrame(0), 'it plays from card 1\'s finished frame');
  const by = (p: string) => t.cues.find((c) => c.prop === p)!;
  assertEquals(by('you').to, 0.64);
  assertEquals(by('friend').to, 0.4);
  assertEquals(by('chip').to, 0);
  assertEquals(by('disc').to, 1);
  assertEquals(by('friendHead').to, 1);
  assertFalse(t.cues.some((c) => c.prop === 'ring' || c.prop === 'w'));
});

Deno.test('card 3: both reach the line, then yours bursts, the W pops past 1 and settles, the friend dims', () => {
  const t = planTransition(1, 2, false);
  assert(t.kind === 'play');
  const by = (p: string) => t.cues.find((c) => c.prop === p)!;
  assertEquals([by('you').to, by('friend').to], [1, 1]);
  const landing = DRAW_DELAY_MS + DRAW_MS;
  for (const p of ['ring', 'w', 'dim']) assertEquals(by(p).delay, landing, `${p} starts as the heads land`);
  assertEquals(by('ring').to, 1);
  assert(by('w').overshoot! > 1 && by('w').to === 1, 'the pop overshoots then settles at 1');
  assertEquals(by('dim').to, DIM_TO);
  // A cue never moves a property that is already there.
  assertFalse(t.cues.some((c) => c.prop === 'disc' || c.prop === 'friendHead' || c.prop === 'chip'));
});

Deno.test('every cue lands inside the card\'s stay: nothing waits on the motion (it is all after the settle, none is a gate)', () => {
  for (const [from, to] of [[null, 0], [0, 1], [1, 2]] as const) {
    const t = planTransition(from, to, false);
    assert(t.kind === 'play');
    for (const c of t.cues) assert(c.delay + c.duration <= 4000, `${c.prop} ends by ${c.delay + c.duration} ms`);
  }
});

// ── Pan, title, ring, W ──────────────────────────────────────────────────────────────────────────────────

Deno.test('the pitch pans exactly one screen per page and never past the ends', () => {
  assertEquals([panOffset(0), panOffset(1), panOffset(2)], [0, SCENE_W, 2 * SCENE_W]);
  assertEquals(panOffset(0.5), SCENE_W / 2);
  assertEquals(panOffset(-1), 0);
  assertEquals(panOffset(5), 2 * SCENE_W);
  assertEquals(PITCH_W, 3 * SCENE_W);
});

Deno.test('the title is full at centre, gone by the fade point, and slides toward the side it came from', () => {
  assertEquals(titleLook(0), { opacity: 1, translateX: -0 });
  assertEquals(titleLook(TITLE_FADE_AT).opacity, 0);
  assertEquals(titleLook(-1).opacity, 0);
  assert(titleLook(0.25).opacity > 0 && titleLook(0.25).opacity < 1);
  assert(titleLook(-0.25).translateX > 0 && titleLook(0.25).translateX < 0);
});

Deno.test('the ring is hidden until the finish, grows to 2.6x and fades out; the W fades in with its pop', () => {
  assertEquals(ringLook(0), { scale: 1, opacity: 0 });
  assertEquals(ringLook(1), { scale: 2.6, opacity: 0 });
  const mid = ringLook(0.5);
  assertAlmostEquals(mid.scale, 1.8);
  assertAlmostEquals(mid.opacity, 0.275);
  assertEquals(wOpacity(W_FROM), 0);
  assertEquals(wOpacity(1), 1);
  assertEquals(wOpacity(1.15), 1);
});

// ── Fitting above the card line (AX5 holds) ────────────────────────────────────────────────────────────────

Deno.test('scene height: 470 when there is room, shrinking as the line grows, never under the floor; unmeasured = full', () => {
  assertEquals(fitSceneHeight(0, 0), SCENE_H);
  assertEquals(fitSceneHeight(700, 0), SCENE_H, 'the line is not measured yet');
  assertEquals(fitSceneHeight(900, 80), SCENE_H, 'a roomy body');
  assertEquals(fitSceneHeight(560, 110), 560 - 110 - SCENE_TITLE_GAP - SCENE_FOOTER_GAP);
  assertEquals(fitSceneHeight(659, 230), 659 - 230 - SCENE_TITLE_GAP - SCENE_FOOTER_GAP, 'AX5 on the 874pt phone: the 4-line title keeps a gap above the dots');
  assertEquals(fitSceneHeight(300, 250), SCENE_MIN_H, 'the line takes the room first, down to the floor');
  // AX5 on the 874pt phone: a ~330pt scene is what the board shows (title ~ 5 lines of 58pt)
  const ax5 = fitSceneHeight(874 - 59 - 44 - 120, 290);
  assert(ax5 >= SCENE_MIN_H && ax5 <= SCENE_H);
});

// ── The pitch's drawing ───────────────────────────────────────────────────────────────────────────────────

Deno.test('the pitch: 15 bands over 3 screens, every other one shaded; hash marks at both edges; a chequered line at Friday', () => {
  const bands = pitchBands();
  assertEquals(bands.length, PITCH_BANDS);
  assertEquals(bands.filter((b) => b.shaded).length, 7);
  assertAlmostEquals(bands.reduce((s, b) => s + b.w, 0), PITCH_W);
  assertEquals(hashMarks().length, PITCH_BANDS * 2);
  const squares = finishSquares();
  assert(squares.every((s) => s.x >= FINISH_X - 8 && s.x + s.w <= FINISH_X + 8), 'two columns of 8pt squares about x 1104');
  assert(squares.every((s) => s.y >= 28 && s.y + s.h <= SCENE_H - 28 + 0.001));
  assert(squares[0].x !== squares[1].x, 'the squares alternate');
});

// ── Wiring (source) ───────────────────────────────────────────────────────────────────────────────────────

Deno.test('the October scenes are gone, not kept beside the new one', () => {
  assertFalse('components/shell/onboarding/Vignettes.tsx' in SOURCES);
  const all = Object.keys(SOURCES).map((k) => src(k)).join('\n');
  assertFalse(/RosterVignette|VersusVignette|FinalVignette/.test(all));
});

Deno.test('the pager: scene behind the paging scroll, panned by the pager\'s own position, Next on the board\'s curve; titles, Skip, dots and Next unchanged', () => {
  const s = src('components/shell/onboarding/OnboardingPager.tsx');
  assert(s.includes('<IntroScene card={index} pan={pages} height={fit.height} />'), 'the scene follows the pager');
  assert(s.includes('const pages = useDerivedValue(() => (driven.value >= 0 ? driven.value : scrollX.value) / width'), 'a swipe drags it, Next drives it');
  assert(s.includes('driven.value = withTiming(target, { duration: PAN_MS, easing: PAN_EASING }'), 'Next is the board\'s 0.75 s');
  assert(s.includes('<Button label="Next" onPress={onNext} />') && s.includes('Skip'));
  assertFalse(/setTimeout|setInterval/.test(s), 'the pan is never a timer');
  assert(s.includes('<Text variant="display" numberOfLines={0} accessibilityRole="header">'), 'the title wraps at every size');
  assert(s.includes('<IntroScene card={index} height={fit.height} still />'), 'Reduce Motion: the finished frame');
  assert(s.includes('onFinish();'), 'the last Next still finishes');
});

Deno.test('the scene is decorative, takes no touches, and plays only from the plan', () => {
  const s = src('components/shell/onboarding/IntroScene.tsx');
  assert(s.includes('pointerEvents="none"') && s.includes('accessibilityElementsHidden') && s.includes('importantForAccessibility="no-hide-descendants"'));
  assert(s.includes('planTransition(previous.current, card, motionless)'), 'what plays is decided by the pure plan');
  assert(s.includes('const motionless = reduced || !!still;'));
  assertFalse(/setTimeout|setInterval/.test(s));
});

Deno.test('How it works draws the same scene at each card\'s finished frame, in a thumbnail no wider than before', () => {
  const sheet = src('components/shell/HowItWorksSheet.tsx');
  assert(sheet.includes('<IntroScene card={i} height={THUMB.height} still />'));
  const h = Number(/height: (\d+) \} as const/.exec(sheet)![1]);
  assert(h >= 96 && Math.round((SCENE_W * h) / SCENE_H) <= 120, 'one card\'s screen fits the thumbnail');
});
