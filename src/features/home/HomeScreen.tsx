import { useCallback, useMemo, useState } from 'react';
import type { StartIntent } from '../../playback/resume';
import { useBarAway } from '../../app/shell/ShellBar';
import { Button } from '../../app/ui';
import { FocusGroup, stackArrows, useKeyFocusWithin } from '../../app/nav';
import { useT } from '../../i18n';
import { useSectionTitle } from '../../i18n/sectionTitle';
import {
  keepAtOrigin,
  RowSkeleton,
  rowFocusKey,
  sectionCardShape,
  type CardShape,
  type CatalogItem,
  type FocusIndexMemory,
  type SectionCollection,
} from '../../ui/media';
import type { DetailTarget } from '../detail/detailMemory';
import { collectionTarget, type CollectionTarget } from '../library/targets';
import { HERO_KEY } from './Carousel';
import { useCatalogRows, type CatalogStackRow } from './catalogRows';
import { useDedupedSections } from './dedupe';
import { featuredSlides, firstFeatured } from './featured';
import { Hero, HeroSkeleton, type Featured, type FocusedRowCard } from './Hero';
import { ROW_ITEM_LIMIT, useFeaturedSection, useHomeSections, type HomeSection } from './queries';
import { RowStack, useRowStack } from './RowStack';
import { useItemOpener } from './useItemOpener';

/** With a featured carousel the first rows show under the hero, so they stay mounted. */
const CAROUSEL_ROWS = 3;

function rowFrom(
  section: HomeSection,
  titleOf: (section: HomeSection) => string,
): CatalogStackRow | null {
  // The server cuts the rows already; the client holds the line when it did not.
  const items = section.items.slice(0, ROW_ITEM_LIMIT);
  const collections = section.collections?.length ? section.collections : undefined;
  // An empty section is not shown at all.
  if (items.length === 0 && !collections) return null;
  return {
    id: section.id,
    title: titleOf(section),
    shape: sectionCardShape(section.section_type),
    items,
    hasMore: section.has_more === true || section.total_count > items.length,
    collections,
  };
}

const NO_SECTIONS: readonly HomeSection[] = [];

export interface HomeScreenProps {
  /** Where each row's focus was when Home was last shown; it outlives this screen. */
  rowMemory: FocusIndexMemory;
  onPlay: (item: CatalogItem, intent?: StartIntent) => void;
  /** Opens the detail page of a movie or series (or of the series of an episode). */
  onOpenDetail: (target: DetailTarget) => void;
  /** "Explore all" of a row: opens its full list. */
  onExploreSection: (section: { id: string; title: string }) => void;
  /** Opens the page of a collection, a card of a row of collections. */
  onOpenCollection: (target: CollectionTarget) => void;
}

/**
 * The Home tab: a hero over the server's sections as rows of cards. The hero is the carousel of
 * the layout's first featured section (which is not a row) while the focus is in the hero or
 * above it, and shows the card that has the focus while the focus is in the rows; a layout
 * without a featured section has the card mode only. Rows come in server order; an empty section
 * is hidden. The rows scroll with a transform so the focused row sits just below the hero, and only
 * the rows around it have cards mounted.
 */
