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
  CHIP_SIZE,
  CHIP_SWAP_S,
  DISC_SIZE,
  SWAP_LABEL_GONE,
  SWAP_SHAPE_DONE,
  DRAW_DELAY_MS,
  DRAW_MS,
  DIM_TO,
  FINISH_AT_S,
  FINISH_DELAY_MS,
  FRIEND_APPEAR_S,
  HOME_X,
  SPLIT_S,
  SPLIT_SHARE,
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
  cameraX,
  finishShown,
  finishSquares,
  friendLook,
  allLinesMeasured,
  fitSceneHeight,
  hashMarks,
  initials,
  parsePath,
  pitchBands,
  planTransition,
  pointAt,
  restFrame,
  ringLook,
  chipLook,
  titleLook,
  wOpacity,
  youDrawn,
  youShare,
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

// ── The scene is a function of ONE number: the pager position s ──────────────────────────────────────────────

Deno.test('your line\'s share is 30 / 64 / 100 % at s = 0 / 1 / 2, straight between, and never outside the pager\'s range', () => {
  assertEquals([...YOU_SHARE], [0.3, 0.64, 1]);
  assertEquals([...FRIEND_SHARE], [0, 0.4, 1]);
  assertEquals([youShare(0), youShare(1), youShare(2)], [0.3, 0.64, 1]);
  assertAlmostEquals(youShare(0.5), 0.47);
  assertAlmostEquals(youShare(1.5), 0.82);
  assertEquals([youShare(-1), youShare(3)], [0.3, 1], 'an overscroll bounce changes nothing');
  let last = -1;
  for (let s = 0; s <= 2.0001; s += 0.05) {
    assert(youShare(s) >= last, 'your line only ever grows with s');
    last = youShare(s);
  }
});

Deno.test('camera(s) keeps YOUR head at its end-of-card-1 screen x: 0 at s = 0, about 1 screen at s = 1, about 2 at s = 2', () => {
  assertEquals(cameraX(0), 0);
  assertAlmostEquals(cameraX(1), pointAt(YOU_TABLE, 0.64)[0] - HOME_X, 0.001);
  assertAlmostEquals(cameraX(2), FINISH_X - HOME_X, 0.001);
  assert(Math.abs(cameraX(1) - SCENE_W) < 20, `card 2 sits about one screen along (${cameraX(1)})`);
  assert(Math.abs(cameraX(2) - 2 * SCENE_W) < 10, `card 3 sits about two screens along (${cameraX(2)})`);
  // The point of the rule: at every s, your head's screen x is the same, so the line is never left behind.
  for (let s = 0; s <= 2.0001; s += 0.05) {
    const [hx] = pointAt(YOU_TABLE, youShare(s));
    assertAlmostEquals(hx - cameraX(s), HOME_X, 0.001, `your head at s = ${s.toFixed(2)}`);
  }
  assertEquals([cameraX(-1), cameraX(5)], [cameraX(0), cameraX(2)]);
  assertEquals(HOME_X, pointAt(YOU_TABLE, 0.3)[0]);
});

Deno.test('the camera never runs past the pitch (by a few blank points at most: the last band is unshaded): the finish line is on screen at card 3', () => {
  for (let s = 0; s <= 2.0001; s += 0.05) {
    assert(cameraX(s) >= 0 && cameraX(s) + SCENE_W <= PITCH_W + 8, `view at s = ${s.toFixed(2)}`);
  }
  assert(FINISH_X - cameraX(2) > 0 && FINISH_X - cameraX(2) < SCENE_W);
});

