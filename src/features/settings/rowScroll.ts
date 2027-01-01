import { useCallback, useRef, useState } from 'react';
import { focusFromPointer } from '../../app/nav';

/** Room kept between a focused row and the edge of the pane it is scrolled to (its focus ring). */
export const ROW_MARGIN = 24;

/**
 * How far the rows' pane is scrolled after the focus moved to the row spanning `top` to `bottom`
 * (px from the top of the content): unchanged while the row is inside the pane with its margin,
 * otherwise just far enough that it is. Never beyond the content, never above its start; a row
 * taller than the pane shows its start.
 */
export function rowScrollOffset(
  current: number,
  top: number,
  bottom: number,
  paneHeight: number,
  contentHeight: number,
): number {
  let next = current;
  if (bottom + ROW_MARGIN > next + paneHeight) next = bottom + ROW_MARGIN - paneHeight;
  if (top - ROW_MARGIN < next) next = top - ROW_MARGIN;
  return Math.max(0, Math.min(next, contentHeight - paneHeight));
}

/**
 * Scrolls a pane of `.settings-row`s by a transform (`offset`, on the element of `innerRef`), so that
 * the row that holds the focus is in view: `reveal` takes the focus key and is called on every move.
 */
export function useRowScroll() {
  const innerRef = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0);
  const reveal = useCallback((leafKey: string) => {
    // Hover moves the focus where it is and scrolls nothing (nav/origin.ts).
    if (focusFromPointer()) return;
    const inner = innerRef.current;
    const pane = inner?.parentElement;
    const row = inner
      ?.querySelector(`[data-focus-key="${leafKey}"]`)
      ?.closest<HTMLElement>('.settings-row');
    if (!inner || !pane || !row) return;
    // The first row reaches up to what stands above it, so going back to it shows a heading.
    const top = row === inner.querySelector('.settings-row') ? 0 : row.offsetTop;
    setOffset((old) =>
      rowScrollOffset(
        old,
        top,
        row.offsetTop + row.offsetHeight,
        pane.clientHeight,
        inner.offsetHeight,
      ),
    );
  }, []);
  return { innerRef, offset, reveal };
}
