import { useEffect } from 'react';
import { Focusable, FocusGroup, setFocus, useReturnFocus } from '../../app/nav';

export const DIALOG_KEY_PREFIX = 'lib-dialog-';

interface PanelRow {
  id: string;
  label: string;
  current: boolean;
  onChoose: () => void;
}

/**
 * A list of choices over a view, one of them current. The focus starts on the current one, is
 * trapped in the list, and returns to the button that opened it.
 */
export function PanelList({
  id,
  heading,
  rows,
  mark,
}: {
  /** Names the list in the focus keys and for tests. */
  id: string;
  heading: string;
  rows: readonly PanelRow[];
  /** What marks the current row at its right end. */
  mark: string;
}) {
  const rowKey = (row: string) => `${DIALOG_KEY_PREFIX}${id}-${row}`;
  useReturnFocus();

  useEffect(() => {
    void setFocus(rowKey(rows.find((row) => row.current)!.id));
    // The focus goes to the current row when the list opens, not after every choice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="dialog-backdrop">
      <FocusGroup
        focusKey={`lib-${id}-list`}
        boundary
        autoRestoreFocus={false}
        className="lib-panel"
        role="menu"
        aria-label={heading}
        data-focus-trap
        data-testid={`${id}-list`}
      >
        <p className="lib-panel-heading">{heading}</p>
        <div className="lib-panel-list">
          {rows.map((row) => (
            <Focusable
              key={row.id}
              focusKey={rowKey(row.id)}
              role="menuitemradio"
              aria-checked={row.current}
              className="menu-item menu-item-split"
              onClick={row.onChoose}
            >
              <span>{row.label}</span>
              <span className="menu-value" data-testid={row.current ? `${id}-current` : undefined}>
                {row.current ? mark : ''}
              </span>
            </Focusable>
          ))}
        </div>
      </FocusGroup>
    </div>
  );
}
