import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type RefObject,
} from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import {
  FocusGroup,
  Focusable,
  FocusTrackerContext,
  doesFocusableExist,
  getCurrentFocusKey,
  isInside,
  moveFocusTo,
  setFocus,
  useBackHandler,
  type ArrowHandler,
} from '../../app/nav';
import { Screen } from '../../app/ui';
import { useT, type MessageKey } from '../../i18n';
import { useSectionTitle } from '../../i18n/sectionTitle';
import { keepAtOrigin } from '../../ui/media/scroll';
import { useTextScale } from '../../ui/textScale';
import { ChoiceDialog } from '../detail/ChoiceDialog';
import { firstFeatured } from '../home/featured';
import { PillRow } from '../library/PillRow';
import { librariesOfKind, useLibraries } from '../library/queries';
import { useTVCapabilities } from '../live/capabilities';
import { readFailed } from '../settings/libraries';
import { useRowScroll } from '../settings/rowScroll';
import { ActionRow, ReadFailed, SaveFailed, ShowHidePills } from '../settings/settingsRows';
import { BANNER_KEY, BannerRow, BannerRowSkeleton } from './BannerRow';
import { isOnNow, isSection, type PageRow } from './onNow';
import { HOME_PAGE, usePageRows, useRowsSaving } from './queries';

const PAGES_KEY = 'arrange-pages';
const LIST_KEY = 'arrange-rows';
const RESET_KEY = 'arrange-reset';
const RETRY_KEY = 'arrange-retry';
const pillKey = (page: string) => `${PAGES_KEY}-${page}`;
const rowKey = (id: string) => `arrange-row-${id}`;

const NO_ROWS: readonly PageRow[] = [];

/** The profile has added the row itself. */
const isOwn = (row: PageRow) => (isOnNow(row) ? row.own : row.is_custom);

/** The rows with one of them taken out and put in at the index `to`. */
function withRowAt(rows: readonly PageRow[], id: string, to: number): PageRow[] {
  const others = rows.filter((row) => row.id !== id);
  const moved = rows.filter((row) => row.id === id);
  return [...others.slice(0, to), ...moved, ...others.slice(to)];
}

/**
 * The screen that arranges the rows of Home and of every library with a tab for the profile. OK on a
 * pill shows that page's rows. A carried row keeps the focus, and nothing else on the screen can be
 * used until it is put down.
 */
export function HomeRowsScreen() {
  const t = useT();
  const { isSaving } = useRowsSaving();
  const libraries = librariesOfKind(useLibraries().data ?? [], 'movie', 'series');
  const [picked, setPicked] = useState(HOME_PAGE);
  const [carried, setCarried] = useState<string | null>(null);
  const pages = [
    { id: HOME_PAGE, label: t('shell.tab.home') },
    ...libraries.map(({ id, name }) => ({ id, label: name })),
  ];
  const page = pages.find(({ id }) => id === picked) ?? pages[0]!;
  // A library that left the list takes its page with it, and does not bring it back.
  if (page.id !== picked) setPicked(page.id);
  const hasLiveTV = !!useTVCapabilities();
  const onNow = page.id === HOME_PAGE && hasLiveTV;
  /** What the page shows next takes the focus: when the screen opens, and when what had it is gone. */
  const claimsRef = useRef(true);
  // The pointer takes the focus with its movement and with its press. The carried row keeps it.
  const keepFocus = carried !== null && {
    onMouseMoveCapture: (e: MouseEvent) => e.stopPropagation(),
    onMouseDown: (e: MouseEvent) => e.preventDefault(),
  };
  return (
    <Screen title={t('settings.homeRows.title')} testId="arrange-screen" className="arrange">
      <FocusGroup
        focusKey="arrange-page"
        className="arrange-page"
        data-carrying={carried !== null}
        // The list is entered on its first row; from the pills the banner above it comes first.
        onArrow={(direction, fromKey) =>
          direction === 'down' &&
          isInside(fromKey, PAGES_KEY) &&
          doesFocusableExist(BANNER_KEY) &&
          moveFocusTo(BANNER_KEY)
        }
        onClickCapture={(e) => {
          // No control of the screen does anything while a write runs.
          if (isSaving()) e.stopPropagation();
        }}
        {...keepFocus}
      >
        {libraries.length > 0 ? (
          <PillRow
            focusKey={PAGES_KEY}
            keyPrefix={pillKey('')}
            label={t('settings.homeRows.pages')}
            items={pages}
            selected={page.id}
            onPick={(id) => {
              if (carried !== null) return;
              claimsRef.current = false;
              setPicked(id);
            }}
            testId={PAGES_KEY}
          />
        ) : null}
        {/* A page of its own each, and for Home with and without Live TV: what one has read, carries,
            failed to save or scrolled to ends with it. */}
        <ArrangePage
          key={`${page.id} ${onNow}`}
          page={page.id}
          onNow={onNow}
          name={page.label}
          claimsRef={claimsRef}
          carried={carried}
          onCarry={setCarried}
        />
      </FocusGroup>
    </Screen>
  );
}

