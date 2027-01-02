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
import { loadInstallation } from '../../playback/session/startSession';
import {
  isRefusal,
  newest,
  useReader,
  useRoomRead,
  useWatchParty,
  watchPartyRoomKey,
  type RoomSnapshot,
  type WatchPartyRoom,
} from './queries';
import { forgetParty, useRememberedParty } from './recentParties';
import {
  connectRoom,
  type AdvanceAction,
  type RoomEnd,
  type RoomListener,
  type RoomRules,
} from './room/roomConnection';
import { suggestionsKey, useSuggestions, withOwnVotes, type Suggestion } from './suggestions';

type S = components['schemas'];

/** What a player hears of its room. */
type PlayerListener = Required<
  Pick<RoomListener, 'onState' | 'onSnapshot' | 'onCommand' | 'onClock' | 'onActivity'>
>;

export type PartySocket = ReturnType<typeof connectRoom> & {
  /**
   * Has the player that is open hear what the room says, and first how things stand. It hears it as
   * it comes, as a command counts only after the snapshot before it, until another one is opened.
   */
  follow(player: PlayerListener): void;
  /** The room as it was told last. */
  room(): RoomSnapshot | undefined;
  /** By the server's clock; undefined while that is not known. */
  secondsUntil(time: string): number | undefined;
};

/** How the connection to the room stands. What the room itself is like stands in its cache entry. */
interface Live {
  connection: SocketState;
  end?: RoomEnd;
  socket?: PartySocket;
}

const NOT_YET: Live = { connection: 'connecting' };

/** What comes sooner than this after a press of OK is the second half of a double press. */
const DOUBLE_PRESS_MS = 300;

/**
 * Lets one press act: not the second of two fast ones, wherever the first has moved the focus to, on
 * another screen too, and none about what is still under way. Keyed by what the press is about.
 */
function onePress() {
  const underWay = new Set<string>();
  let latest = -Infinity;
  return {
    begin(about: string) {
      const now = performance.now();
      if (now - latest < DOUBLE_PRESS_MS || underWay.has(about)) return false;
      latest = now;
      underWay.add(about);
      return true;
    },
    end: (about: string) => void underWay.delete(about),
  };
}

interface Party {
  live: Live;
  setLive: Dispatch<SetStateAction<Live>>;
  presses: ReturnType<typeof onePress>;
}
const PartyContext = createContext<Party | null>(null);

/** Above the screens, so that they can read what `PartyConnection` beside them keeps. */
export function PartyProvider({ children }: { children: ReactNode }) {
  const [live, setLive] = useState(NOT_YET);
  const [presses] = useState(onePress);
  return (
    <PartyContext.Provider value={{ live, setLive, presses }}>{children}</PartyContext.Provider>
  );
}

function useParty() {
  const party = useContext(PartyContext);
  if (!party) throw new Error('A Watch Party needs a PartyProvider');
  return party;
}

export function useLiveRoom(roomId: string) {
  const { live, setLive } = useParty();
  const { data, error } = useRoomRead(roomId);
  return {
    ...live,
    setLive,
    room: data?.room,
    ...useSuggestions(roomId, live.connection === 'connected'),
    over: isRefusal(error) ? 'refused' : live.end,
  };
}

/**
 * Keeps the app in a room that was entered: mounted for as long as the app is in it, with the room
 * as its key. Unmounting it is the one way to leave, and nothing of the room remains. `onShow` hears
 * what is to be seen: the player, once for every title the room plays, so that whoever leaves it is
 * not taken back; or the room's page, which tells why nothing plays any more.
 */
