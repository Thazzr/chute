import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toApiError, type SiloClient } from '../../api/client';
import type { components } from '../../api/generated/schema';
import { lacksRoute } from '../../api/problem';
import { useNotify } from '../../app/notice';
import { useSilo } from '../../app/SiloContext';
import { useT, type MessageKey } from '../../i18n';
import { retryUnlessMissing } from '../detail/queries';
import { mayWithdraw } from './standing';

type S = components['schemas'];
/** A title of a row; the library may or may not have it. */
export type RequestTitle = S['RequestMediaResult'];
/** What the server knows of one such title, for its page. */
export type RequestDetail = S['RequestMediaDetail'];
export type RequestSeason = S['RequestMediaSeason'];
export type NewRequest = S['MediaRequestCreate'];

/** What opening the page of a title that is not in the library needs. */
export interface RequestTarget {
  mediaType: NewRequest['media_type'];
  tmdbId: number;
}

/** Every read below starts with it, so that a change to a request has them all read again. */
const ROOT = 'requests';

function useReader() {
  const { client, baseUrl, session } = useSilo();
  return { client, session, owner: [baseUrl, session.get()?.profileId ?? ''] };
}

/**
 * Whether this profile may request titles here. Only the server's own yes counts, so there is no page before
 * its first answer. That answer holds while a later read fails, unless the server turns out to have no such
 * route.
 */
export function useRequestsOffered(): boolean {
  const { client, owner } = useReader();
  const { data, error } = useQuery({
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
  return data?.requests_enabled === true && data.allowed && !lacksRoute(error);
}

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
      const readAgain = queryClient.invalidateQueries({ queryKey: [ROOT] });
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