/**
 * The rows of one page. OK on a row picks it up, Up and Down carry it, OK puts it down and saves, Back
 * puts it back. Show, Hide and a new banner save at once.
 */
function ArrangePage({
  page,
  onNow,
  name,
  claimsRef,
  carried,
  onCarry,
}: {
  page: string;
  /** The On Now rows of Live TV are among its rows. */
  onNow: boolean;
  name: string;
  claimsRef: RefObject<boolean>;
  carried: string | null;
  onCarry: (id: string | null) => void;
}) {
  const t = useT();
  const { saving } = useRowsSaving();
  const { query, failed, arrange, reset } = usePageRows(page, onNow);
  const { innerRef, offset, reveal } = useRowScroll();
  /** The rows in an order that is not saved: while one is carried, and until its save has ended. */
  const [moved, setMoved] = useState<readonly PageRow[] | null>(null);
  const [asking, setAsking] = useState(false);
  const saved = query.data?.rows ?? NO_ROWS;
  const rows = moved ?? saved;
  // The server does not tell whether the profile has changed anything of its On Now rows.
  const canReset = (query.data?.saved.length ?? 0) > 0 || saved.some(isOnNow);
  const busy = saving || carried !== null;
  const sections = rows.filter(isSection);
  const shown = sections.filter((row) => !row.hidden);
  const banner = firstFeatured(shown);
  // The line of a row that was deleted elsewhere stands at the first one.
  const failedRow =
    failed?.outdated && !rows.some(({ id }) => id === failed.step) ? rows[0]?.id : failed?.step;

  // Whatever is drawn anew can move the focused row: it is carried, a line above it came or grew, the
  // pills arrived, or the text has another size.
  useTextScale();
  useLayoutEffect(() => reveal(getCurrentFocusKey()));

  let entry: string | undefined;
  if (readFailed(query)) entry = RETRY_KEY;
  else if (rows.length > 0 || canReset) entry = LIST_KEY;
  useEffect(() => {
    if (entry === undefined) return;
    const at = getCurrentFocusKey();
    const onOtherPill = isInside(at, PAGES_KEY) && at !== pillKey(page);
    if (claimsRef.current && !onOtherPill) void setFocus(entry);
  }, [entry, page, claimsRef]);
  // A layout effect, so that the elements that go are still known.
  useLayoutEffect(() => {
    if (entry === undefined) return;
    return () => {
      claimsRef.current = !isInside(getCurrentFocusKey(), PAGES_KEY);
    };
  }, [entry, claimsRef]);

  // A page that goes takes the row it carries with it.
  useLayoutEffect(() => () => onCarry(null), [onCarry]);

  const putBack = () => {
    onCarry(null);
    setMoved(null);
  };

  useBackHandler(carried === null ? undefined : putBack);

  const putDown = (id: string, order: readonly PageRow[]) => {
    if (order.every((row, index) => row.id === saved[index]?.id)) {
      putBack();
      return;
    }
    onCarry(null);
    setMoved(order);
    arrange(id, order, () => setMoved(null));
  };

  const press = (id: string, index: number) => {
    if (carried === null) onCarry(id);
    // Another row than the carried one is only ever pressed with the pointer.
    else putDown(carried, carried === id ? rows : withRowAt(rows, carried, index));
  };

  const setHidden = (row: PageRow, hidden: boolean) => {
    if (carried !== null || row.hidden === hidden) return;
    arrange(
      row.id,
      rows.map((other) => (other === row ? { ...row, hidden } : other)),
    );
  };

  const setBanner = (id: string | undefined) =>
    arrange(
      'banner',
      // A hidden row keeps its choice for when it is shown again.
      rows.map((row) => (row.hidden || isOnNow(row) ? row : { ...row, featured: row.id === id })),
    );

  const stops = [
    [PAGES_KEY],
    [BANNER_KEY],
    ...rows.map(({ id }) => [rowKey(id), `${rowKey(id)}-show`, `${rowKey(id)}-hide`]),
    ...(canReset ? [[RESET_KEY]] : []),
  ];
  // Every press is decided here: past an end the focus stays.
  const onArrow: ArrowHandler = (direction, fromKey) => {
    const step = direction === 'up' || direction === 'left' ? -1 : 1;
    const vertical = direction === 'up' || direction === 'down';
    if (carried !== null) {
      const to = rows.findIndex((row) => row.id === carried) + step;
      if (vertical && to >= 0) setMoved(withRowAt(rows, carried, to));
      return true;
    }
    const line = stops.findIndex((keys) => keys.includes(fromKey));
    const column = stops[line]!.indexOf(fromKey);
    const next = stops[line + step];
    const target = vertical ? (next?.[column] ?? next?.[0]) : stops[line]![column + step];
    if (target !== undefined) moveFocusTo(target);
    return true;
  };

  let body;
  if (entry === RETRY_KEY) {
    body = (
      <ReadFailed
        text={t('settings.homeRows.error')}
        focusKey={RETRY_KEY}
        nextKey={LIST_KEY}
        onRetry={() => void query.refetch()}
      />
    );
  } else if (query.isPending) {
    body = (
      <div className="settings-pane" role="status" aria-label={t('settings.homeRows.loading')}>
        <BannerRowSkeleton />
        {[1, 2, 3, 4, 5, 6].map((n) => (
          <RowSkeleton key={n} />
        ))}
      </div>
    );
  } else {
    body = (
      <FocusTrackerContext.Provider value={reveal}>
        <FocusGroup
          focusKey={LIST_KEY}
          // Nothing in it could take the focus of an empty page.
          enterable={entry === LIST_KEY}
          saveLastFocusedChild={false}
          preferredChildFocusKey={rows[0] && rowKey(rows[0].id)}
          onArrow={onArrow}
          className="settings-pane"
          // Focus can scroll an overflow-hidden box on its own; the transform is the only scroll.
          onScroll={keepAtOrigin}
          data-transform-scrolled="page"
          data-testid={LIST_KEY}
        >
          <div
            ref={innerRef}
            className="settings-rows"
            style={{ transform: `translateY(${-offset}px)` }}
          >
            {sections.length > 0 ? (
              <BannerRow
                shown={shown}
                banner={banner}
                busy={busy}
                failed={failed?.step === 'banner'}
                onPick={setBanner}
              />
            ) : null}
            {rows.map((row, index) => (
              <div key={row.id} className="settings-row arrange-item">
                <ArrangeRow
                  row={row}
                  banner={row === banner}
                  carried={row.id === carried}
                  busy={busy}
                  saving={saving}
                  onPress={() => press(row.id, index)}
                  onHide={(hidden) => setHidden(row, hidden)}
                />
                {failed && row.id === failedRow ? (
                  <SaveFailed text={failed.outdated ? 'settings.homeRows.changed' : undefined} />
                ) : null}
              </div>
            ))}
            {canReset ? (
              <div className="settings-row arrange-reset">
                <ActionRow
                  focusKey={RESET_KEY}
                  settingKey={LIST_KEY}
                  label={t('settings.homeRows.reset')}
                  saving={busy}
                  failed={failed?.step === 'reset'}
                  onPress={() => {
                    if (carried === null) setAsking(true);
                  }}
                />
              </div>
            ) : null}
          </div>
        </FocusGroup>
      </FocusTrackerContext.Provider>
    );
  }

  let hint: MessageKey = 'settings.homeRows.how';
  if (query.data && rows.length === 0) hint = 'settings.homeRows.none';
  else if (carried !== null) hint = 'settings.homeRows.carrying';

  return (
    <>
      {entry === RETRY_KEY ? null : (
        <p className="settings-hint" role="status" data-testid="arrange-hint">
          {t(hint, { page: name })}
        </p>
      )}
      {body}
      {asking ? (
        <ResetDialog
          own={rows.filter(isOwn).length}
          onConfirm={reset}
          onClose={() => setAsking(false)}
        />
      ) : null}
    </>
  );
}

