import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toApiError } from '../../api/client';
import { lacksRoute, SiloApiError } from '../../api/problem';
import { catalogRead } from '../../app/catalogReads';
import { useSilo, type SiloContextValue } from '../../app/SiloContext';
import { BACKDROP_WIDTH, CARD_BACKDROP_WIDTH, imageSlots, slotWidth } from '../../ui/media';
import { DETAIL_LOGO_WIDTH, EPISODE_ROW_CARD, SEASON_CARD } from './layout';

/**
 * The image query of the detail reads: the full-bleed backdrop, the title art at the detail hero's
 * width, posters at the widest poster of the page (the season cards, wider than the cover and the
 * "More like this" row), stills at the episode row's card size and portraits at the cast card's.
 */
export const detailImageQuery = () => ({
  poster_width: slotWidth(SEASON_CARD.width),
  backdrop_width: BACKDROP_WIDTH,
  logo_width: slotWidth(DETAIL_LOGO_WIDTH, 1),
  still_width: slotWidth(EPISODE_ROW_CARD.width),
  photo_width: imageSlots.photo(),
});

/** "More like this" asks for this many titles. */
export const SIMILAR_LIMIT = 12;
/** The box set row of a movie shows at most this many of its films. */
export const BOXSET_ROW_LIMIT = 20;

/** A title that is gone answers 404; asking again does not change that. */
export function retryUnlessMissing(count: number, error: unknown): boolean {
  if (error instanceof SiloApiError && error.status === 404) return false;
  return count < 1;
}

/** The cache keys of the reads a translation run polls (kept here so the run and the page agree). */
export const itemDetailKey = (baseUrl: string, profileId: string, itemId: string) =>
  ['detail', 'item', baseUrl, profileId, itemId] as const;
export const seasonEpisodesKey = (
  baseUrl: string,
  profileId: string,
  seriesId: string,
  season: number | undefined,
) => ['detail', 'episodes', baseUrl, profileId, seriesId, season ?? -1] as const;

/** The read of one item's detail; the page and the end screen's On Deck row share its cache entry. */
export function itemDetailOptions(
  { client, baseUrl, session }: Pick<SiloContextValue, 'client' | 'baseUrl' | 'session'>,
  itemId: string,
) {
  const profileId = session.get()?.profileId ?? '';
  return {
    queryKey: itemDetailKey(baseUrl, profileId, itemId),
    meta: catalogRead('item', baseUrl, profileId),
    // The page comes back after the player: the watch state must be read again, not reused.
    refetchOnMount: 'always' as const,
    retry: retryUnlessMissing,
    queryFn: async () => {
      const { data, error, response } = await client.GET('/api/v2/catalog/items/{id}', {
        params: {
          path: { id: itemId },
          query: detailImageQuery(),
        },
      });
      if (!data) throw toApiError(error, response);
      return data;
    },
  };
}

export function useItemDetail(itemId: string, enabled = true) {
  return useQuery({ ...itemDetailOptions(useSilo(), itemId), enabled });
}

