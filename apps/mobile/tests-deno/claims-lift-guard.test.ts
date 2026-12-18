/**
 * Claims › a lifted row can never outlive the touch that lifted it (build 18 phone pass, step 30, 2026-12-17: scrolling Stocks › Claims
 * left row 1 in its raised look until he left the tab).
 *
 * Cause, found in the simulator with the gesture events logged:
 *   1. `dragGesture` kept "did THIS pan lift the row?" in a `let started` closure flag. Gesture-handler's callbacks are worklet-compiled
 *      (Reanimated's plugin), and a closed-over PRIMITIVE is copied into each callback: `onStart` set it true, the very next callback
 *      (`onUpdate`, `onFinalize`) read false. So `onFinalize`'s `if (started && !success) onCancelDrag()` could never fire, and the ONLY
 *      thing that ever put a lifted row back was `onEnd` -> `onDrop`. (An object's properties ARE shared; a reassigned primitive is not.)
 *   2. The row's hold pan and the grip's pan both START on one touch that begins on the grip, and then the hold pan (a native
 *      activate-after-long-press timer) can report START for a touch UIKit has already given to someone else: it lifts and then NEVER
 *      ends: no onEnd, no onFinalize (seen in the log: `GH 250 START` with no `GH 250 end`, ever). Two writers lifted one `drag`
 *      state, and the one whose end never came left nothing to clear it.
 *
 * The rules, in lib/claims/liftGuard.ts: ONE shared guard object says who lifted; only that pan may move or end the lift; every way a
 * touch can finish (end, cancel, finalize) puts the row down; and the next touch on the list puts down a lift that never got an end.
 *
 *   cd apps/mobile/tests-deno && deno test --frozen --allow-read --allow-env --allow-sys --allow-run claims-lift-guard.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { liftHandlers, listTouchBegan, newLiftGuard, type LiftGuard, type LiftSource } from '../lib/claims/liftGuard.ts';
import { SOURCES } from './sourceManifest.generated.ts';

/** A row's effects, recorded: what the screen would have done. */
function rig(guard: LiftGuard = newLiftGuard(), symbol = 'AMGN') {
  const log: string[] = [];
  const fx = {
    onLift: () => log.push('lift'),
    onMove: (dy: number) => log.push(`move ${dy}`),
    onDrop: (dy: number) => log.push(`drop ${dy}`),
    onCancelDrag: () => log.push('putback'),
  };
  const pan = (source: LiftSource) => liftHandlers(guard, symbol, source, () => fx);
  return { guard, log, hold: pan('hold'), grip: pan('grip') };
}

Deno.test('one touch on the grip: both pans start, the grip finishes; the row lifts once, follows the grip, and is dropped once', () => {
  const { log, hold, grip, guard } = rig();
  hold.onBegin();
  grip.onBegin();
  grip.onStart();
  hold.onStart(); // the hold pan's timer reports START for a touch the grip already has
  grip.onUpdate(10);
  hold.onUpdate(11); // and would drag the row with its own (wrong) numbers
  grip.onUpdate(40);
  grip.onEnd(40, true);
  grip.onFinalize();
  hold.onFinalize(); // late, or never
  assertEquals(log, ['lift', 'move 10', 'move 40', 'drop 40']);
  assertEquals(guard.owner, null);
});

Deno.test('the hold pan lifts and its end NEVER arrives: the next touch puts the row back (the stuck row)', () => {
  const { log, hold, grip, guard } = rig();
  hold.onBegin();
  hold.onStart(); // a phantom or real hold lift; no onEnd, no onFinalize follows
  assertEquals(log, ['lift']);
  assert(guard.owner !== null);
  // The finger comes down again (this row's pans, or anywhere on the list): that touch cannot be the one that lifted it.
  grip.onBegin();
  assertEquals(log, ['lift', 'putback']);
  assertEquals(guard.owner, null);
  grip.onFinalize(); // the new touch's own finalize: nothing left to put back
  assertEquals(log, ['lift', 'putback']);
});

Deno.test('a touch landing anywhere on the list puts down a lift that never got its end, once, and only then', () => {
  const g = newLiftGuard();
  assertEquals(listTouchBegan(g), false, 'nothing lifted: nothing to do');
  const { log, hold } = rig(g);
  hold.onStart();
  assertEquals(listTouchBegan(g), true);
  assertEquals(listTouchBegan(g), false, 'put down already');
  assertEquals(log, ['lift']);
  assertEquals(g.owner, null);
});

