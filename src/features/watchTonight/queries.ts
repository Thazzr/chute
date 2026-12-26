import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { toApiError } from '../../api/client';
import type { components, operations } from '../../api/generated/schema';
import { lacksRoute } from '../../api/problem';
import { useSilo } from '../../app/SiloContext';
import { BACKDROP_WIDTH, imageSlots } from '../../ui/media';
import { retryUnlessMissing } from '../detail/queries';

export type WatchTonightCard = components['schemas']['WatchTonightCard'];
export type WatchTonightMode = operations['listWatchTonightCards']['parameters']['query']['mode'];
type CardPage = components['schemas']['WatchTonightCardPage'];

const ROOT = 'watchTonight';

/**
 * The cards the next page must leave out: all that were shown. The server takes 200 of them at most
 * and says so on the page that reaches it (`paging_limited`); from there it wants to be asked anew,
 * so only the cards after such a page count.
 */
function shownCards(pages: readonly CardPage[]): string[] {
  const restart = pages.map((page) => page.paging_limited).lastIndexOf(true) + 1;
  return pages.slice(restart).flatMap((page) => page.items.map((card) => card.content_id));
}

/**
 * One run of suggestions, page by page; another `run` is read afresh. `genres` narrows "discover"
 * and is empty for all. A failed read of a further page would mark the cards as outdated and have
 * them read again under the viewer who comes back from the player, hence `static`.
 */
export function useWatchTonightCards(
  mode: WatchTonightMode,
  genres: readonly string[],
  run: number,
) {
  const { client, baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  const query = useInfiniteQuery({
    queryKey: [ROOT, baseUrl, profileId, mode, genres, run],
    staleTime: 'static',
    retry: retryUnlessMissing,
    initialPageParam: [] as string[],
    queryFn: async ({ pageParam }) => {
      const { data, error, response } = await client.GET(
        '/api/v2/recommendations/watch-tonight/cards',
        {
          params: {
            query: {
              mode,
              genres: [...genres],
              exclude_ids: pageParam,
              backdrop_width: BACKDROP_WIDTH,
              logo_width: imageSlots.logo(),
            },
          },
        },
      );
      if (!data) throw toApiError(error, response);
      return data;
    },
    getNextPageParam: (last, pages) => (last.has_more ? shownCards(pages) : undefined),
  });
  return { ...query, isMissing: lacksRoute(query.error) };
}

/**
 * Whether the way into Watch Tonight is drawn. No capability says it: a 404 on a read of cards does,
 * for as long as that read is remembered. Cards are only read while no screen that asks is shown,
 * so the answer cannot change under it.
 */
export function useWatchTonightOffered(): boolean {
  const { baseUrl } = useSilo();
  return !useQueryClient()
    .getQueryCache()
    .findAll({ queryKey: [ROOT, baseUrl] })
    .some((query) => lacksRoute(query.state.error));
}
