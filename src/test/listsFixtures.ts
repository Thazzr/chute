// An MSW harness for the viewer's own lists (favourites, watchlist, history) that keeps them as the
// server does, typed against the generated schema like the other fixtures.
import { HttpResponse, http } from 'msw';
import type { SetupServer } from 'msw/node';
import type { components, paths } from '../api/generated/schema';
import type { PersonalList } from '../features/lists/lists';
import { BASE_URL } from './apiFixtures';
import { catalogItem, catalogPage } from './flowFixtures';

type S = components['schemas'];
type Query = paths['/api/v2/catalog/query']['post']['requestBody']['content']['application/json'];

/** A title of a list; its flags say on which of them it stands. */
export function listed(id: string, overrides: Partial<S['CatalogItem']> = {}): S['CatalogItem'] {
  return catalogItem({
    content_id: id,
    title: `Title ${id}`,
    user_state: { in_watchlist: true, is_favorite: true, not_interested: false, played: false },
    ...overrides,
  });
}

type PageAnswer = S['CatalogBrowseCollection'] | Response | undefined;

/** Serves the lists; the returned object holds them, records the calls and holds writes back. */
export function serveLists(
  server: SetupServer,
  lists: Partial<Record<PersonalList, S['CatalogItem'][]>>,
  options: {
    /** Answers a read in place of the list it asks for. */
    page?: (query: Query) => PageAnswer | Promise<PageAnswer>;
    /** Refuses the writes that are answered while it is set. */
    refuse?: boolean;
  } = {},
) {
  const state = {
    lists,
    options,
    reads: [] as Query[],
    /** The `poster_width` of every read. */
    widths: [] as (string | null)[],
    writes: [] as string[],
    /** The bodies of the removals from the history. */
    removals: [] as S['HistoryRemoveInputBody'][],
    /** What the next write waits for. */
    gate: Promise.resolve(),
  };
  /** As the server does: the rules of a group on the type, any of which has to match. */
  const matching = (query: Query) => {
    const types = query.groups?.flatMap(({ rules }) => rules.map(({ value }) => value));
    return (state.lists[query.source as PersonalList] ?? []).filter(
      (item) => !types || types.includes(item.type),
    );
  };
  const take = (list: PersonalList, id: string) => {
    state.lists[list] = state.lists[list]?.filter((item) => item.content_id !== id);
  };
  const answer = async (write: () => void) => {
    await state.gate;
    if (options.refuse) return new HttpResponse(null, { status: 500 });
    write();
    return new HttpResponse(null, { status: 204 });
  };
  server.use(
    http.post<never, Query>(`${BASE_URL}/api/v2/catalog/query`, async ({ request }) => {
      const query = await request.json();
      state.reads.push(query);
      state.widths.push(new URL(request.url).searchParams.get('poster_width'));
      const custom = await options.page?.(query);
      if (custom instanceof Response) return custom;
      return HttpResponse.json(custom ?? catalogPage(matching(query)));
    }),
    http.put(`${BASE_URL}/api/v2/:list/:id`, ({ params }) => {
      state.writes.push(`PUT ${String(params.list)}/${String(params.id)}`);
      return answer(() => undefined);
    }),
    http.delete(`${BASE_URL}/api/v2/:list/:id`, ({ params }) => {
      const [list, id] = [String(params.list), String(params.id)];
      state.writes.push(`DELETE ${list}/${id}`);
      return answer(() => take(list as PersonalList, id));
    }),
    http.post<never, S['HistoryRemoveInputBody']>(
      `${BASE_URL}/api/v2/history/remove`,
      async ({ request }) => {
        const body = await request.json();
        state.removals.push(body);
        return answer(() => body.targets.forEach((target) => take('history', target.content_id)));
      },
    ),
  );
  return state;
}
