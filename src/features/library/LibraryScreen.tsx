import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { StartIntent } from '../../playback/resume';
import { Button } from '../../app/ui';
import {
  FocusGroup,
  FocusTrackerContext,
  getCurrentFocusKey,
  moveFocusTo,
  setFocus,
  type ArrowHandler,
} from '../../app/nav';
import { useContentBack } from '../../app/shell/ShellBack';
import { useBarHidden, useBarHold } from '../../app/shell/ShellBar';
import { AVATAR_KEY, tabOfKey } from '../../app/shell/tabs';
import { useT, type MessageKey } from '../../i18n';
import { RowSkeleton, type CatalogItem } from '../../ui/media';
import type { DetailTarget } from '../detail/detailMemory';
import { BrowseView, FILTER_PILL_KEY, SORT_PILL_KEY, type BrowseOverlay } from './BrowseView';
import { CollectionsView } from './CollectionsView';
import { LIBRARY_VIEWS, type LibraryMemory, type LibraryView } from './libraryMemory';
import { OverlayBackContext, type OverlayBack } from './OverlayBack';
import { PillRow } from './PillRow';
import { DIALOG_KEY_PREFIX } from './SortList';
import { librariesOfKind, useLibraries, type LibraryKind } from './queries';
import { RecommendedView } from './RecommendedView';
import { createToolsSlot, type ToolsSlot } from './toolsSlot';
import type { CollectionTarget, ExploreTarget } from './targets';

const LIBRARY_KEY_PREFIX = 'lib-pill:';
const VIEW_KEY_PREFIX = 'lib-view:';
const libraryPillKey = (id: string) => `${LIBRARY_KEY_PREFIX}${id}`;
const viewPillKey = (view: LibraryView) => `${VIEW_KEY_PREFIX}${view}`;

const VIEW_LABELS: Record<LibraryView, MessageKey> = {
  recommended: 'library.view.recommended',
  browse: 'library.view.browse',
  collections: 'library.view.collections',
};

const NO_LIBRARY_TEXT: Record<LibraryKind, MessageKey> = {
  movie: 'library.noMovies',
  series: 'library.noSeries',
};

/** Browse's tools, at the right end of the views row. */
function ToolsOutlet({ slot }: { slot: ToolsSlot }) {
  const tools = useSyncExternalStore(slot.subscribe, slot.get);
  return <div className="library-tools">{tools}</div>;
}

