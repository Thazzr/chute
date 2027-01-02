import { useCallback, useRef, useState } from 'react';
import { focusFromPointer } from '../../app/nav';

/** Room kept between what is scrolled into view and the edge of the pane (the focus ring). */
export const ROW_MARGIN = 24;

/**
 * How far the rows' pane is scrolled to show what spans `top` to `bottom` (px from the top of the
 * content), the focused row or the control in it: unchanged while that is inside the pane with its
 * margin, otherwise just far enough that it is. Never beyond the content, never above its start;
 * what is taller than the pane shows its start.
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
 * the row that holds the focus is in view, and of a row taller than the pane the focused control:
 * `reveal` takes the focus key and is called on every move.
 */
export function useRowScroll() {
  const innerRef = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0);
  const reveal = useCallback((leafKey: string) => {
    // Hover moves the focus where it is and scrolls nothing (nav/origin.ts).
    if (focusFromPointer()) return;
    const inner = innerRef.current;
    const pane = inner?.parentElement;
    const control = inner?.querySelector<HTMLElement>(`[data-focus-key="${leafKey}"]`);
    const row = control?.closest<HTMLElement>('.settings-row');
    if (!inner || !pane || !control || !row) return;
    // The first row reaches up to what stands above it, so going back to it shows a heading.
    const top = row === inner.querySelector('.settings-row') ? 0 : row.offsetTop;
    // Measured against the content, which may still be sliding.
    const controlTop = control.getBoundingClientRect().top - inner.getBoundingClientRect().top;
    const show = (old: number, from: number, to: number) =>
      rowScrollOffset(old, from, to, pane.clientHeight, inner.offsetHeight);
    setOffset((old) =>
      show(
        show(old, top, row.offsetTop + row.offsetHeight),
        controlTop,
        controlTop + control.offsetHeight,
      ),
    );
  }, []);
  return { innerRef, offset, reveal };
}
