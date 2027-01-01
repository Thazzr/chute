import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Search, SlidersHorizontal, Star } from 'lucide-react';
import type { components } from '../../../api/generated/schema';
import {
  FocusGroup,
  focusFromPointer,
  getCurrentFocusKey,
  returnFocusTo,
  moveFocusTo,
  type ArrowHandler,
} from '../../../app/nav';
import { useNotify } from '../../../app/notice';
import { useContentBack } from '../../../app/shell/ShellBack';
import { Button } from '../../../app/ui';
import { useLanguage, useT } from '../../../i18n';
import { nextScrollIndex, useActiveRow } from '../../../ui/media';
import { useProfileSetting } from '../../settings/profileSettings';
import { FilterDialog, SearchDialog, SlotDialog, type Selection } from './GuideDialogs';
import { GuideRows, GuideSkeleton, Highlights, ROWS, FAVORITE, guideKey } from './GuideRows';
import { guideClock, halfHour, listings, slotAt, type Line, type Slot } from './listings';
import { SPAN, rowFilter, useFavorite, useListings, type Channel, type Filter } from './queries';
import './guide.css';

type TV = components['schemas'];
interface Props {
  onTune: (target: { channel: Channel; initialFilter: Filter }) => void;
  initialFilter?: Pick<TV['TVHomeRow'], 'source' | 'collection_id' | 'group'>;
  capabilities?: TV['TVCapabilities'];
}

type Panel = 'filters' | 'search' | { channel: Channel; slot: Slot };

function initialSelection(source: Props['initialFilter']): Selection {
  if (!source || source.source === 'favorites') return { filter: {} };
  return { filter: rowFilter(source), label: source.group };
}