Deno.test('the friend is hidden until YOUR head passes the split (x 460), scales in AT the split and its line peels away: 40 % at s = 1, 100 % at s = 2', () => {
  assertAlmostEquals(pointAt(YOU_TABLE, SPLIT_SHARE)[0], 460, 0.5, 'the split share is where your line stands at x 460');
  assert(SPLIT_S > 0 && SPLIT_S < 1, `reached during card 2's turn (s = ${SPLIT_S})`);
  assertAlmostEquals(youShare(SPLIT_S), SPLIT_SHARE, 1e-9);
  // Hidden, with nothing drawn, before the split.
  for (const s of [0, 0.1, SPLIT_S - 0.01, SPLIT_S]) assertEquals(friendLook(s), { share: 0, appear: 0 }, `s = ${s}`);
  // Scales in over FRIEND_APPEAR_S, at the split.
  assertAlmostEquals(friendLook(SPLIT_S + FRIEND_APPEAR_S / 2).appear, 0.5);
  assertEquals(friendLook(SPLIT_S + FRIEND_APPEAR_S).appear, 1);
  assertEquals(friendLook(SPLIT_S + FRIEND_APPEAR_S / 2).share > 0, true, 'its line peels away as it appears');
  // Its tip starts exactly where your head is at the split.
  const [fx, fy] = pointAt(FRIEND_TABLE, friendLook(SPLIT_S + 1e-6).share);
  assertAlmostEquals(fx, 460, 1);
  assertAlmostEquals(fy, 204, 1);
  // The board's shares at the cards.
  assertEquals(friendLook(1), { share: FRIEND_SHARE[1], appear: 1 });
  assertEquals(friendLook(2), { share: FRIEND_SHARE[2], appear: 1 });
  let last = -1;
  for (let s = 0; s <= 2.0001; s += 0.05) {
    assert(friendLook(s).share >= last, 'the friend\'s line only grows with s');
    last = friendLook(s).share;
  }
  assertEquals([friendLook(-1).share, friendLook(9).share], [0, 1]);
});

Deno.test('the stock chip becomes your initials without a blur: the chip shrinks to the disc while "NVDA" fades out, THEN the initials fade in', () => {
  assertEquals(chipLook(0), { w: CHIP_SIZE.w, h: CHIP_SIZE.h, label: 1, initials: 0 }, 'card 1: the whole chip, no initials');
  assertEquals(chipLook(-1), chipLook(0));
  for (const s of [CHIP_SWAP_S, 1, 2, 9]) assertEquals(chipLook(s), { w: DISC_SIZE.w, h: DISC_SIZE.h, label: 0, initials: 1 }, `s = ${s}: the finished disc`);
  // The two labels are never on screen together, anywhere in the span (and past it).
  for (let s = -0.1; s <= 2.0001; s += 0.01) {
    const l = chipLook(s);
    assert(l.label === 0 || l.initials === 0, `at s = ${s.toFixed(2)} NVDA ${l.label} and the initials ${l.initials} overlap`);
  }
  // The label is gone strictly before the initials start, with a beat between.
  assert(SWAP_LABEL_GONE < SWAP_SHAPE_DONE);
  const goneAt = SWAP_LABEL_GONE * CHIP_SWAP_S;
  const startAt = SWAP_SHAPE_DONE * CHIP_SWAP_S;
  assertEquals(chipLook(goneAt).label, 0);
  assertEquals(chipLook(goneAt).initials, 0, 'the label is at 0 before the initials rise above 0');
  assertEquals(chipLook(startAt).initials, 0);
  assert(chipLook(startAt + 0.02).initials > 0);
  assert(chipLook(goneAt - 0.01).label > 0);
  // The chip reaches the disc's size by the end of the span (here: at SWAP_SHAPE_DONE, before the initials appear).
  assertEquals([chipLook(startAt).w, chipLook(startAt).h], [DISC_SIZE.w, DISC_SIZE.h]);
  assert(chipLook(startAt / 2).w < CHIP_SIZE.w && chipLook(startAt / 2).w > DISC_SIZE.w, 'mid-way it is between the two shapes');
  // It is a function of s: running s back runs the change back, to the same frames.
  assertEquals(chipLook(0.17), chipLook(0.17));
  let lastW = Infinity;
  for (let s = 0; s <= CHIP_SWAP_S + 0.0001; s += 0.01) {
    assert(chipLook(s).w <= lastW + 1e-9, 'the chip only shrinks as s grows');
    lastW = chipLook(s).w;
  }
});

