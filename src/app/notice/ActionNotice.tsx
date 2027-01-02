import { useEffect, useId, useLayoutEffect, useRef } from 'react';
import { useFocusLoan, type FocusPlace } from '../nav';
import { Button } from '../ui';
import { getPlatform, type RemoteKey } from '../../platform';
import { useNoticeApi } from './NoticeProvider';

/** A notice with a button stays longer than a plain one: there is something to decide. */
export const ACTION_NOTICE_MS = 6000;

const CLOSING_KEYS: ReadonlySet<RemoteKey | null> = new Set([
  'left',
  'right',
  'up',
  'down',
  'back',
] as const);

/**
 * A notice with one button, about a card that is leaving its list. The button has the focus. An arrow
 * key, Back, the end of its time or another notice closes it without the action, and the focus goes
 * to the place the card left (see `useFocusLoan`). Its screen renders it, so it goes with the screen.
 *
 * For a screen reader it is a dialog that is not modal, named by the text: a focus that moves to the
 * button then has the text read first. A live region would read the text a second time, and it is
 * no place for a control.
 */
export function ActionNotice({
  text,
  label,
  place,
  onAction,
  onClose,
}: {
  text: string;
  /** What the button says. */
  label: string;
  /** Where the focus was, read before the card leaves. Must be stable. */
  place: FocusPlace;
  /** The button was pressed; `onClose` has been called. */
  onAction: () => void;
  onClose: () => void;
}) {
  const textId = useId();
  const { showAction } = useNoticeApi();
  const latest = useRef(onClose);
  useLayoutEffect(() => {
    latest.current = onClose;
  });
  // A layout effect: the notice it replaces is never painted together with it.
  useLayoutEffect(() => showAction(() => latest.current()), [showAction]);
  useFocusLoan('notice-action', place);

  useEffect(() => {
    const timer = setTimeout(() => latest.current(), ACTION_NOTICE_MS);
    return () => clearTimeout(timer);
  }, []);

  // In the capture phase, so that neither the navigation nor the screen's Back hears of the press.
  useEffect(() => {
    let open = true;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!CLOSING_KEYS.has(getPlatform().mapKey(e))) return;
      if (!e.repeat) {
        if (!open) {
          window.removeEventListener('keydown', onKeyDown, true);
          return;
        }
        latest.current();
      }
      // A repeat belongs to a press from before: the one that closed the notice must not go on to
      // move the focus. (OK's repeats reach nothing anyway, see nav/hold.ts.)
      e.stopPropagation();
      e.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown, true);
    // The listener outlives the notice until the next press of such a key, for the repeats of the one
    // that closed it.
    return () => {
      open = false;
    };
  }, []);

  return (
    <div
      className="notice notice-action"
      role="dialog"
      aria-labelledby={textId}
      data-focus-trap
      data-testid="notice"
    >
      <p id={textId}>{text}</p>
      <Button
        focusKey="notice-action"
        onClick={() => {
          onClose();
          onAction();
        }}
      >
        {label}
      </Button>
    </div>
  );
}
