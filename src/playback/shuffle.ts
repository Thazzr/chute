// Shuffle playback. The server keeps the shuffle (what plays now and what comes next); the app
// starts it, asks it for the next title and ends it.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toApiError } from '../api/client';
import type { components } from '../api/generated/schema';
import { SiloApiError } from '../api/problem';
import { useNotify } from '../app/notice';
import { useSilo } from '../app/SiloContext';
import { useT, type MessageKey } from '../i18n';
import { cardUnwatched, isEpisode, slotWidth, type CatalogItem } from '../ui/media';
import type { StartIntent } from './resume';
import { useSpoilers, type NextSource, type NextTitle } from './upnext/nextSource';

type S = components['schemas'];
type Shuffle = S['Shuffle'];
type ScopeRequest = S['ShuffleScopeRequest'];

/** The shuffle a playback belongs to, as the player's route carries it. */
export interface ShufflePlay {
  id: string;
  /** What it draws from, for the end screen: "Movies". */
  scopeTitle: string;
}

const NOWHERE: readonly ScopeRequest['kind'][] = [];

/** The width of the end screen's picture, in CSS px (`.player-end-still`). */
const PICTURE_WIDTH = 640;

/** An episode's still comes as its poster, a movie shows its backdrop. */
const imageQuery = () => ({
  poster_width: slotWidth(PICTURE_WIDTH, 1),
  backdrop_width: slotWidth(PICTURE_WIDTH, 1),
});

const nothingPlays = (error: unknown) => error instanceof SiloApiError && error.status === 409;

