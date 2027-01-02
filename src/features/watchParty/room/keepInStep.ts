// Keeps a player in step with its Watch Party: carries out the room's commands, says when this
// device is ready, reports where it is and gets back into step. No React and no player of ours: the
// room is what `connectRoom` gives, and the player is the small port below.
//
// A TV never changes its speed, and in direct play a seek lands up to five seconds early, somewhere
// else each time. What is exact is playing on from a pause once the title has run. So every way to a
// moment of the room ends with the title having run and standing (`goTo`), and every start waits
// there until the room has come (`startWithRoom`).
import type { components } from '../../../api/generated/schema';
import type { SocketState } from '../../../app/ticketSocket';
import type { PlayerFrame, TransportCommand } from './roomConnection';

type Intent = Extract<PlayerFrame, { type: 'transport_request' }>['intent'];

type Snapshot = components['schemas']['WatchTogetherRoomSnapshot'];

/** All positions are seconds of the title. */
export interface PartyPlayer {
  readonly position: number;
  readonly paused: boolean;
  /** Has played to its end, where `play` starts the title over. */
  readonly ended: boolean;
  /** From the call of `seek` until the player has landed, the load of a new stream included. */
  readonly seeking: boolean;
  /** Has media to play on. */
  readonly hasMedia: boolean;
  /** Infinity while it is not known. */
  readonly duration: number;
  readonly delivery: 'direct' | 'hls';
  /** The session was prepared for the room, and the server does not count it as playing yet. */
  readonly prepared: boolean;
  /** The server has been told that it plays. */
  begin(): void;
  /** Whether a seek there gets by without a new stream. */
  canReach(position: number): boolean;
  /** Both do nothing in a player that plays, or is paused, already, and show in `paused` at once. */
  play(): void;
  pause(): void;
  /** Leaves the player playing or paused as it was, also over a new stream. */
  seek(position: number): void;
}

/** Why a wish of the viewer was not sent. */
export type Refusal = 'offline' | 'unattached' | 'forbidden';

export interface StepStatus {
  /** The room knows this player, so the viewer's wishes can be sent. */
  attached: boolean;
  /** The room plays, and this player is on its way to where the room is. */
  gettingIntoStep: boolean;
}

/** Off by this much, nothing is done: the server leaves it alone as well. */
const IN_STEP_S = 1;
/** Ahead by more than any seek aims, the player is elsewhere: it seeks instead of standing until the room has come. */
const LONGEST_STAND_S = 20;
/** Off by this much, a new stream is worth its load. */
const WORTH_A_LOAD_S = 5;
/** How far ahead of the room a seek aims, so that the title runs before the room gets there (TV, 2027-01-01). */
const LEAD_S = { direct: 7, hls: 1 };
/** The same for a new stream, whose first picture takes about 2.4 s. */
const LOAD_LEAD_S = 5;
/** What a seek that was not enough can add to the next one. */
const MOST_EXTRA_S = 10;
/**
 * This far past a position still counts as being there. The server takes a second, and the clock
 * moves on by one of its steps of 0.2 s until the title has been seen to run.
 */
const PAST_S = 0.75;
/** No seek goes closer to the end: the title must be able to run there without ending. */
const BEFORE_END_S = 1;

const LOOK_MS = 50;
const BEAT_MS = 500;
/** A position report goes out with every third beat. */
const REPORT_BEATS = 3;
/** So long after a command the player is left to carry it out. */
const SETTLE_MS = 1000;
const STALL_MS = 2000;
const SEEK_TARGET_MS = 5000;

const plays = (command: TransportCommand) => command.playback_state === 'playing';

/** Tries that are given more and more time while they do not help. */
function spacing(firstMs: number, longestMs: number) {
  let wait = firstMs;
  let next = 0;
  return {
    isDue: () => Date.now() >= next,
    tried() {
      next = Date.now() + wait;
      wait = Math.min(longestMs, wait * 2);
    },
    /** The next trouble starts with the short wait again, but this try keeps its distance. */
    helped: () => void (wait = firstMs),
    startAfresh() {
      wait = firstMs;
      next = 0;
    },
  };
}

