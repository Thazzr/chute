import {
  Fragment,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { SiloApiError } from '../../api/problem';
import { FocusGroup, focusFromPointer, stackArrows } from '../../app/nav';
import { Button } from '../../app/ui';
import { useT } from '../../i18n';
import { keepAtOrigin } from '../../ui/media';
import { useTextScale } from '../../ui/textScale';
import { DetailSkeleton } from './DetailSkeleton';
import {
  detailScrollOffset,
  heroRowScrollOffset,
  isAbove,
  type DetailBlockTops,
  type DetailBlockZone,
  type DetailZone,
} from './layout';

const BLOCK_ZONES: readonly DetailBlockZone[] = [
  'seasons',
  'episodes',
  'extras',
  'trailers',
  'cast',
  'crew',
  'boxSet',
  'alsoIn',
  'similar',
];

/**
 * Where a title's page stands: the block that holds the focus, and how far the page has moved up to
 * show it. `order` holds the page's zones from top to bottom.
 */
export function useDetailScroll(order: readonly DetailZone[]) {
  const [zone, setZone] = useState<DetailZone>('hero');
  // The tops of the blocks below the hero are measured, not assumed: a tall hero (logo, four lines
  // of synopsis, credits) pushes them down, and fonts or a longer synopsis change them later.
  const [tops, setTops] = useState<DetailBlockTops>({});
  // The pills row ends the hero: when it would end below the safe area, the page moves up while
  // the focus is on it, and comes back when the focus returns to the buttons. Larger text can push
  // the buttons themselves out of a low window, so there the page moves up for them too.
  const [pillsBottom, setPillsBottom] = useState(0);
  const [actionsBottom, setActionsBottom] = useState(0);
  const largerText = useTextScale() > 1;
  const [onPills, setOnPills] = useState(false);
  const measure = useCallback((page: HTMLElement) => {
    const next: DetailBlockTops = {};
    for (const block of BLOCK_ZONES) {
      const el = page.querySelector<HTMLElement>(`[data-zone="${block}"]`);
      if (el) next[block] = el.offsetTop;
    }
    const bottomOf = (row: string) => {
      const el = page.querySelector(row);
      return el ? el.getBoundingClientRect().bottom - page.getBoundingClientRect().top : 0;
    };
    setPillsBottom(bottomOf('.detail-pills'));
    setActionsBottom(bottomOf('.detail-actions'));
    setTops((old) => (BLOCK_ZONES.every((block) => old[block] === next[block]) ? old : next));
  }, []);
  const offset =
    zone === 'hero'
      ? onPills
        ? heroRowScrollOffset(pillsBottom, window.innerHeight)
        : largerText
          ? heroRowScrollOffset(actionsBottom, window.innerHeight)
          : 0
      : detailScrollOffset(zone, tops);
  const fade = (block: DetailZone) => (isAbove(block, zone, order) ? 'true' : 'false');
  // A hovered element keeps the page where it is (nav/origin.ts): only keys change the zone.
  const enter = useCallback((next: DetailZone) => {
    if (!focusFromPointer()) setZone(next);
  }, []);
  const inHero = useCallback(() => {
    enter('hero');
    if (!focusFromPointer()) setOnPills(false);
  }, [enter]);
  const inPills = useCallback(() => {
    enter('hero');
    if (!focusFromPointer()) setOnPills(true);
  }, [enter]);
  return { order, scrolled: zone !== 'hero', offset, measure, fade, enter, inHero, inPills };
}

/**
 * The frame of a title's page: the picture behind it, the hero, and the blocks under the hero, which
 * the page scrolls to one by one. What stands over the page (its dialogs) comes as `children`.
 */
export function DetailPage({
  type,
  scroll: { order, scrolled, offset, measure },
  backdrop,
  hero,
  sections,
  stops,
  children,
}: {
  /** The title's type, for the page's element. */
  type: string;
  scroll: ReturnType<typeof useDetailScroll>;
  backdrop: ReactElement;
  hero: ReactElement;
  /** The blocks under the hero, each with its `data-zone`; null for one the title does not have. */
  sections: Partial<Record<DetailZone, ReactNode>>;
  /** The focus key of what holds the focus in each block, from top to bottom. */
  stops: readonly string[];
  children: ReactNode;
}) {
  const pageRef = useRef<HTMLDivElement>(null);
  // Which blocks exist below the hero: the observer is attached once per such set, and the tops
  // are measured when it changes (blocks appear as their data arrives).
  const blockSet = order.filter((block) => sections[block]).join('|');
  useLayoutEffect(() => {
    const page = pageRef.current!;
    measure(page);
    if (typeof ResizeObserver === 'undefined') return;
    // Whenever a box changes size (fonts, a longer synopsis, the logo): measure again.
    const observer = new ResizeObserver(() => measure(page));
    observer.observe(page);
    page.querySelectorAll('[data-zone], .detail-hero').forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [measure, blockSet]);

  return (
    <main
      className="detail"
      data-testid="detail"
      data-type={type}
      data-transform-scrolled="page"
      onScroll={keepAtOrigin}
    >
      {backdrop}
      <div ref={pageRef} className="detail-page" style={{ transform: `translateY(${-offset}px)` }}>
        {hero}
        {/* Up and Down go from block to block in the page's order, by focus key: the library's spatial
            search compares layout positions, which a scrolling grid (its cards sit unscrolled) and a
            scrolled page do not match, so it would skip a block. Each block's own remembered child
            takes the focus; the hero above the first block and the end below the last are left to it. */}
        <FocusGroup
          focusKey="detail-blocks"
          className="detail-blocks"
          data-scrolled={scrolled}
          enterable={stops.length > 0}
          // Entering from the hero always lands on the first block, not on the last one used.
          saveLastFocusedChild={false}
          preferredChildFocusKey={stops[0]}
          onArrow={stackArrows(stops)}
        >
          {order.map((block) => (
            <Fragment key={block}>{sections[block]}</Fragment>
          ))}
        </FocusGroup>
      </div>
      {children}
    </main>
  );
}

/**
 * Stands in for a title's page, which `children` draws, for as long as there is none to show: its
 * skeleton while the title is read, a message with Back for one that is gone, also when an earlier read
 * still had it, and Try again after any other failure of the first read.
 */
export function DetailStandIn<T>({
  query: { data, isPending, error, refetch },
  onBack,
  children,
}: {
  query: Pick<UseQueryResult<T, unknown>, 'data' | 'isPending' | 'error' | 'refetch'>;
  onBack: () => void;
  children: (title: T) => ReactNode;
}) {
  const t = useT();
  const gone = error instanceof SiloApiError && error.status === 404;
  if (data !== undefined && !gone) return children(data);
  return (
    <main className="detail" data-testid="detail">
      {isPending ? (
        <DetailSkeleton />
      ) : (
        <div
          className="detail-message"
          role="alert"
          data-testid={gone ? 'detail-gone' : 'detail-error'}
        >
          <p className="error">{t(gone ? 'detail.gone' : 'detail.error')}</p>
          <Button focusKey="detail-retry" autoFocus onClick={gone ? onBack : () => void refetch()}>
            {t(gone ? 'detail.goneBack' : 'common.retry')}
          </Button>
        </div>
      )}
    </main>
  );
}
