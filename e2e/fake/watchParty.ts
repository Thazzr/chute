import type { Page, WebSocketRoute } from '@playwright/test';
import type { components } from '../../src/api/generated/schema';
import type { Area } from './area.ts';

type S = components['schemas'];
type Room = S['WatchTogetherRoomSnapshot'];
type Suggestion = S['WatchTogetherSuggestion'];

export interface WatchPartyOptions {
  /**
   * The server has the Watch Party. The viewer hosts the room they open and is alone in it; with `next`
   * two guests are there and "Second Title" is up next, with `playing` the room is watching it. Any
   * code leads into the room of Mia Sommer, as her guest, with that title up next. Everyone has seen the
   * first episode of each season of "A Show", and Mia the second one too; whoever else is there has begun
   * it together. "Saga Three" is on Mia's watchlist.
   */
  watchParty?: boolean | 'next' | 'playing';
}

export const partyPerson = (name: string, more: Partial<S['WatchTogetherRoomMember']> = {}) => ({
  user_id: '1',
  profile_id: name,
  display_name: name,
  connected: true,
  is_host: false,
  is_self: false,
  lobby_ready: false,
  ...more,
});

/** A film Mia Sommer suggests, unless said otherwise; the earlier in the list, the older. */
export const partySuggestion = (title: string, more: Partial<Suggestion> = {}): Suggestion => ({
  id: title,
  room_id: '',
  content_id: title,
  content_type: 'movie',
  title,
  subtitle: '2021',
  note: '',
  poster_url: '',
  created_at: '2026-01-01T00:00:00.000Z',
  suggester_user_id: '1',
  suggester_profile_id: 'Mia Sommer',
  vote_count: 0,
  voted_by_me: false,
  ...more,
});

const newRoom = (
  members: S['WatchTogetherRoomMember'][],
  more: Pick<Room, 'room_id' | 'selection_mode'> & Partial<Room>,
): Room => ({
  code: 'K7QM2XPD',
  phase: 'lobby',
  playback_state: 'idle',
  members,
  member_count: members.length,
  self_role: 'host',
  self_can_manage_room: true,
  self_can_control_transport: true,
  self_can_seek: true,
  self_ignore_wait: false,
  host_connected: true,
  is_paused: false,
  auto_advance: false,
  guest_control_policy: 'host_only',
  guests_can_seek: false,
  anchor_position_seconds: 0,
  anchor_updated_at: '2026-01-01T00:00:00.000Z',
  generation: 1,
  selection_revision: 1,
  ...more,
});

/** The open rooms by their id: the routes answer with them, and the socket tells of them. */
const rooms = new Map<string, Room>();
/** What is suggested in them, in the order of its creation. */
const suggested = new Map<string, Suggestion[]>();
/** Speaks to the page that is connected to a room. */
const sockets = new Map<string, (frame: object) => void>();

/** Everyone in the room is told the whole list, and nobody which votes are theirs. */
function changeSuggestions(roomId: string, change: (known: Suggestion[]) => Suggestion[]) {
  const list = change(suggested.get(roomId) ?? []);
  suggested.set(roomId, list);
  sockets.get(roomId)?.({
    type: 'suggestions_update',
    suggestions: [...list]
      .sort((a, b) => b.vote_count - a.vote_count)
      .map((one) => ({ ...one, voted_by_me: false })),
  });
}

export interface RoomSocketHandle {
  /** Whether the app is not connected to a room. */
  closed(): boolean;
  /** Changes the room the app is connected to, which the app is told. */
  change(changes: Partial<Room>): void;
  /** Changes what is suggested in it, which the app is told. */
  suggest(change: (known: Suggestion[]) => Suggestion[]): void;
  send(frame: Record<string, unknown>): void;
}

/**
 * Takes over the page's socket to a room with Playwright's `routeWebSocket` (no server behind it). It
 * tells the room when it opens and after each change, and takes the viewer's word that they are ready.
 */
