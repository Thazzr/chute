// OK held down. A remote repeats a held key, and by the first repeat the focus may be on what the
// press opened, so a repeat of OK activates nothing, on any screen: it is swallowed here, before the
// library or a focused button sees it. Two let the repeats of their own presses through: a screen that
// reads them itself (`KeepOkRepeats`: the player), and an element that asks for them (`repeatOk`:
// the Delete of the search keyboard and of the PIN pad). A text field keeps Enter to itself
// (`guardTextField` in init.ts runs first). And where the keys pass from one part of a screen to
// another (`useKeyHandover`), the press that did it is over, OK or any other key.
//
// The rest is OK held on an element: one press machine for the whole app. An element with an `onHold`
// (Focusable.tsx) registers here; the window's listeners look up the focused one (a key) or the one
// under the cursor (the pointer), so a render or a new handler during the press changes nothing about
// the press itself.
//
// While the Magic Remote's cursor shows, OK is the primary mouse button and sends no key event. A
// hold recorded on the test TV: `pointerdown` and `mousedown` at 0 ms, `pointercancel` at 850 ms
// (1570 ms in another one) with the button still down, `pointerup` and `mouseup` at the release after
// 3000 ms, and no `click`. So the press is read from the mouse events: the pointer events report an
// end that is none. A short press ends in the usual `click`, which stays the browser's own.
import { useLayoutEffect } from 'react';
import { getCurrentFocusKey } from '@noriginmedia/norigin-spatial-navigation';
import { getPlatform } from '../../platform';
import { focusKeyAt } from './pointed';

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
  by: 'key' | 'pointer';
  timer: ReturnType<typeof setTimeout>;
} | null = null;
/** The elements on which a held OK repeats. */
const repeaters = new Set<string>();

/** The element that had the focus when the latest press began. */
let pressedOn: string | null = null;
/** A screen that reads OK's repeats itself is mounted ... */
let screenRepeats = false;
/** ... and was when the latest press began: a press from before must act on nothing in it. */
let pressRepeats = false;
/**
 * The pointer's latest press became a hold, so the `click` of its release must reach nothing, be it
 * the element or what `onHold` put under the cursor. A desktop browser sends that click, the TV does
 * not: the next press of the button or of a key, which every other click begins with, ends the wait.
 */
let clickSpent = false;
/**
 * The key press under way has handed the keys to something else (`useKeyHandover`): it has done what
 * it does, and its repeats reach nothing. The next press ends that, with or without a keyup before.
 */
let pressSpent = false;

function forget(): void {
  clearTimeout(waiting?.timer);
  waiting = null;
}

function wait(focusKey: string, target: HoldTarget, by: 'key' | 'pointer'): void {
  const timer = setTimeout(() => {
    waiting = null;
    clickSpent = by === 'pointer';
    target.hold();
  }, HOLD_OK_MS);
  waiting = { focusKey, target, by, timer };
}

// Not stopImmediatePropagation: the other capture listeners of the window (the pointer's focus is
// forgotten, the viewer has acted) must still learn of the press. The library listens in the
// bubble phase, and the element is not reached at all.
function swallow(e: Event): void {
  e.stopPropagation();
  e.preventDefault();
}

function onKeyDown(e: KeyboardEvent): void {
  clickSpent = false;
  if (!e.repeat) pressSpent = false;
  else if (pressSpent) {
    swallow(e);
    return;
  }
  const key = getPlatform().mapKey(e);
  if (key !== 'enter' && key !== 'yellow') return;
  const focusKey = getCurrentFocusKey();
  if (e.repeat) {
    const onElement = pressedOn === focusKey && repeaters.has(focusKey);
    if (!pressRepeats && !onElement) swallow(e);
    return;
  }
  pressedOn = focusKey;
  pressRepeats = screenRepeats;
  const target = targets.get(focusKey);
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
  if (!target) return;
  swallow(e);
  wait(focusKey, target, 'key');
}

function onKeyUp(e: KeyboardEvent): void {
  if (getPlatform().mapKey(e) !== 'enter' || waiting?.by !== 'key') return;
  const { target } = waiting;
  forget();
  target.click();
}

function onMouseDown(e: MouseEvent): void {
  if (e.button !== 0) return;
  clickSpent = false;
  // The latest press counts, as with the keys: one hold at most when the two overlap.
  forget();
  const focusKey = focusKeyAt(e);
  if (focusKey === null) return;
  const target = targets.get(focusKey);
  if (target) wait(focusKey, target, 'pointer');
}

function onMouseUp(e: MouseEvent): void {
  if (e.button === 0 && waiting?.by === 'pointer') forget();
}

// The focus alone does not tell that the cursor left: in the gap between two cards it stays where it
// was. Read from movement, not `mouseleave`, which also fires when only the layout changes.
function onMouseMove(e: MouseEvent): void {
  if (waiting?.by === 'pointer' && focusKeyAt(e) !== waiting.focusKey) forget();
}

function onClick(e: MouseEvent): void {
  if (!clickSpent) return;
  clickSpent = false;
  swallow(e);
}

/** Starts watching OK, the yellow key and the pointer; `initNavigation` calls it and stops it with the service. */
export function startHoldTracking(): () => void {
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('mousedown', onMouseDown, true);
  window.addEventListener('mouseup', onMouseUp, true);
  window.addEventListener('mousemove', onMouseMove, true);
  window.addEventListener('click', onClick, true);
  return () => {
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('keyup', onKeyUp, true);
    window.removeEventListener('mousedown', onMouseDown, true);
    window.removeEventListener('mouseup', onMouseUp, true);
    window.removeEventListener('mousemove', onMouseMove, true);
    window.removeEventListener('click', onClick, true);
    forget();
  };
}

/**
 * A screen that reads OK's repeats itself: the player, which steps its subtitle delay with them, and
 * the probe, which lists them. It gets those of the presses that begin while this is mounted; the OK
 * that opened the screen stays one press until it is released.
 */
export function KeepOkRepeats() {
  // A layout effect: the repeats end with the screen, before the next key can reach what follows it.
  useLayoutEffect(() => {
    screenRepeats = true;
    return () => {
      screenRepeats = false;
      pressRepeats = false;
    };
  }, []);
  return null;
}

/**
 * For a screen whose parts take the keys from each other (the player: its controls, the menus, the
 * dialogs, the end screen). `holder` names the part that has them. When it changes, and when the
 * screen comes or goes, the press under way is over, whichever key it is: held on, it would act on
 * the part that has the keys now, and a held OK would open and close a menu in turn.
 */
export function useKeyHandover(holder: string | null): void {
  // A layout effect: it counts for the rest of the very press that caused the change.
  useLayoutEffect(() => {
    pressSpent = true;
    return () => {
      pressSpent = true;
    };
  }, [holder]);
}

/** The press being delivered has handed the keys over: who has them now must not act on it too. */
export const isPressSpent = (): boolean => pressSpent;

/** The element lost the focus or is gone: its press ends in nothing, neither a tap nor a hold. */
export function dropHold(focusKey: string): void {
  if (waiting?.focusKey === focusKey) forget();
}

/** Lets a held OK repeat on the element; returns the function that undoes it. */
export function registerRepeat(focusKey: string): () => void {
  repeaters.add(focusKey);
  return () => void repeaters.delete(focusKey);
}

/** Makes OK on the element act on release or as a hold; returns the function that undoes it. */
export function registerHold(focusKey: string, target: HoldTarget): () => void {
  targets.set(focusKey, target);
  return () => {
    targets.delete(focusKey);
    dropHold(focusKey);
  };
}
