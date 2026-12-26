import { useQuery } from '@tanstack/react-query';
import { toApiError, type SiloClient } from '../../api/client';
import type { components, operations } from '../../api/generated/schema';
import { SiloApiError } from '../../api/problem';
import { useSilo } from '../../app/SiloContext';
import { gridImageQuery, imageSlots } from '../../ui/media';

export type RecommendationRow = components['schemas']['RecommendationRow'];
export type RecommendationKind =
  operations['getRecommendationSection']['parameters']['path']['kind'];

/** The rows change with a rebuild on the server, not from minute to minute. */
export const RECOMMENDATIONS_FRESH_MS = 5 * 60_000;

// A record, so that a kind the specification adds or drops fails the type check here.
const KINDS: Record<RecommendationKind, true> = {
  'for-you-main': true,
  cluster: true,
  'similar-users': true,
  popular: true,
  'recently-added': true,
  'top-rated': true,
  genre: true,
};

/** Whether the server has a full list for a row of this kind; a row may name a newer one, or none. */
export function isRecommendationKind(kind: string | undefined): kind is RecommendationKind {
  return kind !== undefined && Object.hasOwn(KINDS, kind);
}

const lacksPage = (error: Error | null) => error instanceof SiloApiError && error.status === 404;

/** The rows of the For You page, in the server's order. */
export function useDiscover() {
  const { client, baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  return useQuery({
    queryKey: ['recommendations', 'discover', baseUrl, profileId],
    staleTime: RECOMMENDATIONS_FRESH_MS,
    // A server without the page is not asked again: every new read would show the tab until it fails.
    enabled: (query) => !lacksPage(query.state.error),
    queryFn: async () => {
      const { data, error, response } = await client.GET('/api/v2/recommendations/discover', {
        // Every row draws posters, and an episode there shows its series poster.
        params: { query: { poster_width: imageSlots.rowPoster() } },
      });
      if (!data) throw toApiError(error, response);
      return data.items;
    },
  });
}

/**
 * Whether the For You tab is drawn. No capability says it, so the page's own read does: only a 404
 * takes the tab away. The shell asks when it opens, so the page opens from the cache.
 */
export function useForYouOffered(): boolean {
  return !lacksPage(useDiscover().error);
}

/** The genres and directors the profile likes best. */
export function useTasteProfile() {
  const { client, baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  return useQuery({
    queryKey: ['recommendations', 'taste-profile', baseUrl, profileId],
    staleTime: RECOMMENDATIONS_FRESH_MS,
    queryFn: async () => {
      const { data, error, response } = await client.GET(
        '/api/v2/recommendations/taste-profile',
        {},
      );
      if (!data) throw toApiError(error, response);
      return data;
    },
  });
}

/** The full list of one row. The server answers it whole, 60 titles at most. */
export async function readRecommendations(
  client: SiloClient,
  { kind, key }: { kind: RecommendationKind; key?: string },
) {
  const { data, error, response } = await client.GET('/api/v2/recommendations/section/{kind}', {
    params: { path: { kind }, query: { key, ...gridImageQuery() } },
  });
  if (!data) throw toApiError(error, response);
  return data;
}
