import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import { toApiError, type SiloClient } from '../../api/client';
import type { components } from '../../api/generated/schema';
import { lacksRoute } from '../../api/problem';
import { useNotify } from '../../app/notice';
import { useSilo } from '../../app/SiloContext';
import { useT, type MessageKey } from '../../i18n';
import { useNextPage } from '../../ui/media';
import { retryUnlessMissing } from '../detail/queries';
import { quietPeriod } from '../search/queries';
import { mayWithdraw } from './standing';

type S = components['schemas'];
/** A title of a row; the library may or may not have it. */
export type RequestTitle = S['RequestMediaResult'];
/** What the server knows of one such title, for its page. */
export type RequestDetail = S['RequestMediaDetail'];
export type RequestSeason = S['RequestMediaSeason'];
/** One of the account's own requests. */
export type MyRequest = S['MediaRequest'];
export type NewRequest = S['MediaRequestCreate'];

/** What opening the page of a title that is not in the library needs. */
export interface RequestTarget {
  mediaType: NewRequest['media_type'];
  tmdbId: number;
}

/** Every read below starts with it, so that a change to a request has them all read again. */
const ROOT = 'requests';
export const REQUEST_READS = [ROOT];

function useReader() {
  const { client, baseUrl, session } = useSilo();
  return { client, session, owner: [baseUrl, session.get()?.profileId ?? ''] };
}

function useRequestStatus() {
  const { client, owner } = useReader();
  return useQuery({
    queryKey: [ROOT, 'status', ...owner],
    // A server without the route is not asked again.
    retry: retryUnlessMissing,
    enabled: (query) => !lacksRoute(query.state.error),
    queryFn: async () => {
      const { data, error, response } = await client.GET('/api/v2/requests/status', {});
      if (!data) throw toApiError(error, response);
      return data;
    },
  });
}

/** Everything, or, for a profile that is barred from requests, only what it has requested before. */
export type RequestAccess = 'all' | 'own';

/**
 * What this profile may do about requests here. Only the server's own yes counts, so it is null before its
 * first answer. That answer holds while a later read fails, unless the server turns out to have no such route.
 */
export function useRequestAccess(): RequestAccess | null {
  const { data, error } = useRequestStatus();
  if (!data?.requests_enabled || lacksRoute(error)) return null;
  return data.allowed ? 'all' : 'own';
}

/**
 * Whether there is a Requests page for this profile. A barred one has it for the requests it has made, and
 * keeps it while it is open (`open`), also when the last of them goes.
 */
export function useRequestsOffered(open: boolean): boolean {
  const access = useRequestAccess();
  const barred = access === 'own';
  const { data: own = [] } = useMyRequests({ enabled: barred });
  return access === 'all' || (barred && (open || own.length > 0));
}

/** Whether the server lets an account remove its own failed requests. */
export const useRemovalOffered = () => useRequestStatus().data?.remove_failed_supported === true;

/**
 * The rows of the Requests page in the server's order. One without titles is left out, and with that the
 * rows of studios, networks and genres, which never have any.
 */
export function useRequestRows() {
  const { client, owner } = useReader();
  return useQuery({
    queryKey: [ROOT, 'discover', ...owner],
    queryFn: async () => {
      const { data, error, response } = await client.GET('/api/v2/requests/discover', {});
      if (!data) throw toApiError(error, response);
      return data.row_order.flatMap((row) => {
        const titles = data.items.find(({ key }) => key === row.key)?.results ?? [];
        return titles.length > 0 ? [{ ...row, titles }] : [];
      });
    },
  });
}

/** The server searches from two characters on. */
const SEARCH_LEAST = 2;

/** So many pages in a row without a title to request end a search. */
const PAGES_IN_VAIN = 5;

const NO_TITLES: RequestTitle[] = [];
export const requestTitleKey = (title: RequestTitle) => `${title.media_type}:${title.tmdb_id}`;

/** What each page has that the library does not, and no page before it. */
const missingByPage = (pages: S['RequestMediaPage'][]) => {
  const seen = new Set<string>();
  return pages.map(({ results }) =>
    results.filter((title) => {
      const key = requestTitleKey(title);
      if (title.library_content_id || seen.has(key)) return false;
      seen.add(key);
      return true;
    }),
  );
};
const missingTitles = ({ pages }: InfiniteData<S['RequestMediaPage']>) => {
  const missing = missingByPage(pages);
  return { titles: missing.flat(), first: missing.find((page) => page.length > 0) ?? NO_TITLES };
};

/**
 * The titles that match `query` and are not in the library, and none for a text that is too short. They
 * wait for the typing like the search of the library does. Pages that hold only titles of the library are
 * passed over until one has something to show (`first` is what it has); a page that fails ends that, and
 * so do five of them in a row, here and for whoever asks for more pages.
 */
export function useRequestSearch(query: string, mediaType: 'all' | 'movie' | 'series') {
  const { client, owner } = useReader();
  const enabled = query.length >= SEARCH_LEAST;
  const read = useInfiniteQuery({
    queryKey: [ROOT, 'search', mediaType, query, ...owner],
    enabled,
    initialPageParam: 1,
    placeholderData: keepPreviousData,
    queryFn: async ({ pageParam, signal }) => {
      if (pageParam === 1) await quietPeriod(signal);
      const { data, error, response } = await client.GET('/api/v2/requests/search', {
        params: { query: { q: query, media_type: mediaType, page: pageParam } },
        signal,
      });
      if (!data) throw toApiError(error, response);
      return data;
    },
    getNextPageParam: ({ page, total_pages }, pages) => {
      const latest = missingByPage(pages).slice(-PAGES_IN_VAIN);
      const inVain = latest.length === PAGES_IN_VAIN && latest.flat().length === 0;
      return page < total_pages && !inVain ? page + 1 : undefined;
    },
    select: missingTitles,
  });
  const { titles, first } = (enabled && read.data) || { titles: NO_TITLES, first: NO_TITLES };
  const none = enabled && titles.length === 0;
  useNextPage(
    {
      hasMore: read.hasNextPage,
      busy: read.isFetching,
      answeredAt: read.dataUpdatedAt,
      load: () => void read.fetchNextPage(),
    },
    0,
    none,
  );
  const failed = none && read.isError;
  const searching =
    enabled && !failed && (read.isPending || read.isPlaceholderData || (none && read.hasNextPage));
  return { ...read, titles, first, searching, failed, nothing: none && !searching };
}