export function keepInStep(
  room: { send(frame: PlayerFrame): boolean },
  player: PartyPlayer,
  onStatus: (status: StepStatus) => void,
) {
  let sessionId: string | undefined;
  let connected = false;
  let snapshot: Snapshot | undefined;
  /** Milliseconds to add to this TV's clock to get the server's. */
  let clockOffset: number | undefined;

  /** The newest command, while it waits for its time. */
  let pending: TransportCommand | undefined;
  let pendingTimer: ReturnType<typeof setTimeout> | undefined;
  /** The last command carried out: where the room is. */
  let current: TransportCommand | undefined;
  let carriedOut = new Set<string>();

  /**
   * `goTo` or `startWithRoom` is under way, and what the player does is ours, not the viewer's.
   * Neither holds a command: where the room is by then is asked when it ends.
   */
  let moving = false;
  let moveTimer: ReturnType<typeof setTimeout> | undefined;

  const seeks = spacing(1000, 16_000);
  const loads = spacing(10_000, 60_000);
  /** What the next seek aims further ahead, because the last ones were not enough. */
  let extra = 0;
  let settledAt = 0;

  /** When the media ran out while the room plays; Infinity once the room has been told. */
  let stalledAt: number | undefined;
  let seekTarget: { position: number; until: number } | undefined;
  /** Where the title was at the last look while the room played, and not before a movement of ours. */
  let ranAt = Infinity;
  let beats = 0;
  let status: StepStatus = { attached: false, gettingIntoStep: false };

  const isAttached = () =>
    connected && sessionId !== undefined && snapshot?.attached_session_id === sessionId;

  function tell() {
    const next = {
      attached: isAttached(),
      gettingIntoStep: moving && current !== undefined && plays(current),
    };
    if (next.attached === status.attached && next.gettingIntoStep === status.gettingIntoStep)
      return;
    status = next;
    onStatus(next);
  }

  function startMoving() {
    moving = true;
    ranAt = Infinity;
    tell();
  }

  /** Ends a movement. What comes next can be another one, so the status is told after it. */
  function stopMoving(next?: () => void) {
    clearTimeout(moveTimer);
    moving = false;
    next?.();
    tell();
  }

  /** Milliseconds until the server's clock shows the command's time; negative once it has passed. */
  const untilTimeOf = (command: TransportCommand, offset: number) =>
    Date.parse(command.execute_at) - (Date.now() + offset);

  /** Where the room is now. Only asked once a command was carried out, so the clock is known. */
  const roomPosition = (command: TransportCommand) =>
    command.position_seconds +
    (plays(command) ? -untilTimeOf(command, clockOffset ?? 0) / 1000 : 0);

  const lastStart = () => player.duration - BEFORE_END_S;

  // --- The two movements -------------------------------------------------------------------------

  /** Takes the title to `target`, lets it run there until it has passed `least`, and pauses it. */
  function goTo(target: number, least: number, arrived: () => void) {
    startMoving();
    // Before the seek: one that is sent while paused costs the start after it seconds more.
    player.play();
    const past = player.position - target;
    if (past < -IN_STEP_S || past > PAST_S) player.seek(target);
    let last = Infinity;
    const look = () => {
      const { position, seeking } = player;
      // A player can call itself ready while its picture still stands, and the clock jumps back when
      // the seek lands early. Only a clock that goes forward shows that the title runs.
      if (position > last && position >= least) {
        player.pause();
        return stopMoving(arrived);
      }
      last = seeking ? Infinity : position;
      moveTimer = setTimeout(look, LOOK_MS);
    };
    look();
  }

  /** Stands for what the player is ahead, and plays. */
  function startWithRoom(ahead: number) {
    if (ahead <= 0) return player.play();
    player.pause();
    startMoving();
    moveTimer = setTimeout(stopMoving, Math.ceil(ahead * 1000), follow);
  }

  /** Brings the player to where the playing room is, if it is not there. */
  function follow() {
    if (!current) return;
    const at = roomPosition(current);
    if (player.seeking || !player.hasMedia) return;
    const behind = at - player.position;
    if (behind <= IN_STEP_S && behind >= -LONGEST_STAND_S && !player.ended) {
      if (player.paused || behind < -IN_STEP_S) return startWithRoom(-behind);
      extra = 0;
      seeks.helped();
      loads.helped();
      return;
    }
    const aheadBy = (lead: number) => Math.min(at + lead + extra, lastStart());
    let target = aheadBy(LEAD_S[player.delivery]);
    let tries = seeks;
    if (!player.canReach(target)) {
      target = aheadBy(LOAD_LEAD_S);
      tries = loads;
    }
    const tooNear = tries === loads && Math.abs(behind) < WORTH_A_LOAD_S;
    if (!tries.isDue() || tooNear || at >= lastStart()) {
      if (!player.ended) player.play();
      return;
    }
    const sought = Date.now();
    goTo(target, 0, () => {
      tries.tried();
      // Behind the line it was sent to: the room can be on another one by now.
      const short = at + (Date.now() - sought) / 1000 - player.position;
      extra = Math.min(MOST_EXTRA_S, extra + Math.max(0, short));
      follow();
    });
  }

  // --- Commands ----------------------------------------------------------------------------------

  function carryOut(command: TransportCommand) {
    const interrupted = moving;
    // A seek into step is left to end, as one that has not run spoils the start after it. A player
    // that stands for the room is paused, and can turn to where the room is now at once.
    const seeksIntoStep = moving && !player.paused && current && plays(current) && plays(command);
    pending = undefined;
    current = command;
    carriedOut.add(command.command_id);
    if (
      command.action === 'seek' &&
      seekTarget &&
      Math.abs(command.position_seconds - seekTarget.position) <= IN_STEP_S
    )
      seekTarget = undefined;
    if (seeksIntoStep) return;
    settledAt = Date.now() + SETTLE_MS;
    if (plays(command)) return stopMoving(follow);
    stopMoving();
    const target = Math.min(command.position_seconds, lastStart());
    const off = Math.abs(player.position - target) > IN_STEP_S;
    // What was interrupted may not have run yet, and then the next start would be late.
    if (command.playback_state === 'waiting' || interrupted || off) goTo(target, target, beat);
    else player.pause();
  }

  /** Nothing is carried out before the server's clock is known: this TV's own can be minutes off. */
  function schedule() {
    clearTimeout(pendingTimer);
    if (!pending || clockOffset === undefined) return;
    pendingTimer = setTimeout(carryOut, untilTimeOf(pending, clockOffset), pending);
  }

  /** Forgets what the room has said: another stream, another title, or no connection. */
  function forget() {
    clearTimeout(pendingTimer);
    pending = undefined;
    current = undefined;
    carriedOut = new Set();
    stalledAt = undefined;
    seekTarget = undefined;
    extra = 0;
    seeks.startAfresh();
    loads.startAfresh();
    stopMoving();
  }

  function attach() {
    if (!connected || sessionId === undefined) return;
    room.send({ type: 'attach_session', session_id: sessionId });
  }

  // --- What the room hears -----------------------------------------------------------------------

  function say(
    type: 'ready' | 'state_report' | 'buffering',
    session_id: string,
    command_id: string,
  ) {
    const reading = { session_id, position_seconds: player.position, is_paused: player.paused };
    return room.send(
      type === 'buffering' ? { type, ...reading } : { type, command_id, ...reading },
    );
  }

  /** The room waits for this player, or has gone on without it and wants to know when it is back. */
  function owesReady() {
    const self = snapshot?.members?.find((member) => member.is_self);
    const wanted =
      snapshot?.playback_state === 'waiting' || snapshot?.self_ignore_wait || self?.is_buffering;
    return wanted && !self?.is_ready;
  }

  function beat() {
    if (sessionId === undefined || !isAttached() || !current || pending) return;
    const { command_id } = current;
    // What a movement of ours takes to load must not stop the room for everyone.
    if (player.hasMedia || (moving && stalledAt !== Infinity)) stalledAt = undefined;
    else if (plays(current)) {
      stalledAt ??= Date.now();
      if (Date.now() - stalledAt >= STALL_MS) {
        say('buffering', sessionId, command_id);
        stalledAt = Infinity;
      }
    }
    if (moving || player.seeking || !player.hasMedia) return;
    if (owesReady()) return void say('ready', sessionId, command_id);

    if (plays(current)) {
      const { position } = player;
      // Only a picture that moves for the room is one somebody watches, not the run-up to it.
      if (
        player.prepared &&
        position > ranAt &&
        room.send({ type: 'party_started', session_id: sessionId })
      )
        player.begin();
      ranAt = position;
      if (Date.now() >= settledAt) follow();
      // The server takes a host's pause, and a jump of his, as the decision of the whole room. So
      // only a player that does what the room does says where it is.
      const off = Math.abs(roomPosition(current) - player.position);
      if (moving || player.paused || off > IN_STEP_S) return;
    } else player.pause();
    if (beats % REPORT_BEATS === 0) say('state_report', sessionId, command_id);
  }

  const beating = setInterval(() => {
    beats += 1;
    beat();
  }, BEAT_MS);

  // --- The viewer --------------------------------------------------------------------------------

  /** Nothing changes here: the room answers with a command for everyone. */
  function ask(
    action: TransportCommand['action'],
    position?: number,
    intent?: Intent,
  ): Refusal | undefined {
    if (!connected) return 'offline';
    if (!snapshot || !isAttached()) return 'unattached';
    if (!(action === 'seek' ? snapshot.self_can_seek : snapshot.self_can_control_transport))
      return 'forbidden';
    const sent = room.send({
      type: 'transport_request',
      action,
      // Play and pause go without one: the server then takes the room's own, not one that lags.
      position_seconds: position,
      // For a seek it says whether the room plays afterwards. The player's own pause can be ours.
      is_paused: action === 'seek' ? snapshot.is_paused : action === 'pause',
      intent,
    });
    if (!sent) return 'offline';
    if (position !== undefined) seekTarget = { position, until: Date.now() + SEEK_TARGET_MS };
  }

  return {
    // What `connectRoom` tells its listener.
    onState(state: SocketState) {
      connected = state === 'connected';
      if (connected) return attach();
      // A movement ends here, and leaves the title as the room last had it: playing or paused.
      const left = moving ? current : undefined;
      forget();
      if (left) {
        if (plays(left)) player.play();
        else player.pause();
      }
    },
    onSnapshot(next: Snapshot) {
      snapshot = next;
      // The server lets go of every player when the room's title changes or ends.
      if (status.attached && !isAttached()) forget();
      tell();
    },
    onClock(offsetMs: number) {
      clockOffset = offsetMs;
      schedule();
    },
    onCommand(command: TransportCommand) {
      if (
        command.session_id !== sessionId ||
        command.selection_revision !== snapshot?.selection_revision ||
        carriedOut.has(command.command_id)
      )
        return;
      pending = command;
      schedule();
    },

    /** The player has a playback session, its first or a new one. */
    attach(id: string) {
      sessionId = id;
      forget();
      attach();
    },
    play: () => ask('play'),
    pause: () => ask('pause'),
    seek: (position: number, intent?: Intent) => ask('seek', position, intent),
    /** Where the viewer wants to go, until the room goes there. */
    get seekTarget() {
      return seekTarget && Date.now() < seekTarget.until ? seekTarget.position : undefined;
    },
    get status() {
      return status;
    },
    stop() {
      clearInterval(beating);
      connected = false;
      sessionId = undefined;
      forget();
    },
  };
}
