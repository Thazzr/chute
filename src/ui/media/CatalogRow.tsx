import { memo, useCallback, useMemo } from 'react';
import { LandscapeCard, PosterCard } from './Cards';
import type { CatalogItem } from './cardInfo';
import type { CardShape } from './layout';
import { Row, type CardContext } from './Row';
import type { FocusIndexMemory } from './scroll';
import { useArtUrl } from './spoilers';

const contentId = (item: CatalogItem) => item.content_id;

/** What a screen that stacks rows tells each of them, whatever its cards are. */
export interface RowPlace {
  rowId: string;
  title: string;
  memory?: FocusIndexMemory;
  mounted: boolean;
  /** Not mounted yet but next in line: its first pictures are fetched ahead. */
  prefetchRow: boolean;
  /** Where the row sits on its screen; handed back to `onRowFocused`. */
  rowIndex: number;
  /** Must be stable, like every handler of a row (it is skipped while its props are the same). */
  onRowFocused: (rowIndex: number) => void;
}

interface CatalogRowProps extends RowPlace {
  shape: CardShape;
  items: readonly CatalogItem[];
  /** The row ends with an "Explore all" card. */
  hasMore: boolean;
  onOpen: (item: CatalogItem) => void;
  onPlay: (item: CatalogItem) => void;
  /** OK held down on a card, or the yellow key. */
  onHoldCard: (item: CatalogItem) => void;
  onExploreAll: (rowId: string, title: string) => void;
  onCardFocused?: (item: CatalogItem, shape: CardShape) => void;
}

/**
 * A row of catalog cards (posters, or wide cards for Continue Watching and Next Up) for a screen that
 * stacks several rows (Home, a library's Recommended view). It is memoised: while the focus runs
 * along another row the screen re-renders, and this row must not.
 */
export const CatalogRow = memo(function CatalogRow({
  rowId,
  title,
  shape,
  items,
  hasMore,
  memory,
  mounted,
  prefetchRow,
  rowIndex,
  onOpen,
  onPlay,
  onHoldCard,
  onExploreAll,
  onRowFocused,
  onCardFocused,
}: CatalogRowProps) {
  const artUrl = useArtUrl(shape === 'landscape' ? 'landscape' : 'poster');
  const exploreAll = useMemo(
    () => (hasMore ? () => onExploreAll(rowId, title) : undefined),
    [hasMore, onExploreAll, rowId, title],
  );
  const rowFocused = useCallback(() => onRowFocused(rowIndex), [onRowFocused, rowIndex]);
  const cardFocused = useCallback(
    (item: CatalogItem) => onCardFocused?.(item, shape),
    [onCardFocused, shape],
  );
  const renderCard = useCallback(
    (item: CatalogItem, ctx: CardContext) =>
      shape === 'landscape' ? (
        <LandscapeCard
          item={item}
          focusKey={ctx.focusKey}
          onFocused={ctx.onFocused}
          onOpen={onOpen}
          onPlay={onPlay}
          onHold={onHoldCard}
        />
      ) : (
        <PosterCard
          item={item}
          focusKey={ctx.focusKey}
          onFocused={ctx.onFocused}
          onOpen={onOpen}
          onPlay={onPlay}
          onHold={onHoldCard}
        />
      ),
    [shape, onOpen, onPlay, onHoldCard],
  );
  return (
    <Row
      rowId={rowId}
      title={title}
      shape={shape}
      items={items}
      getKey={contentId}
      memory={memory}
      mounted={mounted}
      prefetchRow={prefetchRow}
      artUrl={artUrl}
      onExploreAll={exploreAll}
      onRowFocused={rowFocused}
      onCardFocused={cardFocused}
      renderCard={renderCard}
    />
  );
});
