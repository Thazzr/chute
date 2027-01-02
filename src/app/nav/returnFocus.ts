// Giving the focus back when an overlay (a dialog, a panel, a menu) closes, or when the element that
// has it leaves its list.
//
// Setting the focus on the opener is not enough. React runs the overlay's cleanup before that of
// the FocusGroup inside it, so the group leaves the navigation while the focus is still on its way
// to the opener. The library takes the group for the one that holds the focus and schedules a
// restore on the group above, which lands on that group's preferred child, or on the group itself,
// a moment later: the focus left the opener by itself.
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { enterNearest, groupsAround } from './groups';
import { cancelFocusRestore, doesFocusableExist, getCurrentFocusKey, setFocus } from './init';
import { lendFocus } from './lentFocus';
import { FrameContext } from './ScreenFrame';

/** Where the focus is: the element, and the groups around it for when it is gone. */
export interface FocusPlace {
  key: string;
  groups: readonly Element[];
}

export function focusPlace(): FocusPlace {
  const key = getCurrentFocusKey();
  return { key, groups: groupsAround(key) };
}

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

/** The elements that the open overlays give the focus back to, the outermost overlay's first. */
const openers = new Set<{ focusKey: string }>();

/**
 * The element that has the focus, or, while overlays are open, the one that has it once they are
 * all closed: where Back lands after an overlay's entry has opened a screen.
 */
export function focusUnderOverlays(): string {
  const [outermost] = openers;
  return outermost?.focusKey ?? getCurrentFocusKey();
}

function useOpener(focusKey: string): void {
  useEffect(() => {
    const opener = { focusKey };
    openers.add(opener);
    return () => void openers.delete(opener);
  }, [focusKey]);
}

/**
 * For the cleanup of an overlay: puts the focus on the first of the given elements that exists, and
 * keeps it there. When none exists the library's restore finds the focus a place.
 */
export function returnFocusTo(...focusKeys: string[]): void {
  giveBack(focusKeys, []);
}

/** For an overlay that takes the focus and gives it to the same element whenever it closes. */
export function useReturnFocusTo(focusKey: string): void {
  useOpener(focusKey);
  useEffect(() => () => returnFocusTo(focusKey), [focusKey]);
}

/**
 * For an overlay that takes the focus: the element that had it before the overlay opened gets it
 * back when the overlay closes. When that one is gone it is the first of `fallbackKeys` that exists,
 * and without one the place the element left: the card that moved up in its list, else the nearest
 * group around it that has something to land on.
 */
export function useReturnFocus(...fallbackKeys: string[]): void {
  // Read once, while the overlay is mounting: its own elements take the focus in effects.
  const [previous] = useState(focusPlace);
  // Not the same as `previous` for an overlay that opens over another one or in its place.
  const [opener] = useState(focusUnderOverlays);
  useOpener(opener);
  // A ref: a fallback that changes while the overlay is open must not end the effect below early.
  const fallbacks = useRef(fallbackKeys);
  useLayoutEffect(() => {
    fallbacks.current = fallbackKeys;
  });
  useEffect(
    () => () => giveBack([previous.key, ...fallbacks.current], previous.groups),
    [previous],
  );
}

/**
 * For an overlay whose element `focusKey` has the focus on loan (see lentFocus.ts) from a card that
 * leaves its list: when the overlay closes, the focus goes to the card if it is still or again
 * there, else to the place it left. A card that comes back only later gets it then, unless the
 * viewer has done something in the meantime. `place` is read by the caller before the card leaves.
 */
export function useFocusLoan(focusKey: string, place: FocusPlace): void {
  const frame = useContext(FrameContext);
  useEffect(() => {
    const endLoan = lendFocus(focusKey);
    void setFocus(focusKey);
    return () => {
      endLoan();
      // The pointer can have taken the focus elsewhere; it stays there.
      if (getCurrentFocusKey() !== focusKey) return;
      giveBack([place.key], place.groups);
      frame?.awaitReturn(place.key);
    };
  }, [focusKey, place, frame]);
}

/**
 * For a list the viewer comes back to: when the card they left it from is no longer in it, `standIn`
 * names the element that gets the focus in its place. It gets the key of the element the screen is
 * waiting for, and must be stable while the list is the same.
 */
export function useReturnStandIn(standIn: (focusKey: string) => string | undefined): void {
  const frame = useContext(FrameContext);
  useEffect(() => {
    frame?.replaceReturn(standIn);
  }, [frame, standIn]);
}

/**
 * For an element of a list that can leave it while it has the focus (a card whose title was marked
 * watched): the focus goes at once to the place it left. The library would do that too, but 300 ms
 * later, and until then no key works. A card that appears in the same step (a list that draws only a
 * part of itself fills up at its end) does not take it. Returns what the element calls when it gets
 * the focus.
 */
export function useFocusHeir(focusKey: string): () => void {
  const frame = useContext(FrameContext);
  const groups = useRef<readonly Element[]>([]);
  useEffect(
    () => () => {
      const left = groups.current;
      const settled = getCurrentFocusKey() === focusKey ? frame?.awaitHeir() : undefined;
      setTimeout(() => {
        // Not when something else has the focus (a menu that is open over the list).
        if (getCurrentFocusKey() === focusKey) enterNearest(left);
        settled?.();
      }, 0);
    },
    [focusKey, frame],
  );
  return useCallback(() => {
    groups.current = groupsAround(focusKey);
  }, [focusKey]);
}
