import { useQuery } from '@tanstack/react-query';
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
    refetchOnWindowFocus: 'always',
    // A profile's channel access can change during a visit. A server that has no TV
    // endpoint is checked again on the next visit, never polled.
    refetchInterval: (query) => (query.state.data ? 60_000 : false),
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
