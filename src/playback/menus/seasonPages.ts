import { EDGE_MARGIN } from '../../app/nav';

/** A season's button, measured from the beginning of the line. */
export interface Pill {
  left: number;
  /** Where its label begins: cut no further than this, the season can still be read. */
  label: number;
  right: number;
}

/**
 * How far a turn by one page scrolls the line of seasons. `view` is the part of it that lies free
 * now, `end` the furthest it scrolls, where the last season is whole.
 *
 * A page begins with the first season that was not whole. Only the last page ends with the last
 * season instead and may cut the one it begins with, though not its label. The way back ends a page
 * with the season before the first label in view, so none is skipped that nobody could read.
 */
export function turnPage(
  pills: readonly Pill[],
  view: { left: number; right: number },
  end: number,
  forward: boolean,
): number {
  /** Scrolled this far, the season stands where the first one does in a line at rest. */
  const start = (pill: Pill) => pill.left - pills[0]!.left;
  if (forward) {
    const cut = pills.filter((pill) => pill.right > view.right);
    // A name wider than the view always is. Once the view begins with it, the next season follows:
    // the list opens with the navigation's room beside it.
    const next = cut.find((pill) => pill.left - view.left > EDGE_MARGIN);
    return next && next.label < end ? start(next) : end;
  }
  const passed = pills.filter((pill) => pill.label < view.left);
  const last = passed.at(-1);
  if (!last) return 0;
  const first = passed.find((pill) => last.right - start(pill) <= view.right - view.left);
  return start(first ?? last);
}