export interface LibraryScreenProps {
  kind: LibraryKind;
  memory: LibraryMemory;
  onPlay: (item: CatalogItem, intent?: StartIntent) => void;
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
 * Browse choices are kept in `memory`.
 *
 * Back leaves the content step by step: from a view to its pill, to the library pills, to the
 * tab bar (the shell's rule, answered through `useContentBack`).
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
  const outerTracker = useContext(FocusTrackerContext);

  const candidates = useMemo(
    () => (libraries.data ? librariesOfKind(libraries.data, kind) : []),
    [libraries.data, kind],
  );
  const [libraryId, setLibraryId] = useState(() => memory.libraryOf(kind));
  const library = candidates.find((l) => l.id === libraryId) ?? candidates[0];
  const [view, setView] = useState<LibraryView>(() => memory.viewOf(kind));
  const [overlay, setOverlay] = useState<BrowseOverlay>(null);
  // Browse hands its tools to the views row of the header.
  const [toolsSlot] = useState(createToolsSlot);
  // The header leaves and returns with the top bar, whatever view has moved the content up.
  const barHidden = useBarHidden();
  const barHold = useBarHold();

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
  const libraryRef = useRef(library);
  const viewRef = useRef(view);
  useEffect(() => {
    libraryRef.current = library;
    viewRef.current = view;
  });

  // Every focusable below reports here; the keys of a list or panel are the screen's own and go
  // no further than the shell. The header is always entered from the top bar on the selected
  // segment, so it reports that one whichever of its elements had the focus.
  const track = useCallback(
    (focusKey: string) => {
      if (focusKey.startsWith(DIALOG_KEY_PREFIX)) return;
      let reported = focusKey;
      const selectedLibrary = libraryRef.current;
      // A library segment exists only with a library: the second check only narrows the type.
      if (focusKey.startsWith(LIBRARY_KEY_PREFIX) && selectedLibrary) {
        reported = libraryPillKey(selectedLibrary.id);
      } else if (
        focusKey.startsWith(VIEW_KEY_PREFIX) ||
        focusKey === SORT_PILL_KEY ||
        focusKey === FILTER_PILL_KEY
      ) {
        reported = viewPillKey(viewRef.current);
      }
      outerTracker?.(reported);
    },
    [outerTracker],
  );
  // Right from the last segment goes to Browse's sort button, not to the tool that was last used.
  const headArrow = useCallback<ArrowHandler>(
    (direction, fromKey) =>
      direction === 'right' && fromKey === viewPillKey(LIBRARY_VIEWS[LIBRARY_VIEWS.length - 1]!)
        ? moveFocusTo(SORT_PILL_KEY)
        : false,
    [],
  );

  // --- Back --------------------------------------------------------------------------------------
  const overlayBack = useRef<OverlayBack | null>(null);
  const registerOverlayBack = useCallback((handler: OverlayBack | null) => {
    overlayBack.current = handler;
  }, []);
  const overlayRef = useRef(overlay);
  useEffect(() => {
    overlayRef.current = overlay;
  });
  const severalLibraries = candidates.length > 1;
  useContentBack(() => {
    if (overlayRef.current) {
      if (!overlayBack.current?.()) setOverlay(null);
      return true;
    }
    const focused = getCurrentFocusKey();
    // Nothing of ours has the focus (the tab bar, the avatar): the shell decides.
    if (!focused || tabOfKey(focused) !== null || focused === AVATAR_KEY) return false;
    if (focused.startsWith(LIBRARY_KEY_PREFIX)) return false;
    const current = libraryRef.current;
    if (focused.startsWith(VIEW_KEY_PREFIX)) {
      if (!severalLibraries || !current) return false;
      void setFocus(libraryPillKey(current.id));
      return true;
    }
    void setFocus(viewPillKey(viewRef.current));
    return true;
  });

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
  if (libraries.isError) {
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

  let content;
  switch (view) {
    case 'recommended':
      content = (
        <RecommendedView
          key={library.id}
          library={library}
          kind={kind}
          memory={memory}
          onPlay={onPlay}
          onOpenDetail={onOpenDetail}
          onExploreSection={onExploreSection}
        />
      );
      break;
    case 'browse':
      content = (
        <BrowseView
          key={library.id}
          library={library}
          kind={kind}
          memory={memory}
          overlay={overlay}
          toolsSlot={toolsSlot}
          onOverlay={setOverlay}
          onPlay={onPlay}
          onOpenDetail={onOpenDetail}
        />
      );
      break;
    case 'collections':
      content = (
        <CollectionsView
          key={library.id}
          library={library}
          kind={kind}
          memory={memory}
          onOpenCollection={onOpenCollection}
        />
      );
      break;
  }

  return (
    <FocusTrackerContext.Provider value={track}>
      <OverlayBackContext.Provider value={registerOverlayBack}>
        <section
          className="library"
          data-testid="library-screen"
          data-kind={kind}
          // The pills the hero bleeds under: one row, or two with the library pills.
          data-pill-rows={severalLibraries ? 2 : 1}
        >
          <div className="library-head" data-away={barHidden} {...barHold}>
            {severalLibraries ? (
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
            ) : null}
            <FocusGroup
              focusKey="library-head"
              enterable
              saveLastFocusedChild={false}
              onArrow={headArrow}
              className="library-head-row"
              data-testid="library-head-row"
            >
              <PillRow
                focusKey="library-views"
                keyPrefix={VIEW_KEY_PREFIX}
                label={t('library.views')}
                items={LIBRARY_VIEWS.map((id) => ({ id, label: t(VIEW_LABELS[id]) }))}
                selected={view}
                onPick={(id) => selectView(id as LibraryView)}
                className="lib-switch"
                testId="view-pills"
              />
              <ToolsOutlet slot={toolsSlot} />
            </FocusGroup>
          </div>
          <div className="library-body">{content}</div>
        </section>
      </OverlayBackContext.Provider>
    </FocusTrackerContext.Provider>
  );
}
