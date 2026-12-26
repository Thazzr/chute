import { ChevronLeft, ChevronRight, Library } from 'lucide-react';
import { memo, useCallback, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  FocusGroup,
  Focusable,
  focusFromPointer,
  getCurrentFocusKey,
  isInside,
  setFocus,
  stackArrows,
} from '../../app/nav';
import { useNotify, useRefreshNotice } from '../../app/notice';
import { useContentBack } from '../../app/shell/ShellBack';
import { useBarAway } from '../../app/shell/ShellBar';
import { useSilo } from '../../app/SiloContext';
import { Button } from '../../app/ui';
import { useLanguage, useT, type MessageKey } from '../../i18n';
import type { TimeFormat } from '../../i18n/clock';
import { formatDayHeading, formatDayRange, formatShortWeekday } from '../../i18n/dates';
import {
  CARD_SIZE,
  captionOffset,
  Row,
  rowFocusKey,
  RowSkeleton,
  useMeasures,
  useMediaUrl,
  useRowWindow,
  WIDE_CAPTION_HEIGHT,
  type CardContext,
  type CardMetrics,
  type FocusIndexMemory,
} from '../../ui/media';
import type { DetailTarget } from '../detail/detailMemory';
import { PanelList } from '../library/PanelList';
import { PillRow } from '../library/PillRow';
import { useLibraries } from '../library/queries';
import { parseDate } from '../person/info';
import { useProfileSetting } from '../settings/profileSettings';
import { CalendarCard } from './CalendarCard';
import type { CalendarMemory } from './calendarMemory';
import {
  CALENDAR_FILTERS,
  storeChoice,
  storedChoice,
  type CalendarChoice,
  type CalendarFilter,
} from './choice';
import { deviceTimeZone, useCalendarWeek, type CalendarEvent } from './queries';
import { addDays, dayIn, weekDays, weekOf } from './week';

/** Each preset's pill, and what a week without entries says under it. */
const PRESETS: Record<CalendarFilter, { label: MessageKey; empty: MessageKey }> = {
  following: { label: 'calendar.preset.following', empty: 'calendar.empty.following' },
  trending: { label: 'calendar.preset.trending', empty: 'calendar.empty.trending' },
  everything: { label: 'calendar.preset.all', empty: 'calendar.empty.all' },
};

const WEEK_KEY = 'calendar-week';
/** The row of the presets and the library choice. */
const FILTERS_KEY = 'calendar-filters';
const PRESETS_KEY = 'calendar-presets';
const LIBRARY_KEY = 'calendar-library';
/** The row of the choice that stands for every library. */
const ALL_LIBRARIES = 'all';
const DAYS_KEY = 'calendar-days';
const RETRY_KEY = 'calendar-retry';
/** By its place in the week, so the focus stays on a weekday while the weeks change. */
const dayKey = (index: number) => `calendar-day:${index}`;

/** A row's poster card with a third caption line, for the time of an airing. */
const CARD: CardMetrics = {
  ...CARD_SIZE.poster,
  captionOffset: captionOffset('poster'),
  captionHeight: WIDE_CAPTION_HEIGHT,
  gap: 20,
};

const eventKey = (event: CalendarEvent) => event.content_id;

/** The entries of one day. Memoised, as its props stay the same while the focus is in another row. */
const DayRow = memo(function DayRow({
  date,
  title,
  events,
  memory,
  timeFormat,
  mounted,
  prefetchRow,
  onOpen,
  onFocused,
}: {
  date: string;
  title: string;
  events: CalendarEvent[];
  memory: FocusIndexMemory;
  timeFormat: TimeFormat;
  mounted: boolean;
  prefetchRow: boolean;
  onOpen: (target: DetailTarget) => void;
  onFocused: (date: string) => void;
}) {
  const url = useMediaUrl();
  const artUrl = useCallback((event: CalendarEvent) => url(event.poster_url), [url]);
  const renderCard = useCallback(
    (event: CalendarEvent, { focusKey, onFocused: onCardFocused }: CardContext) => (
      <CalendarCard
        event={event}
        timeFormat={timeFormat}
        focusKey={focusKey}
        onOpen={onOpen}
        onFocused={onCardFocused}
      />
    ),
    [timeFormat, onOpen],
  );
  return (
    <Row
      rowId={date}
      title={title}
      shape="poster"
      metrics={CARD}
      items={events}
      getKey={eventKey}
      renderCard={renderCard}
      artUrl={artUrl}
      memory={memory}
      mounted={mounted}
      prefetchRow={prefetchRow}
      onRowFocused={() => onFocused(date)}
    />
  );
});

/**
 * The Calendar tab: one week of releases and airings, Monday to Sunday. The controls stand over one
 * row per day that has entries. With the focus in the rows the page moves up to the focused one
 * (by a transform) and the controls leave with the top bar.
 */
