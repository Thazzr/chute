// The party the app is in. Its connection belongs to no page: only the top screen is mounted, and the
// server takes a host without a connection for gone, and ends the room.
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { toApiError } from '../../api/client';
import type { components } from '../../api/generated/schema';
import { useNotify } from '../../app/notice';
import { useSilo } from '../../app/SiloContext';
import type { SocketState } from '../../app/ticketSocket';
import { useT, type MessageKey } from '../../i18n';
import {
  isRefusal,
  newest,
  useReader,
  useRoomRead,
  watchPartyRoomKey,
  type RoomSnapshot,
  type WatchPartyRoom,
} from './queries';
import { connectRoom, type RoomEnd } from './room/roomConnection';
import { suggestionsKey, useSuggestions, withOwnVotes, type Suggestion } from './suggestions';

type S = components['schemas'];

/** How the connection to the room stands. What the room itself is like stands in its cache entry. */
interface Live {
  connection: SocketState;
  end?: RoomEnd;
  socket?: ReturnType<typeof connectRoom>;
}

const NOT_YET: Live = { connection: 'connecting' };

const PartyContext = createContext<[Live, Dispatch<SetStateAction<Live>>] | null>(null);

/** Above the screens, so that they can read what `PartyConnection` beside them keeps. */
export function PartyProvider({ children }: { children: ReactNode }) {
  return <PartyContext.Provider value={useState(NOT_YET)}>{children}</PartyContext.Provider>;
}

function useLiveRoom(roomId: string) {
  const party = useContext(PartyContext);
  if (!party) throw new Error('A Watch Party needs a PartyProvider');
  const [live, setLive] = party;
  const { data, error } = useRoomRead(roomId);
  return {
    ...live,
    setLive,
    room: data?.room,
    suggestions: useSuggestions(roomId, live.connection === 'connected'),
    over: isRefusal(error) ? 'refused' : live.end,
  };
}

/**
 * Keeps the app in a room that was entered: mounted for as long as the app is in it, with the room
 * as its key. Unmounting it is the one way to leave, and nothing of the room remains. `onOver` hears
 * when the room can no longer be followed, which its page tells the viewer.
 */
export function PartyConnection({ roomId, onOver }: { roomId: string; onOver: () => void }) {
  const silo = useSilo();
  const { baseUrl, profileId } = useReader();
  const queryClient = useQueryClient();
  const { over, setLive } = useLiveRoom(roomId);
  useEffect(() => {
    const key = watchPartyRoomKey(baseUrl, profileId, roomId);
    const roomToken = queryClient.getQueryData<WatchPartyRoom>(key)?.room_access_token;
    if (over || !roomToken) return;
    const suggested = suggestionsKey(baseUrl, profileId, roomId);
    const socket = connectRoom(
      silo,
      { roomId, roomToken },
      {
        onState: (next) => {
          // Also after a renewal: what happened between two connections was told to neither.
          if (next === 'connected') void queryClient.invalidateQueries({ queryKey: suggested });
          // To a viewer it is no interruption, as it goes from one connection straight to the next.
          setLive((now) =>
            now.connection === 'connected' && next === 'connecting'
              ? now
              : { ...now, connection: next },
          );
        },
        onSnapshot: (room) =>
          queryClient.setQueryData<WatchPartyRoom>(
            key,
            (known) => known && newest(known, { room }),
          ),
        onSuggestions: (told) =>
          queryClient.setQueryData<Suggestion[]>(suggested, (known) => withOwnVotes(told, known)),
        onEnd: (end) => setLive((now) => ({ ...now, end })),
      },
    );
    setLive((now) => ({ ...now, socket }));
    return socket.stop;
  }, [silo, queryClient, baseUrl, profileId, roomId, over, setLive]);
  const ended = useEffectEvent(onOver);
  useEffect(() => {
    if (over) ended();
  }, [over]);
  // After the connection, whose stop still tells its state. The entries go a moment later, as
  // strict mode unmounts and mounts in one go: those that are read again by then stay.
  useEffect(() => {
    const queryKey = watchPartyRoomKey(baseUrl, profileId, roomId);
    return () => {
      setLive(NOT_YET);
      queueMicrotask(() => queryClient.removeQueries({ queryKey, type: 'inactive' }));
    };
  }, [queryClient, baseUrl, profileId, roomId, setLive]);
  return null;
}

/**
 * Something a viewer does about the room. After it the suggestions are read again: a refusal means
 * that they are others than shown, and an answer that was under way does not know of the change.
 */
