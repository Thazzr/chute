import { ChevronLeft, ChevronRight } from 'lucide-react';
import { usePointerInUse } from '../app/nav';

/**
 * Two arrows that turn a line by a page, for the pointer, which scrolls nothing by moving. They are
 * there while it is in use. Like the play disc on a card they are only the pointer's: the navigation
 * and assistive technology do not know them. One that leads nowhere stays in its place, dimmed.
 */
export function PageArrows({
  atStart,
  atEnd,
  onTurn,
}: {
  atStart: boolean;
  atEnd: boolean;
  onTurn: (forward: boolean) => void;
}) {
  // Read here, so that the pointer's coming and going draws the pair again and not what it turns.
  if (!usePointerInUse()) return null;
  return (
    // Without preventDefault the browser takes the focus off the element that has it.
    <span className="page-arrows" aria-hidden="true" onMouseDown={(e) => e.preventDefault()}>
      <span
        className="player-menu-control page-arrow"
        data-testid="page-back"
        data-dimmed={atStart}
        onClick={() => onTurn(false)}
      >
        <ChevronLeft />
      </span>
      <span
        className="player-menu-control page-arrow"
        data-testid="page-on"
        data-dimmed={atEnd}
        onClick={() => onTurn(true)}
      >
        <ChevronRight />
      </span>
    </span>
  );
}