export async function routeRoomSocket(page: Page): Promise<RoomSocketHandle> {
  let open: { id: string; ws: WebSocketRoute } | undefined;
  const send = (frame: object) => {
    if (!open) throw new Error('the app has not connected to a room');
    open.ws.send(JSON.stringify(frame));
  };
  const change = (changes: Partial<Room>) => {
    const room = { ...rooms.get(open!.id)!, ...changes };
    room.member_count = room.members!.length;
    rooms.set(room.room_id, room);
    send({ type: 'snapshot', room });
  };
  await page.routeWebSocket(/\/api\/v2\/watch-together\/rooms\/[^/]+\/ws$/, (ws) => {
    open = { id: new URL(ws.url()).pathname.split('/').at(-2)!, ws };
    sockets.set(open.id, send);
    change({});
    ws.onMessage((message) => {
      const { type, ready } = JSON.parse(String(message)) as { type: string; ready: boolean };
      if (type !== 'lobby_ready') return;
      const { members } = rooms.get(open!.id)!;
      change({
        members: members!.map((one) => (one.is_self ? { ...one, lobby_ready: ready } : one)),
      });
    });
    ws.onClose(() => {
      sockets.delete(open!.id);
      open = undefined;
    });
  });
  return {
    closed: () => !open,
    change,
    suggest: (change) => changeSuggestions(open!.id, change),
    send,
  };
}

