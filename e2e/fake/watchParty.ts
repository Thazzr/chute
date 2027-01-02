import type { Page, WebSocketRoute } from '@playwright/test';
import type { components } from '../../src/api/generated/schema';
import type { Area } from './area.ts';

type S = components['schemas'];
type Room = S['WatchTogetherRoomSnapshot'];
type Suggestion = S['WatchTogetherSuggestion'];

type Action = 'play' | 'pause' | 'seek';

/** What the app's player tells the room. */
type PlayerFrame =
  | { type: 'attach_session'; session_id: string }
  | { type: 'party_features' | 'party_started' | 'ready' | 'state_report' | 'buffering' }
  | {
      type: 'transport_request';
      action: Action;
      position_seconds?: number;
      is_paused: boolean;
      intent?: string;
    };

export interface WatchPartyOptions {
  /**
   * The server has the Watch Party. The viewer hosts the room they open and is alone in it; with `next`
   * two guests are there and "Second Title" is up next, with `playing` the room is watching it. Any
   * code leads into the room of Mia Sommer, as her guest, with that title up next. Everyone has seen the
   * first episode of each season of "A Show", and Mia the second one too; whoever else is there has begun
   * it together. "Saga Three" is on Mia's watchlist. "Second Title" has a second, smaller version.
   */
  watchParty?: boolean | 'next' | 'playing';
  /** The viewer has watched "A Show" with others before. */
  partyHistory?: boolean;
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
/** What the viewer has hidden in the picker, by the room they did it in. */
const hidden = new Map<string, Set<string>>();
/** Speaks to the page that is connected to a room. */
const sockets = new Map<string, (frame: object) => void>();

/** The room as it is once its title has started: it waits, for Mia Sommer longer than for the others. */
const started = (room: Room, content = room.selected_content_id, position = 0): Partial<Room> => ({
  phase: 'playing',
  playback_state: 'waiting',
  is_paused: true,
  anchor_position_seconds: position,
  resume_position_seconds: undefined,
  attached_session_id: undefined,
  selected_content_id: content,
  selected_file_id: `file-${content}`,
  generation: room.generation + 1,
  selection_revision: room.selection_revision + 1,
  members: room.members!.map((one) => ({
    ...one,
    is_ready: false,
    is_syncing: one.profile_id === 'Mia Sommer',
  })),
});

/** And as it is when its episode is over, and the next one is announced: the others are ready for it. */
const announced = (room: Room, content: string, seconds: number): Partial<Room> => ({
  ...started(room, content),
  members: room.members!.map((one) => ({ ...one, is_ready: !one.is_self, is_syncing: false })),
  up_next: {
    transition_id: `to-${content}`,
    starts_at: new Date(Date.now() + seconds * 1000).toISOString(),
    ready_count: room.members!.length - 1,
    participant_count: room.members!.length,
  },
});

/** And as it is when it is stopped: back in its lobby, with the title up next where it was. */
const stopped = (room: Room): Partial<Room> => ({
  phase: 'lobby',
  playback_state: 'idle',
  // The server names none for a title nobody has seen anything of.
  resume_position_seconds: room.anchor_position_seconds || undefined,
  attached_session_id: undefined,
  up_next: undefined,
  generation: room.generation + 1,
  selection_revision: room.selection_revision + 1,
});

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
  /** The host starts the title that is up next, and stops what plays. */
  start(): void;
  stop(): void;
  /** The episode that plays is over, and this one follows in so many seconds, or once the host says so. */
  next(content: string, seconds?: number): void;
  /** Somebody the room waits for is there. */
  arrived(name: string): void;
  /** What the app has told the room. */
  readonly frames: PlayerFrame[];
  /** Changes what is suggested in it, which the app is told. */
  suggest(change: (known: Suggestion[]) => Suggestion[]): void;
  send(frame: Record<string, unknown>): void;
}

