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
