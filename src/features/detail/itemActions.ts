// What a viewer may change on a title from its detail page: watched state, favourite, watchlist,
// "not interested" and the star rating; the menu of a card changes the same ones. Each write
// goes through the generated client. What it says to the viewer and what is read again belong to
// the mutation itself, so both happen even when the page or the menu that started it is gone.
import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { toApiError } from '../../api/client';
import type { components } from '../../api/generated/schema';
import { useNotify } from '../../app/notice';
import { useSilo } from '../../app/SiloContext';
import { useT, type MessageKey } from '../../i18n';
import type { CatalogItem } from '../../ui/media';
import { clearsShow } from '../cardMenu/entries';
import { refreshCards } from '../cardMenu/refreshCards';
import type { ItemDetail } from './info';
import { itemDetailKey } from './queries';
import type { PersonalList } from '../lists/lists';
import { takeOffList } from '../lists/queries';

/** The flags of `user_state` a viewer can switch on and off. */
export type UserFlag = 'is_favorite' | 'in_watchlist' | 'not_interested';

const NO_STATE: components['schemas']['CatalogItemUserState'] = {
  in_watchlist: false,
  is_favorite: false,
  not_interested: false,
  played: false,
};

/**
 * Marks a title (or a series, which marks all its episodes) watched or unwatched. Nothing changes
 * on screen before the server has answered; then every read that shows the title's state is read
 * again (the item, its series, the seasons, the episode lists, every list of cards), and the
 * mutation stays pending until the page shows the new state.
 */
export function useSetWatched() {
  const { client } = useSilo();
  const t = useT();
  const notify = useNotify();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, played }: { id: string; played: boolean }) => {
      const params = { params: { path: { id } } };
      const { error, response } = played
        ? await client.POST('/api/v2/watched/{id}', params)
        : await client.DELETE('/api/v2/watched/{id}', params);
      if (!response.ok) throw toApiError(error, response);
    },
    onSuccess: (_data, { played }) => {
      notify(t(played ? 'detail.markedWatched' : 'detail.markedUnwatched'));
      return refreshCards(queryClient);
    },
    onError: () => notify(t('detail.watchedFailed')),
  });
}

/** Shows `patch` on the cached item at once; the returned function puts the shown values back. */
function showOnItem(
  queryClient: QueryClient,
  key: readonly unknown[],
  patch: (item: ItemDetail) => ItemDetail,
  restore: (item: ItemDetail, before: ItemDetail) => ItemDetail,
) {
  const before = queryClient.getQueryData<ItemDetail>(key);
  queryClient.setQueryData<ItemDetail>(key, (item) => (item ? patch(item) : item));
  return () => {
    if (before) {
      queryClient.setQueryData<ItemDetail>(key, (item) => (item ? restore(item, before) : item));
    }
  };
}

/** What a changed flag says; "not interested" says something only when it fails, as on the web. */
const FLAG_TEXTS: Record<
  UserFlag,
  { done?: { on: MessageKey; off: MessageKey }; failed: MessageKey }
> = {
  is_favorite: {
    done: { on: 'detail.favoritesAdded', off: 'detail.favoritesRemoved' },
    failed: 'detail.favoritesFailed',
  },
  in_watchlist: {
    done: { on: 'detail.watchlistAdded', off: 'detail.watchlistRemoved' },
    failed: 'detail.watchlistFailed',
  },
  not_interested: { failed: 'detail.notInterestedFailed' },
};

/** The list of the viewer's that a flag stands for. */
const FLAG_LISTS: Partial<Record<UserFlag, PersonalList>> = {
  is_favorite: 'favorites',
  in_watchlist: 'watchlist',
};

/**
 * Switches a flag of a title (favourite, watchlist, not interested) on or off. Its detail page and
 * the list it leaves show the new state while the request runs and take it back if it fails.
 */
