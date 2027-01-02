import { useEffect } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toApiError } from '../../../api/client';
import type { components, operations } from '../../../api/generated/schema';
import { SiloApiError } from '../../../api/problem';
import { useSilo } from '../../../app/SiloContext';
import { useNotify } from '../../../app/notice';
import { useT } from '../../../i18n';
import { CARD_BACKDROP_WIDTH, slotWidth } from '../../../ui/media';
import { tvKey, useAccessCheck } from '../capabilities';

type TV = components['schemas'];
export type Channel = TV['TVChannel'];
export type Program = TV['TVProgram'];
export type Filter = Pick<
  NonNullable<operations['getTVGuide']['parameters']['query']>,
  'collection_id' | 'group' | 'mode' | 'favorites_only'
>;
export type Page = TV['TVOnNow'] | TV['TVGuide'];
export const HALF_HOUR = 30 * 60_000;
export const SPAN = 3 * HALF_HOUR;

export function rowFilter(
  row: Pick<TV['TVHomeRow'], 'source' | 'collection_id' | 'group'>,
): Filter {
  if (row.source === 'favorites') return { favorites_only: true };
  if (row.source === 'collection') return { collection_id: row.collection_id };
  return { group: row.group };
}

function useViewer() {
  const { client, session, baseUrl } = useSilo();
  return { client, viewer: [baseUrl, session.get()?.profileId] as const };
}

function nextPage(last: { page?: TV['PageInfo'] }) {
  return last.page?.has_more ? last.page.next_cursor : undefined;
}

// A favorite, lineup change or program boundary can invalidate a cursor between pages.
// Refetching an infinite query starts at the first page and follows its fresh cursors.
function useFreshCursor(query: {
  isFetchNextPageError: boolean;
  error: Error | null;
  refetch: () => Promise<unknown>;
}) {
  const { isFetchNextPageError, error, refetch } = query;
  useEffect(() => {
    if (isFetchNextPageError && error instanceof SiloApiError && error.code === 'invalid_cursor') {
      void refetch();
    }
  }, [isFetchNextPageError, error, refetch]);
}

/** With no start the viewer chose On Now, which is always a read of the server's present. */
export function useListings(filter: Filter, search: string, start?: number) {
  const { client, viewer } = useViewer();
  const params = { ...filter, q: search || undefined };
  const query = useInfiniteQuery({
    queryKey: ['tv', 'listings', ...viewer, params, start],
    initialPageParam: undefined as string | undefined,
    gcTime: 60_000,
    refetchInterval: 60_000,
    retry: false,
    queryFn: async ({ pageParam, signal }) => {
      const shared = {
        ...params,
        cursor: pageParam,
        limit: 25,
        backdrop_width: CARD_BACKDROP_WIDTH,
        logo_width: slotWidth(56),
        poster_width: slotWidth(90),
      };
      const { data, error, response } =
        start === undefined
          ? await client.GET('/api/v2/tv/on-now', { params: { query: shared }, signal })
          : await client.GET('/api/v2/tv/guide', {
              params: {
                query: {
                  ...shared,
                  include: ['summary'],
                  start: new Date(start).toISOString(),
                  end: new Date(start + SPAN).toISOString(),
                },
              },
              signal,
            });
      if (!data) throw toApiError(error, response);
      return { ...data, received: Date.now() };
    },
    getNextPageParam: nextPage,
  });
  useFreshCursor(query);
  useAccessCheck(query);
  return query;
}

export function useLineupFilters(live: boolean) {
  const { client, viewer } = useViewer();
  const collections = useQuery({
    queryKey: ['tv', 'collections', ...viewer],
    queryFn: async ({ signal }) => {
      const { data, error, response } = await client.GET('/api/v2/tv/collections', { signal });
      if (!data) throw toApiError(error, response);
      return data.items;
    },
  });
  const groups = useInfiniteQuery({
    queryKey: ['tv', 'groups', ...viewer],
    enabled: live,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) => {
      const { data, error, response } = await client.GET('/api/v2/tv/groups', {
        params: { query: { limit: 100, cursor: pageParam } },
        signal,
      });
      if (!data) throw toApiError(error, response);
      return data;
    },
    getNextPageParam: nextPage,
  });
  useFreshCursor(groups);
  return { collections, groups };
}

export function useProgram(id?: string) {
  const { client, viewer } = useViewer();
  return useQuery({
    queryKey: ['tv', 'program', ...viewer, id],
    enabled: !!id,
    queryFn: async ({ signal }) => {
      const { data, error, response } = await client.GET('/api/v2/tv/programs/{program_id}', {
        signal,
        params: { path: { program_id: id! } },
      });
      if (!data) throw toApiError(error, response);
      return data;
    },
  });
}

export function useFavorite(onChanged: (channel: Channel) => void) {
  const { client, viewer } = useViewer();
  const cache = useQueryClient();
  const notify = useNotify();
  const t = useT();
  return useMutation({
    mutationFn: async (channel: Channel) => {
      const options = { params: { path: { channel_id: channel.id } } };
      const { error, response } = channel.favorite
        ? await client.DELETE('/api/v2/tv/favorites/{channel_id}', options)
        : await client.PUT('/api/v2/tv/favorites/{channel_id}', options);
      if (!response.ok) throw toApiError(error, response);
    },
    onSuccess: (_, channel) => {
      onChanged(channel);
      return Promise.all([
        cache.invalidateQueries({ queryKey: ['tv', 'listings', ...viewer] }),
        cache.invalidateQueries({ queryKey: tvKey('home', ...viewer) }),
        cache.invalidateQueries({ queryKey: ['tv', 'player', ...viewer] }),
      ]);
    },
    onError: () => notify(t('live.guide.favoriteError')),
  });
}
