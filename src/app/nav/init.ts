// The only place that talks to the spatial navigation library's service. Screens use the
// components and hooks exported from ./index.ts (an ESLint rule keeps the package out of every
// other file).
import {
  ROOT_FOCUS_KEY,
  SpatialNavigation,
  destroy,
  doesFocusableExist,
  getCurrentFocusKey,
  init,
  setKeyMap,
  setFocus as libSetFocus,
  type SpatialNavigationServiceOptions,
} from '@noriginmedia/norigin-spatial-navigation';
import { NavAdapter } from './adapter';
import { startArrowPace } from './arrowPace';
import { startHoldTracking } from './hold';
import { NAV_KEYS } from './keys';
import { clearPointerFocus, markPointerFocus, startOriginTracking } from './origin';
import { startPointedTracking } from './pointed';
import { startWheelNavigation } from './wheel';

/** Options of the service (key handling, layout measuring); tests pass a fake layout. */
export type NavigationOptions = Partial<SpatialNavigationServiceOptions>;

export { NAV_KEYS };

const TEXT_FIELD_KEYS: readonly number[] = [NAV_KEYS.left, NAV_KEYS.right, NAV_KEYS.enter];

export function isTextField(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
}

// A text field keeps Left and Right (the caret) and Enter (submits the form; opens the virtual
// keyboard on webOS). The library would swallow them, so this capture-phase listener stops the
// event before the library's own listener sees it; the browser's default action still runs.
function guardTextField(e: KeyboardEvent): void {
  if (isTextField(e.target) && TEXT_FIELD_KEYS.includes(e.keyCode)) e.stopImmediatePropagation();
}

let teardown: (() => void) | null = null;

/** Starts the spatial navigation service; call once at startup (tests call it per test). */
export function initNavigation(options: NavigationOptions = {}): void {
  destroyNavigation();
  // shouldFocusDOMNode: the focused element also gets DOM focus, which text fields need for typing.
  // preventScroll: DOM focus must not scroll anything; the boxes that scroll by transform would
  // fight it, and the adapter brings the focused element into view where a box really scrolls.
  // The adapter is ours; a test's fake layout (an object) is laid over it, so only the measuring
  // is faked.
  const given = options.layoutAdapter;
  const layoutAdapter =
    typeof given === 'function'
      ? given
      : class extends NavAdapter {
          constructor(...args: ConstructorParameters<typeof NavAdapter>) {
            super(...args);
            if (given) Object.assign(this, given);
          }
        };
  // Before the library: it decides a press inside its own keydown listener, which must find the
  // repeat flag of that press already set (listeners of one target run in the order added).
  const stopPace = startArrowPace();
  init({
    shouldFocusDOMNode: true,
    domNodeFocusOptions: { preventScroll: true },
    ...options,
    layoutAdapter,
  });
  setKeyMap(NAV_KEYS);
  // Before the guard and the library: the listeners run in the order they were added.
  const stopOrigin = startOriginTracking();
  const stopPointed = startPointedTracking();
  window.addEventListener('keydown', guardTextField, true);
  const stopHold = startHoldTracking();
  const stopWheel = startWheelNavigation();
  teardown = () => {
    stopWheel();
    stopHold();
    stopPace();
    stopPointed();
    stopOrigin();
    window.removeEventListener('keydown', guardTextField, true);
    destroy();
  };
}

export function destroyNavigation(): void {
  teardown?.();
  teardown = null;
}

export { getCurrentFocusKey, doesFocusableExist };

/** Moves the focus from code (a screen opening, focus memory, the arrow handlers): it scrolls. */
export function setFocus(focusKey: string): Promise<void> {
  clearPointerFocus();
  return libSetFocus(focusKey);
}

/**
 * Drops the focus restore the library schedules when a focused element or its group is removed; the
 * focus stays where it is. Every setFocus cancels that restore, and one for the root does nothing
 * else: it looks for an element with the library's `forceFocus`, which the app never sets.
 */
export function cancelFocusRestore(): void {
  void libSetFocus(ROOT_FOCUS_KEY);
}

/** A key no element has. */
const NO_FOCUS_KEY = 'nothing';

/**
 * For the cleanup of a group that closes and has no element to give the focus to: the navigation
 * holds none of the group's elements any more. The library keeps the key of the one that had the
 * focus, and gives it the focus as soon as it mounts again, before the group has chosen its own.
 * A focus that has gone elsewhere stays there.
 */
export function releaseFocus(groupKey: string): void {
  const held = getCurrentFocusKey();
  if (doesFocusableExist(held) && !isInside(held, groupKey)) return;
  // Not through setFocus, which acts later: the group can mount again in this same commit.
  SpatialNavigation.setCurrentFocusedKey(NO_FOCUS_KEY, {});
}

/** Moves the focus because the pointer hovers the element: the focus moves, nothing scrolls. */
export function setFocusFromPointer(focusKey: string): Promise<void> {
  markPointerFocus(focusKey);
  return libSetFocus(focusKey);
}

/** True when `focusKey` is focusable and sits somewhere below `ancestorKey`. */
export function isInside(focusKey: string | null, ancestorKey: string): boolean {
  if (!focusKey || focusKey === ancestorKey) return false;
  return (
    SpatialNavigation.doesFocusableExist(focusKey) &&
    SpatialNavigation.isDescendantOf(focusKey, ancestorKey)
  );
}
