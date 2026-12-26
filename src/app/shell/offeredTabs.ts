import { useMemo } from 'react';
import { useCalendarOffered } from '../../features/calendar/queries';
import { useForYouOffered } from '../../features/forYou/queries';
import { TAB_IDS, type TabId } from './tabs';

/**
 * The tabs the server has a page for, in the bar's order. No capability names For You and the
 * Calendar, so each is asked for by a read of its own when the shell opens; only a 404 takes the
 * tab away. The page then opens from the cache.
 */
export function useOfferedTabs(): readonly TabId[] {
  const forYou = useForYouOffered();
  const calendar = useCalendarOffered();
  return useMemo(() => {
    const offered: Partial<Record<TabId, boolean>> = { forYou, calendar };
    return TAB_IDS.filter((tab) => offered[tab] !== false);
  }, [forYou, calendar]);
}
