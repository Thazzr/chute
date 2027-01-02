import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FocusGroup, type ArrowHandler } from '../../../app/nav';
import { Button } from '../../../app/ui';
import { useT } from '../../../i18n';
import {
  Grid,
  GridSkeleton,
  PosterCard,
  useArtUrl,
  useNameEpisode,
  type CatalogItem,
  type GridCardContext,
} from '../../../ui/media';
import { SEARCH_GRID_ID, SEARCH_RETRY_KEY, searchArrows } from '../../search/arrows';
import { countLabel, normaliseQuery, resultSubtitle } from '../../search/info';
import { QueryInput } from '../../search/QueryInput';
import { useSearchTitles } from '../../search/queries';
import { titleGrid } from './grids';
import type { PickerEntryMemory } from './pickerMemory';

const contentId = (item: CatalogItem) => item.content_id;

/** The search of the picker: the field and the keyboard of the search page, and the titles a room can play. */
export function PickerSearch({
  memory,
  onOpen,
}: {
  memory: PickerEntryMemory;
  onOpen: (item: CatalogItem) => void;
}) {
  const t = useT();
  const nameEpisode = useNameEpisode();
  const artUrl = useArtUrl('poster');
  const [text, setText] = useState(memory.query);
  const query = normaliseQuery(text);
  const titles = useSearchTitles(query, 'all');
  const items = useMemo(
    () => (query !== '' && titles.data?.pages.flatMap((page) => page.items)) || [],
    [query, titles.data],
  );
  const renderCard = useCallback(
    (item: CatalogItem, { focusKey, onFocused }: GridCardContext) => (
      <PosterCard
        grid
        item={item}
        subtitle={resultSubtitle(item, t, nameEpisode)}
        focusKey={focusKey}
        onFocused={onFocused}
        onOpen={onOpen}
      />
    ),
    [t, nameEpisode, onOpen],
  );

  const failed = titles.isLoadingError;
  const present = useRef({});
  useLayoutEffect(() => {
    present.current = { grid: items.length > 0, retry: failed };
  });
  const arrows = useCallback<ArrowHandler>(
    (direction, fromKey) => searchArrows(() => present.current, [])(direction, fromKey),
    [],
  );

  const searching = titles.isPending || titles.isPlaceholderData;
  const last = titles.data?.pages.at(-1);
  let count = '';
  if (searching) count = t('search.searching');
  else if (last && items.length > 0) count = countLabel(last.total, last.total_exact, t);

  let body;
  if (failed)
    body = (
      <div className="search-message" role="alert">
        <p className="error">{t('search.error')}</p>
        <Button focusKey={SEARCH_RETRY_KEY} onClick={() => void titles.refetch()}>
          {t('common.retry')}
        </Button>
      </div>
    );
  else if (items.length > 0)
    body = (
      <Grid
        key={query}
        gridId={SEARCH_GRID_ID}
        items={items}
        getKey={contentId}
        renderCard={renderCard}
        artUrl={artUrl}
        hasMore={titles.hasNextPage}
        loadingMore={titles.isFetchingNextPage}
        answeredAt={titles.dataUpdatedAt}
        onLoadMore={() => void titles.fetchNextPage({ cancelRefetch: false })}
        memory={memory.indices}
        layout={titleGrid()}
      />
    );
  else if (searching) body = <GridSkeleton layout={titleGrid()} />;
  else
    body = (
      <div className="search-message">
        <h2 className="search-message-title">{t('search.empty.title')}</h2>
        <p className="note">{t('search.empty.text')}</p>
      </div>
    );

  return (
    <FocusGroup focusKey="party-search" enterable className="search" onArrow={arrows}>
      <QueryInput text={text} memory={memory} onText={setText} />
      {query !== '' ? (
        <div className="search-results" data-testid="search-results">
          <p className="search-count" role="status">
            {count}
          </p>
          {body}
        </div>
      ) : null}
    </FocusGroup>
  );
}
