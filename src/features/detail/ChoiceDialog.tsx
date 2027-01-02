import { Fragment, useEffect, useRef, type ReactNode } from 'react';
import { Check, Square, SquareCheck } from 'lucide-react';
import {
  FocusGroup,
  focusFromPointer,
  lendFocus,
  moveFocusTo,
  setFocus,
  useBackHandler,
  useReturnFocus,
  type ArrowHandler,
} from '../../app/nav';
import { Button } from '../../app/ui';

export interface Choice {
  /** Must be unique and stable: it is the choice's focus key. */
  key: string;
  label: string;
  icon?: ReactNode;
  /** Runs when the choice is activated; the dialog's owner closes it. */
  onSelect: () => void;
  /** A second, quieter line under the label. */
  description?: string;
  /** Small tags beside the label; an outlined one is the quieter kind. */
  badges?: readonly { text: string; outlined?: boolean }[];
  /**
   * In a list of options: whether this is the current one (it shows a check), or with check boxes
   * one of the chosen ones. Left out for a row that is no option but does something else.
   */
  checked?: boolean;
  /** For a row that is a switch: whether it is on. It acts at once, and the dialog stays open. */
  on?: boolean;
  /** It can have the focus, so that a viewer can read why, but it cannot be chosen. */
  disabled?: boolean;
  /** For a row that opens a list of its own: what is chosen there, at the end of the row. */
  value?: string;
  /** A heading over this choice and the ones after it that share it. */
  section?: string;
}

function roleOf({ on, checked }: Choice, many: boolean) {
  if (on !== undefined) return 'switch';
  if (checked === undefined) return undefined;
  return many ? 'checkbox' : 'radio';
}

/** The end of an option's row: the check of the current one, or a box where several can be chosen. */
function Mark({ checked, box }: { checked: boolean; box: boolean }) {
  const Icon = box ? (checked ? SquareCheck : Square) : checked ? Check : null;
  return Icon ? <Icon className="detail-choice-check" size={32} aria-hidden="true" /> : null;
}

/**
 * A short list of choices over a page: the More menu, the "Resume playback?" question and the
 * lists of the audio, subtitle and version pills. The first choice has the focus (or `initialKey`),
 * Up and Down walk the list and hold at its ends, Left and Right do nothing, and Back (routed here)
 * closes it; the focus returns to the button that opened it. Every row is a full-width target, and
 * a list longer than the screen scrolls inside the dialog, keeping the focused row in view.
 */
