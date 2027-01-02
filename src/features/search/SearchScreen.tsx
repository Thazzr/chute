import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { StartIntent } from '../../playback/resume';
import { Button } from '../../app/ui';
import {
  FocusGroup,
  focusFromPointer,
  getCurrentFocusKey,
  returnFocusTo,
  setFocus,
  type ArrowHandler,
} from '../../app/nav';
import { useContentBack } from '../../app/shell/ShellBack';
import { useBarAway } from '../../app/shell/ShellBar';
import { useT } from '../../i18n';
import {
  BoxSetCard,
  Grid,
  gridFocusKey,
  GridSkeleton,
  keepAtOrigin,
  PersonCard,
  PosterCard,
  Row,
  useArtUrl,
  useNameEpisode,
  type CatalogBoxSet,
  type CatalogItem,
  type GridProps,
  useMeasures,
} from '../../ui/media';
import { useBranding } from '../branding/queries';
import type { BoxSetTarget } from '../boxset/boxSetMemory';
import type { DetailTarget } from '../detail/detailMemory';
import { initials } from '../detail/info';
import { useItemOpener } from '../home/useItemOpener';
import { PillRow } from '../library/PillRow';
import { useSearchCapabilities } from '../library/queries';
import type { Person } from '../person/info';
import type { PersonTarget } from '../person/personMemory';
import { useRequestCards } from '../requests/cards';
import {
  useRequestAccess,
  useRequestSearch,
  requestTitleKey,
  type RequestTarget,
  type RequestTitle,
} from '../requests/queries';
import {
  blockOf,
  BOX_SET_ROW_ID,
  PEOPLE_ROW_ID,
  REQUEST_ROW_ID,
  SEARCH_GRID_ID,
  SEARCH_KEYBOARD_KEY,
  SEARCH_PILL_PREFIX,
  SEARCH_PILLS_KEY,
  SEARCH_RETRY_KEY,
  searchArrows,
  type PresentBlocks,
} from './arrows';
import {
  countLabel,
  hintText,
  LIBRARY_SEGMENTS,
  normaliseQuery,
  REQUEST_TYPES,
  resultSubtitle,
  SEGMENT_LABELS,
  SEGMENTS,
  type Segment,
} from './info';
import { Keyboard } from './Keyboard';
import { applyKey, type KeySpec } from './keys';
import {
  SEARCH_GRID,
  SEARCH_PEOPLE_VISIBLE,
  SEARCH_ROW_INSET,
  fieldShift,
  SEARCH_ROW_VISIBLE,
  rowsScrolledOut,
  type SearchZone,
} from './layout';
import { useSearchBoxSets, useSearchPeople, useSearchTitles } from './queries';
import type { SearchMemory } from './searchMemory';

export interface SearchScreenProps {
  memory: SearchMemory;
  onPlay: (item: CatalogItem, intent?: StartIntent) => void;
  onOpenDetail: (target: DetailTarget) => void;
  onOpenRequest: (target: RequestTarget) => void;
  onOpenPerson: (target: PersonTarget) => void;
  onOpenBoxSet: (target: BoxSetTarget) => void;
}

const boxSetKey = (boxSet: CatalogBoxSet) => boxSet.id;
const personKey = (person: Person) => person.id;
const titleKey = (item: CatalogItem) => item.content_id;
const NONE: readonly RequestTitle[] = [];
/** Where a card of the last list is in this one: a read in the background can add and take titles. */
const placeOf = <T,>(card: T, items: readonly (T | undefined)[], getKey: (item: T) => string) =>
  items.findIndex((item) => item !== undefined && getKey(item) === getKey(card));

interface CardContext {
  focusKey: string;
  onFocused: () => void;
}

/**
 * The content of the search screen: a query field with an on-screen keyboard on the left, and on the
 * right the segments, the box sets and people that match, the number of results and the titles.
 * Typing searches 300 ms after the last key; the keyboard keeps the focus while it does. The
 * results are a column of blocks that scrolls so the focused block is on screen: with the focus
 * in the titles the rows above them make way. Text, segment and the focused card are kept in
 * `memory`, and the results come back from the query cache, so a page opened from a result returns
 * to the same screen.
 *
 * A profile that may request titles also finds those the library does not have: in a segment of
 * their own, and in the others in a row under the last of the library's titles, or in their place
 * where the library has none for the text.
 */
