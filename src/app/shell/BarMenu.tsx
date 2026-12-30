import type { CSSProperties, ReactNode } from 'react';
import { FocusGroup, useReturnFocusTo } from '../nav';

/**
 * The surface of a menu that opens below the top bar, for the avatar and the tabs with entries. The
 * page behind it is dimmed, the bar is not. The focus is trapped in it, a click beside it closes it,
 * and closing puts the focus back on what opened it.
 */
export function BarMenu({
  name,
  label,
  openerKey,
  left,
  onClose,
  children,
}: {
  /** Its focus key and test id. */
  name: string;
  label: string;
  openerKey: string;
  /** Where it begins, in CSS pixels; without it, it ends where the bar does. */
  left?: number;
  onClose: () => void;
  children: ReactNode;
}) {
  useReturnFocusTo(openerKey);
  return (
    <>
      <div className="menu-shade" />
      <div
        className="menu-backdrop"
        onClick={(e) => {
          // The pointer outside the menu closes it; a click on an item bubbles up here too.
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <FocusGroup
          focusKey={name}
          boundary
          autoRestoreFocus={false}
          className="menu"
          style={left === undefined ? undefined : ({ '--menu-left': `${left}px` } as CSSProperties)}
          role="menu"
          aria-label={label}
          data-focus-trap
          data-testid={name}
        >
          {children}
        </FocusGroup>
      </div>
    </>
  );
}
