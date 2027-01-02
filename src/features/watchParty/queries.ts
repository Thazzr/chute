import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toApiError } from '../../api/client';
import type { components } from '../../api/generated/schema';
import { lacksRoute, SiloApiError } from '../../api/problem';
import { useSilo } from '../../app/SiloContext';
import { retryUnlessMissing } from '../detail/queries';

type S = components['schemas'];
/** A room as the server answers with it: what it is like now, and the proof of having entered it. */
export type WatchPartyRoom = S['WatchTogetherRoomReadOutputBody'];
export type RoomSnapshot = S['WatchTogetherRoomSnapshot'];
/** A room to open. Its id is ours, so that an attempt without an answer can be repeated. */
export type NewRoom = S['WatchTogetherCreateInputBody'];

/**
 * The one cache entry of a room, a `WatchPartyRoom`. Whatever learns something about the room puts
 * it there, through `newest`. The room's token lives nowhere else, so it is gone once the party is
 * left.
 */
export const watchPartyRoomKey = (baseUrl: string, profileId: string, roomId: string) =>
  ['watchParty', 'room', baseUrl, profileId, roomId] as const;

/**
 * What the room's entry holds once a writer has said something. `generation` counts the changes of
 * the room itself; who is there and who is ready changes without it. The socket, which brings no
 * token, tells those in their order. An answer may have been under way while the socket spoke, so
 * of the same generation it brings nothing but its token, and where the title is by now. As long as the
 * server has not heard what this app can do, it tells of a lobby in place of a title it has announced,
 * which says nothing of the room.
 */
export function newest(
  known: WatchPartyRoom,
  { room, room_access_token: token }: { room: RoomSnapshot; room_access_token?: string },
): WatchPartyRoom {
  const ahead = room.preparation_pending ? -1 : room.generation - known.room.generation;
  const { anchor_position_seconds } = ahead === 0 ? room : known.room;
  return {
    room: ahead > 0 || (ahead === 0 && !token) ? room : { ...known.room, anchor_position_seconds },
    room_access_token: token ?? known.room_access_token,
  };
}

/** The room is over, unknown or not ours: asking again does not change that. */
export const isRefusal = (error: unknown) =>
  error instanceof SiloApiError && [403, 404, 409, 410].includes(error.status);

/** Where the title of the room is now, which plays on since the room was last told of, at `toldAt`. */
export const roomPosition = (room: RoomSnapshot, toldAt: number) =>
  room.anchor_position_seconds +
  (room.playback_state === 'playing' ? (Date.now() - toldAt) / 1000 : 0);

export function useReader() {
  const { client, baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  return { client, baseUrl, profileId };
}

/**
 * What this server's Watch Party can do, once it has said that this profile may use it. Without `again`
 * an answer that is there is good enough.
 */
export function useWatchParty({ again = true } = {}): S['WatchTogetherCapabilities'] | undefined {
  const { client, baseUrl, profileId } = useReader();
  const { data, error } = useQuery({
    queryKey: ['watchParty', 'capabilities', baseUrl, profileId],
    retry: retryUnlessMissing,
    enabled: (query) => !lacksRoute(query.state.error),
    refetchOnMount: again,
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

/** The room that was entered. Its entry stays as long as somebody reads it here. */
export function useRoomRead(roomId: string) {
  const { client, baseUrl, profileId } = useReader();
  const queryClient = useQueryClient();
  const queryKey = watchPartyRoomKey(baseUrl, profileId, roomId);
  return useQuery({
    queryKey,
    retry: (count, error) => !isRefusal(error) && count < 1,
    queryFn: async () => {
      const token = queryClient.getQueryData<WatchPartyRoom>(queryKey)?.room_access_token;
      const { data, error, response } = await client.GET('/api/v2/watch-together/rooms/{room_id}', {
        params: { path: { room_id: roomId }, header: { 'X-Room-Token': token } },
      });
      if (!data) throw toApiError(error, response);
      return newest(queryClient.getQueryData<WatchPartyRoom>(queryKey) ?? data, data);
    },
  });
}
