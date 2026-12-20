// How fast arrow keys may move the focus, and when they have been quiet. One shared clock for the
// whole app: a listener sees every arrow keydown before the library does, and the navigation layer
// asks it whether the press it was just handed may move the focus.
import { NAV_KEYS } from './keys';

/**
 * A held arrow key moves the focus at most once per this long. On a TV every move re-renders a row
 * and restarts its slide; moves that arrive faster than they are drawn queue up, and the focus
 * keeps running after the key is released.
 *
 * A webOS remote repeats a held key every 42 to 58 ms (measured on the test TV), so one repeat comes
 * at most 58 ms after a move and two come at least 93 ms after it. 75 lies between the two: every
 * second repeat is admitted and a held key steps steadily, about every 100 ms. A limit of 100 would
 * sit on the second repeat and let some steps take 150 ms.
 */
export const HELD_STEP_MS = 75;

const ARROW_CODES: readonly number[] = [NAV_KEYS.left, NAV_KEYS.up, NAV_KEYS.right, NAV_KEYS.down];

let lastStep = -Infinity;
// The repeat flag of the latest arrow keydown. The library's keydown listener hands a press to its
// scheduler, which runs it at once when idle, so `onArrowPress` is called inside that very event;
// a press that has to wait is replaced by the newer one. Either way this is the flag of the press
// that is decided, provided our listener runs before the library's (see startArrowPace).
let repeating = false;

interface IdleWaiter {
  timer: ReturnType<typeof setTimeout> | undefined;
  restart: () => void;
}
const waiters = new Set<IdleWaiter>();

function onKeyDown(e: KeyboardEvent): void {
  if (!ARROW_CODES.includes(e.keyCode)) return;
  repeating = e.repeat;
  for (const waiter of waiters) waiter.restart();
}

/**
 * Starts watching the arrow keys; `initNavigation` calls it and stops it with the service.
 *
 * It must be called before the library's `init`: both listen on `window` in the bubble phase, and
 * listeners of one target run in the order they were added. A text field's Left and Right never get
 * here: `guardTextField` stops them in the capture phase, and they move a caret, not the focus, so
 * they do not count for `whenNavIdle` either.
 */
export function startArrowPace(): () => void {
  window.addEventListener('keydown', onKeyDown);
  return () => window.removeEventListener('keydown', onKeyDown);
}

/**
 * True when the arrow press being decided may move the focus. A repeat (the key is held) that
 * comes less than HELD_STEP_MS after the last press that was let through is dropped; the first
 * press of a key always passes, so quick taps are never limited.
 */
export function admitArrowStep(): boolean {
  const now = Date.now();
  if (repeating && now - lastStep < HELD_STEP_MS) return false;
  lastStep = now;
  return true;
}

/**
 * Calls back once after the four arrow keys have been quiet for `ms` (repeats count as presses);
 * a press in between restarts the wait. Returns the function that cancels it.
 */
export function whenNavIdle(ms: number, callback: () => void): () => void {
  const waiter: IdleWaiter = {
    timer: undefined,
    restart: () => {
      clearTimeout(waiter.timer);
      waiter.timer = setTimeout(() => {
        waiters.delete(waiter);
        callback();
      }, ms);
    },
  };
  waiters.add(waiter);
  waiter.restart();
  return () => {
    clearTimeout(waiter.timer);
    waiters.delete(waiter);
  };
}