/**
 * Takes over the page's socket to a room with Playwright's `routeWebSocket` (no server behind it). It
 * tells the room when it opens and after each change, takes the viewer's word that they are ready, and
 * leads the player as the server does: whoever attaches is brought to where the room is, it plays once
 * it waits for nobody any more, and a wish is answered with a command.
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
  const frames: PlayerFrame[] = [];
  /** Since when the room is at its anchor. */
  let since = 0;
  const position = ({ playback_state, anchor_position_seconds }: Room) =>
    anchor_position_seconds + (playback_state === 'playing' ? (Date.now() - since) / 1000 : 0);
  function command(
    action: Action,
    playback_state: Room['playback_state'],
    position_seconds = position(rooms.get(open!.id)!),
  ) {
    since = Date.now();
    change({
      playback_state,
      is_paused: playback_state !== 'playing',
      anchor_position_seconds: position_seconds,
      anchor_updated_at: new Date(since).toISOString(),
    });
    const { attached_session_id, selection_revision } = rooms.get(open!.id)!;
    if (!attached_session_id) return;
    send({
      type: 'transport_command',
      command: {
        command_id: `${action}-${since}`,
        session_id: attached_session_id,
        selection_revision,
        action,
        position_seconds,
        execute_at: new Date(since).toISOString(),
        playback_state,
      },
    });
  }
  /** Nobody waits for this one any more. */
  function ready(isIt: (member: S['WatchTogetherRoomMember']) => boolean) {
    const members = rooms
      .get(open!.id)!
      .members!.map((one) => (isIt(one) ? { ...one, is_ready: true, is_syncing: false } : one));
    const { up_next } = rooms.get(open!.id)!;
    const ready_count = members.filter(({ is_ready }) => is_ready).length;
    change({ members, up_next: up_next && { ...up_next, ready_count } });
    if (up_next) return;
    const self = members.find(({ is_self }) => is_self)!;
    if (
      rooms.get(open!.id)!.playback_state === 'waiting' &&
      self.is_ready &&
      !members.some(({ is_syncing }) => is_syncing)
    )
      command('play', 'playing');
  }
  /** What was announced begins, unless it was called off or has begun. */
  function begin(transition_id: string) {
    if (!open || rooms.get(open.id)!.up_next?.transition_id !== transition_id) return;
    change({ up_next: undefined });
    command('play', 'playing');
  }
  function hear(frame: PlayerFrame) {
    frames.push(frame);
    const { playback_state, self_can_seek, self_can_control_transport } = rooms.get(open!.id)!;
    if (frame.type === 'attach_session') {
      change({ attached_session_id: frame.session_id });
      if (playback_state === 'playing') command('play', 'playing');
      else command('pause', playback_state === 'waiting' ? 'waiting' : 'paused');
    } else if (frame.type === 'ready') ready(({ is_self }) => is_self);
    else if (frame.type === 'transport_request') {
      if (!(frame.action === 'seek' ? self_can_seek : self_can_control_transport)) return;
      if (frame.action === 'pause') command('pause', 'paused');
      else if (frame.action === 'play') command('play', 'playing');
      else command('seek', frame.is_paused ? 'paused' : 'playing', frame.position_seconds);
    }
  }
  await page.routeWebSocket(/\/api\/v2\/watch-together\/rooms\/[^/]+\/ws$/, (ws) => {
    const id = new URL(ws.url()).pathname.split('/').at(-2)!;
    open = { id, ws };
    sockets.set(id, send);
    change({});
    ws.onMessage((message) => {
      const frame = JSON.parse(String(message)) as
        | PlayerFrame
        | { type: 'lobby_ready'; ready: boolean }
        | { type: 'party_start'; request_id: string }
        | ({ type: 'party_options'; request_id: string } & Partial<Room>)
        | { type: 'advance_action'; transition_id: string; action: string; request_id: string }
        | { type: `hide_${string}`; content_id: string; hidden: boolean; request_id: string }
        | { type: 'ping'; client_sent_at: string };
      if (frame.type === 'ping') {
        const { client_sent_at } = frame;
        return send({ type: 'pong', client_sent_at, server_sent_at: new Date().toISOString() });
      }
      if (frame.type === 'party_start') {
        const room = rooms.get(open!.id)!;
        change(started(room, undefined, room.resume_position_seconds));
        const { request_id } = frame;
        return send({ type: 'party_result', action: 'party_start', request_id, ok: true });
      }
      if (frame.type === 'party_options') {
        const { type: action, request_id, ...rules } = frame;
        change(rules);
        return send({ type: 'party_result', action, request_id, ok: true });
      }
      if (frame.type === 'advance_action') {
        const { request_id, transition_id } = frame;
        if (frame.action === 'cancel') change(stopped(rooms.get(open!.id)!));
        else begin(transition_id);
        return send({ type: 'party_result', action: 'advance_action', request_id, ok: true });
      }
      if ('hidden' in frame) {
        const { type: action, request_id, content_id } = frame;
        const ids = hidden.get(open!.id) ?? new Set();
        hidden.set(open!.id, ids);
        if (frame.hidden) ids.add(content_id);
        else ids.delete(content_id);
        return send({ type: 'party_result', action, request_id, ok: true });
      }
      if (frame.type !== 'lobby_ready') return hear(frame);
      const { members } = rooms.get(open!.id)!;
      change({
        members: members!.map((one) => (one.is_self ? { ...one, lobby_ready: frame.ready } : one)),
      });
    });
    ws.onClose(() => {
      sockets.delete(id);
      open = undefined;
    });
  });
  return {
    closed: () => !open,
    change,
    start: () => change(started(rooms.get(open!.id)!)),
    stop: () => change(stopped(rooms.get(open!.id)!)),
    next: (content, seconds = 10) => {
      change(announced(rooms.get(open!.id)!, content, seconds));
      setTimeout(begin, seconds * 1000, `to-${content}`);
    },
    arrived: (name) => ready(({ profile_id }) => profile_id === name),
    frames,
    suggest: (change) => changeSuggestions(open!.id, change),
    send,
  };
}

