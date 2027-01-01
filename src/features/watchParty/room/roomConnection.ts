// The connection to one Watch Party room (`silo.room.v2`). No React: the screen puts what it hears
// where its views read it. Nothing here logs or throws, so neither the room's token and code nor a
// ticket can end up in a message.
import type { components } from '../../../api/generated/schema';
import type { SiloContextValue } from '../../../app/SiloContext';
import { openTicketSocket, parseFrame, type SocketState } from '../../../app/ticketSocket';
import { serverClock } from './serverClock';

type Snapshot = components['schemas']['WatchTogetherRoomSnapshot'];

/** The socket tells everyone the same, so it does not say which ones this profile voted for. */
export type RoomSuggestion = Omit<components['schemas']['WatchTogetherSuggestion'], 'voted_by_me'>;

const ACTIONS = ['joined', 'left', 'play', 'pause', 'seek', 'skip_intro', 'skip_recap'] as const;

export interface RoomActivity {
  event_id: string;
  actor_name: string;
  action: (typeof ACTIONS)[number];
  position_seconds: number;
}

/**
 * Why there will be no further attempt: the room was closed, this profile joined on another device,
 * or the server gives no ticket for the room any more (it is over, unknown or not ours).
 */
export type RoomEnd = 'closed' | 'replaced' | 'refused';

export interface RoomListener {
  onState(state: SocketState): void;
  onSnapshot(room: Snapshot): void;
  /** All suggestions, whenever one changes. They do not come with the connection, unlike the room. */
  onSuggestions(suggestions: RoomSuggestion[]): void;
  onActivity(activity: RoomActivity): void;
  /** Milliseconds to add to this TV's clock to get the server's. */
  onClock(offsetMs: number): void;
  onEnd(reason: RoomEnd): void;
}

/** The server's pace for reading its clock: quickly until there are four answers, then now and then. */
const FIRST_PINGS = 4;
const FIRST_PING_MS = 2000;
const PING_MS = 15_000;

/** Numeric ids become the text they are over HTTP; `voted_by_me`, always false here, is left out. */
function asOverHttp(key: string, value: unknown) {
  if (key === 'voted_by_me') return undefined;
  return key.endsWith('_id') && typeof value === 'number' ? String(value) : value;
}

const isListWith = (key: string, list: unknown) =>
  Array.isArray(list) && list.every((item) => typeof item?.[key] === 'string');

function isSnapshot(value: unknown, roomId: string): value is Snapshot {
  const room = value as Partial<Snapshot> | null | undefined;
  return (
    room?.room_id === roomId &&
    typeof room.generation === 'number' &&
    (room.members === undefined || isListWith('profile_id', room.members))
  );
}

export function connectRoom(
  silo: SiloContextValue,
  { roomId, roomToken }: { roomId: string; roomToken: string },
  listener: RoomListener,
) {
  const readClock = serverClock();
  let generation = -Infinity;
  let answers = 0;
  let nextPing: ReturnType<typeof setTimeout> | undefined;

  const socket = openTicketSocket(silo, {
    protocol: 'silo.room.v2',
    async mint(signal) {
      return {
        path: `/api/v2/watch-together/rooms/${encodeURIComponent(roomId)}/ws`,
        answer: await silo.client.POST('/api/v2/watch-together/rooms/{room_id}/ws-ticket', {
          params: { path: { room_id: roomId }, header: { 'X-Room-Token': roomToken } },
          signal,
        }),
      };
    },
    onMessage(data) {
      const frame = parseFrame(data, asOverHttp);
      switch (frame?.type) {
        case 'snapshot': {
          const { room } = frame;
          if (!isSnapshot(room, roomId)) return;
          // The first thing a room says to whom it lets in; before it, it can still turn us away.
          socket.confirm();
          if (room.generation < generation) return;
          generation = room.generation;
          return listener.onSnapshot(room);
        }
        case 'suggestions_update':
          if (isListWith('id', frame.suggestions))
            listener.onSuggestions(frame.suggestions as RoomSuggestion[]);
          return;
        case 'room_activity': {
          const { event_id, actor_name, action, position_seconds } = frame;
          const known = ACTIONS.find((name) => name === action);
          if (
            known &&
            typeof event_id === 'string' &&
            typeof actor_name === 'string' &&
            typeof position_seconds === 'number'
          )
            listener.onActivity({ event_id, actor_name, action: known, position_seconds });
          return;
        }
        case 'pong': {
          const { client_sent_at: sent, server_sent_at: server } = frame;
          if (typeof sent !== 'string' || typeof server !== 'string') return;
          const offset = readClock(Date.parse(sent), Date.parse(server), Date.now());
          if (offset === undefined) return;
          answers += 1;
          waitForPing();
          return listener.onClock(offset);
        }
        case 'room_closed':
          return end('closed');
        case 'connection_replaced':
          return end('replaced');
      }
    },
    onState(state) {
      clearTimeout(nextPing);
      if (state === 'connected') {
        answers = 0;
        ping();
      }
      listener.onState(state);
    },
    onGiveUp: () => end('refused'),
  });

  function ping() {
    socket.send({ type: 'ping', client_sent_at: new Date().toISOString() });
    waitForPing();
  }

  function waitForPing() {
    clearTimeout(nextPing);
    nextPing = setTimeout(ping, answers < FIRST_PINGS ? FIRST_PING_MS : PING_MS);
  }

  function end(reason: RoomEnd) {
    socket.stop();
    listener.onEnd(reason);
  }

  return {
    /** Tells the lobby whether this profile is ready; false when there is no connection to say it over. */
    lobbyReady: (ready: boolean) => socket.send({ type: 'lobby_ready', ready }),
    /** Leaves the room. The server sees the connection go; there is no frame for it. */
    stop: socket.stop,
  };
}
