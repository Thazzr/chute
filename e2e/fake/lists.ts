import type { Area } from './area.ts';
import { MOVIES } from './titles.ts';

/** The viewer's own lists: favourites, watchlist and history. */
export interface ListOptions {
  /**
   * The viewer has favourites, a watchlist and a history of three titles each, and the server keeps
   * what is added to them and removed, and the sort of the first two; without it the three lists are
   * empty and no sort is saved.
   */
  lists?: boolean;
}

export const listsArea: Area = (options) => {
  /** The viewer's own lists, each in its own order; a list that is not wanted is empty. */
  const lists: Record<string, string[]> = options.lists
    ? {
        favorites: ['m2', 'm4', 's1'],
        watchlist: ['m3', 's1', 'm1'],
        history: ['s1', 'm1', 'm6'],
      }
    : { favorites: [], watchlist: [], history: [] };
  /** A query without a source asks the whole library. */
  const library = ['s1', ...MOVIES.map(({ id }) => id)];
  /** The sort saved for a list; it is applied when a query names none. */
  const savedSorts: Record<string, { field: string; order: string }> = {};
  return {
    recordedBodies: /^\/api\/v2\/(catalog\/query|history\/remove|collections\/sort-preference)$/,
    answer({ method, path, route, body, send, sendNothing }) {
      const flagWrite = /^\/api\/v2\/(favorites|watchlist)\/(\w+)$/.exec(path);
      if (options.lists && flagWrite) {
        const [, list, id] = flagWrite as unknown as [string, string, string];
        const others = lists[list]!.filter((entry) => entry !== id);
        lists[list] = method === 'PUT' ? [id, ...others] : others;
        return sendNothing();
      }
      switch (route) {
        case 'POST /api/v2/catalog/query': {
          const query = JSON.parse(body) as {
            source?: string;
            sort?: string;
            order?: string;
            type?: string;
          };
          const series = { id: 's1', title: 'A Show', year: 2020 };
          const items = (query.source ? lists[query.source]! : library)
            .map((id) => ({
              content_id: id,
              type: id === 's1' ? 'series' : 'movie',
              ...(id === 's1' ? { play_content_id: 'e11' } : {}),
              title: [series, ...MOVIES].find((entry) => entry.id === id)!.title,
              year: [series, ...MOVIES].find((entry) => entry.id === id)!.year,
              user_state: {
                in_watchlist: lists.watchlist!.includes(id),
                is_favorite: lists.favorites!.includes(id),
                not_interested: false,
                played: lists.history!.includes(id),
              },
            }))
            .filter(({ type }) => !query.type || query.type === 'video' || query.type === type);
          const applied = query.sort
            ? { field: query.sort, order: query.order }
            : savedSorts[query.source ?? ''];
          if (applied?.field === 'title') {
            const direction = applied.order === 'desc' ? -1 : 1;
            items.sort((a, b) => a.title.localeCompare(b.title) * direction);
          }
          return send(200, {
            items,
            total: items.length,
            total_exact: true,
            window_cursor: 'w',
            page: { has_more: false },
            ...(applied?.field ? { effective_sort: applied } : {}),
          });
        }
        case 'GET /api/v2/collections/capabilities':
          return send(200, {
            sort_preference_kinds: options.lists
              ? ['library', 'user', 'watchlist', 'favorites']
              : [],
          });
        case 'PUT /api/v2/collections/sort-preference': {
          const sort = JSON.parse(body) as {
            collection_kind: string;
            field: string;
            order: string;
          };
          savedSorts[sort.collection_kind] = { field: sort.field, order: sort.order };
          return send(200, sort);
        }
        case 'POST /api/v2/history/remove': {
          const { targets } = JSON.parse(body) as { targets: { content_id: string }[] };
          lists.history = lists.history!.filter(
            (id) => !targets.some((target) => target.content_id === id),
          );
          return sendNothing();
        }
        default:
          return false;
      }
    },
  };
};
