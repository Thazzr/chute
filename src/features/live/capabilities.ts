import { useQuery } from '@tanstack/react-query';
import { toApiError } from '../../api/client';
import type { components } from '../../api/generated/schema';
import { useSilo } from '../../app/SiloContext';

export type TVChannel = components['schemas']['TVChannel'];
export type TVHomeRow = components['schemas']['TVHomeRow'];

/** The tab, Home rows and buffer setting all depend on the acting profile's access. */
export function useTVCapabilities() {
  const { client, baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId;
  const result = useQuery<components['schemas']['TVCapabilities']>({
    queryKey: ['tv', 'capabilities', baseUrl, profileId],
    enabled: !!profileId,
    retry: false,
    refetchOnWindowFocus: 'always',
    // A profile's channel access can change during a visit. A server that has no TV
    // endpoint is checked again on the next visit, never polled.
    refetchInterval: (query) => (query.state.data ? 60_000 : false),
    queryFn: async ({ signal }) => {
      const { data, error, response } = await client.GET('/api/v2/tv/capabilities', { signal });
      if (!data) throw toApiError(error, response);
      return data;
    },
  });
  const tv = result.data;
  return !result.isError && tv?.state === 'available' && tv.allowed === true ? tv : undefined;
}