export const watchPartyArea: Area = ({ watchParty, partyHistory }) => {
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
                selected_file_id: titled ? 'file-m2' : undefined,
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
      // The answer goes to who asked, and the socket tells everyone.
      const changed = (changes: Partial<Room>) => {
        const next = answer({ ...room, ...changes });
        sockets.get(room.room_id)?.({ type: 'snapshot', room: next.room });
        return send(200, next);
      };
      if (path.endsWith('/playback/start')) return changed(started(room));
      if (path.endsWith('/playback/stop')) return changed(stopped(room));
      if (path.endsWith('/source-fallback')) {
        if (room.selected_file_id !== 'file-m2') return send(409, { code: 'conflict' });
        const another = started(room, 'm2', room.anchor_position_seconds);
        return changed({ ...another, selected_file_id: 'file-m2-sd' });
      }
      if (method === 'DELETE' && path.endsWith(room.room_id)) {
        rooms.delete(room.room_id);
        suggested.delete(room.room_id);
        return sendNothing();
      }
      if (headers['x-room-token'] !== `proof-${room.room_id}`)
        return send(403, { title: 'forbidden', status: 403 });
      if (path.endsWith('/suggestions/promote')) {
        const { suggestion_id } = JSON.parse(body) as { suggestion_id: string };
        const chosen = suggested.get(room.room_id)!.find(({ id }) => id === suggestion_id)!;
        return changed(started(room, chosen.content_id));
      }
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
        const gone = hidden.get(room.room_id) ?? new Set();
        const shared = [entry('s1', 'A Show', 'series', [])];
        return send(200, {
          members: people,
          hidden_personal: [...gone],
          shared_history: partyHistory
            ? shared.filter(({ item }) => !gone.has(item.content_id))
            : undefined,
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
