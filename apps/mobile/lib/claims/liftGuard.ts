/**
 * liftGuard: who lifted a claims row, and the one rule that keeps a lifted row from outliving the touch that lifted it.
 * Pure (no React Native): ClaimsList's two pans (the row's press-and-hold and the grip) run their callbacks through `liftHandlers`.
 *
 * WHY A SHARED OBJECT. gesture-handler's callbacks are worklet-compiled (Reanimated's plugin), which copies each closed-over PRIMITIVE
 * into the callback: a `let started` set true in `onStart` read false in `onUpdate` and `onFinalize` (checked in the simulator, build
 * 18). An object's properties are shared by reference, so the state lives in `LiftGuard.owner`, one object per list, never in a
 * reassigned local.
 *
 * WHY ONE OWNER. A touch that begins on the grip starts BOTH pans (the grip's, and the row's hold pan, whose native long-press
 * timer can report START for a touch UIKit gave to someone else and then never reports an end). Both used to write the one `drag`
 * state, and a pan whose end never came left nothing to clear it. Now the first pan to start owns the lift, only the owner may move
 * or end it, the grip (a real finger on a handle) may take a hold lift over, and any touch that begins afterwards puts down a lift
 * that never got its end (that touch cannot be the one that lifted it).
 */

export type LiftSource = 'hold' | 'grip';

export interface LiftOwner {
  symbol: string;
  source: LiftSource;
}

/** One per list. A plain object on purpose (see the top of this file). */
export interface LiftGuard {
  owner: LiftOwner | null;
}

export function newLiftGuard(): LiftGuard {
  return { owner: null };
}

/** What a lift does to the screen: the row's callbacks (ClaimsList's `DragCallbacks`). */
export interface LiftEffects {
  onLift: () => void;
  onMove: (dy: number) => void;
  onDrop: (dy: number) => void;
  onCancelDrag: () => void;
}

/** A pan reports START: true = this pan now owns the lift and the row must lift. */
function claim(guard: LiftGuard, symbol: string, source: LiftSource): boolean {
  const held = guard.owner;
  if (held === null) {
    guard.owner = { symbol, source };
    return true;
  }
  // The grip may take over this row's hold lift: its translation is the finger's.
  if (held.symbol === symbol && held.source === 'hold' && source === 'grip') {
    guard.owner = { symbol, source };
    return true;
  }
  // Already lifted (by this pan again, by the grip, or by another row): not a second lift.
  return false;
}

function owns(guard: LiftGuard, symbol: string, source: LiftSource): boolean {
  const held = guard.owner;
  return held !== null && held.symbol === symbol && held.source === source;
}

/** A touch landed on the list: a lift still held belongs to a touch that is over. True = put it back (the guard is clear after). */
export function listTouchBegan(guard: LiftGuard): boolean {
  const stale = guard.owner !== null;
  guard.owner = null;
  return stale;
}

/** The callbacks for one pan of one row. `fx` is read at call time (the row's latest callbacks). */
export function liftHandlers(guard: LiftGuard, symbol: string, source: LiftSource, fx: () => LiftEffects) {
  return {
    /** The pan saw a touch go down. */
    onBegin: () => {
      if (listTouchBegan(guard)) fx().onCancelDrag();
    },
    onStart: () => {
      if (claim(guard, symbol, source)) fx().onLift();
    },
    onUpdate: (dy: number) => {
      if (owns(guard, symbol, source)) fx().onMove(dy);
    },
    /** `success` false: the touch was taken from this pan (a scroll, the system). The row goes back; it is not a reorder. */
    onEnd: (dy: number, success: boolean) => {
      if (!owns(guard, symbol, source)) return;
      guard.owner = null;
      if (success) fx().onDrop(dy);
      else fx().onCancelDrag();
    },
    /** Always last, whatever ended the touch (an end already put the row down; a cancel that reported no end does it here). */
    onFinalize: () => {
      if (!owns(guard, symbol, source)) return;
      guard.owner = null;
      fx().onCancelDrag();
    },
  };
}