export function SearchScreen({
  memory,
  onPlay,
  onOpenDetail,
  onOpenRequest,
  onOpenPerson,
  onOpenBoxSet,
}: SearchScreenProps) {
  const t = useT();
  const branding = useBranding();
  const capabilities = useSearchCapabilities();
  const { open, play, menu } = useItemOpener({ onPlay, onOpenDetail });

  const [text, setText] = useState(() => memory.query);
  const mayRequest = useRequestAccess() === 'all';
  const segments = mayRequest ? SEGMENTS : LIBRARY_SEGMENTS;
  const [picked, setPicked] = useState<Segment>(() => memory.segment);
  const segment = segments.find((id) => id === picked) ?? 'all';
  const [zone, setZone] = useState<SearchZone>('top');
  const query = normaliseQuery(text);
  const hasQuery = query !== '';

  const inLibrary = hasQuery && segment !== 'requests';
  const libraryQuery = inLibrary ? query : '';

  const titles = useSearchTitles(libraryQuery, segment);
  const boxSets = useSearchBoxSets(libraryQuery, segment);
  const people = useSearchPeople(libraryQuery, segment);
  const items = useMemo(
    () => (inLibrary && titles.data?.pages.flatMap((page) => page.items)) || [],
    [inLibrary, titles.data],
  );
  const lastPage = titles.data?.pages[titles.data.pages.length - 1];

  const searchingLibrary =
    inLibrary && (titles.capabilitiesPending || titles.isPending || titles.isPlaceholderData);
  const libraryFailed = inLibrary && titles.isError && !titles.data;
  const noTitle = inLibrary && !searchingLibrary && !libraryFailed && items.length === 0;

  const requests = useRequestSearch(mayRequest ? query : '', REQUEST_TYPES[segment]);
  // Only in their own segment do the titles of the last text stay up while the viewer types.
  const requestsKnown = !inLibrary || !(searchingLibrary || requests.searching);
  const takeGrid = !inLibrary || noTitle;
  const inGridPlace = requestsKnown && takeGrid ? requests.titles : NONE;
  const underTitles =
    requestsKnown && items.length > 0 && !titles.hasNextPage ? requests.first : NONE;
  const searching = searchingLibrary || (takeGrid && requests.searching);
  const failed = libraryFailed || (!inLibrary && requests.failed);
  const nothing = inLibrary
    ? noTitle &&
      boxSets.items.length === 0 &&
      people.items.length === 0 &&
      !boxSets.loading &&
      !people.loading
    : requests.nothing;

  // --- The text of the field: left-aligned, shifted left only when it is wider than the field ---
  const boxRef = useRef<HTMLSpanElement>(null);
  const runRef = useRef<HTMLSpanElement>(null);
  const [shift, setShift] = useState(0);
  useLayoutEffect(() => {
    const box = boxRef.current;
    const run = runRef.current;
    if (box && run) setShift(fieldShift(run.offsetWidth, box.clientWidth));
  }, [text]);

  // --- Typing ---------------------------------------------------------------------------------
  const textRef = useRef(text);
  const press = useCallback(
    (key: KeySpec) => {
      const next = applyKey(textRef.current, key);
      if (next === textRef.current) return;
      textRef.current = next;
      memory.setQuery(next);
      setText(next);
      setZone('top');
    },
    [memory],
  );
  const keyFocused = useCallback(
    (key: KeySpec) => {
      memory.rememberKey(key.id);
      // A hovered key keeps the page where it is (nav/origin.ts).
      if (!focusFromPointer()) setZone('top');
    },
    [memory],
  );
  const pickSegment = useCallback(
    (id: string) => {
      memory.setSegment(id as Segment);
      setPicked(id as Segment);
      setZone('top');
    },
    [memory],
  );
  const inTop = useCallback(() => {
    if (!focusFromPointer()) setZone('top');
  }, []);
  const inGrid = useCallback(() => {
    if (!focusFromPointer()) setZone('grid');
  }, []);
  const inFoot = useCallback(() => {
    if (!focusFromPointer()) setZone('foot');
  }, []);

  // --- Arrow keys and Back ----------------------------------------------------------------------
  const present: PresentBlocks = {
    pills: hasQuery,
    boxSets: boxSets.items.length > 0,
    people: people.items.length > 0,
    grid: items.length > 0 || inGridPlace.length > 0,
    requests: underTitles.length > 0,
    retry: failed,
  };
  const presentRef = useRef(present);
  useLayoutEffect(() => {
    presentRef.current = present;
  });
  const arrows = useCallback<ArrowHandler>(
    (direction, fromKey) => searchArrows(() => presentRef.current, segments)(direction, fromKey),
    [segments],
  );

  // Titles to request can leave while one has the focus (the library has the last of them now, or the
  // profile may no longer request): from the row it goes to the titles above, from the grid to the pills.
  const requestBlock = inGridPlace.length > 0 ? 'grid' : underTitles.length > 0 ? 'requests' : null;
  const shownBlock = useRef(requestBlock);
  useEffect(() => {
    const left = shownBlock.current;
    shownBlock.current = requestBlock;
    if (left === null || left === requestBlock || blockOf(getCurrentFocusKey()) !== left) return;
    returnFocusTo(...(left === 'requests' ? [gridFocusKey(SEARCH_GRID_ID)] : []), SEARCH_PILLS_KEY);
  }, [requestBlock]);

  useContentBack(() => {
    const focused = getCurrentFocusKey();
    const block = focused ? blockOf(focused) : null;
    // From the results to the keyboard; from the keyboard the shell's rule applies.
    if (block === null || block === 'keyboard') return false;
    void setFocus(SEARCH_KEYBOARD_KEY);
    return true;
  });

  // --- Opening a result --------------------------------------------------------------------------
  const latest = useRef({ open, play, onOpenPerson, onOpenBoxSet });
  useLayoutEffect(() => {
    latest.current = { open, play, onOpenPerson, onOpenBoxSet };
  });
  const openTitle = useCallback((item: CatalogItem) => latest.current.open(item), []);
  const playTitle = useCallback((item: CatalogItem) => latest.current.play(item), []);
  const openBoxSet = useCallback(
    (boxSet: CatalogBoxSet) =>
      latest.current.onOpenBoxSet({
        boxSetId: boxSet.id,
        libraryId: boxSet.library_id,
        boxSetTitle: boxSet.title,
        backdropUrl: boxSet.backdrop_url,
      }),
    [],
  );
  const openPerson = useCallback(
    (person: Person) =>
      latest.current.onOpenPerson({ personId: person.id, personName: person.name }),
    [],
  );
  const artUrl = useArtUrl('poster');
  const renderBoxSet = useCallback(
    (boxSet: CatalogBoxSet, ctx: CardContext) => (
      <BoxSetCard
        boxSet={boxSet}
        focusKey={ctx.focusKey}
        onFocused={ctx.onFocused}
        onOpen={openBoxSet}
      />
    ),
    [openBoxSet],
  );
  const renderPerson = useCallback(
    (person: Person, ctx: CardContext) => (
      <PersonCard
        name={person.name}
        photo={person.photo_url}
        thumbhash={person.photo_thumbhash}
        initials={initials(person.name)}
        compact
        focusKey={ctx.focusKey}
        onFocused={ctx.onFocused}
        onOpen={() => openPerson(person)}
      />
    ),
    [openPerson],
  );
  const nameEpisode = useNameEpisode();
  const renderTitle = useCallback(
    (item: CatalogItem, ctx: CardContext) => (
      <PosterCard
        grid
        item={item}
        subtitle={resultSubtitle(item, t, nameEpisode)}
        focusKey={ctx.focusKey}
        onFocused={ctx.onFocused}
        onOpen={openTitle}
        onPlay={playTitle}
        onHold={menu}
      />
    ),
    [openTitle, playTitle, menu, t, nameEpisode],
  );

  const requestGridCards = useRequestCards({ onOpenDetail, onOpenRequest }, 'grid');
  const requestRowCards = useRequestCards({ onOpenDetail, onOpenRequest });
  const followInRow = useCallback(
    (title: RequestTitle) => placeOf(title, underTitles, requestTitleKey),
    [underTitles],
  );

  // --- The results column -----------------------------------------------------------------------
  const requestKey = `${query}|${segment}`;
  const offset = useMeasures().rowsHeight(
    rowsScrolledOut(zone, boxSets.items.length > 0, people.items.length > 0),
  );
  useBarAway(offset > 0);
  let count = '';
  if (searching) count = t('search.searching');
  else if (noTitle && inGridPlace.length > 0) count = t('search.requestable');
  else if (lastPage && items.length > 0 && zone !== 'foot') {
    count = countLabel(lastPage.total, lastPage.total_exact, t);
  }

  const gridOf = <T,>(
    read: Pick<
      typeof titles | typeof requests,
      'hasNextPage' | 'isFetchingNextPage' | 'dataUpdatedAt' | 'fetchNextPage'
    >,
    cards: Pick<GridProps<T>, 'items' | 'getKey' | 'artUrl' | 'renderCard' | 'foot'>,
  ) => (
    <Grid
      key={requestKey}
      gridId={SEARCH_GRID_ID}
      {...cards}
      hasMore={read.hasNextPage}
      loadingMore={read.isFetchingNextPage}
      answeredAt={read.dataUpdatedAt}
      // A read under way is not cut off: after a request it brings the title's new state.
      onLoadMore={() => void read.fetchNextPage({ cancelRefetch: false })}
      memory={memory.indices}
      follow={(card) => placeOf(card, cards.items, cards.getKey)}
      layout={SEARCH_GRID}
      onGridFocused={inGrid}
      atFoot={zone === 'foot'}
    />
  );
  const hint = (
    <div className="search-hint" data-testid="search-hint">
      <h2 className="search-hint-title">
        {segment === 'requests'
          ? t('search.hint.titleRequests')
          : t('search.hint.title', { server: branding.serverName })}
      </h2>
      <p className="note">{t(hintText(segment, capabilities.data))}</p>
    </div>
  );

  let body = null;
  if (searching && items.length === 0 && inGridPlace.length === 0) {
    body = <GridSkeleton layout={SEARCH_GRID} />;
  } else if (failed) {
    body = (
      <div className="search-message" role="alert" data-testid="search-error">
        <p className="error">{t('search.error')}</p>
        <Button
          focusKey={SEARCH_RETRY_KEY}
          onClick={() => void (inLibrary ? titles : requests).refetch()}
        >
          {t('common.retry')}
        </Button>
      </div>
    );
  } else if (inGridPlace.length > 0) {
    body = gridOf(requests, { items: inGridPlace, ...requestGridCards });
  } else if (nothing) {
    body = (
      <div className="search-message" data-testid="search-empty">
        <h2 className="search-message-title">{t('search.empty.title')}</h2>
        <p className="note">{t('search.empty.text')}</p>
      </div>
    );
  } else if (items.length > 0) {
    body = gridOf(titles, {
      items,
      getKey: titleKey,
      artUrl,
      renderCard: renderTitle,
      foot:
        underTitles.length > 0 ? (
          <Row
            rowId={REQUEST_ROW_ID}
            title={t('search.requests')}
            shape="poster"
            items={underTitles}
            {...requestRowCards}
            memory={memory.indices}
            follow={followInRow}
            inset={SEARCH_ROW_INSET}
            visibleCards={SEARCH_ROW_VISIBLE}
            onRowFocused={inFoot}
          />
        ) : null,
    });
  } else if (!inLibrary) {
    body = hint;
  }

  const results = hasQuery ? (
    <>
      <PillRow
        focusKey={SEARCH_PILLS_KEY}
        keyPrefix={SEARCH_PILL_PREFIX}
        label={t('search.segments')}
        items={segments.map((id) => ({ id, label: t(SEGMENT_LABELS[id]) }))}
        selected={segment}
        onPick={pickSegment}
        onFocused={inTop}
        className="search-pills"
        testId="search-segments"
      />
      <div className="search-scroll" data-transform-scrolled="page" onScroll={keepAtOrigin}>
        <div
          className="search-page"
          data-testid="search-page"
          style={{ transform: `translateY(${-offset}px)` }}
        >
          {boxSets.items.length > 0 ? (
            <Row
              key={`boxsets|${requestKey}`}
              rowId={BOX_SET_ROW_ID}
              title={t('search.boxSets')}
              shape="poster"
              items={boxSets.items}
              getKey={boxSetKey}
              memory={memory.indices}
              inset={SEARCH_ROW_INSET}
              visibleCards={SEARCH_ROW_VISIBLE}
              onRowFocused={inTop}
              renderCard={renderBoxSet}
            />
          ) : null}
          {people.items.length > 0 ? (
            <Row
              key={`people|${requestKey}`}
              rowId={PEOPLE_ROW_ID}
              title={t('search.people')}
              shape="person"
              items={people.items}
              getKey={personKey}
              memory={memory.indices}
              inset={SEARCH_ROW_INSET}
              visibleCards={SEARCH_PEOPLE_VISIBLE}
              onRowFocused={inTop}
              renderCard={renderPerson}
            />
          ) : null}
          <p className="search-count" role="status" data-testid="search-count">
            {count}
          </p>
          {body}
        </div>
      </div>
    </>
  ) : (
    hint
  );

  return (
    <FocusGroup
      focusKey="search-content"
      enterable
      className="search"
      onArrow={arrows}
      data-testid="search"
    >
      <div className="search-left">
        <div className="search-field" data-testid="search-field" aria-label={t('search.field')}>
          <span ref={boxRef} className="search-field-inner">
            <span
              ref={runRef}
              className="search-run"
              data-testid="search-run"
              style={{ transform: `translateX(${-shift}px)` }}
            >
              {text === '' ? (
                <>
                  <span className="search-caret is-first" aria-hidden="true" />
                  <span className="search-placeholder">{t('search.placeholder')}</span>
                </>
              ) : (
                <>
                  <span className="search-text" data-testid="search-text">
                    {text}
                  </span>
                  <span className="search-caret" aria-hidden="true" />
                </>
              )}
            </span>
          </span>
        </div>
        <Keyboard startKey={memory.lastKey ?? 'a'} onPress={press} onFocused={keyFocused} />
      </div>
      <div className="search-results" data-testid="search-results">
        {results}
      </div>
    </FocusGroup>
  );
}
