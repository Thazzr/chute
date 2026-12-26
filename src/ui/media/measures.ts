// The heights that hold lines of text, at the text scale the profile chose. Components get them from
// `useMeasures`, which reads the scale itself: the functions that take a scale are not exported from
// the folder's index, so no screen can pass a wrong one or forget to follow a new one.
import { useTextScale } from '../textScale';
import {
  GRID_HEAD_HEIGHT,
  metricsOf,
  ROW_SPACING,
  ROW_TITLE_HEIGHT,
  STRIP_PADDING,
  type CardMetrics,
  type CardShape,
  type GridMetrics,
} from './layout';

type Cards = CardShape | CardMetrics;

/**
 * A height that holds lines of text. Whole pixels, because what stands below it is placed from it
 * and a picture on half a pixel is drawn blurred.
 */
const scaledHeight = (px: number, textScale: number) => Math.ceil(px * textScale);

/** Art plus caption: what a card needs in height. */
export function cardBlockHeight(cards: Cards, textScale: number): number {
  const m = metricsOf(cards);
  return m.height + m.captionOffset + scaledHeight(m.captionHeight, textScale);
}

/** The padded strip that holds a row's cards. */
export function stripHeight(cards: Cards, textScale: number): number {
  return cardBlockHeight(cards, textScale) + 2 * STRIP_PADDING;
}

/** The whole row: header, padded strip and the space to the next row. */
export function rowHeight(cards: Cards, textScale: number): number {
  return scaledHeight(ROW_TITLE_HEIGHT, textScale) + stripHeight(cards, textScale) + ROW_SPACING;
}

/** Distance between the tops of two grid rows. */
export function gridRowPitch(layout: GridMetrics, textScale: number): number {
  return layout.card.height + layout.rowSpace + scaledHeight(layout.captionHeight, textScale);
}

/** The heights above at the applied text scale; a new scale draws the component again. */
export function useMeasures() {
  const textScale = useTextScale();
  return {
    stripHeight: (cards: Cards) => stripHeight(cards, textScale),
    rowHeight: (cards: Cards) => rowHeight(cards, textScale),
    /** Rows under each other: how far down the next one starts. */
    rowsHeight: (rows: readonly Cards[]) =>
      rows.reduce<number>((sum, cards) => sum + rowHeight(cards, textScale), 0),
    gridRowPitch: (layout: GridMetrics) => gridRowPitch(layout, textScale),
    gridHeadHeight: scaledHeight(GRID_HEAD_HEIGHT, textScale),
  };
}
