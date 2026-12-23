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

type SortPreference = S['CollectionSortPreference'];

/** What the server's collections can do: all of it, with a sort saved for the lists in `kinds`. */
function collectionCapabilities(kinds: string[]): S['CollectionCapabilities'] {
  return {
    allowed: true,
    artwork: true,
    collection_default_sort: true,
    collection_sort_preferences: true,
    contains_item: true,
    create_description: true,
    display_filter_fields: ['type', 'watched'],
    display_filter_presets: { media: ['all'], watched: ['all'] },
    effective_collection_sort: true,
    groups: false,
    import_sources: ['tmdb'],
    imports: true,
    item_reorder: true,
    login_sharing: true,
    mdblist_account_lists: false,
    mdblist_account_lists_connectable: false,
    mdblist_search: false,
    poster_collages: true,
    preview_posters: true,
    revision: 'r1',
    schedule_time_zone: { abbreviation: 'UTC', utc_offset: '+00:00' },
    sort_preference_kinds: kinds,
    state: 'available',
    sync_schedule_editable: true,
  };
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
    /** The lists the server saves a sort for: as it names them, or what a function answers. */
    saves?: string[] | (() => Response | Promise<Response>);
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
    /** The bodies of the writes of a sort. */
    sortWrites: [] as SortPreference[],
    /** The saved sorts, each under its profile and list (`p1 watchlist`). */
    saved: {} as Record<string, Pick<SortPreference, 'field' | 'order'>>,
    /** The profile of every question what the server's collections can do. */
    capabilityReads: [] as (string | null)[],
    /** What the next write waits for. */
    gate: Promise.resolve(),
  };
  /** As the server does: the type, or the rules of a group on it, any of which has to match. */
  const matching = (query: Query) => {
    const types =
      query.type && query.type !== 'video'
        ? [query.type]
        : query.groups?.flatMap(({ rules }) => rules.map(({ value }) => value));
    return (state.lists[query.source as PersonalList] ?? []).filter(
      (item) => !types || types.includes(item.type),
    );
  };
  const savedKey = (request: Request, list: string) =>
    `${request.headers.get('X-Profile-Id')} ${list}`;
  /** By title or by year; any other sort leaves the list in its own order. */
  const ordered = (items: S['CatalogItem'][], by?: { field: string; order: string }) => {
    const direction = by?.order === 'desc' ? -1 : 1;
    const sorted = [...items];
    if (by?.field === 'title') sorted.sort((a, b) => a.title.localeCompare(b.title) * direction);
    if (by?.field === 'year') sorted.sort((a, b) => (a.year! - b.year!) * direction);
    return sorted;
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
      if (custom) return HttpResponse.json(custom);
      const applied = query.sort
        ? { field: query.sort, order: query.order! }
        : state.saved[savedKey(request, query.source!)];
      const page = catalogPage(ordered(matching(query), applied));
      return HttpResponse.json(applied?.field ? { ...page, effective_sort: applied } : page);
    }),
    http.get(`${BASE_URL}/api/v2/collections/capabilities`, ({ request }) => {
      state.capabilityReads.push(request.headers.get('X-Profile-Id'));
      const { saves = ['library', 'user', 'watchlist', 'favorites'] } = options;
      return typeof saves === 'function'
        ? saves()
        : HttpResponse.json(collectionCapabilities(saves));
    }),
    http.put<never, SortPreference>(
      `${BASE_URL}/api/v2/collections/sort-preference`,
      async ({ request }) => {
        const body = await request.json();
        state.sortWrites.push(body);
        await state.gate;
        if (options.refuse) return new HttpResponse(null, { status: 500 });
        const { collection_kind, field, order } = body;
        state.saved[savedKey(request, collection_kind)] = { field, order };
        return HttpResponse.json(body);
      },
    ),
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
