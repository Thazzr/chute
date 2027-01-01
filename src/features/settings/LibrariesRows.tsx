import { ArrowDown, ArrowUp } from 'lucide-react';
import { FocusGroup, Focusable, moveFocusTo } from '../../app/nav';
import type { ArrowHandler } from '../../app/nav';
import { useT } from '../../i18n';
import type { UserLibrary } from '../library/queries';
import { ALL_LIBRARIES, type LibrarySettings } from './libraries';
import { SaveFailed, ScopeLine, ShowHidePills } from './settingsRows';

export const LIBRARIES_ALL_KEY = 'settings-libraries-all';
export const LIBRARIES_RETRY_KEY = 'settings-libraries-retry';
export const libraryKey = (id: string) => `settings-library-${id}`;

/**
 * Left and Right walk a row's controls by index, so a row that wraps still has them in order. A
 * control whose press would change nothing is passed over, unless it already holds the focus (a
 * move leaves the focus on its button, which may be one of these now).
 */
const walkControls =
  (keys: readonly string[], idle: readonly string[]): ArrowHandler =>
  (direction, fromKey) => {
    if (direction !== 'left' && direction !== 'right') return false;
    const at = keys.indexOf(fromKey);
    const ahead = direction === 'right' ? keys.slice(at + 1) : keys.slice(0, at).reverse();
    const target = ahead.find((key) => !idle.includes(key));
    return target ? moveFocusTo(target) : false;
  };

/**
 * The first row of the group: how many libraries the profile shows, and the two buttons that show
 * or hide all of them. A button whose press would change nothing is disabled.
 */
export function LibrariesAllRow({ libraries }: { libraries: LibrarySettings }) {
  const t = useT();
  const count = libraries.ordered.length;
  const showKey = `${LIBRARIES_ALL_KEY}-show`;
  const hideKey = `${LIBRARIES_ALL_KEY}-hide`;
  const canShow = libraries.visible < count;
  const canHide = libraries.visible > 0;
  return (
    <>
      <p
        className="settings-name"
        id={`${LIBRARIES_ALL_KEY}-label`}
        data-testid="settings-libraries-summary"
      >
        {t(count === 1 ? 'settings.libraries.summary.one' : 'settings.libraries.summary', {
          visible: libraries.visible,
          count,
        })}
      </p>
      <ScopeLine scope="profile" />
      <FocusGroup
        focusKey={LIBRARIES_ALL_KEY}
        enterable
        saveLastFocusedChild={false}
        preferredChildFocusKey={canShow ? showKey : hideKey}
        onArrow={walkControls(
          [showKey, hideKey],
          [...(canShow ? [] : [showKey]), ...(canHide ? [] : [hideKey])],
        )}
        className="settings-choices"
        role="group"
        aria-labelledby={`${LIBRARIES_ALL_KEY}-label`}
        aria-busy={libraries.saving}
        data-testid={LIBRARIES_ALL_KEY}
      >
        <Focusable
          focusKey={showKey}
          className="btn choice settings-pill"
          aria-disabled={libraries.saving || !canShow}
          onClick={() => {
            if (canShow) void libraries.showAll();
          }}
        >
          {t('settings.libraries.showAll')}
        </Focusable>
        <Focusable
          focusKey={hideKey}
          className="btn choice settings-pill"
          aria-disabled={libraries.saving || !canHide}
          onClick={() => {
            if (canHide) void libraries.hideAll();
          }}
        >
          {t('settings.libraries.hideAll')}
        </Focusable>
      </FocusGroup>
      {libraries.failed === ALL_LIBRARIES ? <SaveFailed /> : null}
    </>
  );
}

/**
 * One library: its name, whether it is shown, and in one line the pills Show and Hide and the
 * buttons that move it up and down. The row changes its place after a move; the focus stays on
 * the button that was pressed, which may be disabled now (at an end), and keeps the focus.
 */
export function LibraryRow({
  library,
  index,
  count,
  libraries,
}: {
  library: UserLibrary;
  index: number;
  count: number;
  libraries: LibrarySettings;
}) {
  const t = useT();
  const id = libraryKey(library.id);
  const hidden = libraries.isHidden(library.id);
  const showKey = `${id}-show`;
  const hideKey = `${id}-hide`;
  const upKey = `${id}-up`;
  const downKey = `${id}-down`;
  const first = index === 0;
  const last = index === count - 1;
  return (
    <>
      <p className="settings-name" id={`${id}-label`}>
        {library.name}
      </p>
      <p className="settings-hint" data-testid={`${id}-state`}>
        {t(hidden ? 'settings.library.hidden' : 'settings.library.shown')}
      </p>
      <FocusGroup
        focusKey={id}
        enterable
        saveLastFocusedChild={false}
        preferredChildFocusKey={hidden ? hideKey : showKey}
        onArrow={walkControls(
          [showKey, hideKey, upKey, downKey],
          [...(first ? [upKey] : []), ...(last ? [downKey] : [])],
        )}
        className="settings-choices"
        role="group"
        aria-labelledby={`${id}-label`}
        aria-busy={libraries.saving}
        data-testid={id}
      >
        <ShowHidePills
          id={id}
          hidden={hidden}
          busy={libraries.saving}
          onPick={(hide) => void libraries.setHidden(library.id, hide)}
        />
        <Focusable
          focusKey={upKey}
          className="btn choice settings-pill settings-icon"
          aria-label={t('settings.library.up', { name: library.name })}
          aria-disabled={libraries.saving || first}
          onClick={() => {
            if (!first) void libraries.move(library.id, -1);
          }}
        >
          <ArrowUp size={32} aria-hidden="true" />
        </Focusable>
        <Focusable
          focusKey={downKey}
          className="btn choice settings-pill settings-icon"
          aria-label={t('settings.library.down', { name: library.name })}
          aria-disabled={libraries.saving || last}
          onClick={() => {
            if (!last) void libraries.move(library.id, 1);
          }}
        >
          <ArrowDown size={32} aria-hidden="true" />
        </Focusable>
      </FocusGroup>
      {libraries.failed === library.id ? <SaveFailed /> : null}
    </>
  );
}

/**
 * A stand-in for one row while the list loads, from the classes and the labels of the real row:
 * the row for all libraries (`all`), or a library with its state and the buttons that move it.
 */
export function LibraryRowSkeleton({ all }: { all: boolean }) {
  const t = useT();
  return (
    <div className="skeleton" data-testid="settings-library-skeleton" aria-hidden="true">
      <p className="settings-name">
        <span className="skeleton-line skeleton-line-text" />
      </p>
      <p className={all ? 'settings-scope' : 'settings-hint'}>
        <span className="skeleton-line skeleton-line-text" />
      </p>
      <div className="settings-choices">
        <span className="btn choice">
          {t(all ? 'settings.libraries.showAll' : 'settings.library.show')}
        </span>
        <span className="btn choice">
          {t(all ? 'settings.libraries.hideAll' : 'settings.library.hide')}
        </span>
        {all ? null : (
          <>
            <span className="btn choice settings-icon" />
            <span className="btn choice settings-icon" />
          </>
        )}
      </div>
    </div>
  );
}

/** The line that says no library is on offer. */
export function LibrariesNone() {
  const t = useT();
  return (
    <p className="settings-hint" data-testid="settings-libraries-none">
      {t('settings.libraries.none')}
    </p>
  );
}