export function PartyConnection({
  roomId,
  onShow,
}: {
  roomId: string;
  onShow: (playing: boolean) => void;
}) {
  const silo = useSilo();
  const { baseUrl, profileId } = useReader();
  const queryClient = useQueryClient();
  const { room, over, setLive } = useLiveRoom(roomId);
  useRememberedParty(room, over);
  const can = useWatchParty();
  // Known by the first connection: what the server can do decided whether there is a party.
  const prepares = useEffectEvent(() => can?.party_upgrades === true);
  useEffect(() => {
    const key = watchPartyRoomKey(baseUrl, profileId, roomId);
    const roomToken = queryClient.getQueryData<WatchPartyRoom>(key)?.room_access_token;
    if (over || !roomToken) return;
    const suggested = suggestionsKey(baseUrl, profileId, roomId);
    let player: PlayerListener | undefined;
    let state: SocketState = 'connecting';
    let clockOffset: number | undefined;
    const socket = connectRoom(
      silo,
      { roomId, roomToken, prepares: () => prepares() },
      {
        onState: (next) => {
          state = next;
          player?.onState(next);
          // Also after a renewal: what happened between two connections was told to neither.
          if (next === 'connected') void queryClient.invalidateQueries({ queryKey: suggested });
          // To a viewer it is no interruption, as it goes from one connection straight to the next.
          setLive((now) =>
            now.connection === 'connected' && next === 'connecting'
              ? now
              : { ...now, connection: next },
          );
        },
        onSnapshot: (room) => {
          queryClient.setQueryData<WatchPartyRoom>(
            key,
            (known) => known && newest(known, { room }),
          );
          player?.onSnapshot(room);
        },
        onCommand: (command) => player?.onCommand(command),
        onActivity: (activity) => player?.onActivity(activity),
        onClock: (offsetMs) => {
          clockOffset = offsetMs;
          player?.onClock(offsetMs);
        },
        onSuggestions: (told) =>
          queryClient.setQueryData<Suggestion[]>(suggested, (known) => withOwnVotes(told, known)),
        onEnd: (end) => setLive((now) => ({ ...now, end })),
      },
    );
    const known = () => queryClient.getQueryData<WatchPartyRoom>(key)?.room;
    const party: PartySocket = {
      ...socket,
      follow(next) {
        player = next;
        next.onState(state);
        const room = known();
        if (room) next.onSnapshot(room);
        if (clockOffset !== undefined) next.onClock(clockOffset);
      },
      room: known,
      secondsUntil: (time) =>
        clockOffset === undefined
          ? undefined
          : (Date.parse(time) - Date.now() - clockOffset) / 1000,
    };
    setLive((now) => ({ ...now, socket: party }));
    return socket.stop;
  }, [silo, queryClient, baseUrl, profileId, roomId, over, setLive]);
  const shows = over ?? (room?.phase === 'playing' && room.selection_revision);
  const show = useEffectEvent(onShow);
  useEffect(() => show(typeof shows === 'number'), [shows]);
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
 * that they are others than shown, and an answer that was under way does not know of the change. What
 * it leads to waits for the end of a double press, which would act on the page that comes next.
 */
function useAction<V>(
  roomId: string,
  about: (value: V) => string,
  failed: MessageKey,
  act: (
    value: V,
    params: { path: { room_id: string }; header: { 'X-Room-Token': string | undefined } },
  ) => Promise<unknown>,
) {
  const { baseUrl, profileId } = useReader();
  const { presses } = useParty();
  const queryClient = useQueryClient();
  const notify = useNotify();
  const t = useT();
  const { mutate, isPending, isError } = useMutation({
    mutationFn: async (value: V) => {
      const doublePress = new Promise((resolve) => setTimeout(resolve, DOUBLE_PRESS_MS));
      const key = watchPartyRoomKey(baseUrl, profileId, roomId);
      const token = queryClient.getQueryData<WatchPartyRoom>(key)?.room_access_token;
      await act(value, { path: { room_id: roomId }, header: { 'X-Room-Token': token } });
      await doublePress;
    },
    onError: () => notify(t(failed)),
    onSettled: (_, __, value) => {
      presses.end(about(value));
      void queryClient.invalidateQueries({ queryKey: suggestionsKey(baseUrl, profileId, roomId) });
    },
  });
  return {
    isPending,
    isError,
    /** `onFailed` hears of a refusal once the viewer has been told of it. */
    run(value: V, onDone?: () => void, onFailed?: () => void) {
      if (presses.begin(about(value))) mutate(value, { onSuccess: onDone, onError: onFailed });
    },
  };
}

interface Answer {
  error?: unknown;
  response: Response;
}
const done = ({ error, response }: Answer) => {
  if (!response.ok) throw toApiError(error, response);
};

/** Puts the room an action answers with where its views read it. */
function useLearn(roomId: string) {
  const { baseUrl, profileId } = useReader();
  const queryClient = useQueryClient();
  return ({ data, error, response }: Answer & { data?: WatchPartyRoom }) => {
    if (!data) throw toApiError(error, response);
    queryClient.setQueryData<WatchPartyRoom>(
      watchPartyRoomKey(baseUrl, profileId, roomId),
      (known) => known && newest(known, data),
    );
  };
}

type Reason = S['WatchTogetherSourceFallbackInputBody']['reason'];

/** For what reasons the server looks for another version, as its own web player asks for one. */
const REPLACEABLE: Record<Reason, true> = {
  no_alternate_version: true,
  hdr_transcode_unsupported: true,
  subtitle_conversion_unsupported: true,
  transcoding_disabled: true,
};

/**
 * Has the room go on with another version of the file it plays, which the server does not play on this
 * TV. The server chooses the version and begins it for everybody as a selection of its own. It is asked
 * once per selection, unless it has not said whether there is one.
 */
export function useReplacement({ room_id, selection_revision, selected_file_id }: RoomSnapshot) {
  const { client, baseUrl, profileId } = useReader();
  const queryClient = useQueryClient();
  const learn = useLearn(room_id);
  return (code: string): Promise<boolean> | undefined => {
    const reason = (Object.keys(REPLACEABLE) as Reason[]).find((one) => one === code);
    if (!reason || !selected_file_id) return undefined;
    const roomKey = watchPartyRoomKey(baseUrl, profileId, room_id);
    return queryClient
      .fetchQuery({
        queryKey: [...roomKey, 'replacement', selection_revision],
        staleTime: Infinity,
        retry: false,
        queryFn: async () => {
          if (!(await loadInstallation(client, baseUrl)).partyFallback) return false;
          const token = queryClient.getQueryData<WatchPartyRoom>(roomKey)?.room_access_token;
          const answer = await client.POST(
            '/api/v2/watch-together/rooms/{room_id}/source-fallback',
            {
              params: { path: { room_id }, header: { 'X-Room-Token': token ?? '' } },
              body: { selection_revision, failed_file_id: selected_file_id, reason },
            },
          );
          if (answer.response.status === 409) return false;
          learn(answer);
          return answer.data?.room.selection_revision !== selection_revision;
        },
      })
      .catch(() => false);
  };
}

/** How a title comes into a room that was entered, whether or not its page is open yet. */
export function useTitleForRoom(roomId: string) {
  const { client } = useReader();
  const learn = useLearn(roomId);
  const putUpNext = useAction<string>(
    roomId,
    () => 'title',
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
    () => 'title',
    'watchParty.suggest.failed',
    async (body, params) =>
      done(
        await client.POST('/api/v2/watch-together/rooms/{room_id}/suggestions', { params, body }),
      ),
  );
  return { putUpNext, suggest };
}

/** The room for its page, with what can be done about it. */
export function useRoom(roomId: string) {
  const { client, baseUrl, profileId } = useReader();
  const queryClient = useQueryClient();
  const notify = useNotify();
  const t = useT();
  const { room, suggestions, unread, connection, over, socket, setLive } = useLiveRoom(roomId);
  const learn = useLearn(roomId);
  const title = useTitleForRoom(roomId);

  const setMode = useAction<RoomSnapshot['selection_mode']>(
    roomId,
    () => 'mode',
    'watchParty.mode.failed',
    async (selection_mode, { path }) =>
      learn(
        await client.PATCH('/api/v2/watch-together/rooms/{room_id}/selection-mode', {
          params: { path },
          body: { selection_mode },
        }),
      ),
  );
  /**
   * Starts the title that is up next, from its beginning or where the party has left it, or the
   * suggestion named, which then is what the room plays.
   */
  const startForAll = useAction<Suggestion | 'resume' | undefined>(
    roomId,
    () => 'playback',
    'watchParty.failed',
    async (suggestion, { path, header }) => {
      if (suggestion === 'resume') {
        // The room tells of it in its next snapshot.
        if (!(await socket?.resume())) throw new Error('The party was not resumed');
        return;
      }
      learn(
        await (suggestion
          ? client.POST('/api/v2/watch-together/rooms/{room_id}/suggestions/promote', {
              params: { path, header },
              body: { suggestion_id: suggestion.id },
            })
          : client.POST('/api/v2/watch-together/rooms/{room_id}/playback/start', {
              params: { path },
            })),
      );
    },
  );
  /** What the host does about the title that is announced. */
  const advance = useAction<{ transition: string; action: AdvanceAction }>(
    roomId,
    ({ action }) => action,
    'watchParty.failed',
    async ({ transition, action }) => {
      if (!(await socket?.advance(transition, action)))
        throw new Error('The party was not advanced');
    },
  );
  const setRules = useAction<RoomRules>(
    roomId,
    () => 'rules',
    'watchParty.failed',
    async (rules) => {
      if (!(await socket?.setRules(rules))) throw new Error('The rules were not changed');
    },
  );
  /** The same on a server without `party_upgrades`, which knows only the grant to pause. */
  const setPolicy = useAction<RoomSnapshot['guest_control_policy']>(
    roomId,
    () => 'rules',
    'watchParty.failed',
    async (guest_control_policy, { path }) =>
      learn(
        await client.PATCH('/api/v2/watch-together/rooms/{room_id}/policy', {
          params: { path },
          body: { guest_control_policy },
        }),
      ),
  );
  const stopForAll = useAction<void>(
    roomId,
    () => 'playback',
    'watchParty.failed',
    async (_, { path }) =>
      learn(
        await client.POST('/api/v2/watch-together/rooms/{room_id}/playback/stop', {
          params: { path },
        }),
      ),
  );
  const vote = useAction<Suggestion>(
    roomId,
    ({ id }) => id,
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
    ({ id }) => id,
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
    // The host leaves with the answer, before the room could say that it is over.
    onSuccess: () => room && forgetParty(baseUrl, profileId, room.code),
    onError: () => notify(t('watchParty.failed')),
  });
  return {
    room,
    suggestions,
    unread,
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
    startForAll,
    advance,
    stopForAll,
    /** Votes for the suggestion, or takes the vote back. How many it has then, the socket tells. */
    vote: vote.run,
    removeSuggestion: removeSuggestion.run,
    ...title,
    setRules,
    setPolicy,
    endParty,
  };
}
