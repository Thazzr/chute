// The element under the pointer's cursor. The focus does not tell it: beside a card it stays on the
// card the pointer came from. It is read from movement only, not `mouseenter` or `mouseover`, which
// Chromium also fires under a resting cursor when the layout under it changes, and a key press
// forgets it (the TV reports the cursor's own show and hide as keys, too).
import { useSyncExternalStore } from 'react';

/** Null while the cursor is beside every element, undefined while the pointer is not in use. */
let pointedKey: string | null | undefined;
const listeners = new Set<() => void>();

function setPointed(focusKey: string | null | undefined): void {
  if (focusKey === pointedKey) return;
  pointedKey = focusKey;
  for (const listener of listeners) listener();
}

/** The focus key of the element a mouse event happened on, or inside of. */
export function focusKeyAt(e: MouseEvent): string | null {
  if (!(e.target instanceof Element)) return null;
  return e.target.closest('[data-focus-key]')?.getAttribute('data-focus-key') ?? null;
}

const onMouseMove = (e: MouseEvent) => setPointed(focusKeyAt(e));
const onKeyDown = () => setPointed(undefined);

/** Starts following the cursor; `initNavigation` calls it and stops it with the service. */
export function startPointedTracking(): () => void {
  window.addEventListener('mousemove', onMouseMove, true);
  window.addEventListener('keydown', onKeyDown, true);
  return () => {
    window.removeEventListener('mousemove', onMouseMove, true);
    window.removeEventListener('keydown', onKeyDown, true);
    setPointed(undefined);
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** True while the pointer is over the element with this focus key; one element at a time. */
export function usePointed(focusKey: string): boolean {
  return useSyncExternalStore(subscribe, () => pointedKey === focusKey);
}

/** True from the pointer's first movement to the next key press, wherever its cursor is. */
export function usePointerInUse(): boolean {
  return useSyncExternalStore(subscribe, () => pointedKey !== undefined);
}
