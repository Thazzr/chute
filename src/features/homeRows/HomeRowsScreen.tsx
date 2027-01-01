import { useLayoutEffect, useState, type MouseEvent } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import {
  FocusGroup,
  Focusable,
  FocusTrackerContext,
  getCurrentFocusKey,
  moveFocusTo,
  type ArrowHandler,
} from '../../app/nav';
import { Screen } from '../../app/ui';
import { useT, type MessageKey } from '../../i18n';
import { useSectionTitle } from '../../i18n/sectionTitle';
import { keepAtOrigin } from '../../ui/media/scroll';
import { useTextScale } from '../../ui/textScale';
import { ChoiceDialog } from '../detail/ChoiceDialog';
import { readFailed } from '../settings/libraries';
import { useRowScroll } from '../settings/rowScroll';
import { ActionRow, ReadFailed, SaveFailed, ShowHidePills } from '../settings/settingsRows';
import { useHomeRows, type HomeRow } from './queries';

const LIST_KEY = 'arrange-rows';
const RESET_KEY = 'arrange-reset';
const rowKey = (id: string) => `arrange-row-${id}`;

const NO_ROWS: readonly HomeRow[] = [];

/** The rows with one of them taken out and put in at the index `to`. */
function withRowAt(rows: readonly HomeRow[], id: string, to: number): HomeRow[] {
  const others = rows.filter((row) => row.id !== id);
  const moved = rows.filter((row) => row.id === id);
  return [...others.slice(0, to), ...moved, ...others.slice(to)];
}

/**
 * The page that arranges the rows of Home for the profile. OK on a row picks it up, Up and Down carry
 * it, OK puts it down and saves, Back puts it back. The carried row keeps the focus, and nothing else
 * on the page can be used until it is put down. Show and Hide save at once.
 */
export function HomeRowsScreen() {
  const t = useT();
  const { query, saving, isSaving, failed, arrange, reset } = useHomeRows();
  const { innerRef, offset, reveal } = useRowScroll();
  const [carried, setCarried] = useState<string | null>(null);
  /** The rows in an order that is not saved: while one is carried, and until its save has ended. */
  const [moved, setMoved] = useState<readonly HomeRow[] | null>(null);
  const [asking, setAsking] = useState(false);
  const saved = query.data?.rows ?? NO_ROWS;
  const rows = moved ?? saved;
  const canReset = (query.data?.saved.length ?? 0) > 0;
  const busy = saving || carried !== null;

  // A carried row moves under the focus. A new text size, a failure line, or the longer line above the
  // list while a row is carried moves what is below it.
  const textScale = useTextScale();
  useLayoutEffect(() => reveal(getCurrentFocusKey()), [reveal, rows, carried, failed, textScale]);

  const putBack = () => {
    setCarried(null);
    setMoved(null);
  };

  const putDown = (id: string, order: readonly HomeRow[]) => {
    if (order.every((row, index) => row.id === saved[index]?.id)) {
      putBack();
      return;
    }
    setCarried(null);
    setMoved(order);
    arrange(id, order, () => setMoved(null));
  };

  const press = (id: string, index: number) => {
    if (carried === null) setCarried(id);
    // Another row than the carried one is only ever pressed with the pointer.
    else putDown(carried, carried === id ? rows : withRowAt(rows, carried, index));
  };

  const setHidden = (row: HomeRow, hidden: boolean) => {
    if (carried !== null || row.hidden === hidden) return;
    arrange(
      row.id,
      rows.map((other) => (other === row ? { ...row, hidden } : other)),
    );
  };

  const stops = [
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
  if (readFailed(query)) {
    body = (
      <ReadFailed
        text={t('settings.homeRows.error')}
        focusKey="arrange-retry"
        nextKey={LIST_KEY}
        onRetry={() => void query.refetch()}
      />
    );
  } else if (query.isPending) {
    body = (
      <div className="settings-pane" role="status" aria-label={t('settings.homeRows.loading')}>
        {[1, 2, 3, 4, 5, 6].map((n) => (
          <RowSkeleton key={n} />
        ))}
      </div>
    );
  } else {
    // The pointer takes the focus with its movement and with its press. The carried row keeps it.
    const keepFocus = carried !== null && {
      onMouseMoveCapture: (e: MouseEvent) => e.stopPropagation(),
      onMouseDown: (e: MouseEvent) => e.preventDefault(),
    };
    body = (
      <FocusTrackerContext.Provider value={reveal}>
        <FocusGroup
          focusKey={LIST_KEY}
          enterable
          saveLastFocusedChild={false}
          preferredChildFocusKey={rows[0] && rowKey(rows[0].id)}
          onArrow={onArrow}
          className="settings-pane"
          // Focus can scroll an overflow-hidden box on its own; the transform is the only scroll.
          onScroll={keepAtOrigin}
          data-transform-scrolled="page"
          data-carrying={carried !== null}
          data-testid={LIST_KEY}
          onClickCapture={(e) => {
            // No control of the page does anything while a write runs.
            if (isSaving()) e.stopPropagation();
          }}
          {...keepFocus}
        >
          <div
            ref={innerRef}
            className="settings-rows"
            style={{ transform: `translateY(${-offset}px)` }}
          >
            {rows.map((row, index) => (
              <div key={row.id} className="settings-row arrange-item">
                <ArrangeRow
                  row={row}
                  carried={row.id === carried}
                  busy={busy}
                  saving={saving}
                  onPress={() => press(row.id, index)}
                  onHide={(hidden) => setHidden(row, hidden)}
                />
                {failed === row.id ? <SaveFailed /> : null}
              </div>
            ))}
            {canReset ? (
              <div className="settings-row arrange-reset">
                <ActionRow
                  focusKey={RESET_KEY}
                  settingKey={LIST_KEY}
                  label={t('settings.homeRows.reset')}
                  saving={busy}
                  failed={failed === 'reset'}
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
    <Screen
      title={t('settings.homeRows.title')}
      testId="arrange-screen"
      className="arrange"
      onBack={carried === null ? undefined : putBack}
    >
      {readFailed(query) ? null : (
        <p className="settings-hint" role="status" data-testid="arrange-hint">
          {t(hint)}
        </p>
      )}
      {body}
      {asking ? (
        <ResetDialog
          own={rows.filter((row) => row.is_custom).length}
          onConfirm={reset}
          onClose={() => setAsking(false)}
        />
      ) : null}
    </Screen>
  );
}

/** One row of Home: the surface that picks it up, with its title and what applies to it, and the pills. */
function ArrangeRow({
  row,
  carried,
  busy,
  saving,
  onPress,
  onHide,
}: {
  row: HomeRow;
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
  const notes = [
    row.hidden && t('settings.library.hidden'),
    row.featured && t('settings.homeRows.featured'),
    row.is_custom && t('settings.homeRows.custom'),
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
            {titleOf(row)}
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
