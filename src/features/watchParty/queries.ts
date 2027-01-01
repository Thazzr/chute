import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { toApiError } from '../../api/client';
import type { components } from '../../api/generated/schema';
import { lacksRoute, SiloApiError } from '../../api/problem';
import { useNotify } from '../../app/notice';
import { useSilo } from '../../app/SiloContext';
import type { SocketState } from '../../app/ticketSocket';
import { useT } from '../../i18n';
import { retryUnlessMissing } from '../detail/queries';
import { connectRoom, type RoomEnd } from './room/roomConnection';

type S = components['schemas'];
/** A room as the server answers with it: what it is like now, and the proof of having entered it. */
export type WatchPartyRoom = S['WatchTogetherRoomReadOutputBody'];
export type RoomSnapshot = S['WatchTogetherRoomSnapshot'];
/** A room to open. Its id is ours, so that an attempt without an answer can be repeated. */
export type NewRoom = S['WatchTogetherCreateInputBody'];

/**
 * The one cache entry of a room, a `WatchPartyRoom`. Whatever learns something about the room puts
 * it there, through `newest`. The room's token lives nowhere else, so it is gone with the profile's
 * other reads.
 */
export const watchPartyRoomKey = (baseUrl: string, profileId: string, roomId: string) =>
  ['watchParty', 'room', baseUrl, profileId, roomId] as const;

/**
 * What the room's entry holds once a writer has said something. `generation` counts the changes of
 * the room itself; who is there and who is ready changes without it. The socket, which brings no
 * token, tells those in their order. An answer may have been under way while the socket spoke, so
 * of the same generation it brings nothing but its token.
 */
function newest(
  known: WatchPartyRoom,
  { room, room_access_token: token }: { room: RoomSnapshot; room_access_token?: string },
): WatchPartyRoom {
  const ahead = room.generation - known.room.generation;
  return {
    room: ahead > 0 || (ahead === 0 && !token) ? room : known.room,
    room_access_token: token ?? known.room_access_token,
  };
}

/** The room is over, unknown or not ours: asking again does not change that. */
const isRefusal = (error: unknown) =>
  error instanceof SiloApiError && [403, 404, 409, 410].includes(error.status);

function useReader() {
  const { client, baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  return { client, baseUrl, profileId };
}

/** What this server's Watch Party can do, once it has said that this profile may use it. */
export function useWatchParty(): S['WatchTogetherCapabilities'] | undefined {
  const { client, baseUrl, profileId } = useReader();
  const { data, error } = useQuery({
    queryKey: ['watchParty', 'capabilities', baseUrl, profileId],
    retry: retryUnlessMissing,
    enabled: (query) => !lacksRoute(query.state.error),
    queryFn: async () => {
      const { data, error, response } = await client.GET('/api/v2/watch-together/capabilities', {});
      if (!data) throw toApiError(error, response);
      return data;
    },
  });
  return data?.state === 'available' && data.allowed && !lacksRoute(error) ? data : undefined;
}

/** Opens a room, or joins the one with a code. `onEntered` hears of it while the page is still shown. */
export function useEnterRoom(onEntered: (roomId: string) => void) {
  const { client, baseUrl, profileId } = useReader();
  const queryClient = useQueryClient();
  const { mutate, ...state } = useMutation({
    // Its answer holds the token, which has its place in the room's entry.
    gcTime: 0,
    mutationFn: async (room: NewRoom | { code: string }) => {
      const { data, error, response } =
        'code' in room
          ? await client.POST('/api/v2/watch-together/join', { body: room })
          : await client.POST('/api/v2/watch-together/rooms', { body: room });
      if (!data) throw toApiError(error, response);
      return data;
    },
  });
  const enter = (room: NewRoom | { code: string }, onError?: (error: Error) => void) => {
    if (state.isPending) return;
    mutate(room, {
      onError,
      onSuccess: (entered) => {
        const { room_id: roomId } = entered.room;
        queryClient.setQueryData<WatchPartyRoom>(
          watchPartyRoomKey(baseUrl, profileId, roomId),
          (known) => newest(known ?? entered, entered),
        );
        onEntered(roomId);
      },
    });
  };
  return { ...state, enter };
}

/**
 * The room that was entered, with what can be done about it. It is followed live as long as its page
 * is open: the server takes a host without a connection for gone, and ends the room.
 */
export function useRoom(roomId: string) {
  const silo = useSilo();
  const { client, baseUrl, profileId } = useReader();
  const queryClient = useQueryClient();
  const notify = useNotify();
  const t = useT();
  const queryKey = watchPartyRoomKey(baseUrl, profileId, roomId);
  const path = { room_id: roomId };
  const onError = () => notify(t('watchParty.failed'));

  const { data, error } = useQuery({
    queryKey,
    retry: (count, error) => !isRefusal(error) && count < 1,
    queryFn: async () => {
      const token = queryClient.getQueryData<WatchPartyRoom>(queryKey)?.room_access_token;
      const { data, error, response } = await client.GET('/api/v2/watch-together/rooms/{room_id}', {
        params: { path, header: { 'X-Room-Token': token } },
      });
      if (!data) throw toApiError(error, response);
      return newest(queryClient.getQueryData<WatchPartyRoom>(queryKey) ?? data, data);
    },
  });

  const [connection, setConnection] = useState<SocketState>('connecting');
  const [end, setEnd] = useState<RoomEnd>();
  const over = isRefusal(error) ? 'refused' : end;
  const socket = useRef<ReturnType<typeof connectRoom>>(null);
  // The token goes with the page, whoever closes it. A moment later, as strict mode closes and
  // opens it in one go: an entry that is shown again by then stays.
  useEffect(() => {
    const queryKey = watchPartyRoomKey(baseUrl, profileId, roomId);
    return () =>
      queueMicrotask(() => queryClient.removeQueries({ queryKey, exact: true, type: 'inactive' }));
  }, [queryClient, baseUrl, profileId, roomId]);
  useEffect(() => {
    const key = watchPartyRoomKey(baseUrl, profileId, roomId);
    const roomToken = queryClient.getQueryData<WatchPartyRoom>(key)?.room_access_token;
    if (over || !roomToken) return;
    const room = connectRoom(
      silo,
      { roomId, roomToken },
      {
        // The renewal of a connection goes from one straight to the next: nothing is lost by it.
        onState: (next) =>
          setConnection((now) => (now === 'connected' && next === 'connecting' ? now : next)),
        onSnapshot: (room) =>
          queryClient.setQueryData<WatchPartyRoom>(
            key,
            (known) => known && newest(known, { room }),
          ),
        onEnd: setEnd,
      },
    );
    socket.current = room;
    return room.stop;
  }, [silo, queryClient, baseUrl, profileId, roomId, over]);

  const openVoting = useMutation({
    mutationFn: async () => {
      const { data, error, response } = await client.PATCH(
        '/api/v2/watch-together/rooms/{room_id}/selection-mode',
        { params: { path }, body: { selection_mode: 'vote' } },
      );
      if (!data) throw toApiError(error, response);
      queryClient.setQueryData<WatchPartyRoom>(queryKey, (known) => known && newest(known, data));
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
    room: data?.room,
    connection,
    /** Why the room can no longer be followed, once that is final. */
    over,
    /** Only for a profile that went on elsewhere: takes the room over again. */
    rejoin: () => setEnd(undefined),
    /** Shows with the room's next snapshot. */
    setReady(ready: boolean) {
      if (!socket.current?.lobbyReady(ready)) notify(t('watchParty.notConnected'));
    },
    openVoting,
    endParty,
  };
}
