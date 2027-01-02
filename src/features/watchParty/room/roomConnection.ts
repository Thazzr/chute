// The connection to one Watch Party room (`silo.room.v2`). No React: the screen puts what it hears
// where its views read it. Nothing here logs or throws, so neither the room's token and code nor a
// ticket can end up in a message.
import type { components } from '../../../api/generated/schema';
import type { SiloContextValue } from '../../../app/SiloContext';
import { openTicketSocket, parseFrame, type SocketState } from '../../../app/ticketSocket';
import { uuidV4 } from '../../../playback/uuid';
import { serverClock } from './serverClock';

type Snapshot = components['schemas']['WatchTogetherRoomSnapshot'];

/** What the host decides about the room; what is not named stays as it is. */
export type RoomRules = Partial<
  Pick<Snapshot, 'auto_advance' | 'guest_control_policy' | 'guests_can_seek'>
>;

/** The socket tells everyone the same, so it does not say which ones this profile voted for. */
export type RoomSuggestion = Omit<components['schemas']['WatchTogetherSuggestion'], 'voted_by_me'>;

const ACTIONS = ['joined', 'left', 'play', 'pause', 'seek', 'skip_intro', 'skip_recap'] as const;

export interface RoomActivity {
  event_id: string;
  actor_name: string;
  action: (typeof ACTIONS)[number];
  position_seconds: number;
}

const COMMANDS = ['play', 'pause', 'seek'] as const;
const COMMANDED_STATES = ['waiting', 'paused', 'playing'] as const;

/** What the room has this player do, and when: at `execute_at` the room is at `position_seconds`. */
export interface TransportCommand {
  command_id: string;
  session_id: string;
  selection_revision: number;
  action: (typeof COMMANDS)[number];
  position_seconds: number;
  /** By the server's clock. */
  execute_at: string;
  playback_state: (typeof COMMANDED_STATES)[number];
}

interface PlayerReading {
  session_id: string;
  position_seconds: number;
  is_paused: boolean;
}

/** What a player tells its room. */
export type PlayerFrame =
  | { type: 'attach_session' | 'party_started'; session_id: string }
  | ({ type: 'ready' | 'state_report'; command_id: string } & PlayerReading)
  | ({ type: 'buffering' } & PlayerReading)
  | {
      type: 'transport_request';
      action: TransportCommand['action'];
      position_seconds?: number;
      is_paused: boolean;
      /** What the seek leaps over, for what the others are told of it. */
      intent?: 'skip_intro' | 'skip_recap';
    };

/** What the host can do about the title that is announced. */
export type AdvanceAction = 'play_now' | 'cancel';

/** The rows of the picker that a profile can hide titles in. */
export type PickerShelf = 'together' | 'personal';

/**
 * Why there will be no further attempt: the room was closed, this profile joined on another device,
 * or the server gives no ticket for the room any more (it is over, unknown or not ours).
 */
export type RoomEnd = 'closed' | 'replaced' | 'refused';

export interface RoomListener {
  onState(state: SocketState): void;
  /** The room as the server tells it, which can be older than what an answer has told already. */
  onSnapshot(room: Snapshot): void;
  /** All suggestions, whenever one changes. They do not come with the connection, unlike the room. */
  onSuggestions?(suggestions: RoomSuggestion[]): void;
  onActivity?(activity: RoomActivity): void;
  onCommand?(command: TransportCommand): void;
  /** Milliseconds to add to this TV's clock to get the server's. */
  onClock?(offsetMs: number): void;
  onEnd(reason: RoomEnd): void;
}

/** The server's pace for reading its clock: quickly until there are four answers, then now and then. */
const FIRST_PINGS = 4;
const FIRST_PING_MS = 2000;
const PING_MS = 15_000;

/** What the server has not answered by then is not waited for any longer. */
const ANSWER_MS = 5000;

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

function isCommand(value: unknown): value is TransportCommand {
  const command = value as Partial<TransportCommand> | null | undefined;
  return (
    typeof command?.command_id === 'string' &&
    typeof command.session_id === 'string' &&
    typeof command.selection_revision === 'number' &&
    COMMANDS.some((action) => action === command.action) &&
    typeof command.position_seconds === 'number' &&
    !Number.isNaN(Date.parse(String(command.execute_at))) &&
    COMMANDED_STATES.some((state) => state === command.playback_state)
  );
}

export function connectRoom(
  silo: SiloContextValue,
  {
    roomId,
    roomToken,
    prepares,
  }: {
    roomId: string;
    roomToken: string;
    /** The server lets a party prepare its next title, which it does only when everyone says they can. */
    prepares(): boolean;
  },
  listener: RoomListener,
) {
  const readClock = serverClock();
  let answers = 0;
  const questions = new Map<unknown, (done?: boolean) => void>();
  let nextPing: ReturnType<typeof setTimeout> | undefined;

  const socket = openTicketSocket(silo, {
    protocol: 'silo.room.v2',
    // As in the web client: the party goes on without whoever is away.
    longestWaitMs: 5000,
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
          return listener.onSnapshot(room);
        }
        case 'suggestions_update':
          if (isListWith('id', frame.suggestions))
            listener.onSuggestions?.(frame.suggestions as RoomSuggestion[]);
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
            listener.onActivity?.({ event_id, actor_name, action: known, position_seconds });
          return;
        }
        case 'transport_command':
          if (isCommand(frame.command)) listener.onCommand?.(frame.command);
          return;
        case 'pong': {
          const { client_sent_at: sent, server_sent_at: server } = frame;
          if (typeof sent !== 'string' || typeof server !== 'string') return;
          const offset = readClock(Date.parse(sent), Date.parse(server), Date.now());
          if (offset === undefined) return;
          answers += 1;
          waitForPing();
          return listener.onClock?.(offset);
        }
        case 'party_result':
          questions.get(frame.request_id)?.(frame.ok === true);
          return;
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
        // Before the player attaches: what the server knew of this app went with the last connection.
        if (prepares()) socket.send({ type: 'party_features', preparation: true });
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

  /** Asks for something, and tells whether it was done; undefined when the server has not said. */
  const ask = (question: object) =>
    new Promise<boolean | undefined>((resolve) => {
      const request_id = uuidV4();
      questions.set(request_id, resolve);
      const sent = socket.send({ ...question, request_id });
      setTimeout(resolve, sent ? ANSWER_MS : 0, sent ? undefined : false);
    });

  return {
    /** Tells the lobby whether this profile is ready; false when there is no connection to say it over. */
    lobbyReady: (ready: boolean) => socket.send({ type: 'lobby_ready', ready }),
    /** Tells the room something about the player; false when there is no connection to say it over. */
    send: (frame: PlayerFrame) => socket.send(frame),
    /** Starts the title that is up next where the party has left it. */
    resume: () => ask({ type: 'party_start', resume: true }),
    /** Starts the title that is announced at once, or calls it off. */
    advance: (transition_id: string, action: AdvanceAction) =>
      ask({ type: 'advance_action', transition_id, action }),
    setRules: (rules: RoomRules) => ask({ type: 'party_options', ...rules }),
    /** Hides a title from this profile in a row of the picker, in every party, or shows it again. */
    hide: (row: PickerShelf, content_id: string, hidden: boolean) =>
      ask({ type: `hide_${row}`, content_id, hidden }),
    /** Leaves the room. The server sees the connection go; there is no frame for it. */
    stop: socket.stop,
  };
}
