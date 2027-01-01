// The party the app is in. Its connection belongs to no page: only the top screen is mounted, and the
// server takes a host without a connection for gone, and ends the room.
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { toApiError } from '../../api/client';
import { useNotify } from '../../app/notice';
import { useSilo } from '../../app/SiloContext';
import type { SocketState } from '../../app/ticketSocket';
import { useT } from '../../i18n';
import {
  isRefusal,
  newest,
  useReader,
  useRoomRead,
  watchPartyRoomKey,
  type WatchPartyRoom,
} from './queries';
import { connectRoom, type RoomEnd } from './room/roomConnection';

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
  return { ...live, setLive, room: data?.room, over: isRefusal(error) ? 'refused' : live.end };
}

/**
 * Keeps the app in a room that was entered: mounted for as long as the app is in it, with the room
 * as its key. Unmounting it is the one way to leave, and nothing of the room remains.
 */
export function PartyConnection({ roomId }: { roomId: string }) {
  const silo = useSilo();
  const { baseUrl, profileId } = useReader();
  const queryClient = useQueryClient();
  const { over, setLive } = useLiveRoom(roomId);
  useEffect(() => {
    const key = watchPartyRoomKey(baseUrl, profileId, roomId);
    const roomToken = queryClient.getQueryData<WatchPartyRoom>(key)?.room_access_token;
    if (over || !roomToken) return;
    const socket = connectRoom(
      silo,
      { roomId, roomToken },
      {
        // The renewal of a connection goes from one straight to the next: nothing is lost by it.
        onState: (next) =>
          setLive((now) =>
            now.connection === 'connected' && next === 'connecting'
              ? now
              : { ...now, connection: next },
          ),
        onSnapshot: (room) =>
          queryClient.setQueryData<WatchPartyRoom>(
            key,
            (known) => known && newest(known, { room }),
          ),
        onEnd: (end) => setLive((now) => ({ ...now, end })),
      },
    );
    setLive((now) => ({ ...now, socket }));
    return socket.stop;
  }, [silo, queryClient, baseUrl, profileId, roomId, over, setLive]);
  // After the connection, whose stop still tells its state. The entry goes a moment later, as
  // strict mode unmounts and mounts in one go: one that is read again by then stays.
  useEffect(() => {
    const queryKey = watchPartyRoomKey(baseUrl, profileId, roomId);
    return () => {
      setLive(NOT_YET);
      queueMicrotask(() => queryClient.removeQueries({ queryKey, exact: true, type: 'inactive' }));
    };
  }, [queryClient, baseUrl, profileId, roomId, setLive]);
  return null;
}

/** The room for its page, with what can be done about it. */
export function useRoom(roomId: string) {
  const { client, baseUrl, profileId } = useReader();
  const queryClient = useQueryClient();
  const notify = useNotify();
  const t = useT();
  const { room, connection, over, socket, setLive } = useLiveRoom(roomId);
  const path = { room_id: roomId };
  const onError = () => notify(t('watchParty.failed'));

  const openVoting = useMutation({
    mutationFn: async () => {
      const { data, error, response } = await client.PATCH(
        '/api/v2/watch-together/rooms/{room_id}/selection-mode',
        { params: { path }, body: { selection_mode: 'vote' } },
      );
      if (!data) throw toApiError(error, response);
      queryClient.setQueryData<WatchPartyRoom>(
        watchPartyRoomKey(baseUrl, profileId, roomId),
        (known) => known && newest(known, data),
      );
    },
    onError,
  });
  const endParty = useMutation({
    mutationFn: async () => {
      const { error, response } = await client.DELETE('/api/v2/watch-together/rooms/{room_id}', {
        params: { path },
      });
      // A room that is over already or unknown is as ended as it can be.
      if (!response.ok && ![404, 409].includes(response.status)) throw toApiError(error, response);
    },
    onError,
  });
  return {
    room,
    connection,
    /** Why the room can no longer be followed, once that is final. */
    over,
    /** Only for a profile that went on elsewhere: takes the room over again. */
    rejoin: () => setLive(NOT_YET),
    /** Shows with the room's next snapshot. */
    setReady(ready: boolean) {
      if (!socket?.lobbyReady(ready)) notify(t('watchParty.notConnected'));
    },
    openVoting,
    endParty,
  };
}
