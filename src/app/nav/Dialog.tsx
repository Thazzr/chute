import { useEffect, type ReactNode } from 'react';
import type { ArrowHandler } from './arrows';
import { Focusable } from './Focusable';
import { FocusGroup } from './FocusGroup';
import { setFocus } from './init';
import { useReturnFocus } from './returnFocus';

/** The dialog's group in the navigation. Not the bare name, which the button that opens it may have. */
export const dialogKey = (name: string) => `dialog:${name}`;

export interface DialogProps {
  /** Names the dialog for tests and its title. */
  name: string;
  title?: string;
  /** The accessible name of a dialog without a title. */
  label?: string;
  className?: string;
  /** The element that has the focus when the dialog opens. */
  first: string;
  /** What gets the focus when the dialog closes and the element that had it before is gone. */
  fallbackKeys?: readonly string[];
  onArrow?: ArrowHandler;
  children: ReactNode;
}

/**
 * The frame of a modal dialog over the current screen. The arrow keys cannot leave it, and closing
 * it puts the focus back where it was. Back is up to the one who opens it.
 */
export function Dialog({
  name,
  title,
  label,
  className = 'dialog',
  first,
  fallbackKeys = [],
  onArrow,
  children,
}: DialogProps) {
  useReturnFocus(...fallbackKeys);

  // Not autoFocus: the screen frame may have given its focus claim to the page, and keeps it.
  useEffect(() => {
    void setFocus(first);
    // Once per mount: the dialog claims the focus when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="dialog-backdrop">
      <FocusGroup
        focusKey={dialogKey(name)}
        boundary
        autoRestoreFocus={false}
        onArrow={onArrow}
        className={className}
        role="dialog"
        aria-modal="true"
        aria-label={title ? undefined : label}
        aria-labelledby={title ? `${name}-title` : undefined}
        data-testid={name}
      >
        {title ? <h2 id={`${name}-title`}>{title}</h2> : null}
        {children}
      </FocusGroup>
    </div>
  );
}

/**
 * A question with Cancel, which has the focus first, and the button that does it. While `busy`
 * neither acts, and both stay focusable, so that the focus stays on the one that was pressed.
 */
export function ConfirmDialog({
  name,
  title,
  text,
  cancel,
  confirm,
  busy,
  onCancel,
  onConfirm,
}: {
  name: string;
  title: string;
  text?: string;
  cancel: string;
  confirm: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog name={`${name}-dialog`} title={title} first={`${name}-cancel`}>
      {text ? <p>{text}</p> : null}
      <div className="dialog-actions">
        <Focusable
          focusKey={`${name}-cancel`}
          className="btn"
          aria-disabled={busy}
          onClick={busy ? undefined : onCancel}
        >
          {cancel}
        </Focusable>
        <Focusable
          focusKey={`${name}-confirm`}
          className="btn danger"
          aria-busy={busy}
          aria-disabled={busy}
          onClick={busy ? undefined : onConfirm}
        >
          {confirm}
        </Focusable>
      </div>
    </Dialog>
  );
}
