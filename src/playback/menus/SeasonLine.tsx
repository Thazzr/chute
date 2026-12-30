import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { EDGE_MARGIN, usePointerInUse } from '../../app/nav';
import { turnPage } from './seasonPages';

/** Where the line of seasons stands. A scroll position can lie a fraction of a pixel off. */
function measure({ scrollLeft, scrollWidth, clientWidth, parentElement }: HTMLElement) {
  // Where the line ends at its full width. Beside the arrows it is narrower and scrolls further.
  const fullEnd = scrollWidth - parentElement!.clientWidth;
  return {
    tooLong: fullEnd > 0,
    pastEnd: fullEnd > 0 && scrollLeft - fullEnd >= 1,
    start: scrollLeft < 1,
    end: scrollWidth - clientWidth - scrollLeft < 1,
  };
}

/**
 * The seasons of the episode list in one line, which scrolls sideways when they do not fit. For the
 * arrow keys the focus scrolls it. The pointer scrolls nothing by moving, so while it is in use two
 * arrows beside it turn it by a page. Like the play disc on a card they are only the pointer's: the
 * navigation and assistive technology do not know them.
 */
export function SeasonLine({ label, children }: { label: string; children: ReactNode }) {
  const inUse = usePointerInUse();
  const line = useRef<HTMLDivElement>(null);
  // Taken as too long until it is measured, so that a list the pointer opens has the arrows at once.
  const [at, setAt] = useState({ tooLong: true, pastEnd: false, start: false, end: false });
  const arrows = inUse && at.tooLong;

  // Opens where the navigation would scroll to for the chosen season, so Up does not move the line:
  // with room beside it, and at the beginning of a name that is wider than the line.
  useLayoutEffect(() => {
    const chosen = line.current!.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!chosen) return;
    const end = chosen.offsetLeft + chosen.offsetWidth + EDGE_MARGIN - line.current!.clientWidth;
    line.current!.scrollLeft = Math.min(end, chosen.offsetLeft - EDGE_MARGIN);
  }, []);

  useLayoutEffect(() => {
    if (inUse) setAt(measure(line.current!));
  }, [inUse]);

  const turn = (forward: boolean) => {
    const { scrollLeft, scrollWidth, clientWidth, children: seasons } = line.current!;
    const pills = Array.from(seasons as HTMLCollectionOf<HTMLElement>, (pill) => ({
      left: pill.offsetLeft,
      label: pill.offsetLeft + parseFloat(getComputedStyle(pill).paddingLeft),
      right: pill.offsetLeft + pill.offsetWidth,
    }));
    const view = { left: scrollLeft, right: scrollLeft + clientWidth };
    line.current!.scrollLeft = turnPage(pills, view, scrollWidth - clientWidth, forward);
  };

  return (
    <div className="player-season-line" role="group" aria-label={label}>
      <div
        ref={line}
        className="player-seasons"
        data-fades={arrows && !at.end}
        data-past-end={!inUse && at.pastEnd}
        onScroll={(e) => setAt(measure(e.currentTarget))}
      >
        {children}
      </div>
      {arrows ? (
        <span
          className="player-season-arrows"
          aria-hidden="true"
          // Or the browser takes the focus off the element that has it.
          onMouseDown={(e) => e.preventDefault()}
        >
          <span
            className="player-menu-control player-season-arrow"
            data-testid="player-seasons-back"
            data-dimmed={at.start}
            onClick={() => turn(false)}
          >
            <ChevronLeft size={36} />
          </span>
          <span
            className="player-menu-control player-season-arrow"
            data-testid="player-seasons-on"
            data-dimmed={at.end}
            onClick={() => turn(true)}
          >
            <ChevronRight size={36} />
          </span>
        </span>
      ) : null}
    </div>
  );
}
