import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { EDGE_MARGIN, usePointerInUse } from '../../app/nav';
import { PageArrows } from '../../ui/PageArrows';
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
 * arrow keys the focus scrolls it, for the pointer the arrows beside it do.
 */
export function SeasonLine({ label, children }: { label: string; children: ReactNode }) {
  const inUse = usePointerInUse();
  const line = useRef<HTMLDivElement>(null);
  // Taken as too long until it is measured, so that a list the pointer opens has the arrows at once.
  const [at, setAt] = useState({ tooLong: true, pastEnd: false, start: false, end: false });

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
        data-fades={inUse && at.tooLong && !at.end}
        data-past-end={!inUse && at.pastEnd}
        onScroll={(e) => setAt(measure(e.currentTarget))}
      >
        {children}
      </div>
      {at.tooLong ? <PageArrows atStart={at.start} atEnd={at.end} onTurn={turn} /> : null}
    </div>
  );
}