Deno.test('what is drawn is the pager\'s share less whatever of card 1\'s arrival is still to draw', () => {
  assertEquals(youDrawn(0, 0), 0, 'before the arrival: nothing');
  assertAlmostEquals(youDrawn(0, 0.15), 0.15, 1e-9);
  for (const [s, share] of [[0, 0.3], [1, 0.64], [2, 1]]) assertAlmostEquals(youDrawn(s, 0.3), share, 1e-9, 'once arrived it is the pager\'s share');
  assertAlmostEquals(youDrawn(0.5, 0.2), 0.37, 1e-9, 'a swipe before the arrival ends stays continuous');
  assertEquals(youDrawn(2, 5), 1, 'never past the whole line');
});

Deno.test('the finish (ring, W, the friend\'s dim) shows only when the pager is at card 3, so a swipe back clears it', () => {
  assert(finishShown(2) && finishShown(FINISH_AT_S));
  assertFalse(finishShown(1.9) || finishShown(1) || finishShown(0));
});

// ── What each card shows once settled (also the Reduce Motion frames) ────────────────────────────────────────

Deno.test('the finished frames: nothing timed is left pending; the W and the dim are card 3 only; the ring is motion only', () => {
  const [a, b, c] = [0, 1, 2].map(restFrame);
  for (const f of [a, b, c]) assertEquals([f.arrive, f.chip, f.ring], [YOU_SHARE[0], 1, 0], 'arrival done, chip in, no ring');
  assertEquals([a.w, b.w, c.w], [W_FROM, W_FROM, 1], 'the W is card 3 only');
  assertEquals([a.dim, b.dim, c.dim], [1, 1, DIM_TO], 'the friend dims once yours has won');
  assertEquals(restFrame(-4), a);
  assertEquals(restFrame(9), c);
  // With the pager at s = card, the finished frame IS the pager's: shares, camera and friend as in the table above.
  [0, 1, 2].forEach((s, i) => assertAlmostEquals(youDrawn(s, a.arrive), [0.3, 0.64, 1][i], 1e-9));
});

Deno.test('Reduce Motion: every card is its finished frame, at once, forward or back, first show or not', () => {
  for (const from of [null, 0, 1, 2]) {
    for (const to of [0, 1, 2]) assertEquals(planTransition(from, to, true), { kind: 'rest', frame: restFrame(to) });
  }
});

Deno.test('going back, turning to card 2, or opening on a later card shows the finished frame with no replay', () => {
  assertEquals(planTransition(2, 1, false), { kind: 'rest', frame: restFrame(1) });
  assertEquals(planTransition(1, 0, false), { kind: 'rest', frame: restFrame(0) });
  assertEquals(planTransition(1, 1, false), { kind: 'rest', frame: restFrame(1) });
  assertEquals(planTransition(0, 1, false), { kind: 'rest', frame: restFrame(1) }, 'card 2 is the pager\'s, not a timer');
  assertEquals(planTransition(null, 1, false), { kind: 'rest', frame: restFrame(1) });
  assertEquals(planTransition(null, 2, false), { kind: 'rest', frame: restFrame(2) }, 'a capture opened on card 3');
  assertEquals(planTransition(2, 2, false), { kind: 'rest', frame: restFrame(2) });
});

Deno.test('card 1\'s first arrival is the only thing on a timer: your line draws 0 -> 30 %, then the stock chip pops in', () => {
  const t = planTransition(null, 0, false);
  assert(t.kind === 'play');
  assertEquals(t.start, EMPTY_FRAME);
  const arrive = t.cues.find((c) => c.prop === 'arrive')!;
  assertEquals([arrive.to, arrive.delay, arrive.duration], [0.3, DRAW_DELAY_MS, DRAW_MS]);
  assert(t.cues.some((c) => c.prop === 'chip' && c.to === 1));
  assertEquals(t.cues.length, 2, 'nothing else: no friend, ring or W on card 1');
});

