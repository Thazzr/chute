import type { ReactNode } from 'react';
import { useT } from '../../i18n';
import {
  DEFAULT_GRID,
  type GridMetrics,
  rowStep,
  rowVisibleCards,
  ROW_INSET,
  type CardMetrics,
  type CardShape,
} from './layout';
import { useMeasures } from './measures';

/**
 * A card-shaped block: the picture box and the caption lines, as the real card has them (a wide
 * card has three).
 */
export function CardSkeleton({ shape }: { shape: CardShape | 'grid' }) {
  return (
    <span
      className={`card card-${shape} card-skeleton`}
      data-testid="card-skeleton"
      data-shape={shape}
    >
      <span className="card-art skeleton-block" />
      <span className="card-caption">
        <span className="skeleton-line skeleton-line-title" />
        <span className="skeleton-line skeleton-line-sub" />
        {shape === 'landscape' ? <span className="skeleton-line skeleton-line-sub" /> : null}
      </span>
    </span>
  );
}

/**
 * The loading stand-in of a row: a header bar and cards of the row's shape. A row that is not as
 * wide as the screen (the end screen's) passes its own card size, inset and the cards that fit.
 */
export function RowSkeleton({
  shape,
  metrics,
  inset = ROW_INSET,
  visibleCards,
}: {
  shape: CardShape;
  metrics?: CardMetrics;
  inset?: number;
  visibleCards?: number;
}) {
  const size = metrics ?? shape;
  const cards = (visibleCards ?? rowVisibleCards(size)) + 1;
  const step = rowStep(size);
  const measures = useMeasures();
  return (
    <section
      className="row-section row-skeleton"
      data-testid="row-skeleton"
      data-shape={shape}
      aria-hidden="true"
      style={{ height: measures.rowHeight(size) }}
    >
      <div className="row-title row-skeleton-title" style={{ marginLeft: inset }}>
        <span className="row-skeleton-bar" />
      </div>
      <div className="row-strip" style={{ height: measures.stripHeight(size) }}>
        <div className="row-track" style={{ left: inset }}>
          {Array.from({ length: cards }, (_, i) => (
            <div className="row-slot" key={i} style={{ left: i * step }}>
              <CardSkeleton shape={shape} />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/** A grid's heading: it hangs over the track's upper edge, so it moves with the rows. */
export function GridHead({ children }: { children: ReactNode }) {
  const height = useMeasures().gridHeadHeight;
  return children ? (
    <div className="grid-head" style={{ top: -height }}>
      {children}
    </div>
  ) : null;
}

/** The loading stand-in of a grid: its heading and two rows of posters in the grid's columns. */
export function GridSkeleton({
  layout = DEFAULT_GRID,
  head,
}: {
  layout?: GridMetrics;
  head?: ReactNode;
}) {
  const t = useT();
  const { columns } = layout;
  const measures = useMeasures();
  const rowPitch = measures.gridRowPitch(layout);
  const rows = 2;
  const step = layout.card.width + layout.gap;
  return (
    <div
      className="grid-viewport"
      role="status"
      aria-label={t('home.grid.loading')}
      data-testid="grid-skeleton"
    >
      <div
        className="grid-track"
        style={{
          left: layout.inset,
          height: rows * rowPitch,
          transform: head ? `translateY(${measures.gridHeadHeight}px)` : undefined,
        }}
      >
        <GridHead>{head}</GridHead>
        {Array.from({ length: rows * columns }, (_, i) => (
          <div
            className="grid-slot"
            key={i}
            style={{
              left: (i % columns) * step,
              top: Math.floor(i / columns) * rowPitch,
            }}
          >
            <CardSkeleton shape="grid" />
          </div>
        ))}
      </div>
    </div>
  );
}
