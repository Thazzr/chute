import { useMemo } from 'react';
import type { StartIntent } from '../../playback/resume';
import { SiloApiError } from '../../api/problem';
import { Button } from '../../app/ui';
import { useT } from '../../i18n';
import {
  Grid,
  GridSkeleton,
  PosterCard,
  type CatalogItem,
  type FocusIndexMemory,
} from '../../ui/media';
import type { DetailTarget } from '../detail/detailMemory';
import type { ExploreTarget } from '../library/targets';
import { useExplorePages } from './queries';
import { useItemOpener } from './useItemOpener';

export interface SectionGridScreenProps {
  target: ExploreTarget;
  /** The grid's focus survives the player being opened over it. */
  memory: FocusIndexMemory;
  onPlay: (item: CatalogItem, intent?: StartIntent) => void;
  onOpenDetail: (target: DetailTarget) => void;
  onBack: () => void;
}

/** The target's own name in the grid memory, which all rows share. */
function gridIdOf(target: ExploreTarget): string {
  if ('kind' in target) return `recommendations:${target.kind}:${target.key ?? ''}`;
  return target.library ? `${target.library.id}:${target.id}` : target.id;
}

/**
 * The full list of one row of Home, of a library or of For You ("Explore all"): its title above a
 * virtualised grid of posters. Back returns to the page on the card that opened it.
 */
export function SectionGridScreen({
  target,
  memory,
  onPlay,
  onOpenDetail,
  onBack,
}: SectionGridScreenProps) {
  const t = useT();
  const recommended = 'kind' in target;
  const pages = useExplorePages(target);
  const { open, play, menu } = useItemOpener({ onPlay, onOpenDetail });
  const items = useMemo(() => pages.data?.pages.flatMap((page) => page.items) ?? [], [pages.data]);

  let body;
  if (pages.isPending) {
    body = <GridSkeleton />;
  } else if (pages.isError && items.length === 0) {
    // Only a section can be taken off its page; a row of For You that is gone is answered empty.
    const gone = !recommended && pages.error instanceof SiloApiError && pages.error.status === 404;
    const text = recommended ? 'forYou.section.error' : 'home.grid.error';
    body = (
      <div className="home-message" role="alert" data-testid="grid-error">
        <p className="error">{t(gone ? 'home.grid.gone' : text)}</p>
        <Button
          focusKey="grid-retry"
          autoFocus
          onClick={gone ? onBack : () => void pages.refetch()}
        >
          {t(gone ? 'home.grid.back' : 'common.retry')}
        </Button>
      </div>
    );
  } else if (items.length === 0) {
    body = (
      <div className="home-message" data-testid="grid-empty">
        {recommended ? <h2 className="section-title">{t('forYou.section.empty.title')}</h2> : null}
        <p className="note">{t(recommended ? 'forYou.section.empty.text' : 'home.grid.empty')}</p>
        <Button focusKey="grid-back" autoFocus onClick={onBack}>
          {t('home.grid.back')}
        </Button>
      </div>
    );
  } else {
    body = (
      <Grid
        gridId={gridIdOf(target)}
        items={items}
        getKey={(item) => item.content_id}
        hasMore={pages.hasNextPage}
        loadingMore={pages.isFetchingNextPage}
        onLoadMore={() => void pages.fetchNextPage()}
        memory={memory}
        renderCard={(item, ctx) => (
          <PosterCard
            grid
            item={item}
            focusKey={ctx.focusKey}
            autoFocus={ctx.autoFocus}
            onFocused={ctx.onFocused}
            onOpen={open}
            onPlay={play}
            onHold={menu}
          />
        )}
      />
    );
  }

  return (
    <main className="screen section-grid" data-testid="section-grid">
      <h1 className="section-grid-title" data-testid="section-grid-title">
        {target.title}
      </h1>
      {body}
    </main>
  );
}