Deno.test('every way the touch can finish puts the row down: finalize alone (a cancel that was not reported as an end) too', () => {
  const a = rig();
  a.hold.onStart();
  a.hold.onFinalize(); // oldState was not ACTIVE: gesture-handler calls onFinalize only
  assertEquals(a.log, ['lift', 'putback']);

  const b = rig();
  b.hold.onStart();
  b.hold.onEnd(30, false); // cancelled while active (a scroll took the touch): put back, never a reorder
  b.hold.onFinalize();
  assertEquals(b.log, ['lift', 'putback']);

  const c = rig();
  c.grip.onStart();
  c.grip.onEnd(-55, true);
  c.grip.onFinalize(); // finalize after a clean end must not put back a second time
  assertEquals(c.log, ['lift', 'drop -55']);
});

Deno.test('an update that arrives after the drop never lifts the row again', () => {
  const { log, hold, guard } = rig();
  hold.onStart();
  hold.onEnd(5, true);
  hold.onUpdate(6);
  hold.onUpdate(7);
  hold.onFinalize();
  assertEquals(log, ['lift', 'drop 5']);
  assertEquals(guard.owner, null);
});

Deno.test('the grip may take a hold lift over (its numbers are the finger\'s); the hold may never take the grip\'s', () => {
  const a = rig();
  a.hold.onStart();
  a.grip.onStart();
  a.hold.onUpdate(3); // the hold pan no longer owns it
  a.grip.onUpdate(20);
  a.hold.onEnd(3, true); // not the owner: must not drop what the grip is dragging
  a.grip.onEnd(20, true);
  assertEquals(a.log, ['lift', 'lift', 'move 20', 'drop 20']);

  const b = rig();
  b.grip.onStart();
  b.hold.onStart();
  assertEquals(b.log, ['lift'], 'a second START from the hold pan is not a second lift');
});

Deno.test('one row lifted at a time: a second row cannot lift while the first is held, and its stray events are ignored', () => {
  const g = newLiftGuard();
  const one = rig(g, 'AMGN');
  const two = rig(g, 'SHOP');
  one.hold.onStart();
  two.grip.onStart();
  two.grip.onUpdate(9);
  two.grip.onEnd(9, true);
  two.grip.onFinalize();
  assertEquals(two.log, []);
  assertEquals(one.log, ['lift']);
  assertEquals(g.owner?.symbol, 'AMGN');
});

Deno.test('a pan that starts twice (gesture-handler re-reports ACTIVE after a reset) lifts once', () => {
  const { log, hold } = rig();
  hold.onStart();
  hold.onStart();
  hold.onEnd(0, true);
  assertEquals(log, ['lift', 'drop 0']);
});

// ── The wiring, read from the source (ClaimsList is React Native and cannot run here) ──────────────────────────────

const code = SOURCES['components/stocks/ClaimsList.tsx'].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
const dragGestureBody = code.slice(code.indexOf('function dragGesture'), code.indexOf('// ── The row'));

Deno.test('dragGesture keeps NO reassigned primitive between callbacks (the `let started` that read false everywhere)', () => {
  assert(dragGestureBody.length > 100, 'found dragGesture');
  assert(!/\blet\s+started\b/.test(code), 'no `let started` closure flag anywhere in the file');
  // The only `let` left may be the Pan chain itself; any other reassigned variable is the same trap.
  const lets = [...dragGestureBody.matchAll(/\blet\s+(\w+)/g)].map((m) => m[1]);
  assertEquals(lets.filter((n) => n !== 'pan'), []);
});

Deno.test('dragGesture runs every callback through the shared guard, and the list puts down a lift whose end never came', () => {
  assert(dragGestureBody.includes('liftHandlers('), 'the pans read the shared guard');
  for (const cb of ['onBegin', 'onStart', 'onUpdate', 'onEnd', 'onFinalize']) assert(dragGestureBody.includes(`.${cb}(`), `${cb} is wired`);
  assert(/useRef\(newLiftGuard\(\)\)|useRef<LiftGuard>/.test(code), 'one guard per list, in a ref');
  assert(code.includes('onTouchStart') && code.includes('listTouchBegan('), 'a touch on the list heals a stuck lift');
  // Unchanged by this fix: the hold, the grip, the swipe's hand-over distance.
  assert(dragGestureBody.includes('.activateAfterLongPress(holdMs).minDistance(HOLD_ONLY_DISTANCE).failOffsetX('));
  assert(dragGestureBody.includes('pan.minDistance(0)'));
});