function useAction<V>(
  roomId: string,
  failed: MessageKey,
  act: (
    value: V,
    params: { path: { room_id: string }; header: { 'X-Room-Token': string | undefined } },
  ) => Promise<unknown>,
) {
  const { baseUrl, profileId } = useReader();
  const queryClient = useQueryClient();
  const notify = useNotify();
  const t = useT();
  return useMutation({
    mutationFn: (value: V) => {
      const key = watchPartyRoomKey(baseUrl, profileId, roomId);
      const token = queryClient.getQueryData<WatchPartyRoom>(key)?.room_access_token;
      return act(value, { path: { room_id: roomId }, header: { 'X-Room-Token': token } });
    },
    onError: () => notify(t(failed)),
    onSettled: () =>
      void queryClient.invalidateQueries({ queryKey: suggestionsKey(baseUrl, profileId, roomId) }),
  });
}

/** The room for its page, with what can be done about it. */
export function useRoom(roomId: string) {
  const { client, baseUrl, profileId } = useReader();
  const queryClient = useQueryClient();
  const notify = useNotify();
  const t = useT();
  const { room, suggestions, connection, over, socket, setLive } = useLiveRoom(roomId);

  const done = ({ error, response }: { error?: unknown; response: Response }) => {
    if (!response.ok) throw toApiError(error, response);
  };
  const learn = ({
    data,
    error,
    response,
  }: {
    data?: WatchPartyRoom;
    error?: unknown;
    response: Response;
  }) => {
    if (!data) throw toApiError(error, response);
    queryClient.setQueryData<WatchPartyRoom>(
      watchPartyRoomKey(baseUrl, profileId, roomId),
      (known) => known && newest(known, data),
    );
  };

  const setMode = useAction<RoomSnapshot['selection_mode']>(
    roomId,
    'watchParty.mode.failed',
    async (selection_mode, { path }) =>
      learn(
        await client.PATCH('/api/v2/watch-together/rooms/{room_id}/selection-mode', {
          params: { path },
          body: { selection_mode },
        }),
      ),
  );
  const putUpNext = useAction<string>(
    roomId,
    'watchParty.putUpNext.failed',
    async (content_id, { path }) =>
      learn(
        await client.PUT('/api/v2/watch-together/rooms/{room_id}/staged-selection', {
          params: { path },
          body: { content_id },
        }),
      ),
  );
  const suggest = useAction<S['WatchTogetherSuggestionCreateInputBody']>(
    roomId,
    'watchParty.suggest.failed',
    async (body, params) =>
      done(
        await client.POST('/api/v2/watch-together/rooms/{room_id}/suggestions', { params, body }),
      ),
  );
  const vote = useAction<Suggestion>(
    roomId,
    'watchParty.vote.failed',
    async ({ id, voted_by_me }, { path, header }) => {
      const params = { path: { ...path, suggestion_id: id }, header };
      const url = '/api/v2/watch-together/rooms/{room_id}/suggestions/{suggestion_id}/vote';
      done(await (voted_by_me ? client.DELETE(url, { params }) : client.POST(url, { params })));
      queryClient.setQueryData<Suggestion[]>(suggestionsKey(baseUrl, profileId, roomId), (known) =>
        known?.map((one) => (one.id === id ? { ...one, voted_by_me: !voted_by_me } : one)),
      );
    },
  );
  const removeSuggestion = useAction<Suggestion>(
    roomId,
    'watchParty.remove.failed',
    async ({ id }, { path, header }) =>
      done(
        await client.DELETE('/api/v2/watch-together/rooms/{room_id}/suggestions/{suggestion_id}', {
          params: { path: { ...path, suggestion_id: id }, header },
        }),
      ),
  );
  const endParty = useMutation({
    mutationFn: async () => {
      const { error, response } = await client.DELETE('/api/v2/watch-together/rooms/{room_id}', {
        params: { path: { room_id: roomId } },
      });
      // A room that is over already or unknown is as ended as it can be.
      if (!response.ok && ![404, 409].includes(response.status)) throw toApiError(error, response);
    },
    onError: () => notify(t('watchParty.failed')),
  });
  return {
    room,
    suggestions,
    connection,
    /** Why the room can no longer be followed, once that is final. */
    over,
    /** Only for a profile that went on elsewhere: takes the room over again. */
    rejoin: () => setLive(NOT_YET),
    /** Shows with the room's next snapshot. */
    setReady(ready: boolean) {
      if (!socket?.lobbyReady(ready)) notify(t('watchParty.notConnected'));
    },
    setMode,
    /** Votes for the suggestion, or takes the vote back. How many it has then, the socket tells. */
    vote: vote.mutate,
    removeSuggestion: removeSuggestion.mutate,
    putUpNext,
    suggest,
    endParty,
  };
}