function useShuffleKey() {
  const { baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  return (id: string) => ['shuffle', baseUrl, profileId, id];
}

/** What the server can shuffle; nothing while it has not said so. */
function useShuffleScopes(): readonly ScopeRequest['kind'][] {
  const { client, baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  const { data } = useQuery({
    queryKey: ['capabilities', 'shuffles', baseUrl, profileId],
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      const answer = await client.GET('/api/v2/shuffles/capabilities', {});
      if (!answer.data) throw toApiError(answer.error, answer.response);
      return answer.data;
    },
  });
  return data?.state === 'available' && data.allowed ? data.scope_kinds : NOWHERE;
}

/**
 * What a press on Shuffle does for a scope, or nothing where the server does not shuffle its kind
 * for this profile: it starts the shuffle and plays its first title from the beginning. A start
 * that has not answered yet is the only one: another press would leave a second shuffle on the
 * server.
 */
export function useStartShuffle(
  onPlay: (item: CatalogItem, intent: StartIntent, shuffle: ShufflePlay) => void,
): (kind: ScopeRequest['kind'], id: string) => (() => void) | undefined {
  const scopes = useShuffleScopes();
  const { client } = useSilo();
  const queryClient = useQueryClient();
  const keyOf = useShuffleKey();
  const t = useT();
  const notify = useNotify();
  const mutationKey = ['shuffle-start'];
  const { mutate } = useMutation({
    mutationKey,
    mutationFn: async (scope: ScopeRequest) => {
      const { data, error, response } = await client.POST('/api/v2/shuffles', {
        params: { query: imageQuery() },
        body: { scope },
      });
      if (!data) throw toApiError(error, response);
      return data;
    },
  });
  const start = (scope: ScopeRequest) => {
    // Asked of the client: the hook's own state is a render behind a second press.
    if (queryClient.isMutating({ mutationKey }) > 0) return;
    // Callbacks of this call: they do not run once the viewer has left the screen.
    mutate(scope, {
      onSuccess: (shuffle) => {
        queryClient.setQueryData(keyOf(shuffle.id), shuffle);
        onPlay(
          shuffle.current,
          { kind: 'beginning' },
          { id: shuffle.id, scopeTitle: shuffle.scope.title },
        );
      },
      onError: (error) =>
        notify(
          t(nothingPlays(error) ? 'player.shuffle.nothingToPlay' : 'player.shuffle.startFailed'),
        ),
    });
  };
  return (kind, id) => (scopes.includes(kind) ? () => start({ kind, id }) : undefined);
}

/** A press on the end screen that asks the server something and shows its answer. */
interface Request {
  send: () => Promise<{ data?: Shuffle; error?: unknown; response: Response }>;
  failed: MessageKey;
}

/**
 * The shuffle as the source of what comes after `contentId`, and `playNext`, which moves it on and
 * hands over the title that is current then. It is read each time the end screen comes up
 * (`showing`): the server replaces a next title that can no longer play.
 */
export function useShuffleSource(
  shuffle: ShufflePlay | undefined,
  contentId: string,
  showing: boolean,
  onPlay: (title: CatalogItem, automatic: boolean) => void,
  onStop: () => void,
): NextSource & { playNext(automatic: boolean): void } {
  const { client } = useSilo();
  const queryClient = useQueryClient();
  const t = useT();
  const spoilers = useSpoilers();
  const id = shuffle?.id ?? '';
  const queryKey = useShuffleKey()(id);
  const params = { path: { shuffle_id: id }, query: imageQuery() };
  const read = useQuery({
    queryKey,
    enabled: shuffle !== undefined && showing,
    staleTime: 0,
    queryFn: async () => {
      const { data, error, response } = await client.GET('/api/v2/shuffles/{shuffle_id}', {
        params,
      });
      if (!data) throw toApiError(error, response);
      return data;
    },
  });
  // The server's word that nothing plays any more outweighs the title read before; after any other
  // failure that title stands, and moving on checks it on the server.
  const known = nothingPlays(read.error) ? undefined : read.data;
  // A scope with one playable title names it again, and playing it would only repeat it.
  const next = known && known.next.content_id !== contentId ? known.next : null;

  const mutationKey = ['shuffle-change', id];
  const { mutate, ...change } = useMutation({
    mutationKey,
    mutationFn: async ({ send }: Request) => {
      const { data, error, response } = await send();
      if (!data) throw toApiError(error, response);
      return data;
    },
  });
  const ask = (request: Request, onAnswer: (shuffle: Shuffle) => void) => {
    if (queryClient.isMutating({ mutationKey }) === 0) mutate(request, { onSuccess: onAnswer });
  };

  return {
    settled: known !== undefined || read.isError,
    next: next && nextTitle(next, spoilers),
    finished: known && headingOf(known.next),
    playNext: (automatic) =>
      ask(
        {
          send: () =>
            client.POST('/api/v2/shuffles/{shuffle_id}/advance', {
              params,
              body: { from_content_id: contentId },
            }),
          failed: 'player.shuffle.continueFailed',
        },
        (moved) => {
          queryClient.setQueryData(queryKey, moved);
          onPlay(moved.current, automatic);
        },
      ),
    shuffle:
      shuffle && known
        ? {
            scopeTitle: shuffle.scopeTitle,
            pickAnother: () =>
              ask(
                {
                  send: async () => {
                    // An answer from before the pick would bring the skipped title back.
                    await queryClient.cancelQueries({ queryKey });
                    return client.POST('/api/v2/shuffles/{shuffle_id}/skip', {
                      params,
                      body: { next_content_id: known.next.content_id },
                    });
                  },
                  failed: 'player.shuffle.pickFailed',
                },
                (picked) => queryClient.setQueryData(queryKey, picked),
              ),
            stop: () => {
              // The viewer leaves either way; a shuffle that stays behind does no harm.
              void client
                .DELETE('/api/v2/shuffles/{shuffle_id}', { params: { path: params.path } })
                .catch(() => undefined);
              onStop();
            },
            problem: change.isError ? t(change.variables.failed) : null,
          }
        : undefined,
  };
}

const headingOf = (item: CatalogItem) => (isEpisode(item) ? item.series_title : item.title);

function nextTitle(
  item: CatalogItem,
  spoilers: { images: boolean; overviews: boolean },
): NextTitle {
  const episode = isEpisode(item);
  const unwatched = episode && cardUnwatched(item);
  const [url, thumbhash, isStill] =
    episode && item.poster_url
      ? [item.poster_url, item.poster_thumbhash, item.poster_is_episode_still]
      : [item.backdrop_url, item.backdrop_thumbhash, item.backdrop_is_episode_still];
  return {
    contentId: item.content_id,
    title: item.title,
    heading: headingOf(item),
    episode: episode
      ? {
          seasonNumber: item.season_number ?? 0,
          episodeNumber: item.episode_number ?? 0,
          title: item.title,
        }
      : null,
    picture: { url, thumbhash, protect: spoilers.images && unwatched && isStill !== false },
    overview: spoilers.overviews && unwatched ? undefined : item.overview,
    air_date: item.air_date ?? item.release_date,
    episode_labels: item.episode_labels,
    runtime: item.runtime ?? 0,
  };
}
