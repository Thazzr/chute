import { useEffect, useRef, useState } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { useNotify } from './NoticeProvider';

/**
 * Says that a page's refresh failed while its old content stays on screen. Each failure is said once;
 * one from before the page was shown is not said at all.
 */
export function useRefreshNotice(
  { isRefetchError, errorUpdatedAt }: Pick<UseQueryResult, 'isRefetchError' | 'errorUpdatedAt'>,
  text: string,
): void {
  const notify = useNotify();
  const [shownAt] = useState(() => Date.now());
  const saidAt = useRef(shownAt);
  useEffect(() => {
    // The page can turn to a read that failed earlier, so an older failure counts as said.
    if (!isRefetchError || errorUpdatedAt <= saidAt.current) return;
    saidAt.current = errorUpdatedAt;
    notify(text);
  }, [isRefetchError, errorUpdatedAt, notify, text]);
}
