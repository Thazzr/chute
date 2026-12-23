// Giving the focus back when an overlay (a dialog, a panel, a menu) closes.
//
// Setting the focus on the opener is not enough. React runs the overlay's cleanup before that of
// the FocusGroup inside it, so the group leaves the navigation while the focus is still on its way
// to the opener. The library takes the group for the one that holds the focus and schedules a
// restore on the group above, which lands on that group's preferred child, or on the group itself,
// a moment later: the focus left the opener by itself.
import { useEffect, useRef, useState } from 'react';
import { cancelFocusRestore, doesFocusableExist, getCurrentFocusKey, setFocus } from './init';

/**
 * For the cleanup of an overlay: puts the focus on the first of the given elements that exists, and
 * keeps it there. When none exists the library's restore finds the focus a place.
 */
export function returnFocusTo(...focusKeys: string[]): void {
  const target = focusKeys.find(doesFocusableExist);
  if (target === undefined) return;
  // At once, not after the overlay is gone: whatever claims the focus in the same commit (a dialog
  // that opens in place of this one) comes later and wins.
  void setFocus(target);
  // One task later the commit's removals have reached the library, also when it queued them behind
  // the key press it is handling (a microtask would be too early then). The restore is dropped only
  // while the focus is on a live element: an opener removed in the same commit still needs it.
  setTimeout(() => {
    if (doesFocusableExist(getCurrentFocusKey())) cancelFocusRestore();
  }, 0);
}

/**
 * For an overlay that takes the focus: the element that had it before the overlay opened gets it
 * back when the overlay closes, or, when that one is gone, the first of `fallbackKeys` that exists.
 */
export function useReturnFocus(...fallbackKeys: string[]): void {
  // Read once, while the overlay is mounting: its own elements take the focus in effects.
  const [previous] = useState(() => getCurrentFocusKey());
  // A ref: a fallback that changes while the overlay is open must not end the effect below early.
  const fallbacks = useRef(fallbackKeys);
  useEffect(() => {
    fallbacks.current = fallbackKeys;
  });
  useEffect(() => () => returnFocusTo(previous, ...fallbacks.current), [previous]);
}
