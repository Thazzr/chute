import { useCallback } from 'react';
import { useInfiniteQuery, type InfiniteData } from '@tanstack/react-query';
import { toApiError } from '../../api/client';
import type { components } from '../../api/generated/schema';
import { catalogRead } from '../../app/catalogReads';
import { useSilo } from '../../app/SiloContext';
import { gridImageQuery } from '../../ui/media';
import { GRID_PAGE_SIZE } from '../home/queries';
import { OPENABLE, type ListOrder, type ListType, type PersonalList } from './lists';
import { isTakenOff, listKey, useRemovals } from './removals';

/** A page as it was answered, with when it was asked for (`performance.now()`). */
type ListPage = components['schemas']['CatalogBrowseCollection'] & { askedAt: number };

/** The reads of one list that name no sort, in every type: the server applies the saved one to them. */
export const serverOrderKey = (list: PersonalList, baseUrl: string, profileId: string) => [
  ...listKey(list, baseUrl, profileId),
  'server-order',
];

/**
 * The pages of one of the viewer's own lists, 40 titles at a time, following the server's cursor.
 * While a sort is on its way to the server (`saving`), a read that names none waits: it would still
 * get the order that is being replaced.
 */
export function useListPages(
  list: PersonalList,
  asked: ListOrder | undefined,
  type: ListType,
  saving: boolean,
) {
  const { client, baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  // Naming no sort gives the list its own order, or the one the profile saved for it.
  const order =
    asked && asked.sort !== 'list'
      ? { sort: asked.sort, order: asked.descending ? ('desc' as const) : ('asc' as const) }
      : undefined;
  const waits = saving && !order;
  const removals = useRemovals();
  return useInfiniteQuery({
    // A read that waits has a key of its own, so the order that is being replaced does not show.
    queryKey: order
      ? [...listKey(list, baseUrl, profileId), order, type]
      : [...serverOrderKey(list, baseUrl, profileId), type, waits],
    enabled: !waits,
    meta: catalogRead('pages', baseUrl, profileId),
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }): Promise<ListPage> => {
      const askedAt = performance.now();
      const { data, error, response } = await client.POST('/api/v2/catalog/query', {
        params: { query: gridImageQuery() },
        body: {
          source: list,
          ...(type === 'all' ? { groups: [OPENABLE] } : { type }),
          ...order,
          limit: GRID_PAGE_SIZE,
          cursor: pageParam,
          // Only the first page asks for the total the view shows.
          skip_total: pageParam === undefined ? undefined : true,
        },
      });
      if (!data) throw toApiError(error, response);
      return { ...data, askedAt };
    },
    getNextPageParam: (last) => (last.page?.has_more ? last.page.next_cursor : undefined),
    select: useCallback(
      (data: InfiniteData<ListPage>) => {
        const key = listKey(list, baseUrl, profileId);
        let gone = 0;
        const pages = data.pages.map(({ askedAt, ...page }) => {
          const items = page.items.filter(
            (item) => !isTakenOff(removals, key, item.content_id, askedAt),
          );
          gone += page.items.length - items.length;
          return { ...page, items };
        });
        // The view shows the first page's total.
        pages[0] = { ...pages[0]!, total: pages[0]!.total - gone };
        return { ...data, pages };
      },
      [removals, list, baseUrl, profileId],
    ),
  });
}
