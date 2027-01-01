import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  FocusGroup,
  FocusTrackerContext,
  Focusable,
  getCurrentFocusKey,
  isInside,
  moveFocusTo,
  setFocus,
  useBackHandler,
  type ArrowHandler,
} from '../../app/nav';
import { useT, type MessageKey } from '../../i18n';
import { keepAtOrigin } from '../../ui/media/scroll';
import { useTextScale } from '../../ui/textScale';
import { useRowScroll } from './rowScroll';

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
/** The focus key of the pane with the rows of the section on show. */
export const ROWS_KEY = 'settings-rows';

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
  onRowFocused: (sectionId: string, rowKey: string) => void;
}) {
  const t = useT();
  const { innerRef, offset, reveal } = useRowScroll();
  const track = useCallback(
    (leafKey: string) => {
      const focused = section.rows.find(
        (row) => leafKey === row.focusKey || isInside(leafKey, row.focusKey),
      );
      if (focused) onRowFocused(section.id, focused.focusKey);
      reveal(leafKey);
    },
    [section, onRowFocused, reveal],
  );
  // A new text size changes every row's height, so the focused row is brought into view again.
  const textScale = useTextScale();
  useLayoutEffect(() => track(getCurrentFocusKey()), [track, textScale]);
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
 * the rows of the selected section on the right. Like the tabs of the shell's bar, a section is
 * selected only when it is activated (OK or a click), and the focus stays on it; focus and hover
 * only move the highlight. Right from any section enters the rows of the selected one (on the row
 * that last had the focus in it), Left from a row's left edge and Back return to its entry.
 *
 * The screen's frame gives the focus to the first entry that mounts. Once `ready` holds, a section
 * that appears later does not take the focus; while `ready` is false (sections still arriving on a
 * cold start), the first section takes over as soon as it exists unless the viewer already chose or
 * entered one.
 */
export function SettingsShell({
  sections,
  ready = true,
  initial = null,
  onLeave,
  onShown,
}: {
  sections: readonly SettingsSectionData[];
  /** False while the opening sections have not arrived yet. */
  ready?: boolean;
  /** The section to open on instead of the first one, for a screen the viewer comes back to. */
  initial?: string | null;
  /** Back from the section list: leaves the screen. */
  onLeave: () => void;
  /** Told the id of the section on show, for a section whose data is read only once it is shown. */
  onShown: (id: string) => void;
}) {
  const t = useT();
  const visible = sections.filter((section) => section.rows.length > 0);
  // A screen always has a section to show (This TV is always there).
  const first = visible[0]!;
  const [shownId, setShownId] = useState<string | null>(() => initial ?? (ready ? first.id : null));
  const selected = shownId === null ? undefined : visible.find((section) => section.id === shownId);
  // Once ready, commit the opening section or replace one that vanished (also when it comes back).
  if (ready && !selected) setShownId(first.id);
  const shown = selected ?? first;
  const prevShownId = useRef(shown.id);
  const memory = useRef(new Map<string, string>());
  useEffect(() => onShown(shown.id), [onShown, shown.id]);

  const toList = () => void setFocus(sectionKey(shown.id));
  // Decided from where the focus is when the key is pressed: a render that follows the focus move
  // (a state set from `onFocusWithin`) may not have happened yet, and Back would leave the screen.
  useBackHandler(() => {
    if (isInside(getCurrentFocusKey(), ROWS_KEY)) toList();
    else onLeave();
  });

  const enterRows = () => {
    const remembered = memory.current.get(shown.id);
    const row = shown.rows.find((candidate) => candidate.focusKey === remembered) ?? shown.rows[0]!;
    return moveFocusTo(row.focusKey);
  };

  // Move focus to the shown entry when the rows it was in vanished, or when the opening section
  // arrived while focus still sat on the provisional entry. Focus elsewhere in the list or outside
  // the shell stays.
  useLayoutEffect(() => {
    const previous = prevShownId.current;
    prevShownId.current = shown.id;
    const current = getCurrentFocusKey();
    if (
      isInside(current, ROWS_KEY) ||
      (previous !== shown.id && current === sectionKey(previous))
    ) {
      void setFocus(sectionKey(shown.id));
    }
  }, [shown.id]);

  const rememberRow = useCallback((sectionId: string, rowKey: string) => {
    memory.current.set(sectionId, rowKey);
    // Entering a section's rows before ready commits that section so arriving ones keep it on show.
    setShownId((current) => current ?? sectionId);
  }, []);

  const listArrow: ArrowHandler = (direction) => direction === 'right' && enterRows();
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
              aria-current={section.id === shown.id ? 'page' : undefined}
              data-testid={`settings-nav-${section.id}`}
              onClick={() => setShownId(section.id)}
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
