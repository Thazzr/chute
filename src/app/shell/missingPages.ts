import { useMemo } from 'react';
import { useCalendarOffered } from '../../features/calendar/queries';
import { useForYouOffered } from '../../features/forYou/queries';
import type { TabId } from './tabs';

/**
 * The pages the server does not have. No capability names For You and the Calendar, so each is
 * asked for by a read of its own when the shell opens; only a 404 takes its entry away. The page
 * then opens from the cache. Live TV must be explicitly allowed for the active profile.
 */
export function useMissingPages(live: boolean): readonly TabId[] {
  const forYou = useForYouOffered();
  const calendar = useCalendarOffered();
  return useMemo(() => {
    const missing: TabId[] = [];
    if (!forYou) missing.push('forYou');
    if (!calendar) missing.push('calendar');
    if (!live) missing.push('live');
    return missing;
  }, [forYou, calendar, live]);
}