export const watchPartyArea: Area = ({ watchParty }) => {
  const titled = watchParty === 'next' || watchParty === 'playing';
  const answer = (room: Room) => {
    rooms.set(room.room_id, room);
    return { room, room_access_token: `proof-${room.room_id}` };
  };
  return {
    recordedBodies: /^\/api\/v2\/watch-together\/rooms(\/[^/]+\/suggestions)?$/,
    answer({ method, path, route, headers, body, send, sendNothing }) {
      if (!watchParty) return false;
      if (route === 'GET /api/v2/watch-together/capabilities') {
        return send(200, {
          state: 'available',
          allowed: true,
          revision: '1',
          socket_protocol: 'silo.room.v2',
          max_member_state_ids: 200,
          connection_replaced: true,
          lobby_ready: true,
          member_state: true,
          party_upgrades: true,
          picker: true,
          selection_mode_switch: true,
          staged_selection: true,
          stop_playback: true,
          vote_host_override: true,
        } satisfies S['WatchTogetherCapabilities']);
      }
      if (route === 'POST /api/v2/watch-together/rooms') {
        return send(
          201,
          answer(
            newRoom(
              [
                partyPerson('Alex', { is_host: true, is_self: true }),
                ...(titled
                  ? [partyPerson('Mia Sommer', { lobby_ready: true }), partyPerson('Jonas Berg')]
                  : []),
              ],
              {
                ...(JSON.parse(body) as S['WatchTogetherCreateInputBody']),
                invite_path: '/rooms/join?token=4f1c09be72a85d3361e0b7c94a2f58d6e3719b0c85a4f2d7',
                phase: watchParty === 'playing' ? 'playing' : 'lobby',
                playback_state: watchParty === 'playing' ? 'playing' : 'idle',
                selected_content_id: titled ? 'm2' : undefined,
              },
            ),
          ),
        );
      }
      if (route === 'POST /api/v2/watch-together/join') {
        // The room has the same id in every test.
        suggested.delete('room-of-mia');
        return send(
          200,
          answer(
            newRoom(
              [
                partyPerson('Mia Sommer', { is_host: true }),
                partyPerson('Alex', { is_self: true }),
                partyPerson('Jonas Berg', { lobby_ready: true }),
              ],
              {
                room_id: 'room-of-mia',
                selection_mode: 'host_pick',
                selected_content_id: 'm2',
                self_role: 'guest',
                self_can_manage_room: false,
                self_can_control_transport: false,
                self_can_seek: false,
              },
            ),
          ),
        );
      }
      const room = rooms.get(path.split('/')[5] ?? '');
      if (!room) return false;
      if (path.endsWith('/selection-mode')) {
        const { selection_mode } = JSON.parse(body) as Pick<Room, 'selection_mode'>;
        const generation = room.generation + 1;
        return send(
          200,
          answer({ ...room, selection_mode, generation, selected_content_id: undefined }),
        );
      }
      if (path.endsWith('/staged-selection')) {
        const { content_id } = JSON.parse(body) as { content_id: string };
        const generation = room.generation + 1;
        return send(200, answer({ ...room, selected_content_id: content_id, generation }));
      }
      if (method === 'DELETE' && path.endsWith(room.room_id)) {
        rooms.delete(room.room_id);
        suggested.delete(room.room_id);
        return sendNothing();
      }
      if (headers['x-room-token'] !== `proof-${room.room_id}`)
        return send(403, { title: 'forbidden', status: 403 });
      const people = room.members!;
      if (path.endsWith('/picker')) {
        const others = people.filter(({ is_self }) => !is_self);
        const entry = (
          content_id: string,
          title: string,
          type: string,
          members: typeof people,
        ): S['WatchTogetherPickerEntry'] => ({
          item: { content_id, title, type, year: 2020 } as S['CatalogItem'],
          members,
        });
        return send(200, {
          members: people,
          continue_together:
            others.length > 1
              ? [
                  {
                    ...entry('s1', 'A Show', 'series', others),
                    next_up: {
                      content_id: 'e12',
                      season_number: 1,
                      episode_number: 2,
                      member_count: others.length,
                    },
                  },
                ]
              : [],
          watchlist_union: others
            .filter(({ profile_id }) => profile_id === 'Mia Sommer')
            .map((mia) => entry('f3', 'Saga Three', 'movie', [mia])),
        } satisfies S['WatchTogetherPicker']);
      }
      if (path.endsWith('/member-state')) {
        const { content_ids } = JSON.parse(body) as S['WatchTogetherMemberStateInputBody'];
        return send(200, {
          members: people,
          items: content_ids.map((content_id) => ({
            content_id,
            members: people.map(({ user_id, profile_id }) => ({
              user_id,
              profile_id,
              state: (profile_id === 'Mia Sommer' ? /^e\d[12]$/ : /^e\d1$/).test(content_id)
                ? 'watched'
                : 'unseen',
              on_watchlist: content_id === 'f3' && profile_id === 'Mia Sommer',
            })),
          })),
        } satisfies S['WatchTogetherMemberState']);
      }
      if (method === 'POST' && path.endsWith('/suggestions')) {
        const { suggestion_id, ...title } = JSON.parse(
          body,
        ) as S['WatchTogetherSuggestionCreateInputBody'];
        const me = people.find(({ is_self }) => is_self)!;
        changeSuggestions(room.room_id, (known) => [
          ...known,
          partySuggestion(title.title, {
            ...title,
            id: suggestion_id,
            suggester_profile_id: me.profile_id,
          }),
        ]);
        return send(201, { suggestion_id });
      }
      if (path.endsWith('/suggestions'))
        return send(200, {
          items: suggested.get(room.room_id) ?? [],
        } satisfies S['CollectionWatchTogetherSuggestion']);
      const id = decodeURIComponent(path.split('/')[7] ?? '');
      if (id) {
        const votes = path.endsWith('/vote');
        const voted_by_me = method === 'POST';
        changeSuggestions(room.room_id, (known) =>
          known.flatMap((one) => {
            if (one.id !== id) return [one];
            if (!votes) return [];
            const change = Number(voted_by_me) - Number(one.voted_by_me);
            return [{ ...one, voted_by_me, vote_count: one.vote_count + change }];
          }),
        );
        return sendNothing();
      }
      return path.endsWith('/ws-ticket')
        ? send(200, {
            ticket: 'one-use',
            protocol: 'silo.room.v2',
            expires_in: 30,
            max_connection_seconds: 300,
          } satisfies S['EventsSocketTicket'])
        : send(200, answer(room));
    },
  };
};
