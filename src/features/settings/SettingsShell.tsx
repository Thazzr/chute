import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  FocusGroup,
  FocusTrackerContext,
  Focusable,
  focusFromPointer,
  getCurrentFocusKey,
  isInside,
  moveFocusTo,
  setFocus,
  useBackHandler,
  type ArrowHandler,
} from '../../app/nav';
import { useT, type MessageKey } from '../../i18n';
import { keepAtOrigin } from '../../ui/media/scroll';
import { rowScrollOffset } from './rowScroll';

/** One row of a section: the element to draw and the key where the focus enters it. */
export interface SettingsRowData {
  /** A pill row's group key or a single control's own key: setFocus on it lands on the row's control. */
  focusKey: string;
  element: ReactNode;
  /** A caption drawn above the row, for the first row of a group; plain text, not a stop. */
  heading?: string;
}

/** A section of the settings, as data: a section with no rows is not shown. */
export interface SettingsSectionData {
  id: string;
  title: MessageKey;
  rows: readonly SettingsRowData[];
}

const sectionKey = (id: string) => `settings-section-${id}`;
const ROWS_KEY = 'settings-rows';

/**
 * The rows of the shown section, scrolled by a transform like Home and the detail pages (the
 * pane is `data-transform-scrolled`, so focus never scrolls it natively). Mounted again for every
 * section, so each starts at the top. Records the focused row for the section's focus memory.
 */
function SectionRows({
  section,
  onRowFocused,
}: {
  section: SettingsSectionData;
  onRowFocused: (leafKey: string) => void;
}) {
  const t = useT();
  const innerRef = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0);
  const track = useCallback(
    (leafKey: string) => {
      onRowFocused(leafKey);
      // Hover moves the focus where it is and scrolls nothing (nav/origin.ts).
      if (focusFromPointer()) return;
      const inner = innerRef.current;
      const pane = inner?.parentElement;
      const row = inner
        ?.querySelector(`[data-focus-key="${leafKey}"]`)
        ?.closest<HTMLElement>('.settings-row');
      if (!inner || !pane || !row) return;
      // The first row reaches up to the section's heading, so going back to it shows the heading.
      const top = row === inner.querySelector('.settings-row') ? 0 : row.offsetTop;
      setOffset((old) =>
        rowScrollOffset(
          old,
          top,
          row.offsetTop + row.offsetHeight,
          pane.clientHeight,
          inner.offsetHeight,
        ),
      );
    },
    [onRowFocused],
  );
  return (
    <FocusTrackerContext.Provider value={track}>
      <section
        ref={innerRef}
        className="settings-rows"
        aria-labelledby={`settings-section-${section.id}-title`}
        data-testid={`settings-pane-${section.id}`}
        style={{ transform: `translateY(${-offset}px)` }}
      >
        <h2 id={`settings-section-${section.id}-title`} className="settings-section-title">
          {t(section.title)}
        </h2>
        {section.rows.map((row) => (
          <div key={row.focusKey} className="settings-row">
            {row.heading ? <h3 className="settings-group">{row.heading}</h3> : null}
            {row.element}
          </div>
        ))}
      </section>
    </FocusTrackerContext.Provider>
  );
}

/**
 * The two panes of the settings screen, like Silo's web app: the sections as a list on the left,
 * the rows of the shown section on the right. The shown section is the one focused in the list and
 * stays shown while the focus is in the rows. Right or OK enters the rows (on the row that last had
 * the focus in this section), Left from a row's left edge and Back return to the list.
 *
 * The screen's frame gives the focus to the first entry that mounts and does not move it when a
 * section appears later, so the shell sets no opening focus of its own.
 */