export function useSetUserFlag() {
  const { client, baseUrl, session } = useSilo();
  const queryClient = useQueryClient();
  const t = useT();
  const notify = useNotify();
  return useMutation({
    mutationFn: async ({ id, flag, on }: { id: string; flag: UserFlag; on: boolean }) => {
      const params = { params: { path: { item_id: id } } };
      let result;
      if (flag === 'is_favorite') {
        result = on
          ? await client.PUT('/api/v2/favorites/{item_id}', params)
          : await client.DELETE('/api/v2/favorites/{item_id}', params);
      } else if (flag === 'in_watchlist') {
        result = on
          ? await client.PUT('/api/v2/watchlist/{item_id}', params)
          : await client.DELETE('/api/v2/watchlist/{item_id}', params);
      } else {
        result = on
          ? await client.PUT('/api/v2/not-interested/{item_id}', params)
          : await client.DELETE('/api/v2/not-interested/{item_id}', params);
      }
      if (!result.response.ok) throw toApiError(result.error, result.response);
    },
    onMutate: async ({ id, flag, on }) => {
      const key = itemDetailKey(baseUrl, session.get()?.profileId ?? '', id);
      await queryClient.cancelQueries({ queryKey: key });
      const list = on ? undefined : FLAG_LISTS[flag];
      return {
        takenOff: list && (await takeOffList(queryClient, list, id)),
        undo: showOnItem(
          queryClient,
          key,
          (item) => ({ ...item, user_state: { ...(item.user_state ?? NO_STATE), [flag]: on } }),
          (item, before) => ({
            ...item,
            user_state: {
              ...(item.user_state ?? NO_STATE),
              [flag]: before.user_state?.[flag] ?? false,
            },
          }),
        ),
      };
    },
    onError: (_error, { flag }, context) => {
      context?.undo();
      context?.takenOff?.putBack();
      notify(t(FLAG_TEXTS[flag].failed));
    },
    onSuccess: (_data, { flag, on }, { takenOff }) => {
      takenOff?.confirm();
      const { done } = FLAG_TEXTS[flag];
      if (done) notify(t(on ? done.on : done.off));
      void refreshCards(queryClient);
    },
  });
}

/**
 * Takes a title off the viewer's history, and with it its watched state and its position: of the
 * whole show for a series or a season, as Silo's web app does. The title leaves the shown list at
 * once and comes back if the request fails.
 */
export function useRemoveFromHistory() {
  const { client } = useSilo();
  const queryClient = useQueryClient();
  const t = useT();
  const notify = useNotify();
  return useMutation({
    mutationFn: async (item: CatalogItem) => {
      const { error, response } = await client.POST('/api/v2/history/remove', {
        body: {
          targets: [{ content_id: item.content_id, scope: clearsShow(item) ? 'show' : 'item' }],
        },
      });
      if (!response.ok) throw toApiError(error, response);
    },
    onMutate: (item) => takeOffList(queryClient, 'history', item.content_id),
    onError: (_error, _item, takenOff) => {
      takenOff?.putBack();
      notify(t('history.remove.failed'));
    },
    onSuccess: (_data, _item, takenOff) => {
      takenOff.confirm();
      notify(t('history.remove.done'));
      void refreshCards(queryClient);
    },
  });
}

/** Sets the rating of the title, the server's score from 1 to 10 (two per star), or clears it with `null`; shown at once, taken back on failure. */
export function useSetRating(itemId: string) {
  const { client, baseUrl, session } = useSilo();
  const queryClient = useQueryClient();
  const key = itemDetailKey(baseUrl, session.get()?.profileId ?? '', itemId);
  return useMutation({
    mutationFn: async (rating: number | null) => {
      const params = { params: { path: { item_id: itemId } } };
      const { error, response } =
        rating === null
          ? await client.DELETE('/api/v2/ratings/{item_id}', params)
          : await client.PUT('/api/v2/ratings/{item_id}', { ...params, body: { rating } });
      if (!response.ok) throw toApiError(error, response);
    },
    onMutate: async (rating) => {
      await queryClient.cancelQueries({ queryKey: key });
      return {
        undo: showOnItem(
          queryClient,
          key,
          (item) => ({ ...item, user_rating: rating ?? undefined }),
          (item, before) => ({ ...item, user_rating: before.user_rating }),
        ),
      };
    },
    onError: (_error, _variables, context) => context?.undo(),
  });
}