export function CalendarScreen({
  memory,
  onOpenDetail,
}: {
  memory: CalendarMemory;
  onOpenDetail: (target: DetailTarget) => void;
}) {
  const t = useT();
  const notify = useNotify();
  const lang = useLanguage();
  const dateFormat = useProfileSetting('ui.date_format').value;
  const timeFormat = useProfileSetting('ui.time_format').value;
  const today = dayIn(deviceTimeZone());
  const [week, setWeek] = useState(() => memory.week ?? weekOf(today));
  const goToWeek = (monday: string) => {
    memory.rememberWeek(monday);
    setWeek(monday);
  };

  const profileId = useSilo().session.get()?.profileId ?? '';
  const [choice, setChoice] = useState(() => storedChoice(profileId));
  const choose = (patch: Partial<CalendarChoice>) => {
    const next = { ...choice, ...patch };
    storeChoice(profileId, next);
    // Other entries: every row starts at its first one.
    memory.cards.clear();
    setChoice(next);
  };
  const [listOpen, setListOpen] = useState(false);
  const libraries = useLibraries();
  // With one library there is nothing to choose, and a chosen one that is gone stands for all.
  const choices = libraries.data && libraries.data.length > 1 ? libraries.data : [];
  const library = choices.find(({ id }) => id === choice.libraryId);
  const shown = { filter: choice.filter, libraryId: library?.id ?? null };
  const read = useCalendarWeek(week, shown, {
    ready: choice.libraryId === null || !libraries.isPending,
  });
  const { data, isPending, refetch } = read;
  useRefreshNotice(read, t('calendar.refreshFailed'));

  const days = useMemo(() => weekDays(week), [week]);
  const rows = useMemo(
    () =>
      days
        .map((date) => ({ date, events: data?.find((day) => day.date === date)?.items ?? [] }))
        .filter(({ events }) => events.length > 0),
    [days, data],
  );

  // The day whose row the page stands at; null while it stands at the controls.
  const [at, setAt] = useState(memory.row);
  const standAt = useCallback(
    (date: string | null) => {
      memory.rememberRow(date);
      setAt(date);
    },
    [memory],
  );
  const activeRow = rows.findIndex(({ date }) => date === at);
  const away = activeRow >= 0;
  useBarAway(away);
  const { rowHeight } = useMeasures();
  const mountedRows = useRowWindow(Math.max(0, activeRow), rows.length);
  const toControls = useCallback(() => standAt(null), [standAt]);
  const rowFocused = useCallback(
    (date: string) => {
      // A hovered card keeps the page where it is.
      if (!focusFromPointer()) standAt(date);
    },
    [standAt],
  );

  // Back leaves step by step: the list, then the rows for their day, then (the shell's rule) the
  // controls for the tab.
  useContentBack(() => {
    if (listOpen) {
      setListOpen(false);
      return true;
    }
    const focused = getCurrentFocusKey();
    const row = rows.find(({ date }) => isInside(focused, rowFocusKey(date)));
    if (row) void setFocus(dayKey(days.indexOf(row.date)));
    return row !== undefined;
  });

  const headingOf = (date: string) => formatDayHeading(parseDate(date)!, lang, dateFormat);
  const goToDay = (date: string) => {
    if (!rows.some((row) => row.date === date)) {
      // Before the week has answered nobody knows.
      if (data) notify(t('calendar.nothingFor', { date: headingOf(date) }));
      return;
    }
    // The row's cards may not be mounted yet, and the focus needs them there.
    flushSync(() => standAt(date));
    void setFocus(rowFocusKey(date));
  };

  return (
    <FocusGroup
      focusKey="calendar"
      enterable
      preferredChildFocusKey={WEEK_KEY}
      className="calendar"
      data-testid="calendar"
      onArrow={stackArrows([
        FILTERS_KEY,
        WEEK_KEY,
        DAYS_KEY,
        ...rows.map(({ date }) => rowFocusKey(date)),
      ])}
    >
      <div className="calendar-head" data-away={away}>
        <div className="calendar-top">
          <h1>{t('calendar.title')}</h1>
          <FocusGroup
            focusKey={FILTERS_KEY}
            enterable
            saveLastFocusedChild={false}
            preferredChildFocusKey={PRESETS_KEY}
            className="browse-tools calendar-filters"
          >
            <PillRow
              focusKey={PRESETS_KEY}
              keyPrefix="calendar-preset:"
              label={t('calendar.presetLabel')}
              items={CALENDAR_FILTERS.map((id) => ({ id, label: t(PRESETS[id].label) }))}
              selected={choice.filter}
              onPick={(id) => choose({ filter: id as CalendarFilter })}
              onFocused={toControls}
              className="lib-switch"
              testId="calendar-presets"
            />
            {choices.length > 0 ? (
              <Focusable
                focusKey={LIBRARY_KEY}
                className="btn lib-tool"
                aria-haspopup="menu"
                onFocused={toControls}
                onClick={() => setListOpen(true)}
              >
                <Library className="lib-tool-icon" size={26} />
                <span className="lib-tool-name">{library?.name ?? t('calendar.allLibraries')}</span>
              </Focusable>
            ) : null}
          </FocusGroup>
        </div>
        <div className="calendar-panel">
          <FocusGroup focusKey={WEEK_KEY} enterable className="calendar-week">
            <Button
              focusKey="calendar-previous"
              aria-label={t('calendar.previousWeek')}
              onFocused={toControls}
              onClick={() => goToWeek(addDays(week, -7))}
            >
              <ChevronLeft size={36} aria-hidden="true" />
            </Button>
            <p className="calendar-range" data-testid="calendar-range">
              {formatDayRange(parseDate(week)!, parseDate(days[6])!, lang, dateFormat)}
            </p>
            <Button
              focusKey="calendar-next"
              aria-label={t('calendar.nextWeek')}
              onFocused={toControls}
              onClick={() => goToWeek(addDays(week, 7))}
            >
              <ChevronRight size={36} aria-hidden="true" />
            </Button>
            <Button
              focusKey="calendar-today"
              onFocused={toControls}
              onClick={() => goToWeek(weekOf(today))}
            >
              {t('calendar.today')}
            </Button>
          </FocusGroup>
          <FocusGroup
            focusKey={DAYS_KEY}
            enterable
            preferredChildFocusKey={dayKey(Math.max(0, days.indexOf(today)))}
            className="calendar-days"
          >
            {days.map((date, index) => {
              const { day } = parseDate(date)!;
              const weekday = formatShortWeekday(parseDate(date)!, lang);
              const filled = rows.some((row) => row.date === date);
              return (
                <Button
                  key={index}
                  focusKey={dayKey(index)}
                  className="calendar-day"
                  aria-label={t(filled ? 'calendar.dayWithEntries' : 'calendar.day', {
                    weekday,
                    day,
                  })}
                  aria-current={date === today ? 'date' : undefined}
                  onFocused={toControls}
                  onClick={() => goToDay(date)}
                >
                  <span className="calendar-weekday">{weekday}</span>
                  <span>{day}</span>
                  {filled ? <span className="calendar-dot" /> : null}
                </Button>
              );
            })}
          </FocusGroup>
        </div>
      </div>
      {isPending ? (
        <div role="status" aria-label={t('home.grid.loading')} data-testid="calendar-loading">
          <RowSkeleton shape="poster" metrics={CARD} />
          <RowSkeleton shape="poster" metrics={CARD} />
        </div>
      ) : !data ? (
        <div className="library-message" role="alert" data-testid="calendar-error">
          <p className="error">{t('calendar.error')}</p>
          <Button
            focusKey={RETRY_KEY}
            onClick={() => {
              // The button leaves while the week is read again.
              void setFocus(DAYS_KEY);
              void refetch();
            }}
          >
            {t('common.retry')}
          </Button>
        </div>
      ) : rows.length === 0 ? (
        <div className="library-message" data-testid="calendar-empty">
          <p className="note">{t(PRESETS[choice.filter].empty)}</p>
        </div>
      ) : (
        <div
          // Another choice has other entries: its rows start anew.
          key={JSON.stringify(shown)}
          className="calendar-rows"
          // At a row, the rows also take the place of the controls, which have left.
          style={{
            transform: away
              ? `translateY(calc(${-activeRow * rowHeight(CARD)}px - var(--calendar-head)))`
              : 'translateY(0px)',
          }}
        >
          {rows.map(({ date, events }, index) => (
            <DayRow
              key={date}
              date={date}
              title={
                date === today ? `${t('calendar.today')} · ${headingOf(date)}` : headingOf(date)
              }
              events={events}
              memory={memory.cards}
              timeFormat={timeFormat}
              mounted={mountedRows.has(index)}
              prefetchRow={index === mountedRows.above || index === mountedRows.below}
              onOpen={onOpenDetail}
              onFocused={rowFocused}
            />
          ))}
        </div>
      )}
      {listOpen ? (
        <PanelList
          id="library"
          heading={t('calendar.libraryHeading')}
          rows={[{ id: ALL_LIBRARIES, name: t('calendar.allLibraries') }, ...choices].map(
            ({ id, name }) => ({
              id,
              label: name,
              current: id === (library?.id ?? ALL_LIBRARIES),
              onChoose: () => {
                setListOpen(false);
                choose({ libraryId: id === ALL_LIBRARIES ? null : id });
              },
            }),
          )}
          mark="✓"
        />
      ) : null}
    </FocusGroup>
  );
}
