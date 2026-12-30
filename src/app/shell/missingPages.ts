import { useMemo } from 'react';
import { useCalendarOffered } from '../../features/calendar/queries';
import { useForYouOffered } from '../../features/forYou/queries';
import { useRequestsOffered } from '../../features/requests/queries';
import type { TabId } from './tabs';

/**
 * The pages the server does not have. No capability names For You and the Calendar, so each is
 * asked for by a read of its own when the shell opens; only a 404 takes its entry away. The page
 * then opens from the cache. Live TV and Requests must be explicitly allowed for the active profile, and
 * whether there are Requests can depend on whether that page is the one that is `open`.
 */
export function useMissingPages(live: boolean, open: TabId): readonly TabId[] {
  const forYou = useForYouOffered();
  const requests = useRequestsOffered(open === 'requests');
  const calendar = useCalendarOffered();
  return useMemo(() => {
    const missing: TabId[] = [];
    if (!forYou) missing.push('forYou');
    if (!requests) missing.push('requests');
    if (!calendar) missing.push('calendar');
    if (!live) missing.push('live');
    return missing;
  }, [forYou, requests, calendar, live]);
}
