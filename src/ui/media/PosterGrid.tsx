import { useCallback } from 'react';
import { PosterCard } from './Cards';
import type { CatalogItem } from './cardInfo';
import { Grid, type GridCardContext, type GridProps } from './Grid';

const contentId = (item: CatalogItem) => item.content_id;

/** A grid of titles: `open`, `play` and `menu` are what `useItemOpener` gives the cards. */
export function PosterGrid({
  pages,
  open,
  play,
  menu,
  autoFocus = false,
  ...grid
}: Pick<GridProps<CatalogItem>, 'gridId' | 'items' | 'memory' | 'artUrl' | 'onGridFocused'> & {
  /** The query the items come from. */
  pages: {
    hasNextPage: boolean;
    isFetchingNextPage: boolean;
    dataUpdatedAt: number;
    fetchNextPage: () => unknown;
  };
  open: (item: CatalogItem) => void;
  play: (item: CatalogItem) => void;
  menu: (item: CatalogItem) => void;
  /** The grid takes the focus when it appears. */
  autoFocus?: boolean;
}) {
  // Stable, so a re-render of the screen does not redraw every card.
  const renderCard = useCallback(
    (item: CatalogItem, ctx: GridCardContext) => (
      <PosterCard
        grid
        item={item}
        focusKey={ctx.focusKey}
        autoFocus={autoFocus && ctx.autoFocus}
        onFocused={ctx.onFocused}
        onOpen={open}
        onPlay={play}
        onHold={menu}
      />
    ),
    [autoFocus, open, play, menu],
  );
  return (
    <Grid
      {...grid}
      getKey={contentId}
      renderCard={renderCard}
      hasMore={pages.hasNextPage}
      loadingMore={pages.isFetchingNextPage}
      answeredAt={pages.dataUpdatedAt}
      onLoadMore={() => void pages.fetchNextPage()}
    />
  );
}
