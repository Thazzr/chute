import { useCallback, useMemo, useState } from 'react';
import { useReturnStandIn } from '../../app/nav';
import type { StartIntent } from '../../playback/resume';
import { gridCardKey, type CatalogItem } from '../../ui/media';
import { useT } from '../../i18n';
import type { DetailTarget } from '../detail/detailMemory';
import { useItemOpener } from '../home/useItemOpener';
import { BrowseFrame, type BrowseTools, type CountLabels } from '../library/BrowseFrame';
import { PanelList } from '../library/PanelList';
import { SortList } from '../library/SortList';
import { viewPillKey } from '../library/ViewsFrame';
import {
  chooseSort,
  chooseType,
  LIST_TYPES,
  listSorts,
  sortLabels,
  TYPE_LABELS,
  type ListSelection,
  type ListSort,
  type PersonalList,
} from './lists';
import type { ListsMemory } from './listsMemory';
import { useListPages } from './queries';

const COUNT_LABELS: CountLabels = { one: 'lists.count.one', many: 'lists.count.many' };

/**
 * One of the viewer's own lists as the library's Browse grid, with its sort and media type. It has no
 * letter rail: the server's letter index knows libraries only.
 */
export function ListView({
  list,
  memory,
  overlay,
  toolsSlot,
  onOverlay,
  onPlay,
  onOpenDetail,
}: BrowseTools & {
  list: PersonalList;
  memory: ListsMemory;
  onPlay: (item: CatalogItem, intent?: StartIntent) => void;
  onOpenDetail: (target: DetailTarget) => void;
}) {
  const t = useT();
  const { open, play, menu } = useItemOpener({ onPlay, onOpenDetail }, list);
  const gridId = `list:${list}`;
  const [selection, setSelection] = useState(() => memory.selectionOf(list));
  const pages = useListPages(list, selection);
  const items = useMemo(() => pages.data?.pages.flatMap((page) => page.items) ?? [], [pages.data]);

  // Back from a title that has left the list meanwhile (its page can take it off): the card in its
  // place, or the switch once the list is empty.
  const loaded = pages.isSuccess;
  useReturnStandIn(
    useCallback(
      (left: string) => {
        // A card that is still there has taken the focus before this is asked.
        if (!loaded || !left.startsWith(gridCardKey(gridId, ''))) return undefined;
        const index = Math.min(memory.indices.get(gridId) ?? 0, items.length - 1);
        const item = items[index];
        return item ? gridCardKey(gridId, item.content_id) : viewPillKey(list);
      },
      [loaded, items, gridId, memory, list],
    ),
  );

  // The favourites and the watchlist can have a sort the profile saved on another client. The server
  // applies it when none is named, and says so; the tools name what is applied, as the web does.
  const applied = pages.data?.pages[0]?.effective_sort;
  const saved =
    selection.sort === 'list' && list !== 'history'
      ? listSorts(list).find((sort) => sort === applied?.field)
      : undefined;
  const shown: ListSelection = saved
    ? { ...selection, sort: saved, descending: applied?.order === 'desc' }
    : selection;

  /** A new selection starts its grid at the first title. */
  const choose = (next: ListSelection) => {
    onOverlay(null);
    memory.select(list, next);
    memory.indices.set(gridId, 0);
    setSelection(next);
  };
  const labels = sortLabels(list);

  return (
    <BrowseFrame
      gridId={gridId}
      gridKey={JSON.stringify(selection)}
      pages={pages}
      items={items}
      memory={memory.indices}
      onOpen={open}
      onPlay={play}
      onHold={menu}
      countLabels={COUNT_LABELS}
      emptyText="lists.empty"
      sortName={labels[shown.sort]}
      filterLabel={TYPE_LABELS[selection.type]}
      toolsSlot={toolsSlot}
      onOverlay={onOverlay}
    >
      {overlay === 'sort' ? (
        <SortList<ListSort>
          sorts={listSorts(list)}
          labels={labels}
          sort={shown.sort}
          descending={shown.sort === 'list' ? undefined : shown.descending}
          onChoose={(sort) => choose(chooseSort(shown, sort))}
        />
      ) : null}
      {overlay === 'filter' ? (
        <PanelList
          id="type"
          heading={t('library.filter.heading')}
          rows={LIST_TYPES.map((type) => ({
            id: type,
            label: t(TYPE_LABELS[type]),
            current: type === selection.type,
            onChoose: () => choose(chooseType(selection, type)),
          }))}
          mark="✓"
        />
      ) : null}
    </BrowseFrame>
  );
}