/** One row of the page: the surface that picks it up, with its title and what applies to it, and the pills. */
function ArrangeRow({
  row,
  banner,
  carried,
  busy,
  saving,
  onPress,
  onHide,
}: {
  row: PageRow;
  /** It is the page's banner; the flag alone does not make it one. */
  banner: boolean;
  carried: boolean;
  /** Its pills can do nothing now: a write runs, or a row is carried. */
  busy: boolean;
  saving: boolean;
  onPress: () => void;
  onHide: (hidden: boolean) => void;
}) {
  const t = useT();
  const titleOf = useSectionTitle();
  const key = rowKey(row.id);
  const onNow = t('home.live.onNow');
  const title = isOnNow(row) ? row.title || onNow : titleOf(row);
  const notes = [
    row.hidden && t('settings.library.hidden'),
    banner && t('settings.homeRows.featured'),
    isOwn(row) && t('settings.homeRows.custom'),
    isOnNow(row) && title !== onNow && onNow,
    isOnNow(row) && !row.available && t('settings.homeRows.unavailable'),
  ].filter(Boolean);
  return (
    <div className="arrange-row" data-hidden={row.hidden} data-carried={carried}>
      <Focusable
        focusKey={key}
        className="btn arrange-surface"
        aria-pressed={carried}
        aria-disabled={saving}
        data-testid={key}
        onClick={onPress}
      >
        <span className="arrange-text">
          <span id={`${key}-title`} className="arrange-title">
            {title}
          </span>
          {notes.length > 0 ? <span className="arrange-notes">{notes.join(' · ')}</span> : null}
        </span>
        {carried ? (
          <span className="arrange-arrows" aria-hidden="true">
            <ArrowUp size={36} />
            <ArrowDown size={36} />
          </span>
        ) : null}
      </Focusable>
      <div
        className="settings-choices"
        role="radiogroup"
        aria-labelledby={`${key}-title`}
        aria-busy={saving}
      >
        <ShowHidePills id={key} hidden={row.hidden} busy={busy} onPick={onHide} />
      </div>
    </div>
  );
}

