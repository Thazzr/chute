import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { StartIntent } from '../../playback/resume';
import { useBarAway } from '../../app/shell/ShellBar';
import { Button } from '../../app/ui';
import { FocusGroup, focusFromPointer, stackArrows, useKeyFocusWithin } from '../../app/nav';
import { useT } from '../../i18n';
import { useSectionTitle } from '../../i18n/sectionTitle';
import {
  CatalogRow,
  keepAtOrigin,
  RowSkeleton,
  rowFocusKey,
  rowHeight,
  sectionCardShape,
  type CardShape,
  type CatalogItem,
  type FocusIndexMemory,
  useActiveRow,
  useRowWindow,
} from '../../ui/media';
import type { DetailTarget } from '../detail/detailMemory';
import { HERO_KEY } from './Carousel';
import { useDedupedSections } from './dedupe';
import { featuredSlides, firstFeatured } from './featured';
import { Hero, HeroSkeleton, type Featured } from './Hero';
import { ROW_ITEM_LIMIT, useFeaturedSection, useHomeSections, type HomeSection } from './queries';
import { useItemOpener } from './useItemOpener';

/** With a featured carousel the first rows show under the hero, so they stay mounted. */
const CAROUSEL_ROWS = 3;
const LAST_ROW_KEY = 'home:last-row';

interface RowModel {
  id: string;
  title: string;
  shape: CardShape;
  items: CatalogItem[];
  hasMore: boolean;
}

function rowFrom(section: HomeSection, titleOf: (section: HomeSection) => string): RowModel | null {
  // The server cuts the rows already; the client holds the line when it did not.
  const items = section.items.slice(0, ROW_ITEM_LIMIT);
  // An empty section is not shown at all.
  if (items.length === 0) return null;
  return {
    id: section.id,
    title: titleOf(section),
    shape: sectionCardShape(section.section_type),
    items,
    hasMore: section.has_more === true || section.total_count > items.length,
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
}

/**
 * The Home tab: a hero over the server's sections as rows of cards. The hero is the carousel of
 * the layout's first featured section (which is not a row) while the focus is in the hero or
 * above it, and shows the card that has the focus while the focus is in the rows; a layout
 * without a featured section has the card mode only. Rows come in server order; an empty section
 * is hidden. The rows scroll with a transform so the focused row sits just below the hero, and only
 * the rows around it have cards mounted.
 */
export function HomeScreen({ rowMemory, onPlay, onOpenDetail, onExploreSection }: HomeScreenProps) {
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

  const [activeRow, setFocusedRow] = useActiveRow(rows, () => rowMemory.get(LAST_ROW_KEY) ?? 0);
  const [focusedCard, setFocusedCard] = useState<{ item: CatalogItem; shape: CardShape } | null>(
    null,
  );
  // Whether the focus is on something in the rows (not in the hero or above it).
  const [focusInRows, setFocusInRows] = useState(false);
  const focusWithin = useKeyFocusWithin(setFocusInRows);
  // The last row can go while the focus is on loan from it (nav/lentFocus.ts): nobody is there then.
  const inRows = focusInRows && rows.length > 0;
  // The stage moves up while the focus is in the rows, so the top bar leaves with it.
  useBarAway(inRows);
  // The rows that have cards; the others are an empty strip of the same height.
  const mountedRows = useRowWindow(activeRow, rows.length);
  const card = useMemo(() => {
    if (focusedCard) return focusedCard;
    // Before the first focus: the card the memory points at, else the first one.
    const row = rows[activeRow];
    const item = row ? (row.items[rowMemory.get(row.id) ?? 0] ?? row.items[0]) : undefined;
    return row && item ? { item, shape: row.shape } : null;
  }, [focusedCard, rows, activeRow, rowMemory]);
  // With a featured section the hero shows a card only while the focus is in the rows; and the
  // rows then sit where the focused row is, else at their first row, just under the hero.
  const carouselMode = featured !== null && !inRows;
  const heroCard = carouselMode ? null : card;

  const offset = carouselMode
    ? 0
    : rows.slice(0, activeRow).reduce((sum, row) => sum + rowHeight(row.shape), 0);

  const openRef = useRef(open);
  const playRef = useRef(play);
  const exploreRef = useRef(onExploreSection);
  useEffect(() => {
    openRef.current = open;
    playRef.current = play;
    exploreRef.current = onExploreSection;
  });
  // The rows are skipped while their props are the same, so what they get must not change when
  // the focus moves: these handlers are stable and read the latest screen state when called.
  const openCard = useCallback((item: CatalogItem) => openRef.current(item), []);
  const playCardKey = useCallback((item: CatalogItem) => playRef.current(item), []);
  const exploreRow = useCallback(
    (id: string, title: string) => exploreRef.current({ id, title }),
    [],
  );
  const rowFocused = useCallback(
    (index: number) => {
      // The page scrolls to the focused row; a hovered card keeps the page where it is.
      if (!focusFromPointer()) setFocusedRow(index);
      rowMemory.set(LAST_ROW_KEY, index);
    },
    [rowMemory, setFocusedRow],
  );
  const cardFocused = useCallback(
    (item: CatalogItem, shape: CardShape) => setFocusedCard({ item, shape }),
    [],
  );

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
        // Up and Down go from the hero to the rows and from row to row by index.
        onArrow={stackArrows([
          ...(featured?.kind === 'slides' || featured?.kind === 'error' ? [HERO_KEY] : []),
          ...rows.map((row) => rowFocusKey(row.id)),
        ])}
      >
        <Hero
          item={heroCard?.item ?? null}
          wide={heroCard?.shape === 'landscape'}
          featured={featured}
        />
        <div
          className="home-rows"
          // Focus can scroll an overflow-hidden box on its own; the transform is the only scroll.
          onScroll={keepAtOrigin}
          data-transform-scrolled="page"
        >
          <FocusGroup
            focusKey="home-rows"
            // The last row can go while it has the focus: the hero takes it then, not an empty box.
            enterable={rows.length > 0}
            saveLastFocusedChild
            preferredChildFocusKey={rows[activeRow] ? rowFocusKey(rows[activeRow].id) : undefined}
            className="home-rows-inner"
            onFocusWithin={focusWithin}
            style={{ transform: `translateY(${-offset}px)` }}
          >
            {rows.map((row, index) => {
              // With a carousel the first rows stay mounted too: they show under the hero.
              const near = mountedRows.has(index) || (featured !== null && index < CAROUSEL_ROWS);
              return (
                <CatalogRow
                  key={row.id}
                  rowId={row.id}
                  title={row.title}
                  shape={row.shape}
                  items={row.items}
                  hasMore={row.hasMore}
                  memory={rowMemory}
                  mounted={near}
                  prefetchRow={index === mountedRows.above || index === mountedRows.below}
                  rowIndex={index}
                  onOpen={openCard}
                  onPlay={playCardKey}
                  onHoldCard={menu}
                  onExploreAll={exploreRow}
                  onRowFocused={rowFocused}
                  onCardFocused={cardFocused}
                />
              );
            })}
          </FocusGroup>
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