export function SettingsShell({
  sections,
  onLeave,
  onShown,
}: {
  sections: readonly SettingsSectionData[];
  /** Back from the section list: leaves the screen. */
  onLeave: () => void;
  /** Told the id of the section on show, for a section whose data is read only once it is shown. */
  onShown: (id: string) => void;
}) {
  const t = useT();
  const visible = sections.filter((section) => section.rows.length > 0);
  // A screen always has a section to show (This TV is always there).
  const first = visible[0]!;
  const [shownId, setShownId] = useState(first.id);
  const missing = !visible.some((section) => section.id === shownId);
  const shown = visible.find((section) => section.id === shownId) ?? first;
  const memory = useRef(new Map<string, string>());
  useEffect(() => onShown(shown.id), [onShown, shown.id]);

  const toList = () => void setFocus(sectionKey(shown.id));
  // Decided from where the focus is when the key is pressed: a render that follows the focus move
  // (a state set from `onFocusWithin`) may not have happened yet, and Back would leave the screen.
  useBackHandler(() => {
    if (isInside(getCurrentFocusKey(), ROWS_KEY)) toList();
    else onLeave();
  });

  const enterRows = (section: SettingsSectionData) => {
    const remembered = memory.current.get(section.id);
    const row =
      section.rows.find((candidate) => candidate.focusKey === remembered) ?? section.rows[0];
    // Not `moveFocusTo`: rows that mounted in this commit are registered by the navigation service
    // in its own queue, behind the work it is doing, and setFocus joins that queue after them.
    if (row) void setFocus(row.focusKey);
  };
  // OK, a click and Right enter the section of the entry that has the focus. Its rows are not
  // mounted yet when the entry's `onFocused` render has not happened: they enter once they are.
  const pendingEnter = useRef<string | null>(null);
  const enterSection = (id: string) => {
    if (id === shown.id) {
      enterRows(shown);
    } else {
      pendingEnter.current = id;
      setShownId(id);
    }
  };
  useEffect(() => {
    if (pendingEnter.current !== shown.id) return;
    pendingEnter.current = null;
    enterRows(shown);
    // Runs when the shown section changes; `enterRows` reads the current rows itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown.id]);

  // The shown section vanished: the first one is shown (`shown` falls back to it). Focus on its
  // list entry is restored by the navigation to a sibling; focus in its rows is moved to the first
  // entry here (which shows its rows through `onFocused`). Focus outside the shell stays.
  useLayoutEffect(() => {
    if (!missing) return;
    if (isInside(getCurrentFocusKey(), ROWS_KEY)) void setFocus(sectionKey(first.id));
    // Only the moment a section goes missing matters, not every change of the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missing]);

  const rememberRow = useCallback(
    (leafKey: string) => {
      const row = shown.rows.find(
        (candidate) => leafKey === candidate.focusKey || isInside(leafKey, candidate.focusKey),
      );
      if (row) memory.current.set(shown.id, row.focusKey);
    },
    [shown],
  );

  const listArrow: ArrowHandler = (direction, fromKey) => {
    if (direction !== 'right') return false;
    const entered = visible.find((section) => sectionKey(section.id) === fromKey);
    if (entered) enterSection(entered.id);
    return true;
  };
  const rowArrow: ArrowHandler = (direction, fromKey) => {
    // A pill row keeps Left and Right for its own pills; what reaches here is past its ends: Left
    // leaves for the list, Right has nowhere to go.
    if (direction === 'right') return true;
    if (direction === 'left') {
      toList();
      return true;
    }
    const at = shown.rows.findIndex(
      (row) => fromKey === row.focusKey || isInside(fromKey, row.focusKey),
    );
    const target = shown.rows[at + (direction === 'down' ? 1 : -1)];
    // The first row's Up and the last row's Down stay: nothing lies beyond them in this pane.
    if (target) moveFocusTo(target.focusKey);
    return true;
  };

  return (
    <div className="settings-shell">
      <nav className="settings-nav" aria-label={t('settings.sections.label')}>
        <FocusGroup focusKey="settings-sections" boundary onArrow={listArrow}>
          {visible.map((section) => (
            <Focusable
              key={section.id}
              focusKey={sectionKey(section.id)}
              className={`btn settings-section-btn${section.id === shown.id ? ' selected' : ''}`}
              aria-current={section.id === shown.id ? 'true' : undefined}
              data-testid={`settings-nav-${section.id}`}
              onFocused={() => setShownId(section.id)}
              onClick={() => enterSection(section.id)}
            >
              {t(section.title)}
            </Focusable>
          ))}
        </FocusGroup>
      </nav>
      <FocusGroup
        focusKey={ROWS_KEY}
        boundary
        onArrow={rowArrow}
        className="settings-pane"
        // Focus can scroll an overflow-hidden box on its own; the transform is the only scroll.
        onScroll={keepAtOrigin}
        data-transform-scrolled="page"
      >
        <SectionRows key={shown.id} section={shown} onRowFocused={rememberRow} />
      </FocusGroup>
    </div>
  );
}