export function ChoiceDialog({
  testId,
  label,
  title,
  description,
  choices,
  top,
  initialKey,
  returnTo,
  note,
  onClose,
}: {
  testId: string;
  /** The accessible name when there is no visible title. */
  label: string;
  title?: string;
  description?: string;
  choices: readonly Choice[];
  /** A button that is the first choice, but stands above the list, so that it does not scroll away. */
  top?: Pick<Choice, 'key' | 'label' | 'onSelect' | 'disabled'> & {
    /** It takes any number of options at once, which makes them check boxes. */
    submits?: boolean;
  };
  /** The choice that has the focus when the dialog opens; the first one without it. */
  initialKey?: string;
  /** For a dialog that opens in the place of another one: what gets the focus back, as the choice that led here is gone. */
  returnTo?: string;
  /** A line under the list (a list that is still loading, or has nothing to show). */
  note?: { text: string; busy?: boolean };
  onClose: () => void;
}) {
  const groupKey = `detail-dialog-${testId}`;
  const stops = top ? [top, ...choices] : choices;
  const startKey = initialKey ?? stops[0]!.key;
  const list = useRef<HTMLDivElement>(null);
  const boxes = top?.submits === true;
  const options = choices.some((choice) => choice.checked !== undefined);

  useBackHandler(onClose);
  useReturnFocus(...(returnTo === undefined ? [] : [returnTo]));
  // The page behind stays as it is: the focus comes back to it.
  useEffect(() => lendFocus(groupKey), [groupKey]);
  useEffect(() => {
    void setFocus(startKey);
    // Once per mount: the dialog claims the focus when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Up and Down walk the list by index. Every other press, and Up or Down past an end, is
  // declined: the group is a boundary, so neither a handler of the page behind nor the spatial
  // search can take the focus out of the dialog.
  const onArrow: ArrowHandler = (direction, fromKey) => {
    if (direction !== 'up' && direction !== 'down') return false;
    const at = stops.findIndex((stop) => stop.key === fromKey);
    const target = stops[at + (direction === 'down' ? 1 : -1)];
    return target === undefined ? false : moveFocusTo(target.key);
  };

  // The pointer never scrolls (nav/origin.ts); a key press does, and nothing animates.
  const reveal = (key: string) => {
    if (focusFromPointer()) return;
    const row = Array.from(list.current?.querySelectorAll('[data-focus-key]') ?? []).find(
      (el) => el.getAttribute('data-focus-key') === key,
    );
    row?.scrollIntoView?.({ block: 'nearest' });
  };

  return (
    <div className="dialog-backdrop">
      <FocusGroup
        focusKey={groupKey}
        boundary
        autoRestoreFocus={false}
        onArrow={onArrow}
        className="dialog dialog-choices"
        role="dialog"
        aria-modal="true"
        aria-label={title ? undefined : label}
        aria-labelledby={title ? `${testId}-title` : undefined}
        data-testid={testId}
      >
        {title ? <h2 id={`${testId}-title`}>{title}</h2> : null}
        {description ? <p className="dialog-description">{description}</p> : null}
        {top ? (
          <Button
            focusKey={top.key}
            className="dialog-choice-submit"
            aria-disabled={top.disabled}
            onClick={top.disabled ? undefined : top.onSelect}
          >
            {top.label}
          </Button>
        ) : null}
        <div
          ref={list}
          className="dialog-choice-list"
          role={options ? (boxes ? 'group' : 'radiogroup') : undefined}
          aria-label={options ? (title ?? label) : undefined}
        >
          {choices.map((choice, index) => (
            <Fragment key={choice.key}>
              {choice.section && choice.section !== choices[index - 1]?.section ? (
                <h3 className="dialog-choice-section">{choice.section}</h3>
              ) : null}
              <Button
                focusKey={choice.key}
                className="detail-choice"
                role={roleOf(choice, boxes)}
                aria-checked={choice.on ?? choice.checked}
                aria-disabled={choice.disabled}
                aria-haspopup={choice.value === undefined ? undefined : 'dialog'}
                onFocused={() => reveal(choice.key)}
                onClick={choice.disabled ? undefined : choice.onSelect}
              >
                {choice.icon}
                <span className="detail-choice-text">
                  <span className="detail-choice-label">
                    <span>{choice.label}</span>
                    {choice.badges?.map((badge) => (
                      <span
                        key={badge.text}
                        className="detail-choice-badge"
                        data-outlined={badge.outlined === true}
                      >
                        {badge.text}
                      </span>
                    ))}
                  </span>
                  {choice.description ? (
                    <span className="detail-choice-description">{choice.description}</span>
                  ) : null}
                </span>
                {choice.value === undefined ? null : (
                  <span className="settings-link-value">{choice.value}</span>
                )}
                {choice.checked === undefined ? null : (
                  <Mark checked={choice.checked} box={boxes} />
                )}
                {choice.on === undefined ? null : (
                  <span className="subtitle-switch" data-on={choice.on} aria-hidden="true" />
                )}
              </Button>
            </Fragment>
          ))}
        </div>
        {note ? (
          <p className="dialog-choice-note" role="status">
            {note.busy ? <span className="spinner" aria-hidden="true" /> : null}
            {note.text}
          </p>
        ) : null}
      </FocusGroup>
    </div>
  );
}
