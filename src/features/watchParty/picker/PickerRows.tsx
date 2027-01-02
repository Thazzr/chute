import { useCallback, useMemo } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { Button } from '../../../app/ui';
import { useT } from '../../../i18n';
import { useSectionTitle } from '../../../i18n/sectionTitle';
import {
  keepAtOrigin,
  Row,
  RowSkeleton,
  useArtUrl,
  type CardContext,
  type CatalogItem,
  type FocusIndexMemory,
  type RowPlace,
} from '../../../ui/media';
import { useHomeSections } from '../../home/queries';
import { RowStack, useRowStack } from '../../home/RowStack';
import type { RoomSnapshot } from '../queries';
import { PickerCard } from './PickerCard';
import { usePicker, useRecentlyAdded } from './queries';
import {
  pickerRows,
  type PickerCardAt,
  type PickerEntry,
  type PickerRow,
  type PickerTab,
  type Read,
} from './rows';
import { useHiding } from './useHiding';

const contentId = ({ item }: PickerEntry) => item.content_id;

/** What the rows need of a read, the same object for as long as nothing of it changes. */
function useRead<T>({ data, isPending, isLoadingError }: UseQueryResult<T>): Read<T> {
  return useMemo(() => ({ data, isPending, isLoadingError }), [data, isPending, isLoadingError]);
}

/** The rows of a tab: what the room has in common, what Home shows, what the library got last. */
export function PickerRows({
  room,
  tab,
  memory,
  onOpen,
}: {
  room: RoomSnapshot;
  tab: PickerTab;
  memory: FocusIndexMemory;
  onOpen: (item: CatalogItem) => void;
}) {
  const t = useT();
  const titleOf = useSectionTitle();
  const queries = [
    usePicker(room.room_id),
    useHomeSections().query,
    useRecentlyAdded('movie'),
    useRecentlyAdded('series'),
  ] as const;
  const picker = useRead(queries[0]);
  const home = useRead(queries[1]);
  const movies = useRead(queries[2]);
  const series = useRead(queries[3]);
  const { rows, waiting, failed } = useMemo(() => {
    const shown = pickerRows(tab, { picker, home, movies, series });
    return {
      ...shown,
      rows: shown.rows.map(({ id, shelf, name, entries }) => ({
        id,
        shelf,
        title: typeof name === 'string' ? t(name) : titleOf(name),
        shape: 'poster' as const,
        entries,
      })),
    };
  }, [tab, picker, home, movies, series, t, titleOf]);
  const { offset, stack } = useRowStack(rows, memory);
  const { openMenu, overlay } = useHiding(room.room_id, queries[0]);

  return (
    <>
      {rows.length === 0 && !waiting ? (
        failed ? (
          <div className="home-message" role="alert" data-testid="party-picker-error">
            <p className="error">{t('watchParty.failed')}</p>
            <Button
              focusKey="party-picker-retry"
              onClick={() =>
                queries.forEach((query) => {
                  if (query.isLoadingError) void query.refetch();
                })
              }
            >
              {t('common.retry')}
            </Button>
          </div>
        ) : (
          <p className="home-message note" data-testid="party-picker-empty">
            {t(`watchParty.picker.empty.${tab}`)}
          </p>
        )
      ) : (
        <div className="party-picker-rows" data-transform-scrolled="page" onScroll={keepAtOrigin}>
          <div
            className="party-picker-page"
            aria-busy={waiting}
            style={{ transform: `translateY(${-offset}px)` }}
          >
            <RowStack
              stack={stack}
              focusKey="party-picker-rows"
              renderRow={({ entries, shelf }, place) => (
                <EntryRow
                  {...place}
                  entries={entries}
                  shelf={shelf}
                  room={room}
                  onOpen={onOpen}
                  onMenu={openMenu}
                />
              )}
            />
            {waiting ? <RowSkeleton shape="poster" /> : null}
            {waiting && rows.length === 0 ? <RowSkeleton shape="poster" /> : null}
          </div>
        </div>
      )}
      {overlay}
    </>
  );
}

function EntryRow({
  entries,
  shelf,
  room,
  onOpen,
  onMenu,
  rowIndex,
  onRowFocused,
  ...place
}: RowPlace & {
  entries: readonly PickerEntry[];
  shelf: PickerRow['shelf'];
  room: RoomSnapshot;
  onOpen: (item: CatalogItem) => void;
  onMenu: ((card: PickerCardAt) => void) | undefined;
}) {
  const artOf = useArtUrl('poster');
  const artUrl = useCallback(({ item }: PickerEntry) => artOf(item), [artOf]);
  const rowFocused = useCallback(() => onRowFocused(rowIndex), [onRowFocused, rowIndex]);
  const onHold = useMemo(
    () => onMenu && shelf && ((item: CatalogItem) => onMenu({ shelf, item })),
    [onMenu, shelf],
  );
  const renderCard = useCallback(
    (entry: PickerEntry, { focusKey, onFocused }: CardContext) => (
      <PickerCard
        entry={entry}
        room={room}
        focusKey={focusKey}
        onFocused={onFocused}
        onOpen={onOpen}
        onHold={onHold}
      />
    ),
    [room, onOpen, onHold],
  );
  const follow = useCallback(
    (card: PickerEntry) => entries.findIndex((entry) => contentId(entry) === contentId(card)),
    [entries],
  );
  return (
    <Row
      {...place}
      shape="poster"
      items={entries}
      getKey={contentId}
      renderCard={renderCard}
      artUrl={artUrl}
      follow={follow}
      onRowFocused={rowFocused}
    />
  );
}
