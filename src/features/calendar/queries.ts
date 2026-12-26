import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toApiError } from '../../api/client';
import type { components } from '../../api/generated/schema';
import { lacksRoute } from '../../api/problem';
import { useSilo } from '../../app/SiloContext';
import { storedChoice, type CalendarChoice } from './choice';
import { addDays, dayIn, weekOf } from './week';

export type CalendarEvent = components['schemas']['CalendarEvent'];

/** How long the shell takes the answer it has for whether there is a calendar. */
const PROBE_FRESH_MS = 5 * 60_000;

/** The TV's time zone: the server reckons the days in it. */
export const deviceTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The days with entries of the week that starts on `monday`. */
export function useCalendarWeek(
  monday: string,
  { filter, libraryId }: CalendarChoice,
  options: { ready?: boolean; staleTime?: number } = {},
) {
  const { client, baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  const { ready = true, staleTime } = options;
  return useQuery({
    queryKey: ['calendar', baseUrl, profileId, monday, filter, libraryId],
    staleTime,
    // A server without a calendar is not asked again: every new read would show the tab until it fails.
    enabled: (query) => ready && !lacksRoute(query.state.error),
    queryFn: async () => {
      const { data, error, response } = await client.GET('/api/v2/calendar', {
        params: {
          query: {
            start: monday,
            end: addDays(monday, 6),
            filter,
            timezone: deviceTimeZone(),
            library_id: libraryId ?? undefined,
          },
        },
      });
      if (!data) throw toApiError(error, response);
      return data.events;
    },
  });
}

/**
 * Whether the Calendar tab is drawn. The shell asks with the week the page opens on, over all
 * libraries: a library that is gone could answer 404 too.
 */
export function useCalendarOffered(): boolean {
  const { session } = useSilo();
  // Fixed while the shell is shown, so a server without a calendar is asked once.
  const [asked] = useState(() => ({
    week: weekOf(dayIn(deviceTimeZone())),
    choice: { ...storedChoice(session.get()?.profileId ?? ''), libraryId: null },
  }));
  const { error } = useCalendarWeek(asked.week, asked.choice, { staleTime: PROBE_FRESH_MS });
  return !lacksRoute(error);
}