Deno.test('landing on card 3 plays the finish: the ring bursts, the W pops past 1 and settles, the friend dims; the lines are already there', () => {
  for (const from of [0, 1]) {
    const t = planTransition(from, 2, false);
    assert(t.kind === 'play');
    assertEquals(t.start, restFrame(from));
    assertEquals(t.cues.map((c) => c.prop).sort(), ['dim', 'ring', 'w']);
    const by = (p: string) => t.cues.find((c) => c.prop === p)!;
    for (const p of ['ring', 'w', 'dim']) assertEquals(by(p).delay, FINISH_DELAY_MS, `${p} starts as the pager lands`);
    assertEquals(by('ring').to, 1);
    assert(by('w').overshoot! > 1 && by('w').to === 1, 'the pop overshoots then settles at 1');
    assertEquals(by('dim').to, DIM_TO);
  }
});

Deno.test('every cue lands inside the card\'s stay: nothing waits on the motion (it is all after the settle, none is a gate)', () => {
  for (const [from, to] of [[null, 0], [0, 2], [1, 2]] as const) {
    const t = planTransition(from, to, false);
    assert(t.kind === 'play');
    for (const c of t.cues) assert(c.delay + c.duration <= 4000, `${c.prop} ends by ${c.delay + c.duration} ms`);
  }
  assert(FINISH_DELAY_MS < 500, 'the finish follows the landing closely');
});

// ── Pan, title, ring, W ──────────────────────────────────────────────────────────────────────────────────

Deno.test('the pitch is three screens wide', () => {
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
  assertEquals(SCENE_FOOTER_GAP, 16, 'the DL\'s gap above the dots (a four-line title touched them at AX5)');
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
  assert(s.includes('translateX: -cameraX(pages.value)'), 'the camera is a function of the pager position');
  assert(s.includes('youDrawn(pages.value, arrive.value)') && s.includes('friendLook(pages.value)'), 'your line and the friend follow the pager');
  assert(s.includes('chipLook(pages.value)'), 'the chip becomes the disc from the pager position');
  assertFalse(/panOffset/.test(s), 'the one-screen-per-card pan is gone');
  assert(s.includes('const motionless = reduced || !!still;'));
  assertFalse(/setTimeout|setInterval/.test(s));
});

Deno.test('How it works draws the same scene at each card\'s finished frame, in a thumbnail no wider than before', () => {
  const sheet = src('components/shell/HowItWorksSheet.tsx');
  assert(sheet.includes('<IntroScene card={i} height={THUMB.height} still />'));
  const h = Number(/height: (\d+) \} as const/.exec(sheet)![1]);
  assert(h >= 96 && Math.round((SCENE_W * h) / SCENE_H) <= 120, 'one card\'s screen fits the thumbnail');
});

Deno.test('Reduce Motion pager: every line is measured, the card on screen too (Copilot on #711)', () => {
  const s = src('components/shell/onboarding/OnboardingPager.tsx');
  assert(s.includes('{hidden.map(({ line, i }) => ('), 'all three lines are laid out hidden to report their height');
  assertFalse(s.includes('i !== index'), 'the shown card is not left out, or a tall shown line would get too little room');
});

Deno.test('the pager shows once EVERY line is measured, not after the first (Copilot on #711)', () => {
  assertFalse(allLinesMeasured([], 3), 'nothing measured');
  assertFalse(allLinesMeasured([92, 0, 0], 3), 'one line reported; the others are placeholders');
  assertFalse(allLinesMeasured([92, 138], 3), 'two of three');
  assertFalse(allLinesMeasured([92, Number.NaN, 138], 3));
  assert(allLinesMeasured([92, 138, 46], 3), 'all three');
  const s = src('components/shell/onboarding/OnboardingPager.tsx');
  assert(s.includes('ready: bodyHeight > 0 && allLinesMeasured(titleHeights, ONBOARDING_CARDS.length)'), 'the pager waits on it');
});
