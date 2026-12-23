import { useLayoutEffect, useMemo, type ReactNode } from 'react';
import { ArrowDownUp, SlidersHorizontal } from 'lucide-react';
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query';
import type { components } from '../../api/generated/schema';
import { FocusGroup, Focusable, moveFocusTo } from '../../app/nav';
import { Button } from '../../app/ui';
import { useLanguage, useT, type MessageKey } from '../../i18n';
import { groupThousands } from '../../i18n/numbers';
import {
  Grid,
  GridSkeleton,
  gridCardKey,
  PosterCard,
  useArtUrl,
  type CatalogItem,
  type FocusIndexMemory,
  type GridProps,
} from '../../ui/media';
import type { ToolsSlot } from './toolsSlot';

export type BrowseOverlay = 'sort' | 'filter' | null;

export const SORT_PILL_KEY = 'browse-sort';
export const FILTER_PILL_KEY = 'browse-filter';
const TOOLS_KEY = 'browse-tools';

/** What the screen gives a Browse grid: the place of its tools, and the list or panel over it. */
export interface BrowseTools {
  /** Where the tools stand: the screen's header row. */
  toolsSlot: ToolsSlot;
  overlay: BrowseOverlay;
  onOverlay: (overlay: BrowseOverlay) => void;
}

/** The count line for one title, and for any other number of them. */
export interface CountLabels {
  one: MessageKey;
  many: MessageKey;
}

/**
 * What a library's Browse and the viewer's own lists share: the poster grid of a paged list of
 * titles with its loading, error and empty states. It never takes the focus by itself.
 *
 * The tools (the result count and the Sort and Filter buttons) belong to the grid but stand in the
 * screen's header row: they are handed to `toolsSlot`, which the header shows.
 */
export function BrowseFrame({
  gridId,
  gridKey,
  pages,
  items,
  paged = true,
  memory,
  onWindow,
  jumpTo,
  onOpen,
  onPlay,
  onHold,
  countLabels,
  emptyText,
  sortName,
  filterLabel,
  filterCount = 0,
  toolsSlot,
  onOverlay,
  rail,
  children,
}: Pick<GridProps<CatalogItem>, 'items' | 'onWindow' | 'jumpTo'> & {
  gridId: string;
  /** Changes with the selection: another list starts another grid. */
  gridKey: string;
  pages: UseInfiniteQueryResult<InfiniteData<components['schemas']['CatalogBrowseCollection']>>;
  /** Whether the grid reads on page by page; off while it reads by position. */
  paged?: boolean;
  memory: FocusIndexMemory;
  onOpen: (item: CatalogItem) => void;
  onPlay: (item: CatalogItem) => void;
  onHold: (item: CatalogItem) => void;
  countLabels: CountLabels;
  /** What stands in place of the grid when the list has no titles. */
  emptyText: MessageKey;
  sortName: MessageKey;
  filterLabel: MessageKey;
  /** The number on the Filter button: the filters that are set. */
  filterCount?: number;
  toolsSlot: ToolsSlot;
  onOverlay: (overlay: BrowseOverlay) => void;
  /** What stands at the right edge of the grid. */
  rail?: ReactNode;
  /** The list or panel that is open over the grid. */
  children?: ReactNode;
}) {
  const t = useT();
  const lang = useLanguage();
  const artUrl = useArtUrl('poster');
  // The first page is the one that asks for the total; an estimate is not shown.
  const firstPage = pages.data?.pages[0];
  const count = firstPage?.total_exact ? firstPage.total : undefined;
  // Something to land on: the grid or the retry button.
  const hasFocusables = items.length > 0 || pages.isError;

  let body;
  if (pages.isPending) {
    body = <GridSkeleton />;
  } else if (pages.isError && items.length === 0) {
    body = (
      <div className="library-message" role="alert" data-testid="browse-error">
        <p className="error">{t('library.error')}</p>
        <Button focusKey="browse-retry" onClick={() => void pages.refetch()}>
          {t('common.retry')}
        </Button>
      </div>
    );
  } else if (items.length === 0) {
    body = (
      <div className="library-message" data-testid="browse-empty">
        <p className="note">{t(emptyText)}</p>
      </div>
    );
  } else {
    body = (
      <Grid
        key={gridKey}
        gridId={gridId}
        items={items}
        getKey={(item) => item.content_id}
        hasMore={paged && pages.hasNextPage}
        loadingMore={paged && pages.isFetchingNextPage}
        onLoadMore={() => void pages.fetchNextPage()}
        memory={memory}
        onWindow={onWindow}
        jumpTo={jumpTo}
        artUrl={artUrl}
        renderCard={(item, ctx) => (
          <PosterCard
            grid
            item={item}
            focusKey={ctx.focusKey}
            onFocused={ctx.onFocused}
            onOpen={onOpen}
            onPlay={onPlay}
            onHold={onHold}
          />
        )}
      />
    );
  }

  // Memoised on what it shows: the header re-renders when the element changes, and this view
  // renders on every grid window change.
  const tools = useMemo(
    () => (
      // Like every group it enters on the child it had last: Up from the grid lands on that tool.
      <FocusGroup focusKey={TOOLS_KEY} enterable className="browse-tools">
        {count === undefined ? null : (
          <span className="browse-count" data-testid="browse-count">
            {t(count === 1 ? countLabels.one : countLabels.many, {
              count: groupThousands(count, lang),
            })}
          </span>
        )}
        <Focusable
          focusKey={SORT_PILL_KEY}
          className="btn lib-tool lib-tool-sort"
          aria-haspopup="menu"
          onClick={() => onOverlay('sort')}
        >
          <ArrowDownUp className="lib-tool-icon" size={26} />
          <span className="lib-tool-name">{t('library.sort.pill', { name: t(sortName) })}</span>
        </Focusable>
        <Focusable
          focusKey={FILTER_PILL_KEY}
          className={`btn lib-tool${filterCount > 0 ? ' active' : ''}`}
          aria-haspopup="dialog"
          onClick={() => onOverlay('filter')}
        >
          <SlidersHorizontal className="lib-tool-icon" size={26} />
          {t(filterLabel)}
          {filterCount > 0 ? (
            <span
              className="lib-count"
              data-testid="filter-count"
              aria-label={t('library.filter.active', { count: filterCount })}
            >
              {filterCount}
            </span>
          ) : null}
        </Focusable>
      </FocusGroup>
    ),
    [count, countLabels, lang, t, sortName, filterLabel, filterCount, onOverlay],
  );

  // The tools are shown by the header. Unmounting is a separate effect: one effect with a cleanup
  // would unmount the tools between two versions and drop the focus.
  useLayoutEffect(() => {
    toolsSlot.set(tools);
  }, [toolsSlot, tools]);
  useLayoutEffect(() => () => toolsSlot.set(null), [toolsSlot]);

  return (
    <div className="browse" data-testid="browse">
      <FocusGroup
        focusKey="browse-main"
        enterable={hasFocusables}
        saveLastFocusedChild={false}
        // Up from the grid's first row (the grid hands it on) lands on the tools.
        onArrow={(direction, fromKey) =>
          direction === 'up' && fromKey.startsWith(gridCardKey(gridId, ''))
            ? moveFocusTo(TOOLS_KEY)
            : false
        }
        className="browse-main"
      >
        <div className="browse-grid">{body}</div>
        {rail}
      </FocusGroup>
      {children}
    </div>
  );
}
