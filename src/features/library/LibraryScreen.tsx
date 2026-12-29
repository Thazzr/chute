import { useCallback, useMemo, useState } from 'react';
import type { StartIntent } from '../../playback/resume';
import { useStartShuffle, type ShufflePlay } from '../../playback/shuffle';
import { Button } from '../../app/ui';
import { useT, type MessageKey } from '../../i18n';
import { RowSkeleton, type CatalogItem } from '../../ui/media';
import type { DetailTarget } from '../detail/detailMemory';
import type { BrowseTools } from './BrowseFrame';
import { BrowseView } from './BrowseView';
import { CollectionsView } from './CollectionsView';
import { LIBRARY_VIEWS, type LibraryMemory, type LibraryView } from './libraryMemory';
import { PillRow } from './PillRow';
import { librariesOfKind, useLibraries, type LibraryKind } from './queries';
import { RecommendedView } from './RecommendedView';
import { ShuffleButton } from './ShuffleButton';
import type { CollectionTarget, ExploreTarget } from './targets';
import { ViewsFrame } from './ViewsFrame';

const LIBRARY_KEY_PREFIX = 'lib-pill:';
const libraryPillKey = (id: string) => `${LIBRARY_KEY_PREFIX}${id}`;

const VIEW_LABELS: Record<LibraryView, MessageKey> = {
  recommended: 'library.view.recommended',
  browse: 'library.view.browse',
  collections: 'library.view.collections',
};

const NO_LIBRARY_TEXT: Record<LibraryKind, MessageKey> = {
  movie: 'library.noMovies',
  series: 'library.noSeries',
};

export interface LibraryScreenProps {
  kind: LibraryKind;
  memory: LibraryMemory;
  /** Plays a title; `shuffle` is set when a shuffle of the library picked it. */
  onPlay: (item: CatalogItem, intent?: StartIntent, shuffle?: ShufflePlay) => void;
  onOpenDetail: (target: DetailTarget) => void;
  /** "Explore all" of a Recommended row: opens its full list. */
  onExploreSection: (section: ExploreTarget) => void;
  /** OK on a collection: opens its page. */
  onOpenCollection: (target: CollectionTarget) => void;
}

/**
 * The content of the Movies and Series tabs: a header with the libraries of the kind as a
 * segmented switch (when there are several), the sub-views Recommended, Browse and Collections as
 * a switch below it (with Browse's tools at its right end), and the selected view. A segment
 * shows its content only on OK or a click; focus and hover only move the highlight, so moving on
 * leaves the content as it was. The library, the sub-view and the
 * Browse choices are kept in `memory`. At the right end of the header stands Shuffle, in every
 * view, when the server can shuffle a library.
 */
export function LibraryScreen({
  kind,
  memory,
  onPlay,
  onOpenDetail,
  onExploreSection,
  onOpenCollection,
}: LibraryScreenProps) {
  const t = useT();
  const libraries = useLibraries();

  const candidates = useMemo(
    () => (libraries.data ? librariesOfKind(libraries.data, kind) : []),
    [libraries.data, kind],
  );
  const [libraryId, setLibraryId] = useState(() => memory.libraryOf(kind));
  const library = candidates.find((l) => l.id === libraryId) ?? candidates[0];
  const [view, setView] = useState<LibraryView>(() => memory.viewOf(kind));

  // --- A pill shows its content only when it is activated (OK or a click) ---------------------
  const selectLibrary = useCallback(
    (id: string) => {
      memory.selectLibrary(kind, id);
      setLibraryId(id);
    },
    [kind, memory],
  );
  const selectView = useCallback(
    (next: LibraryView) => {
      memory.selectView(kind, next);
      setView(next);
    },
    [kind, memory],
  );
  const severalLibraries = candidates.length > 1;
  const shuffleOf = useStartShuffle(onPlay);

  // --- Body --------------------------------------------------------------------------------------
  if (libraries.isPending) {
    return (
      <section className="library" data-testid="library-screen" data-kind={kind}>
        <div role="status" aria-label={t('library.loading')} data-testid="library-loading">
          <RowSkeleton shape="poster" />
          <RowSkeleton shape="poster" />
        </div>
      </section>
    );
  }
  if (libraries.isLoadingError) {
    return (
      <section className="library" data-testid="library-screen" data-kind={kind}>
        <div className="library-message" role="alert" data-testid="library-error">
          <p className="error">{t('library.error')}</p>
          <Button focusKey="library-retry" onClick={() => void libraries.refetch()}>
            {t('common.retry')}
          </Button>
        </div>
      </section>
    );
  }
  if (!library) {
    return (
      <section className="library" data-testid="library-screen" data-kind={kind}>
        <div className="library-message" data-testid="library-none">
          <p className="note">{t(NO_LIBRARY_TEXT[kind])}</p>
        </div>
      </section>
    );
  }

  const content = (tools: BrowseTools) => {
    switch (view) {
      case 'recommended':
        return (
          <RecommendedView
            key={library.id}
            library={library}
            kind={kind}
            memory={memory}
            onPlay={onPlay}
            onOpenDetail={onOpenDetail}
            onExploreSection={onExploreSection}
            onOpenCollection={onOpenCollection}
          />
        );
      case 'browse':
        return (
          <BrowseView
            key={library.id}
            library={library}
            kind={kind}
            memory={memory}
            {...tools}
            onPlay={onPlay}
            onOpenDetail={onOpenDetail}
          />
        );
      case 'collections':
        return (
          <CollectionsView
            key={library.id}
            library={library}
            kind={kind}
            memory={memory}
            toolsSlot={tools.toolsSlot}
            onOpenCollection={onOpenCollection}
          />
        );
    }
  };

  const startShuffle = shuffleOf('library', library.id);
  return (
    <ViewsFrame
      testId="library-screen"
      kind={kind}
      label={t('library.views')}
      views={LIBRARY_VIEWS.map((id) => ({ id, label: t(VIEW_LABELS[id]) }))}
      view={view}
      onView={selectView}
      above={
        severalLibraries
          ? {
              keyPrefix: LIBRARY_KEY_PREFIX,
              selectedKey: libraryPillKey(library.id),
              row: (
                <PillRow
                  focusKey="library-pills"
                  keyPrefix={LIBRARY_KEY_PREFIX}
                  label={t('library.pills')}
                  items={candidates.map((l) => ({ id: l.id, label: l.name }))}
                  selected={library.id}
                  onPick={selectLibrary}
                  className="lib-switch lib-switch-libraries"
                  testId="library-pills"
                />
              ),
            }
          : undefined
      }
      action={startShuffle ? <ShuffleButton onStart={startShuffle} /> : undefined}
    >
      {content}
    </ViewsFrame>
  );
}
