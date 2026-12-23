import { useInfiniteQuery, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { toApiError } from '../../api/client';
import type { components } from '../../api/generated/schema';
import { useSilo } from '../../app/SiloContext';
import { gridImageQuery, type CatalogItem } from '../../ui/media';
import { GRID_PAGE_SIZE } from '../home/queries';
import { OPENABLE, type ListSelection, type PersonalList } from './lists';

type ListPages = InfiniteData<components['schemas']['CatalogBrowseCollection']>;

/**
 * Every read of one list, whatever its sort and type. Under `library`, so what drops or renews the
 * library's reads (another profile, a change to a title) does the same to these.
 */
const listKey = (list: PersonalList) => ['library', 'list', list];

/** The pages of one of the viewer's own lists, 40 titles at a time, following the server's cursor. */
export function useListPages(list: PersonalList, { sort, descending, type }: ListSelection) {
  const { client, baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  // Naming no sort gives the list its own order (or the one the profile saved for it).
  const order =
    sort === 'list'
      ? undefined
      : { sort, order: descending ? ('desc' as const) : ('asc' as const) };
  return useInfiniteQuery({
    queryKey: [...listKey(list), baseUrl, profileId, type, order],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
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
      return data;
    },
    getNextPageParam: (last) => (last.page?.has_more ? last.page.next_cursor : undefined),
  });
}

const indexIn = (items: readonly CatalogItem[], id: string) =>
  items.findIndex((item) => item.content_id === id);

/** The list with the titles of one page changed, and its count by `change`. */
function withPage(
  data: ListPages,
  at: number,
  change: 1 | -1,
  edit: (items: CatalogItem[]) => CatalogItem[],
): ListPages {
  const pages = data.pages.map((page, i) =>
    i === at ? { ...page, items: edit(page.items) } : page,
  );
  // The view shows the first page's total.
  pages[0] = { ...pages[0]!, total: pages[0]!.total + change };
  return { ...data, pages };
}

/**
 * Takes a title out of a list and its count before the server has answered. The returned function
 * puts it back where it stood, and only it: another title can have left the list meanwhile. The list
 * is then read again, because a read that was on its way has been cancelled.
 */
export async function takeOffList(
  queryClient: QueryClient,
  list: PersonalList,
  id: string,
): Promise<() => void> {
  const queryKey = listKey(list);
  // An answer from before the removal would bring the card back.
  await queryClient.cancelQueries({ queryKey });
  const undo: (() => void)[] = [];
  for (const [key, data] of queryClient.getQueriesData<ListPages>({ queryKey })) {
    const at = data?.pages.findIndex((page) => indexIn(page.items, id) >= 0) ?? -1;
    if (!data || at < 0) continue;
    const { items } = data.pages[at]!;
    const item = items[indexIn(items, id)]!;
    const before = items.slice(0, indexIn(items, id));
    queryClient.setQueryData(
      key,
      withPage(data, at, -1, (now) => now.filter((other) => other !== item)),
    );
    undo.push(() =>
      queryClient.setQueryData<ListPages>(key, (now) => {
        // A read since then can have brought it back already.
        if (!now || now.pages.some((page) => indexIn(page.items, id) >= 0)) return now;
        return withPage(now, at, 1, (left) => {
          const place = before.filter((other) => indexIn(left, other.content_id) >= 0).length;
          return [...left.slice(0, place), item, ...left.slice(place)];
        });
      }),
    );
  }
  return () => {
    undo.forEach((putBack) => putBack());
    void queryClient.invalidateQueries({ queryKey });
  };
}
