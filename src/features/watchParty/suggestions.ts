import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toApiError } from '../../api/client';
import type { components } from '../../api/generated/schema';
import { useReader, watchPartyRoomKey, type WatchPartyRoom } from './queries';
import type { RoomSuggestion } from './room/roomConnection';

export type Suggestion = components['schemas']['WatchTogetherSuggestion'];

/** As many suggestions as a room can have. */
const MOST = 200;

/** Under the key of the room, with whose entry it goes. */
export const suggestionsKey = (...room: Parameters<typeof watchPartyRoomKey>) =>
  [...watchPartyRoomKey(...room), 'suggestions'] as const;

/** The most votes first, and of as many the older one. */
const ranked = (suggestions: readonly Suggestion[]) =>
  [...suggestions].sort(
    (a, b) => b.vote_count - a.vote_count || Date.parse(a.created_at) - Date.parse(b.created_at),
  );

/** What the socket tells. It tells everyone the same, so the viewer's own votes stay as `known`. */
export const withOwnVotes = (
  told: readonly RoomSuggestion[],
  known: readonly Suggestion[] = [],
): Suggestion[] => {
  const mine = new Set(known.filter((one) => one.voted_by_me).map(({ id }) => id));
  return told.map((one) => ({ ...one, voted_by_me: mine.has(one.id) }));
};

/**
 * What is suggested in the room, which is read on every connect: the socket tells of it only when it
 * changes. Nothing until the first answer.
 */
export function useSuggestions(roomId: string, connected: boolean): Suggestion[] | undefined {
  const { client, baseUrl, profileId } = useReader();
  const queryClient = useQueryClient();
  const queryKey = suggestionsKey(baseUrl, profileId, roomId);
  const { data } = useQuery({
    queryKey,
    enabled: connected,
    select: ranked,
    queryFn: async () => {
      const before = queryClient.getQueryData<Suggestion[]>(queryKey);
      const room = queryClient.getQueryData<WatchPartyRoom>(
        watchPartyRoomKey(baseUrl, profileId, roomId),
      );
      const { data, error, response } = await client.GET(
        '/api/v2/watch-together/rooms/{room_id}/suggestions',
        {
          params: {
            path: { room_id: roomId },
            header: { 'X-Room-Token': room?.room_access_token },
            query: { limit: MOST },
          },
        },
      );
      if (!data) throw toApiError(error, response);
      const now = queryClient.getQueryData<Suggestion[]>(queryKey);
      // The socket has spoken meanwhile: its list is the newer one, and only the votes are ours.
      return now && now !== before ? withOwnVotes(now, data.items) : data.items;
    },
  });
  return data;
}