/** A stand-in for one row while the list loads, from the classes and the labels of the real one. */
function RowSkeleton() {
  const t = useT();
  return (
    <div className="settings-row arrange-item skeleton" aria-hidden="true">
      <div className="arrange-row">
        <span className="btn arrange-surface">
          <span className="skeleton-line skeleton-line-text" />
        </span>
        <div className="settings-choices">
          <span className="btn choice">{t('settings.library.show')}</span>
          <span className="btn choice">{t('settings.library.hide')}</span>
        </div>
      </div>
    </div>
  );
}

/** The question before the profile's changes are deleted; it opens on the answer that changes nothing. */
function ResetDialog({
  own,
  onConfirm,
  onClose,
}: {
  /** How many rows of the profile's own go with them. */
  own: number;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const text = [t('settings.homeRows.reset.text')];
  if (own > 0) {
    text.push(
      t(own === 1 ? 'settings.homeRows.reset.custom.one' : 'settings.homeRows.reset.custom', {
        count: own,
      }),
    );
  }
  return (
    <ChoiceDialog
      testId="arrange-reset-dialog"
      label={t('settings.homeRows.reset.title')}
      title={t('settings.homeRows.reset.title')}
      description={text.join(' ')}
      choices={[
        { key: 'arrange-reset-keep', label: t('settings.homeRows.reset.keep'), onSelect: onClose },
        {
          key: 'arrange-reset-confirm',
          label: t('settings.homeRows.reset'),
          onSelect: () => {
            onClose();
            onConfirm();
          },
        },
      ]}
      onClose={onClose}
    />
  );
}