const MINE_PAGE = 50;
const MINE_MOST = 100;
const DOWNLOAD_POLL_MS = 30_000;

/**
 * The newest requests of the account, 100 at most, from all its profiles; a barred profile gets its own only.
 * Whoever shows them (`shown`) has them read again every half minute while something is being downloaded.
 */
export function useMyRequests({ shown = false, enabled = true } = {}) {
  const { client, owner } = useReader();
  return useQuery({
    queryKey: [ROOT, 'mine', ...owner],
    enabled,
    refetchInterval: ({ state }) =>
      shown && state.data?.some(({ download }) => download) ? DOWNLOAD_POLL_MS : false,
    queryFn: async () => {
      const requests: MyRequest[] = [];
      let cursor: string | undefined;
      do {
        const { data, error, response } = await client.GET('/api/v2/requests/mine', {
          params: { query: { limit: MINE_PAGE, cursor } },
        });
        if (!data) throw toApiError(error, response);
        requests.push(...data.items);
        cursor = data.page?.next_cursor;
      } while (cursor && requests.length < MINE_MOST);
      return requests;
    },
  });
}

/**
 * Whether a season of a series in the library can be requested or has been, with the request the server
 * offers for it. A server or a profile without requests is offered nothing.
 */
export function useSeasonRequestState(seasonId: string | undefined, enabled: boolean) {
  const { client, owner } = useReader();
  return useQuery({
    queryKey: [ROOT, 'season', seasonId, ...owner],
    enabled: enabled && seasonId !== undefined,
    retry: retryUnlessMissing,
    queryFn: async () => {
      const { data, error, response } = await client.GET(
        '/api/v2/catalog/items/{id}/request-state',
        { params: { path: { id: seasonId ?? '' } } },
      );
      if (!data) throw toApiError(error, response);
      return data;
    },
  });
}

/** The id of a title's request if the account can take it back. */
async function withdrawable(
  client: SiloClient,
  { request_id: id, state }: RequestTitle['request'],
  accountId: string | undefined,
): Promise<string | null> {
  if (!id || (state !== 'pending' && state !== 'approved')) return null;
  const { data, error, response } = await client.GET('/api/v2/requests/{id}', {
    params: { path: { id } },
  });
  if (data) return mayWithdraw(data, accountId) ? id : null;
  // The answers for a request that another account made.
  if (response.status === 403 || response.status === 404) return null;
  throw toApiError(error, response);
}

/**
 * One title, and the request for it that the viewer can take back, if there is one. Both come as one
 * answer, so the page never shows the one without the other.
 */
export function useRequestTitle({ mediaType, tmdbId }: RequestTarget) {
  const { client, session, owner } = useReader();
  return useQuery({
    queryKey: [ROOT, 'detail', mediaType, tmdbId, ...owner],
    retry: retryUnlessMissing,
    queryFn: async () => {
      const { data, error, response } = await client.GET(
        '/api/v2/requests/detail/{media_type}/{tmdb_id}',
        { params: { path: { media_type: mediaType, tmdb_id: tmdbId } } },
      );
      if (!data) throw toApiError(error, response);
      return {
        title: data,
        withdrawId: await withdrawable(client, data.request, session.get()?.user?.id),
      };
    },
  });
}

/**
 * A change to a request. A notice says what came of it, and either way everything read about requests is
 * read again. A change that went through stays pending until that is done, so its button is spent until
 * the page shows the new state; one that failed can be tried again at once.
 */
function useRequestChange<V>(
  send: (variables: V) => Promise<{ error?: unknown; response: Response }>,
  texts: { done: MessageKey; failed: MessageKey },
) {
  const queryClient = useQueryClient();
  const notify = useNotify();
  const t = useT();
  return useMutation({
    mutationFn: async (variables: V) => {
      const { error, response } = await send(variables);
      if (!response.ok) throw toApiError(error, response);
    },
    onSuccess: () => notify(t(texts.done)),
    onError: () => notify(t(texts.failed)),
    onSettled: async (_, error) => {
      const readAgain = queryClient.invalidateQueries({ queryKey: REQUEST_READS });
      if (!error) await readAgain;
    },
  });
}

export function useSendRequest() {
  const { client } = useSilo();
  return useRequestChange((body: NewRequest) => client.POST('/api/v2/requests', { body }), {
    done: 'requests.sent',
    failed: 'requests.sendFailed',
  });
}

export function useWithdrawRequest() {
  const { client } = useSilo();
  return useRequestChange(
    (id: string) =>
      client.POST('/api/v2/requests/{id}/cancel', { params: { path: { id } }, body: {} }),
    { done: 'requests.withdraw.done', failed: 'requests.withdraw.failed' },
  );
}

export function useRemoveRequest() {
  const { client } = useSilo();
  return useRequestChange(
    (id: string) => client.DELETE('/api/v2/requests/{id}', { params: { path: { id } } }),
    { done: 'requests.remove.done', failed: 'requests.withdraw.failed' },
  );
}
