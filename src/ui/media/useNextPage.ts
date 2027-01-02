import { useEffect, useLayoutEffect, useRef } from 'react';

/** What a list knows about the page after its last one. */
export interface NextPage {
  hasMore: boolean;
  /** No page is asked for while this is set. */
  busy: boolean;
  /** When the list was last answered. A page that failed is no answer. */
  answeredAt: number;
  load: () => void;
}

/**
 * Asks for the next page when the focus nears the end. Once for each place and answer: a page that failed
 * is asked for again at the next step, and not before.
 */
export function useNextPage(
  { hasMore, busy, answeredAt, load }: NextPage,
  place: number,
  nearEnd: boolean,
) {
  const latest = useRef(load);
  useLayoutEffect(() => {
    latest.current = load;
  });
  const asked = useRef('');
  useEffect(() => {
    if (!hasMore || busy || !nearEnd) return;
    const now = `${place}:${answeredAt}`;
    if (now === asked.current) return;
    asked.current = now;
    latest.current();
  }, [hasMore, busy, answeredAt, place, nearEnd]);
}
