import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { toApiError } from '../../../api/client';
import { catalogRead } from '../../../app/catalogReads';
import { rowImageQuery } from '../../../ui/media';
import { useReader, useRoomRead, useWatchParty, watchPartyRoomKey } from '../queries';

/** The cards of a row of what was added last. */
const ADDED_LIMIT = 24;

/** How a read about a room's people asks, and its key: under the room's, with whose entry it goes. */
function useRoomReader(roomId: string) {
  const { client, baseUrl, profileId } = useReader();
  const { data } = useRoomRead(roomId);
  const people = (data?.room.members ?? [])
    .filter(({ connected }) => connected)
    .map(({ user_id, profile_id }) => `${user_id}:${profile_id}`)
    .sort()
    .join();
  return {
    client,
    /** Ends with who is there: what several have in common is another answer once somebody comes or goes. */
    keyOf: (...read: readonly string[]) => [
      ...watchPartyRoomKey(baseUrl, profileId, roomId),
      ...read,
      people,
    ],
    params: {
      path: { room_id: roomId },
      header: { 'X-Room-Token': data?.room_access_token },
    },
  };
}

/** What the people in the room have begun together, and what is on their watchlists. */
export function usePicker(roomId: string) {
  const { client, keyOf, params } = useRoomReader(roomId);
  return useQuery({
    queryKey: keyOf('picker'),
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const { data, error, response } = await client.GET(
        '/api/v2/watch-together/rooms/{room_id}/picker',
        { params },
      );
      if (!data) throw toApiError(error, response);
      return data;
    },
  });
}

/** Who in the room has seen these titles, where the server tells. */
export function useMemberStates(roomId: string, contentIds: readonly string[]) {
  const { client, keyOf, params } = useRoomReader(roomId);
  const can = useWatchParty();
  const asked = contentIds.slice(0, can?.max_member_state_ids);
  const ids = asked.join();
  return useQuery({
    queryKey: keyOf('memberState', ids),
    enabled: can?.member_state === true && asked.length > 0,
    // Of the same titles, while the answer for the people who are there now is under way.
    placeholderData: (known, before) => (before?.queryKey.includes(ids) ? known : undefined),
    queryFn: async () => {
      const { data, error, response } = await client.POST(
        '/api/v2/watch-together/rooms/{room_id}/member-state',
        { params, body: { content_ids: asked } },
      );
      if (!data) throw toApiError(error, response);
      return data;
    },
  });
}

/** The films or the series the library got last. */
export function useRecentlyAdded(type: 'movie' | 'series') {
  const { client, baseUrl, profileId } = useReader();
  return useQuery({
    queryKey: ['watchParty', 'added', baseUrl, profileId, type],
    meta: catalogRead('items', baseUrl, profileId),
    queryFn: async () => {
      const { data, error, response } = await client.POST('/api/v2/catalog/query', {
        params: { query: rowImageQuery() },
        body: { type, sort: 'added_at', order: 'desc', limit: ADDED_LIMIT },
      });
      if (!data) throw toApiError(error, response);
      return data.items;
    },
  });
}
