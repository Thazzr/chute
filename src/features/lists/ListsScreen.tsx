import { useState } from 'react';
import type { StartIntent } from '../../playback/resume';
import { useT } from '../../i18n';
import type { CatalogItem } from '../../ui/media';
import type { DetailTarget } from '../detail/detailMemory';
import { ViewsFrame } from '../library/ViewsFrame';
import { LIST_LABELS, PERSONAL_LISTS } from './lists';
import type { ListsMemory } from './listsMemory';
import { ListView } from './ListView';

/**
 * The content of the tab "Your Stuff": the viewer's favourites, watchlist and history as the three
 * views of one screen. The server has no flag that says it lacks one of them, so all three always
 * show.
 */
export function ListsScreen({
  memory,
  onPlay,
  onOpenDetail,
}: {
  memory: ListsMemory;
  onPlay: (item: CatalogItem, intent?: StartIntent) => void;
  onOpenDetail: (target: DetailTarget) => void;
}) {
  const t = useT();
  const [view, setView] = useState(memory.view);
  return (
    <ViewsFrame
      testId="lists-screen"
      label={t('shell.tab.yourStuff')}
      views={PERSONAL_LISTS.map((id) => ({ id, label: t(LIST_LABELS[id]) }))}
      view={view}
      onView={(next) => {
        memory.show(next);
        setView(next);
      }}
    >
      {(tools) => (
        <ListView
          key={view}
          list={view}
          memory={memory}
          {...tools}
          onPlay={onPlay}
          onOpenDetail={onOpenDetail}
        />
      )}
    </ViewsFrame>
  );
}
