// The groups (FocusGroup) an element stands in. When the element is gone the focus needs the nearest
// of them that is still there; by then the element can no longer say which ones they were, so they
// are read while it has the focus.
import { setFocus } from './init';

const groupKeys = new WeakMap<Element, string>();

/** A FocusGroup says under which focus key its element is known. */
export function markGroup(node: Element, focusKey: string): void {
  groupKeys.set(node, focusKey);
}

/** The elements of the groups around an element, the nearest first, the screen's own last. */
export function groupsAround(focusKey: string): readonly Element[] {
  const groups: Element[] = [];
  let node = document.querySelector(`[data-focus-key=${JSON.stringify(focusKey)}]`);
  while (node) {
    if (groupKeys.has(node)) groups.push(node);
    node = node.parentElement;
  }
  return groups;
}

/**
 * Enters the nearest of the groups that still has something to land on. A list hands the focus to
 * the card in the place of the one that left. Does nothing once the screen itself is gone, and
 * all of them with it: the next screen's frame drops the library's restore and places the focus.
 */
export function enterNearest(groups: readonly Element[]): void {
  const group = groups.find(
    (node) => node.isConnected && node.querySelector('[data-focus-key]:not([disabled])'),
  );
  if (group) void setFocus(groupKeys.get(group)!);
}
