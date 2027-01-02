import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toApiError } from '../../api/client';
import type { components } from '../../api/generated/schema';
import { lacksRoute } from '../../api/problem';
import { useSilo } from '../../app/SiloContext';

export type TVChannel = components['schemas']['TVChannel'];
export type TVHomeRow = components['schemas']['TVHomeRow'];

/** The key of what a profile may use of Live TV, or of the On Now rows as its Home reads them. */
export const tvKey = (of: 'capabilities' | 'home', baseUrl: string, profileId?: string) => [
  'tv',
  of,
  baseUrl,
  profileId,
];

/** The tab, Home rows and buffer setting all depend on the acting profile's access. */
export function useTVCapabilities() {
  const { client, baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId;
  const { data: tv } = useQuery<components['schemas']['TVCapabilities'] | null>({
    queryKey: tvKey('capabilities', baseUrl, profileId),
    enabled: !!profileId,
    // Channel access can change during a visit, and nothing polls for it: it is read when a screen
    // that uses it opens, when the app comes back, when the server says that access changed
    // (`watchProfile`) and when a read of the guide or of Home's rows fails (`useAccessCheck`).
    refetchOnWindowFocus: 'always',
    queryFn: async ({ signal }) => {
      const { data, error, response } = await client.GET('/api/v2/tv/capabilities', { signal });
      if (data) return data;
      const problem = toApiError(error, response);
      // The last answer stands while reads fail. A missing route is an answer too: thrown, it
      // would leave the one before it in place.
      if (lacksRoute(problem)) return null;
      throw problem;
    },
  });
  return tv?.state === 'available' && tv.allowed === true ? tv : undefined;
}

/** TV may have been turned off under an open screen: a failed read of `query` reads the access once. */
export function useAccessCheck(query: { error: Error | null; isFetchedAfterMount: boolean }) {
  const { baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId;
  const cache = useQueryClient();
  // Every failed read has an error of its own. One kept from before the screen opened is old news.
  const failure = query.isFetchedAfterMount ? query.error : null;
  useEffect(() => {
    if (failure) {
      void cache.invalidateQueries({ queryKey: tvKey('capabilities', baseUrl, profileId) });
    }
  }, [failure, cache, baseUrl, profileId]);
}
