// OK held down on an element: one press machine for the whole app. An element with an `onHold`
// (Focusable.tsx) registers here; the window's key listeners look up the focused one, so a render or
// a new handler during the press changes nothing about the press itself.
import { getCurrentFocusKey } from '@noriginmedia/norigin-spatial-navigation';
import { getPlatform } from '../../platform';

/**
 * OK held this long is a hold, not a tap. The test TV's remote counts a key as held, and sends its
 * first repeat, about 500 ms after the press; 600 lies past that, so a slow tap still is a tap.
 */
export const HOLD_OK_MS = 600;

interface HoldTarget {
  /** What a tap does: the same click OK causes on any other element. */
  click: () => void;
  hold: () => void;
}

const targets = new Map<string, HoldTarget>();

/** The press whose outcome (tap or hold) is still open. */
let waiting: {
  focusKey: string;
  target: HoldTarget;
  timer: ReturnType<typeof setTimeout>;
} | null = null;
/**
 * The latest press of OK began on a hold target. It outlives `waiting`: the repeats of a press that
 * was held or dropped must not act on whatever has the focus by then. Every press sets it anew and a
 * repeat always follows its press, so the release has nothing to reset.
 */
let ours = false;

function forget(): void {
  clearTimeout(waiting?.timer);
  waiting = null;
}

// Not stopImmediatePropagation: the other capture listeners of the window (the pointer's focus is
// forgotten, the viewer has acted) must still learn of the key press. The library listens in the
// bubble phase, and the element is not reached at all.
function swallow(e: KeyboardEvent): void {
  e.stopPropagation();
  e.preventDefault();
}

function onKeyDown(e: KeyboardEvent): void {
  const key = getPlatform().mapKey(e);
  if (key !== 'enter' && key !== 'yellow') return;
  const focusKey = getCurrentFocusKey();
  const target = targets.get(focusKey);
  if (e.repeat) {
    // A repeat never starts a press: OK pressed on another element that led here is still that one.
    if (key === 'enter' && (ours || target)) swallow(e);
    return;
  }
  if (key === 'yellow') {
    if (!target) return;
    e.preventDefault();
    forget();
    target.hold();
    return;
  }
  // A keydown that is not a repeat is a new press, whatever became of the last one: a TV that
  // sent no keyup must not leave OK dead.
  forget();
  ours = target !== undefined;
  if (!target) return;
  swallow(e);
  const timer = setTimeout(() => {
    waiting = null;
    target.hold();
  }, HOLD_OK_MS);
  waiting = { focusKey, target, timer };
}

function onKeyUp(e: KeyboardEvent): void {
  if (getPlatform().mapKey(e) !== 'enter') return;
  const tapped = waiting?.target;
  forget();
  tapped?.click();
}

/** Starts watching OK and the yellow key; `initNavigation` calls it and stops it with the service. */
export function startHoldTracking(): () => void {
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  return () => {
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('keyup', onKeyUp, true);
    forget();
  };
}

/** The element lost the focus or is gone: its press ends in nothing, neither a tap nor a hold. */
export function dropHold(focusKey: string): void {
  if (waiting?.focusKey === focusKey) forget();
}

/** Makes OK on the element act on release or as a hold; returns the function that undoes it. */
export function registerHold(focusKey: string, target: HoldTarget): () => void {
  targets.set(focusKey, target);
  return () => {
    targets.delete(focusKey);
    dropHold(focusKey);
  };
}
