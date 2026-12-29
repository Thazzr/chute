import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import {
  CatalogRow,
  type CardShape,
  type CatalogItem,
  type RowPlace,
  type SectionCollection,
} from '../../ui/media';
import { CollectionRow } from '../library/CollectionRow';
import type { StackRow } from './RowStack';

/** A row of the catalogue's own titles, as Home, For You and a library's Recommended view stack them. */
export interface CatalogStackRow extends StackRow {
  items: CatalogItem[];
  hasMore: boolean;
  /** A row of collections: its cards, in place of `items`. */
  collections?: readonly SectionCollection[];
}

interface CatalogRowHandlers {
  onOpen: (item: CatalogItem) => void;
  onPlay: (item: CatalogItem) => void;
  onExploreAll: (rowId: string, title: string) => void;
  /** OK on a card of a row of collections, for a page that has such rows. */
  onOpenCollection?: (collection: SectionCollection) => void;
  /** OK held down on a card; must be stable, like the two below. */
  onHoldCard: (item: CatalogItem) => void;
  onCardFocused?: (item: CatalogItem, shape: CardShape) => void;
  onCollectionFocused?: (collection: SectionCollection) => void;
}

/** What draws a page's catalogue rows, each in the place the page gives it. */
export function useCatalogRows({
  onHoldCard,
  onCardFocused,
  onCollectionFocused,
  ...handlers
}: CatalogRowHandlers): (row: CatalogStackRow, place: RowPlace) => ReactNode {
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });
  // The rows are skipped while their props are the same, so what they get must not change when
  // the focus moves: these handlers are stable and read the latest screen state when called.
  const openCard = useCallback((item: CatalogItem) => latest.current.onOpen(item), []);
  const playCardKey = useCallback((item: CatalogItem) => latest.current.onPlay(item), []);
  const exploreRow = useCallback(
    (id: string, title: string) => latest.current.onExploreAll(id, title),
    [],
  );
  const openCollection = useCallback(
    (collection: SectionCollection) => latest.current.onOpenCollection?.(collection),
    [],
  );

  return (row, place) =>
    row.collections ? (
      <CollectionRow
        {...place}
        collections={row.collections}
        onOpen={openCollection}
        onCardFocused={onCollectionFocused}
      />
    ) : (
      <CatalogRow
        {...place}
        shape={row.shape}
        items={row.items}
        hasMore={row.hasMore}
        onOpen={openCard}
        onPlay={playCardKey}
        onHoldCard={onHoldCard}
        onExploreAll={exploreRow}
        onCardFocused={onCardFocused}
      />
    );
}
