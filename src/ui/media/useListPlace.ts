import { useCallback, useState } from 'react';

/** Where a row or a grid stands. A line is what it scrolls by: a card of a row, a row of a grid. */
export interface ListPlace {
  /** The index of the focused card. */
  focused: number;
  /**
   * The line the list last scrolled to. It follows the focus, except while the pointer moves the focus:
   * a hovered card is focused where it sits, and the list stays put (see nav/origin.ts).
   */
  scrolledTo: number;
  /** The first line on screen. */
  scroll: number;
}

/**
 * The place of a list. Where cards come, go and merge while it is shown, `follow` finds a card of the last
 * list in `items`, and the place goes with the focused card, which stays in view and keeps the focus. -1 is
 * a card that is gone: the one in its place stands in for it.
 *
 * One state, set while rendering: a card that moves far is not taken down in between, and when React
 * drops the update because a focus move is still waiting, `items` tells the next render to do it again.
 */
export function useListPlace<T>(
  items: readonly (T | undefined)[],
  columns: number,
  follow: ((card: T) => number) | undefined,
  initial: () => ListPlace,
) {
  const [kept, keep] = useState(() => ({ items, place: initial() }));
  let { place } = kept;
  if (follow && kept.items !== items) {
    const card = kept.items[place.focused];
    const to = card === undefined ? -1 : follow(card);
    if (to >= 0) {
      const lines = Math.floor(to / columns) - Math.floor(place.focused / columns);
      place = { ...place, focused: to, scrolledTo: place.scrolledTo + lines };
    }
    keep({ items, place });
  }
  const move = useCallback(
    (change: (old: ListPlace) => Partial<ListPlace>) =>
      keep((old) => ({ ...old, place: { ...old.place, ...change(old.place) } })),
    [],
  );
  return [place, move] as const;
}
