// The focus on loan. The menu of a title card takes the focus from the card and gives it back; the
// notice with an Undo button takes it from a card that is leaving its list and gives it to the place
// the card left. The page stays on screen meanwhile, so for its layout, and for what may claim the
// focus, the focus has not moved away.
import { getCurrentFocusKey, isInside } from './init';

const borrowers = new Set<string>();

/** Lends the focus to an element, or to all of a group; the returned function ends the loan. */
export function lendFocus(focusKey: string): () => void {
  borrowers.add(focusKey);
  return () => void borrowers.delete(focusKey);
}

/** True while a borrower has the focus. The pointer can take it elsewhere before the loan ends. */
export function focusIsLent(): boolean {
  const current = getCurrentFocusKey();
  return [...borrowers].some((key) => key === current || isInside(current, key));
}
