// Giving the focus back when an overlay (a dialog, a panel, a menu) closes, or when the element that
// has it leaves its list.
//
// Setting the focus on the opener is not enough. React runs the overlay's cleanup before that of
// the FocusGroup inside it, so the group leaves the navigation while the focus is still on its way
// to the opener. The library takes the group for the one that holds the focus and schedules a
// restore on the group above, which lands on that group's preferred child, or on the group itself,
// a moment later: the focus left the opener by itself.
import { useCallback, useEffect, useRef, useState } from 'react';
import { enterNearest, groupsAround } from './groups';
import { cancelFocusRestore, doesFocusableExist, getCurrentFocusKey, setFocus } from './init';

function giveBack(focusKeys: readonly string[], groups: readonly Element[]): void {
  const target = focusKeys.find(doesFocusableExist);
  // At once, not after the overlay is gone: whatever claims the focus in the same commit (a dialog
  // that opens in place of this one) comes later and wins.
  if (target !== undefined) void setFocus(target);
  // One task later the commit's removals have reached the library, also when it queued them behind
  // the key press it is handling (a microtask would be too early then). The restore is dropped only
  // while the focus is on a live element: an opener removed in the same commit still needs it, or
  // the groups that were around the opener.
  setTimeout(() => {
    if (doesFocusableExist(getCurrentFocusKey())) cancelFocusRestore();
    else enterNearest(groups);
  }, 0);
}

/**
 * For the cleanup of an overlay: puts the focus on the first of the given elements that exists, and
 * keeps it there. When none exists the library's restore finds the focus a place.
 */
export function returnFocusTo(...focusKeys: string[]): void {
  giveBack(focusKeys, []);
}

/**
 * For an overlay that takes the focus: the element that had it before the overlay opened gets it
 * back when the overlay closes. When that one is gone it is the first of `fallbackKeys` that exists,
 * and without one the place the element left: the card that moved up in its list, else the nearest
 * group around it that has something to land on.
 */
export function useReturnFocus(...fallbackKeys: string[]): void {
  // Read once, while the overlay is mounting: its own elements take the focus in effects.
  const [previous] = useState(() => {
    const key = getCurrentFocusKey();
    return { key, groups: groupsAround(key) };
  });
  // A ref: a fallback that changes while the overlay is open must not end the effect below early.
  const fallbacks = useRef(fallbackKeys);
  useEffect(() => {
    fallbacks.current = fallbackKeys;
  });
  useEffect(
    () => () => giveBack([previous.key, ...fallbacks.current], previous.groups),
    [previous],
  );
}

/**
 * For an element of a list that can leave it while it has the focus (a card whose title was marked
 * watched): the focus goes at once to the place it left. The library would do that too, but 300 ms
 * later, and until then no key works. Returns what the element calls when it gets the focus.
 */
export function useFocusHeir(focusKey: string): () => void {
  const groups = useRef<readonly Element[]>([]);
  useEffect(
    () => () => {
      const left = groups.current;
      setTimeout(() => {
        // Not when something else has the focus (a menu that is open over the list).
        if (getCurrentFocusKey() === focusKey) enterNearest(left);
      }, 0);
    },
    [focusKey],
  );
  return useCallback(() => {
    groups.current = groupsAround(focusKey);
  }, [focusKey]);
}
