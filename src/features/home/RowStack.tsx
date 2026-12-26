import { useCallback, useEffect, useRef } from 'react';
import { FocusGroup, focusFromPointer, stackArrows, type FocusGroupProps } from '../../app/nav';
import {
  CatalogRow,
  rowFocusKey,
  type CardShape,
  type CatalogItem,
  type FocusIndexMemory,
  useActiveRow,
  useMeasures,
  useRowWindow,
} from '../../ui/media';

const LAST_ROW_KEY = 'last-row';

export interface StackRow {
  id: string;
  title: string;
  shape: CardShape;
  items: CatalogItem[];
  hasMore: boolean;
}

/**
 * Where a page of rows stands: the row it scrolls to, how far down that row starts, and `stack` for
 * its `RowStack`. `memory` holds the last row and each row's card; it outlives the screen.
 */
export function useRowStack(rows: readonly StackRow[], memory: FocusIndexMemory) {
  const { rowsHeight } = useMeasures();
  const [activeRow, onActiveRow] = useActiveRow(rows, () => memory.get(LAST_ROW_KEY) ?? 0);
  return {
    activeRow,
    offset: rowsHeight(rows.slice(0, activeRow).map((row) => row.shape)),
    stack: { rows, memory, activeRow, onActiveRow },
  };
}

interface RowStackProps extends Pick<
  FocusGroupProps,
  'focusKey' | 'className' | 'style' | 'onFocusWithin'
> {
  stack: ReturnType<typeof useRowStack>['stack'];
  /** The first rows that keep their cards wherever the focus is. */
  keepFirst?: number;
  onOpen: (item: CatalogItem) => void;
  onPlay: (item: CatalogItem) => void;
  /** OK held down on a card; must be stable. */
  onHoldCard: (item: CatalogItem) => void;
  onExploreAll: (rowId: string, title: string) => void;
  /** Must be stable. */
  onCardFocused?: (item: CatalogItem, shape: CardShape) => void;
}

/**
 * Rows of cards under each other, for a page that scrolls to the focused one with a transform (Home,
 * For You). Up and Down go from row to row by index, and only the rows around the focus have their
 * cards mounted; the others are an empty strip of the same height.
 */
export function RowStack({
  stack: { rows, memory, activeRow, onActiveRow },
  keepFirst = 0,
  onOpen,
  onPlay,
  onHoldCard,
  onExploreAll,
  onCardFocused,
  ...group
}: RowStackProps) {
  const mountedRows = useRowWindow(activeRow, rows.length);

  const latest = useRef({ onOpen, onPlay, onExploreAll });
  useEffect(() => {
    latest.current = { onOpen, onPlay, onExploreAll };
  });
  // The rows are skipped while their props are the same, so what they get must not change when
  // the focus moves: these handlers are stable and read the latest screen state when called.
  const openCard = useCallback((item: CatalogItem) => latest.current.onOpen(item), []);
  const playCardKey = useCallback((item: CatalogItem) => latest.current.onPlay(item), []);
  const exploreRow = useCallback(
    (id: string, title: string) => latest.current.onExploreAll(id, title),
    [],
  );
  const rowFocused = useCallback(
    (index: number) => {
      // The page scrolls to the focused row; a hovered card keeps the page where it is.
      if (!focusFromPointer()) onActiveRow(index);
      memory.set(LAST_ROW_KEY, index);
    },
    [memory, onActiveRow],
  );

  return (
    <FocusGroup
      {...group}
      // The last row can go while it has the focus: what is above takes it then, not an empty box.
      enterable={rows.length > 0}
      saveLastFocusedChild
      preferredChildFocusKey={rows[activeRow] ? rowFocusKey(rows[activeRow].id) : undefined}
      onArrow={stackArrows(rows.map((row) => rowFocusKey(row.id)))}
    >
      {rows.map((row, index) => (
        <CatalogRow
          key={row.id}
          rowId={row.id}
          title={row.title}
          shape={row.shape}
          items={row.items}
          hasMore={row.hasMore}
          memory={memory}
          mounted={mountedRows.has(index) || index < keepFirst}
          prefetchRow={index === mountedRows.above || index === mountedRows.below}
          rowIndex={index}
          onOpen={openCard}
          onPlay={playCardKey}
          onHoldCard={onHoldCard}
          onExploreAll={exploreRow}
          onRowFocused={rowFocused}
          onCardFocused={onCardFocused}
        />
      ))}
    </FocusGroup>
  );
}