export function LiveGuide({ onTune, initialFilter, capabilities }: Props) {
  const t = useT();
  const lang = useLanguage();
  const notify = useNotify();
  const [full, setFull] = useState(!initialFilter);
  const [favorites, setFavorites] = useState(initialFilter?.source === 'favorites');
  const [selection, setSelection] = useState(() => initialSelection(initialFilter));
  const [search, setSearch] = useState('');
  const [panel, setPanel] = useState<Panel>();
  const [time, setTime] = useState(Date.now);
  const [windowStart, setWindowStart] = useState(() => halfHour(Date.now()));
  const [following, setFollowing] = useState(true);
  const [advance, setAdvance] = useState<{ start: number; channelId: string; last: boolean }>();
  const start = full ? windowStart : undefined;
  const filter = { ...selection.filter, favorites_only: favorites || undefined };
  const query = useListings(filter, search, start);
  const { rows, end } = useMemo(() => listings(query.data?.pages ?? []), [query.data]);
  const page = query.data?.pages[0];
  const timeFormat = useProfileSetting('ui.time_format').value;
  const clock = useMemo(() => page && guideClock(page, lang, timeFormat), [page, lang, timeFormat]);
  const now = page ? Date.parse(page.server_time) + Math.max(0, time - page.received) : time;
  const [activeRow, focusRow] = useActiveRow(rows, () => 0);
  const { hasNextPage, isFetching, isFetchNextPageError, fetchNextPage } = query;
  const advancing = advance !== undefined && advance.start === start;
  const destination = advancing ? rows.findIndex((row) => row.id === advance.channelId) : -1;
  const seeking = advancing && destination < 0 && hasNextPage && !isFetchNextPageError;
  const target = advancing && !seeking ? Math.max(0, destination) : -1;
  const active = target < 0 ? activeRow : target;
  const [column, setColumn] = useState(-1);
  const [scroll, setScroll] = useState(0);
  const top = Math.min(
    target < 0 ? scroll : nextScrollIndex(scroll, target, ROWS, rows.length),
    Math.max(0, rows.length - ROWS),
  );
  const line = rows[active];
  const col =
    destination >= 0 && line
      ? advance?.last
        ? line.slots.length - 1
        : 0
      : line && line.slots[column]
        ? column
        : line
          ? slotAt(line, now)
          : 0;
  const slot = line?.slots[col];
  const hasFilter = Object.keys(selection.filter).length > 0;
  const favorite = useFavorite((channel) => {
    // An unfavorited channel leaves the filtered grid. Keep the focus on a visible neighbor
    // or on the filter itself, unless the viewer already moved elsewhere.
    if (
      !favorites ||
      !channel.favorite ||
      !line ||
      line.id !== channel.id ||
      getCurrentFocusKey() !== guideKey(line, FAVORITE)
    )
      return;
    const neighbor = rows[active + 1] ?? rows[active - 1];
    returnFocusTo(neighbor ? guideKey(neighbor, FAVORITE) : 'live-favorites');
  });

  // The server gives the time at receipt. Between refreshes only the elapsed time on the TV counts.
  useEffect(() => {
    const timer = setInterval(() => setTime(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);
  if (
    full &&
    following &&
    page &&
    (now < windowStart || now >= end) &&
    halfHour(now) !== windowStart
  ) {
    setWindowStart(halfHour(now));
  }

  useEffect(() => {
    const seekingChannel = seeking && getCurrentFocusKey() === 'live-full';
    if (
      hasNextPage &&
      !isFetching &&
      !isFetchNextPageError &&
      (seekingChannel || top + ROWS + 3 >= rows.length)
    ) {
      void fetchNextPage();
    }
  }, [hasNextPage, isFetching, isFetchNextPageError, fetchNextPage, seeking, top, rows.length]);

  const handoffRow = rows[target];
  const handoff =
    target < 0 || query.isPending
      ? undefined
      : handoffRow?.slots.length
        ? guideKey(handoffRow, advance?.last ? handoffRow.slots.length - 1 : 0)
        : 'live-guide-retry';
  useEffect(() => {
    if (!advance || !handoff) return;
    // A cached window can commit in the same key event as the move to the toolbar.
    // Wait one task for that move to settle; cached cells need not mount again.
    const timer = setTimeout(() => {
      if (getCurrentFocusKey() === 'live-full') moveFocusTo(handoff);
      setAdvance(undefined);
    }, 0);
    return () => clearTimeout(timer);
  }, [advance, handoff]);

  const close = () => setPanel(undefined);
  useContentBack(() => {
    if (panel) {
      close();
      return true;
    }
    return false;
  });

  function resetPosition() {
    setAdvance(undefined);
    focusRow(0);
    setColumn(-1);
    setScroll(0);
  }
  function jump(at?: number, channelId?: string, last = false) {
    setAdvance(
      at !== undefined && channelId !== undefined ? { start: at, channelId, last } : undefined,
    );
    setWindowStart(at ?? halfHour(now));
    setFollowing(at === undefined);
    setColumn(-1);
  }
  function setView(showFull: boolean) {
    if (full === showFull) return;
    resetPosition();
    setFull(showFull);
    jump();
  }
  function focus(index: number, column: number) {
    focusRow(index);
    setColumn(column);
    if (!focusFromPointer()) setScroll(nextScrollIndex(top, index, ROWS, rows.length));
  }
  function tune(channel: Channel) {
    if (channel.unplayable) notify(t('live.guide.unsupported'));
    else onTune({ channel, initialFilter: filter });
  }
  function choose(row: Line, slot: Slot) {
    if (row.channel.unplayable) return notify(t('live.guide.unsupported'));
    if (!slot.program && !slot.block) return notify(t('live.guide.unavailable'));
    if (full && (slot.start > now || slot.end <= now)) setPanel({ channel: row.channel, slot });
    else tune(row.channel);
  }
  const tools = [
    'live-full',
    'live-now',
    'live-favorites',
    'live-filter',
    'live-search',
    ...(full ? ['live-earlier', 'live-today', 'live-later'] : []),
  ];
  const arrows: ArrowHandler = (direction, key) => {
    const at = tools.indexOf(key);
    if (advance) setAdvance(undefined);
    if (direction === 'up') return false;
    if (direction === 'down') {
      if (line) return moveFocusTo(guideKey(line, col));
      return moveFocusTo('live-guide-retry');
    }
    const target = tools[at + (direction === 'right' ? 1 : -1)];
    return target ? moveFocusTo(target) : true;
  };

  return (
    <div className="live-guide">
      <FocusGroup
        className="live-guide-tools"
        focusKey="live-tools"
        enterable
        saveLastFocusedChild
        preferredChildFocusKey={full ? 'live-full' : 'live-now'}
        onArrow={arrows}
      >
        <Button focusKey="live-full" aria-pressed={full} onClick={() => setView(true)}>
          {t('live.guide.full')}
        </Button>
        <Button focusKey="live-now" aria-pressed={!full} onClick={() => setView(false)}>
          {t('live.guide.now')}
        </Button>
        <Button
          focusKey="live-favorites"
          aria-label={t('live.guide.favorites')}
          aria-pressed={favorites}
          onClick={() => {
            setFavorites(!favorites);
            resetPosition();
          }}
        >
          <Star size={29} fill={favorites ? 'currentColor' : 'none'} aria-hidden="true" />
        </Button>
        <Button
          focusKey="live-filter"
          aria-label={t('live.guide.filters')}
          aria-pressed={hasFilter}
          onClick={() => setPanel('filters')}
        >
          <SlidersHorizontal size={26} aria-hidden="true" />
          <span className="live-guide-label">
            {(hasFilter && selection.label) || t('live.guide.filters')}
          </span>
        </Button>
        <Button
          focusKey="live-search"
          aria-label={t('live.guide.search')}
          aria-pressed={!!search}
          onClick={() => setPanel('search')}
        >
          <Search size={28} aria-hidden="true" />
          {search ? <span className="live-guide-label">{search}</span> : null}
        </Button>
        {full ? (
          <>
            <Button
              className="live-guide-earlier"
              focusKey="live-earlier"
              aria-label={t('live.guide.earlier')}
              onClick={() => jump(windowStart - SPAN)}
            >
              <ChevronLeft size={34} aria-hidden="true" />
            </Button>
            <Button focusKey="live-today" onClick={() => jump()}>
              {t('live.guide.current')}
            </Button>
            <Button
              focusKey="live-later"
              aria-label={t('live.guide.later')}
              onClick={() => jump(Number.isFinite(end) ? end : windowStart + SPAN)}
            >
              <ChevronRight size={34} aria-hidden="true" />
            </Button>
          </>
        ) : null}
      </FocusGroup>
      <div className="live-guide-summary">
        {line && slot && clock ? <Highlights line={line} slot={slot} clock={clock} /> : null}
      </div>
      {query.isPending ? (
        <GuideSkeleton full={full} />
      ) : !line || !clock ? (
        <div className="live-guide-message">
          <p role={query.isError ? 'alert' : 'status'}>
            {query.isError ? t('live.guide.failed') : t('live.guide.empty')}
          </p>
          <Button focusKey="live-guide-retry" onClick={() => void query.refetch()}>
            {t('common.retry')}
          </Button>
        </div>
      ) : (
        <GuideRows
          rows={rows}
          top={top}
          active={active}
          start={start}
          end={end}
          now={now}
          clock={clock}
          onFocus={focus}
          onFavorite={(channel) => {
            if (!favorite.isPending) favorite.mutate(channel);
          }}
          onTune={tune}
          onSlot={choose}
          onAdvance={(row) => {
            const next = Number.isFinite(end) && end > windowStart ? end : windowStart + SPAN;
            // Keep a mounted focus target while the grid is replaced by its loading state.
            moveFocusTo('live-full');
            jump(next, row.id);
          }}
          onRetreat={
            windowStart > halfHour(now)
              ? (row) => {
                  moveFocusTo('live-full');
                  jump(windowStart - SPAN, row.id, true);
                }
              : undefined
          }
          onMore={() => {
            if (hasNextPage && !isFetching) void fetchNextPage();
          }}
        />
      )}
      {isFetchNextPageError || query.isRefetchError || query.isFetchingNextPage ? (
        <div role="status" className="live-guide-status">
          {isFetchNextPageError
            ? t('live.guide.moreError')
            : query.isRefetchError
              ? t('live.guide.failed')
              : t('live.guide.loading')}
        </div>
      ) : null}
      {panel === 'filters' ? (
        <FilterDialog
          selection={selection}
          modes={capabilities?.supported_modes ?? ['scheduled', 'live']}
          onClose={close}
          onPick={(next) => {
            setSelection(next);
            resetPosition();
            close();
          }}
        />
      ) : null}
      {panel === 'search' ? (
        <SearchDialog
          value={search}
          onClose={close}
          onSearch={(value) => {
            setSearch(value);
            resetPosition();
            close();
          }}
        />
      ) : null}
      {typeof panel === 'object' && clock ? (
        <SlotDialog channel={panel.channel} slot={panel.slot} clock={clock} onClose={close} />
      ) : null}
    </div>
  );
}
