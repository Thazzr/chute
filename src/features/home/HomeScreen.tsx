import { useMemo, useState } from 'react';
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
  type CatalogItem,
  type FocusIndexMemory,
} from '../../ui/media';
import type { DetailTarget } from '../detail/detailMemory';
import { collectionTarget, type CollectionTarget } from '../library/targets';
import type { TVChannel, TVHomeRow } from '../live/capabilities';
import { LiveHero, OnNowRow } from '../live/home/LiveRow';
import { useLiveRows, withLiveRows } from '../live/home/rows';
import { HERO_KEY } from './Carousel';
import { useCatalogRows, type CatalogStackRow } from './catalogRows';
import { useDedupedSections } from './dedupe';
import { featuredSlides, firstFeatured } from './featured';
import { Hero, HeroSkeleton, useFocusedRowCard, type Featured } from './Hero';
import { useHomeLayout, withLayout } from './layout';
import { ROW_ITEM_LIMIT, useFeaturedSection, useHomeSections, type HomeSection } from './queries';
import { RowStack, useRowStack } from './RowStack';
import { useItemOpener } from './useItemOpener';

/** With a featured carousel the first rows show under the hero, so they stay mounted. */
const CAROUSEL_ROWS = 3;

function rowFrom(section: HomeSection, titleOf: (section: HomeSection) => string): CatalogStackRow {
  // The server cuts the rows already; the client holds the line when it did not.
  const items = section.items.slice(0, ROW_ITEM_LIMIT);
  return {
    id: section.id,
    title: titleOf(section),
    shape: sectionCardShape(section.section_type),
    items,
    hasMore: section.has_more === true || section.total_count > items.length,
    collections: section.collections?.length ? section.collections : undefined,
  };
}

/** A row without cards, such as an empty section, is not shown at all. */
const hasCards = (row: { items: readonly unknown[]; collections?: readonly unknown[] }) =>
  row.items.length > 0 || row.collections !== undefined;

const NO_SECTIONS: readonly HomeSection[] = [];

export interface HomeScreenProps {
  /** Only present when the profile has On Now rows. */
  onLive?: (row: TVHomeRow, channel?: TVChannel) => void;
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
  onLive,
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
    else if (featuredQuery.isLoadingError) {
      featured = {
        kind: 'error',
        text: 'hero.failed',
        onRetry: () => void featuredQuery.refetch(),
      };
    } else if (slides.length > 0) {
      featured = { kind: 'slides', slides, onPlay: play, onOpen: open };
    }
  }

  const live = useLiveRows(!!onLive);
  const read = query.data ?? NO_SECTIONS;
  // Home is not sent a section without cards: only the layout knows where an On Now row after one
  // stands. Read before one is missing, so that no row leaves when its section loses its last card.
  const layout = useHomeLayout(live.some(({ row }) => row.after !== null));
  const served = useMemo(() => withLayout(read, layout.data ?? NO_SECTIONS), [read, layout.data]);

  // A card a row above shows is dropped from the section types the recipes mark. A row that loses all
  // its cards is not drawn.
  const sections = useDedupedSections(served);
  const catalog = useMemo(
    () =>
      sections
        .filter((section) => section.id !== featuredId)
        .map((section) => rowFrom(section, titleOf)),
    [sections, titleOf, featuredId],
  );

  const rows = useMemo(() => {
    // A row after a section that is not there comes with the layout, or at the top when that cannot
    // be read, instead of moving there.
    const placed = layout.isFetched
      ? live
      : live.filter(({ row }) => row.after === null || read.some(({ id }) => id === row.after));
    // An On Now row can stand after a section without cards, so those go only once it has its place.
    return withLiveRows(catalog, placed).filter(hasCards);
  }, [catalog, live, read, layout.isFetched]);
  const { activeRow, offset, stack } = useRowStack(rows, rowMemory);
  const { focusedCard, cardFocused, collectionFocused, liveFocused } = useFocusedRowCard(rows);
  // Whether the focus is on something in the rows (not in the hero or above it).
  const [focusInRows, setFocusInRows] = useState(false);
  const focusWithin = useKeyFocusWithin(setFocusInRows);
  // The last row can go while the focus is on loan from it (nav/lentFocus.ts): nobody is there then.
  const inRows = focusInRows && rows.length > 0;
  // The stage moves up while the focus is in the rows, so the top bar leaves with it.
  useBarAway(inRows);
  const card = useMemo(() => {
    if (focusedCard) return focusedCard;

    const row = rows[activeRow];
    if (!row) return null;
    const index = rowMemory.get(row.id) ?? 0;
    if ('row' in row) return { live: row.items[index] ?? row.items[0] };
    const collection = row.collections?.[index] ?? row.collections?.[0];
    if (collection) return { collection };
    const item = row.items[index] ?? row.items[0];
    return item ? { item, shape: row.shape } : null;
  }, [focusedCard, rows, activeRow, rowMemory]);
  // With a featured section the hero shows a card only while the focus is in the rows; and the
  // rows then sit where the focused row is, else at their first row, just under the hero.
  const carouselMode = featured !== null && !inRows;
  const heroCard = carouselMode ? null : card;

  const catalogRow = useCatalogRows({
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
  } else if (query.isLoadingError) {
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
          item={heroCard && 'item' in heroCard ? (heroCard.item ?? null) : null}
          collection={heroCard && 'collection' in heroCard ? heroCard.collection : undefined}
          wide={!!heroCard && 'shape' in heroCard && heroCard.shape === 'landscape'}
          featured={featured}
        >
          {heroCard && 'live' in heroCard && heroCard.live ? (
            <LiveHero item={heroCard.live} />
          ) : null}
        </Hero>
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
            renderRow={(row, place) =>
              'row' in row
                ? onLive && (
                    <OnNowRow {...place} live={row} onLive={onLive} onCardFocused={liveFocused} />
                  )
                : catalogRow(row, place)
            }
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
