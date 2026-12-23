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
  appliedOrder,
  chooseSort,
  chooseType,
  LIST_TYPES,
  listSorts,
  sortLabels,
  TYPE_LABELS,
  OWN_ORDER,
  type ListSelection,
  type ListSort,
  type PersonalList,
} from './lists';
import { useListSort } from './listSort';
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
  const [type, setType] = useState(() => memory.typeOf(list));
  const { asked, saving, choose: chooseOrder } = useListSort(list, memory);
  const pages = useListPages(list, asked, type, saving);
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

  // Without a named sort the server applies the one the profile saved, and says so; the tools name
  // what is applied, as the web does. Until the answer is there, or when it names a sort the app does
  // not offer, the sort in force is not known.
  const firstPage = pages.data?.pages[0];
  const known =
    asked && asked.sort !== 'list'
      ? asked
      : firstPage
        ? appliedOrder(list, firstPage.effective_sort)
        : asked;
  const shown: ListSelection = { ...(known ?? OWN_ORDER), type };

  /** A new selection starts its grid at the first title. */
  const choose = (next: ListSelection, unknown = false) => {
    onOverlay(null);
    memory.setType(list, next.type);
    memory.indices.set(gridId, 0);
    setType(next.type);
    // A type can bring another sort with it.
    if (next.sort !== shown.sort || next.descending !== shown.descending || unknown) {
      chooseOrder({ sort: next.sort, descending: next.descending });
    }
  };
  const labels = sortLabels(list);

  return (
    <BrowseFrame
      gridId={gridId}
      gridKey={JSON.stringify([asked, type])}
      pages={pages}
      items={items}
      memory={memory.indices}
      onOpen={open}
      onPlay={play}
      onHold={menu}
      countLabels={COUNT_LABELS}
      emptyText="lists.empty"
      sortName={labels[shown.sort]}
      filterLabel={TYPE_LABELS[type]}
      toolsSlot={toolsSlot}
      onOverlay={onOverlay}
    >
      {overlay === 'sort' ? (
        <SortList<ListSort>
          sorts={listSorts(list)}
          labels={labels}
          sort={shown.sort}
          descending={shown.sort === 'list' ? undefined : shown.descending}
          onChoose={(sort) => choose(chooseSort(shown, sort), !known)}
        />
      ) : null}
      {overlay === 'filter' ? (
        <PanelList
          id="type"
          heading={t('library.filter.heading')}
          rows={LIST_TYPES.map((id) => ({
            id,
            label: t(TYPE_LABELS[id]),
            current: id === type,
            onChoose: () => choose(chooseType(shown, id)),
          }))}
          mark="✓"
        />
      ) : null}
    </BrowseFrame>
  );
}