export function useSeasons(seriesId: string, enabled: boolean) {
  const { client, baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  return useQuery({
    queryKey: ['detail', 'seasons', baseUrl, profileId, seriesId],
    meta: catalogRead('items', baseUrl, profileId),
    enabled,
    refetchOnMount: 'always',
    retry: retryUnlessMissing,
    queryFn: async () => {
      const { data, error, response } = await client.GET('/api/v2/catalog/series/{id}/seasons', {
        params: {
          path: { id: seriesId },
          query: detailImageQuery(),
        },
      });
      if (!data) throw toApiError(error, response);
      return data.items;
    },
  });
}

export function useSeasonEpisodes(seriesId: string, season: number | undefined) {
  const { client, baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  return useQuery({
    queryKey: seasonEpisodesKey(baseUrl, profileId, seriesId, season),
    meta: catalogRead('items', baseUrl, profileId),
    enabled: season !== undefined,
    refetchOnMount: 'always',
    retry: retryUnlessMissing,
    queryFn: async () => {
      const { data, error, response } = await client.GET(
        '/api/v2/catalog/series/{id}/seasons/{num}/episodes',
        {
          params: {
            path: { id: seriesId, num: season ?? 0 },
            query: detailImageQuery(),
          },
        },
      );
      if (!data) throw toApiError(error, response);
      return data.items;
    },
  });
}

/**
 * The episodes of a season the library has no file for. They only add to the season's list, so without
 * the server's yes, or when a read fails, there are none. `loading` holds until that is settled;
 * `finding` says that the season itself is still being looked up. The capability is asked on every page,
 * so that a season opened from its series' page need not wait for it.
 */
export function useUnavailableEpisodes(
  seasonId: string | undefined,
  finding: boolean,
  seriesId: string,
  season: number | undefined,
) {
  const { client, baseUrl, session } = useSilo();
  const queryClient = useQueryClient();
  const profileId = session.get()?.profileId ?? '';
  const capability = useQuery({
    queryKey: ['capabilities', 'unavailable-episodes', baseUrl, profileId],
    staleTime: 30 * 60_000,
    retry: false,
    queryFn: async () => {
      const { data, error, response } = await client.GET(
        '/api/v2/capabilities/unavailable-episodes',
        {},
      );
      if (data) return data;
      const problem = toApiError(error, response);
      // An answer too: a failure would be asked again, and waited for, on every page.
      if (lacksRoute(problem)) return null;
      throw problem;
    },
  });
  const offered = capability.data?.state === 'available' && capability.data.allowed;
  const queryKey = ['detail', 'unavailable-episodes', baseUrl, profileId, seasonId];
  const list = useQuery({
    queryKey,
    meta: catalogRead('items', baseUrl, profileId),
    enabled: offered && seasonId !== undefined,
    retry: false,
    queryFn: async () => {
      const { data, error, response } = await client.GET(
        '/api/v2/catalog/items/{id}/unavailable-episodes',
        { params: { path: { id: seasonId ?? '' }, query: detailImageQuery() } },
      );
      if (!data) throw toApiError(error, response);
      // An episode that has left this list has a file now. The season's own list may be older than that,
      // and no event about the episode renews it, so it is read before the episode is gone from here.
      // When that fails, so does this read, and the episode stays.
      const left = queryClient
        .getQueryData<typeof data.items>(queryKey)
        ?.some((old) => !data.items.some(({ content_id }) => content_id === old.content_id));
      if (left)
        await queryClient.refetchQueries(
          { queryKey: seasonEpisodesKey(baseUrl, profileId, seriesId, season), exact: true },
          { throwOnError: true },
        );
      return data.items;
    },
  });
  return {
    episodes: offered ? list.data : undefined,
    loading: capability.isLoading || (offered && (finding || list.isLoading)),
  };
}

/** Titles like this one; it starts once the page itself is shown, and a failure just hides the row. */
export function useSimilar(itemId: string, enabled: boolean) {
  const { client, baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  return useQuery({
    queryKey: ['detail', 'similar', baseUrl, profileId, itemId],
    meta: catalogRead('items', baseUrl, profileId),
    enabled,
    retry: false,
    queryFn: async () => {
      const { data, error, response } = await client.GET(
        '/api/v2/recommendations/similar/{item_id}',
        {
          params: {
            path: { item_id: itemId },
            query: {
              limit: SIMILAR_LIMIT,
              ...detailImageQuery(),
              backdrop_width: CARD_BACKDROP_WIDTH,
            },
          },
        },
      );
      if (!data) throw toApiError(error, response);
      return data.items;
    },
  });
}

/**
 * The collections that hold a movie or a series and, when there is only one, a few of its other
 * titles (`items`, as the cache reads a row). A failure just hides the row.
 */
export function useItemCollections(itemId: string, enabled: boolean) {
  const { client, baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  return useQuery({
    queryKey: ['detail', 'collections', baseUrl, profileId, itemId],
    meta: catalogRead('row', baseUrl, profileId),
    enabled,
    retry: false,
    queryFn: async () => {
      const { data, error, response } = await client.GET('/api/v2/catalog/items/{id}/collections', {
        params: { path: { id: itemId }, query: detailImageQuery() },
      });
      if (!data) throw toApiError(error, response);
      return { collections: data.items, items: data.preview_items };
    },
  });
}

/**
 * The subtitles Silo downloaded for a file (from its subtitle providers). They are not part of the
 * item, so they are read when the subtitle list opens (or when the saved choice is one of them);
 * a failure leaves the list without them.
 */
export function useStoredSubtitles(fileId: string | undefined, enabled: boolean) {
  const { client, baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  return useQuery({
    queryKey: ['detail', 'subtitles', baseUrl, profileId, fileId ?? ''],
    enabled: enabled && fileId !== undefined,
    retry: false,
    queryFn: async () => {
      const { data, error, response } = await client.GET('/api/v2/subtitles/{media_file_id}', {
        params: { path: { media_file_id: fileId ?? '' } },
      });
      if (!data) throw toApiError(error, response);
      return data.subtitles;
    },
  });
}
