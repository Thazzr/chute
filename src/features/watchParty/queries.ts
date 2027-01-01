import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toApiError } from '../../api/client';
import type { components } from '../../api/generated/schema';
import { lacksRoute } from '../../api/problem';
import { useNotify } from '../../app/notice';
import { useSilo } from '../../app/SiloContext';
import { useT } from '../../i18n';
import { retryUnlessMissing } from '../detail/queries';

type S = components['schemas'];
/** A room as the server answers with it: what it is like now, and the proof of having entered it. */
export type WatchPartyRoom = S['WatchTogetherRoomReadOutputBody'];
export type RoomSnapshot = S['WatchTogetherRoomSnapshot'];
/** A room to open. Its id is ours, so that an attempt without an answer can be repeated. */
export type NewRoom = S['WatchTogetherCreateInputBody'];

/**
 * The one cache entry of a room, a `WatchPartyRoom`. Whatever learns something newer about the room
 * puts it there. The room's token lives nowhere else, so it is gone with the profile's other reads.
 */
export const watchPartyRoomKey = (baseUrl: string, profileId: string, roomId: string) =>
  ['watchParty', 'room', baseUrl, profileId, roomId] as const;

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
  const enter = (room: NewRoom | { code: string }) => {
    if (state.isPending) return;
    mutate(room, {
      onSuccess: (entered) => {
        const { room_id: roomId } = entered.room;
        queryClient.setQueryData(watchPartyRoomKey(baseUrl, profileId, roomId), entered);
        onEntered(roomId);
      },
    });
  };
  return { ...state, enter };
}

/** The room that was entered, with what can be done about it. */
export function useRoom(roomId: string) {
  const { client, baseUrl, profileId } = useReader();
  const queryClient = useQueryClient();
  const notify = useNotify();
  const t = useT();
  const queryKey = watchPartyRoomKey(baseUrl, profileId, roomId);
  const path = { room_id: roomId };
  const onError = () => notify(t('watchParty.failed'));

  const { data } = useQuery({
    queryKey,
    queryFn: async () => {
      const token = queryClient.getQueryData<WatchPartyRoom>(queryKey)?.room_access_token;
      const { data, error, response } = await client.GET('/api/v2/watch-together/rooms/{room_id}', {
        params: { path, header: { 'X-Room-Token': token } },
      });
      if (!data) throw toApiError(error, response);
      return data;
    },
  });
  const openVoting = useMutation({
    mutationFn: async () => {
      const { data, error, response } = await client.PATCH(
        '/api/v2/watch-together/rooms/{room_id}/selection-mode',
        { params: { path }, body: { selection_mode: 'vote' } },
      );
      if (!data) throw toApiError(error, response);
      queryClient.setQueryData(queryKey, data);
    },
    onError,
  });
  const end = useMutation({
    mutationFn: async () => {
      const { error, response } = await client.DELETE('/api/v2/watch-together/rooms/{room_id}', {
        params: { path },
      });
      if (!response.ok) throw toApiError(error, response);
    },
    onError,
  });
  return {
    room: data?.room,
    openVoting,
    end,
    /** For the page that is left: the token goes with it. */
    forget: () => queryClient.removeQueries({ queryKey, exact: true }),
  };
}