export function HomeScreen({
  rowMemory,
  onPlay,
  onOpenDetail,
  onExploreSection,
  onOpenCollection,
}: HomeScreenProps) {
  const t = useT();
  const titleOf = useSectionTitle();
  const { query } = useHomeSections();
  const { open, play, menu } = useItemOpener({ onPlay, onOpenDetail });

  // The first featured section is the hero's carousel, read on its own; it is no row.
  const featuredId = query.data ? firstFeatured(query.data)?.id : undefined;
  const featuredQuery = useFeaturedSection(featuredId);
  const slides = useMemo(
    () => (featuredQuery.data ? featuredSlides(featuredQuery.data) : []),
    [featuredQuery.data],
  );
  let featured: Featured | null = null;
  if (featuredId !== undefined) {
    if (featuredQuery.isPending) featured = { kind: 'loading' };
    else if (featuredQuery.isError) {
      featured = {
        kind: 'error',
        text: 'hero.failed',
        onRetry: () => void featuredQuery.refetch(),
      };
    } else if (slides.length > 0) {
      featured = { kind: 'slides', slides, onPlay: play, onOpen: open };
    }
  }

  // A card a row above shows is dropped from the section types the recipes mark. A row that loses all
  // its cards is not drawn.
  const sections = useDedupedSections(query.data ?? NO_SECTIONS);
  const rows = useMemo(
    () =>
      sections.flatMap((section) => {
        if (section.id === featuredId) return [];
        const row = rowFrom(section, titleOf);
        return row ? [row] : [];
      }),
    [sections, titleOf, featuredId],
  );

  const { activeRow, offset, stack } = useRowStack(rows, rowMemory);
  const [focusedCard, setFocusedCard] = useState<FocusedRowCard | null>(null);
  // Whether the focus is on something in the rows (not in the hero or above it).
  const [focusInRows, setFocusInRows] = useState(false);
  const focusWithin = useKeyFocusWithin(setFocusInRows);
  // The last row can go while the focus is on loan from it (nav/lentFocus.ts): nobody is there then.
  const inRows = focusInRows && rows.length > 0;
  // The stage moves up while the focus is in the rows, so the top bar leaves with it.
  useBarAway(inRows);
  const card = useMemo((): FocusedRowCard | null => {
    if (focusedCard) return focusedCard;
    // Before the first focus: the card the memory points at, else the first one.
    const row = rows[activeRow];
    if (!row) return null;
    const index = rowMemory.get(row.id) ?? 0;
    const collection = row.collections?.[index] ?? row.collections?.[0];
    if (collection) return { collection };
    const item = row.items[index] ?? row.items[0];
    return item ? { item, shape: row.shape } : null;
  }, [focusedCard, rows, activeRow, rowMemory]);
  // With a featured section the hero shows a card only while the focus is in the rows; and the
  // rows then sit where the focused row is, else at their first row, just under the hero.
  const carouselMode = featured !== null && !inRows;
  const heroCard = carouselMode ? null : card;

  const cardFocused = useCallback(
    (item: CatalogItem, shape: CardShape) => setFocusedCard({ item, shape }),
    [],
  );
  const collectionFocused = useCallback(
    (collection: SectionCollection) => setFocusedCard({ collection }),
    [],
  );
  const renderRow = useCatalogRows({
    onOpen: open,
    onPlay: play,
    onHoldCard: menu,
    onExploreAll: (id, title) => onExploreSection({ id, title }),
    onOpenCollection: (collection) => onOpenCollection(collectionTarget(collection)),
    onCardFocused: cardFocused,
    onCollectionFocused: collectionFocused,
  });

  let body;
  if (query.isPending) {
    body = (
      <div role="status" aria-label={t('home.loading')} data-testid="home-loading">
        <HeroSkeleton />
        <div className="home-rows">
          <RowSkeleton shape="landscape" />
          <RowSkeleton shape="poster" />
          <RowSkeleton shape="poster" />
        </div>
      </div>
    );
  } else if (query.isError && !query.data) {
    body = (
      <div className="home-message" role="alert" data-testid="home-error">
        <p className="error">{t('home.error')}</p>
        <Button focusKey="home-retry" onClick={() => void query.refetch()}>
          {t('common.retry')}
        </Button>
      </div>
    );
  } else if (rows.length === 0 && featured === null) {
    body = (
      <div className="home-message" data-testid="home-empty">
        <h2 className="section-title">{t('home.empty.title')}</h2>
        <p className="note">{t('home.empty.text')}</p>
      </div>
    );
  } else {
    body = (
      <FocusGroup
        focusKey="home-stack"
        enterable
        saveLastFocusedChild
        className="home-stage"
        data-rows={inRows}
        // Up and Down between the hero and the first row; from there on the rows decide.
        onArrow={stackArrows([
          ...(featured?.kind === 'slides' || featured?.kind === 'error' ? [HERO_KEY] : []),
          ...rows.slice(0, 1).map((row) => rowFocusKey(row.id)),
        ])}
      >
        <Hero
          item={heroCard?.item ?? null}
          collection={heroCard?.collection}
          wide={heroCard?.shape === 'landscape'}
          featured={featured}
        />
        <div
          className="home-rows"
          // Focus can scroll an overflow-hidden box on its own; the transform is the only scroll.
          onScroll={keepAtOrigin}
          data-transform-scrolled="page"
        >
          <RowStack
            stack={stack}
            focusKey="home-rows"
            className="home-rows-inner"
            onFocusWithin={focusWithin}
            style={{ transform: `translateY(${carouselMode ? 0 : -offset}px)` }}
            // With a carousel the first rows show under the hero.
            keepFirst={featured !== null ? CAROUSEL_ROWS : 0}
            renderRow={renderRow}
          />
        </div>
      </FocusGroup>
    );
  }

  return (
    <section
      className="home"
      data-testid="home"
      data-featured={featured !== null || query.isPending}
    >
      {body}
    </section>
  );
}
