// When a load goes wrong: the first-frame watchdog, the classification of a media error, the
// reconnect after a lost connection and the restart of a session the server no longer knows.
import type { PlayerEngine } from '../engine/PlayerEngine';
import type {
  Load,
  MediaFailure,
  Plan,
  PlayerReading,
  ReplanOperation,
  ReplanOptions,
  ReplanResult,
} from './types';
import { plausible } from './facts';

/** Lost connection (§6.2): retry after 1 s, doubling to a 15 s cap, for about two minutes. */
export const RECONNECT_FIRST_DELAY_MS = 1_000;
export const RECONNECT_MAX_DELAY_MS = 15_000;
export const RECONNECT_BUDGET_MS = 120_000;
/** A session the server drops again and again is not worth another attempt. */
const MAX_RESTARTS = 3;
/**
 * A new source must deliver `loadedmetadata` within this time, or the load counts as failed.
 * webOS can hang a stream request without any event, which no media error would ever report.
 */
export const METADATA_TIMEOUT_MS = 20_000;
/** A MediaError code: the media element could not reach its source. */
const MEDIA_ERR_NETWORK = 2;
export const AUDIO_TRACK_MISMATCH = 'audio_track_mismatch';
/**
 * After the viewer left the app and came back, webOS restores the media pipeline of a direct
 * play by itself and that restore fails: the element errors (code 4, "Format error") 250 ms after
 * the page was shown, although the source answers a fresh request. An error within this window of
 * the page becoming visible is that failed restore, not a failed route. The window is 20 times
 * the measured delay, so a slow TV still counts, and short enough that a real failure later in
 * the playback takes the normal path.
 */
export const RETURN_WINDOW_MS = 5_000;
/** The freeze watchdog looks at the position this often. */
export const FREEZE_CHECK_MS = 1_000;
/**
 * A position that has not moved for this long, with nothing to explain it, is a frozen pipeline
 * (TV 2026-12-21: the element kept `paused === false` and `readyState 4`, and fired no `waiting`
 * and no `error`, while the data was buffered).
 */
export const FREEZE_AFTER_MS = 5_000;
/** A load that played this many seconds proved the route works; a freeze after it is reloaded. */
export const FREEZE_PLAYED_S = 10;
/** A step of the position larger than this is a seek, not play (the check runs once per second). */
const FREEZE_MAX_STEP_S = 2;

// --- First-frame watchdog ------------------------------------------------------------------------

export interface WatchdogDeps {
  isStopped(): boolean;
  engine(): Pick<PlayerEngine, 'buffered'> | null;
  /** No metadata and no error in time: the load failed silently. */
  onStall(failure: MediaFailure, classification: string): void;
}

/** Runs only while a loaded source has not shown its metadata. */
export class FirstFrameWatchdog {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private awaitingMetadata = false;

  constructor(private readonly deps: WatchdogDeps) {}

  /** A new element loads a new source (every load mounts its own); a gone one loads nothing. */
  expect(loading: boolean): void {
    this.awaitingMetadata = loading;
    this.arm();
  }

  arm(): void {
    this.clear();
    if (!this.awaitingMetadata || this.deps.isStopped() || document.visibilityState === 'hidden') {
      return;
    }
    this.timer = setTimeout(this.onTimeout, METADATA_TIMEOUT_MS);
  }

  clear(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  disarm(): void {
    this.awaitingMetadata = false;
    this.clear();
  }

  /** No metadata and no error in time: the load failed silently, so it takes the failure path. */
  private readonly onTimeout = (): void => {
    this.timer = null;
    const engine = this.deps.engine();
    if (!engine || !this.awaitingMetadata || this.deps.isStopped()) return;
    this.awaitingMetadata = false;
    // Data without metadata is a decoder's problem; nothing at all is a transport that stalled.
    const received = engine.buffered.length > 0;
    // Always a failure recovery: a silent hang is a failed route, never a lost connection, so
    // the server must pick another one instead of the same URL being retried.
    this.deps.onStall(
      {
        code: received ? 3 : MEDIA_ERR_NETWORK,
        message: `No metadata within ${METADATA_TIMEOUT_MS / 1000} s`,
      },
      received ? 'decoder_failure' : 'transport_stall',
    );
  };
}

// --- Freeze watchdog -----------------------------------------------------------------------------

export interface FreezeDeps {
  isReplanning(): boolean;
  /** The current load. */
  load(): Load;
  engine(): Pick<PlayerEngine, 'currentTime' | 'paused' | 'ended' | 'waiting'> | null;
  /** The position stood although the player should be advancing. */
  onFreeze(): void;
}

/**
 * Notices a playback that should advance but does not, and says nothing about it (the element
 * reports no `waiting` and no error). Buffering stalls are the buffering controller's business, so
 * the count runs only while the engine claims to play.
 */
export class FreezeWatchdog {
  private timer: ReturnType<typeof setInterval> | undefined;
  /** The position at the last check; null until a check has seen the current stretch of play. */
  private last: number | null = null;
  private stoodMs = 0;

  constructor(private readonly deps: FreezeDeps) {}

  /** A new engine is attached: checks every second from now. */
  start(): void {
    this.clear();
    this.reset();
    this.timer = setInterval(this.check, FREEZE_CHECK_MS);
  }

  /** Stops checking for good (until the next `start`). */
  clear(): void {
    clearInterval(this.timer);
  }

  /** The position moved on purpose, or the page was away: the count starts over. */
  reset(): void {
    this.last = null;
  }

  private readonly check = (): void => {
    const deps = this.deps;
    const load = deps.load();
    const engine = deps.engine();
    if (
      !engine ||
      document.visibilityState === 'hidden' ||
      engine.paused ||
      engine.ended ||
      engine.waiting ||
      // A freeze counted during a replan would be dropped by the recovery and burn the load's one
      // firing; the replan may end without a new load.
      deps.isReplanning() ||
      // Before its first frame the first-frame watchdog owns the load.
      !load.hasPlayed ||
      // An unknown time (webOS reports INT64_MAX) says nothing about whether the player moves.
      !plausible(engine.currentTime)
    ) {
      this.reset();
      return;
    }
    const time = engine.currentTime;
    if (this.last !== null) {
      const step = time - this.last;
      if (step > 0 && step <= FREEZE_MAX_STEP_S) load.playedSeconds += step;
    }
    this.stoodMs = time === this.last ? this.stoodMs + FREEZE_CHECK_MS : 0;
    this.last = time;
    if (this.stoodMs >= FREEZE_AFTER_MS && !load.freezeReported) {
      load.freezeReported = true;
      deps.onFreeze();
    }
  };
}

// --- Recovery ------------------------------------------------------------------------------------

export interface RecoveryDeps {
  isStopped(): boolean;
  isReplanning(): boolean;
  /** A plan and a device profile exist: there is something to recover. */
  ready(): boolean;
  /** The current load. */
  load(): Load;
  /** What the viewer wants: a reload after a lost connection follows it. */
  viewerPaused(): boolean;
  /** When the page last became visible again after being hidden (epoch ms); null if never hidden. */
  shownAt(): number | null;
  startPosition(): number;
  reading(): PlayerReading | null;
  plan(): Plan | null;
  /** Tells the screen that the media element failed. */
  reportFailure(failure: MediaFailure): void;
  disarmWatchdog(): void;
  replan(operation: ReplanOperation, options?: ReplanOptions): Promise<ReplanResult>;
  /** The position of the next request when a seek is pending, else null. */
  seekTarget(): number | null;
  /** A paused report is the longest grace the server gives a quiet session (§2.5). */
  sendPausedProgress(): void;
  fail(reason: 'terminal' | 'failed', message?: string, code?: string): void;
  sessionGone(pausedTimeout: boolean): void;
  /** Forgets the session and its plans; the position and the tracks playing now carry over. */
  prepareRestart(): void;
  start(position: number): Promise<void>;
}

/** What decides about a load, and the load it began with. The object is its own token. */
interface Owner {
  /** `recovering`: an accepted failure is handled, and may turn into one of the other two. */
  kind: 'recovering' | 'reconnecting' | 'restarting';
  load: Load;
}

export class Recovery {
  private owner: Owner | null = null;
  private restarts = 0;
  /** Where the running reconnect goes, in source seconds; the viewer's seek replaces it. */
  private reconnectTo = 0;
  private wake: (() => void) | null = null;
  /** The return (`shownAt`) whose failed restore was reloaded already: once per return. */
  private reloadedReturn: number | null = null;

  constructor(private readonly deps: RecoveryDeps) {}

  /** A reconnect or a restart is running. */
  get active(): boolean {
    return this.owner !== null && this.owner.kind !== 'recovering';
  }

  /**
   * The current player is dead or about to go, and what happens next is decided here: also while
   * an accepted failure is handled, from its first replan to the end of the reconnect or restart
   * that may follow it.
   */
  get ownsLoad(): boolean {
    return this.owner !== null;
  }

  /** Takes the load over from whatever owned it, which can then no longer release it. */
  private own(kind: Owner['kind']): Owner {
    return (this.owner = { kind, load: this.deps.load() });
  }

  /**
   * The current load has shown its metadata. What still runs for the load before it has no business
   * with this one: a change the viewer asked for between two retries of a reconnect brought it, or
   * the viewer continued after a paused timeout while a recovery waited for its answer.
   */
  loadShown(): void {
    if (this.owner?.load !== this.deps.load()) this.release();
  }

  /** The playback failed for good or goes on with another load: nothing owns it any more. */
  release(): void {
    this.owner = null;
  }

  /**
   * The viewer asked for a seek no player can take yet. A reconnect goes there from now on, also
   * after a load that did not end it has started at the seek.
   */
  seekAsked(position: number): void {
    this.reconnectTo = position;
  }

  /** Where the viewer is: at a seek that waits, else where the player is by now. */
  private position(): number {
    const deps = this.deps;
    return deps.seekTarget() ?? deps.reading()?.position ?? deps.startPosition();
  }

  /** A MediaError: a lost connection reconnects; any other failure replans for another route. */
  async onMediaError(failure: MediaFailure, classification?: string): Promise<void> {
    const deps = this.deps;
    // Whatever the error is, the load has an answer now and the watchdog has nothing to add.
    deps.disarmWatchdog();
    if (deps.isStopped() || this.owner?.kind === 'restarting') return;
    const mismatch = classification === AUDIO_TRACK_MISMATCH;
    if (this.owner?.kind === 'reconnecting' && !mismatch) return;
    const load = deps.load();
    if (deps.isReplanning()) {
      // The server switches transports before it answers, so the player being replaced can fail
      // first. Only the answer tells whether this load is still wanted (see `replanEnded`).
      // A refused switch explains the failure even if a generic decoder error follows it.
      if (load.heldFailure?.classification !== AUDIO_TRACK_MISMATCH) {
        load.heldFailure = { failure, classification };
      }
      return;
    }
    if (!deps.ready()) return;
    if (mismatch) {
      // A new pick can fail on a load already reconnecting. Its audio route failed, not its quality.
      this.cancelWait();
      load.qualityBefore = null;
    } else if (load.failureHandled) {
      return;
    }
    load.failureHandled = true;
    const owner = this.own('recovering');
    try {
      await this.recover(failure, classification);
    } finally {
      if (this.owner === owner) this.owner = null;
    }
  }

  /** What an accepted failure of the current load leads to. */
  private async recover(failure: MediaFailure, classification?: string): Promise<void> {
    const deps = this.deps;
    const load = deps.load();
    deps.reportFailure(failure);
    load.playing = false;
    // A quality the viewer picked that does not play before its first frame goes back to the
    // quality before it, at the same position. If that is not possible, the failure path below runs.
    if (load.qualityBefore !== null && !load.hasPlayed) {
      const back = await deps.replan('quality_change', {
        quality: load.qualityBefore,
        forceReload: true,
        fallback: true,
      });
      // Busy: the session was stopped or replaced meanwhile, and nothing was decided for this one.
      if (back.kind === 'applied' || back.kind === 'busy') return;
    }
    // The TV's restore after the viewer came back failed, the route did not: load the same
    // route again at the saved position, at once (there is no network to wait for). A second
    // failure in the same return takes the normal path, so a title that cannot play does not loop.
    const shown = deps.shownAt();
    if (
      shown !== null &&
      Date.now() - shown <= RETURN_WINDOW_MS &&
      shown !== this.reloadedReturn &&
      load.hasPlayed &&
      !classification
    ) {
      this.reloadedReturn = shown;
      await this.reconnect(true);
      return;
    }
    // A network error after the first frame is a lost connection, not a failed route (§6.2).
    // A caller that names the classification (the watchdog) has decided it is a route failure.
    if (failure.code === MEDIA_ERR_NETWORK && load.hasPlayed && !classification) {
      await this.reconnect();
      return;
    }
    const result = await deps.replan('failure_recovery', {
      // The values the existing clients send: a decode or unsupported-source failure is a
      // decoder failure; an aborted or interrupted load is a transport stall.
      failure: {
        classification:
          classification ??
          (failure.code === 3 || failure.code === 4 ? 'decoder_failure' : 'transport_stall'),
        message: failure.message.slice(0, 512),
      },
    });
    if (this.settled(result)) return;
    // A recovery that could not reach the server joins the reconnect.
    if (result.kind === 'transient') await this.reconnect();
    else if (result.kind === 'gone') await this.restart();
    else deps.fail('failed');
  }

  /** Whether an answer needs no further attempt; one that ends the playback is shown here. */
  private settled(result: ReplanResult): boolean {
    if (result.kind === 'terminal') this.deps.fail('terminal', result.message, result.reason);
    else if (result.kind === 'ended') this.deps.sessionGone(result.pausedTimeout);
    else return result.kind === 'applied' || result.kind === 'busy';
    return true;
  }

  /**
   * A replan ended and the session goes on: a failure that arrived meanwhile is handled now, as if
   * it had just happened, unless the replan started a new load. Consume it before its own recovery
   * can end another replan.
   */
  replanEnded(): void {
    const load = this.deps.load();
    const held = load.heldFailure;
    if (!held) return;
    load.heldFailure = null;
    void this.onMediaError(held.failure, held.classification);
  }

  /**
   * The position stood although the player claimed to play. A load that played for a while is
   * reloaded at once at that position (the TV's pipeline hung, the route is fine). One that froze
   * before, which includes the reload after a freeze, takes the failure path, so nothing loops.
   */
  async onFreeze(): Promise<void> {
    const deps = this.deps;
    if (deps.isStopped() || deps.isReplanning() || this.active) return;
    if (!deps.ready()) return;
    if (deps.load().playedSeconds >= FREEZE_PLAYED_S) {
      deps.load().playing = false;
      await this.reconnect(true);
      return;
    }
    await this.onMediaError(
      { code: 0, message: 'playback froze with data buffered' },
      'decoder_failure',
    );
  }

  /**
   * The route did not fail, the connection did: retry an unchanged track_change where the viewer
   * was when it began, or at the newest seek asked since, 1 s doubling to 15 s, for about two
   * minutes. A session the server no longer knows starts anew. The budget running out is a failure
   * as before.
   * `immediate` skips the first wait (the failure was not a lost connection). A load that came by
   * another way ends it (see `loadShown`), and so does a change of the viewer's that ends the
   * session.
   */
  private async reconnect(immediate = false): Promise<void> {
    const deps = this.deps;
    if (!deps.plan()) return;
    const owner = this.own('reconnecting');
    this.reconnectTo = this.position();
    const play = !deps.viewerPaused();
    deps.sendPausedProgress();
    try {
      let delay = RECONNECT_FIRST_DELAY_MS;
      let waited = 0;
      let skipWait = immediate;
      for (;;) {
        if (!skipWait) {
          await this.wait(delay);
          waited += delay;
          delay = Math.min(delay * 2, RECONNECT_MAX_DELAY_MS);
        }
        skipWait = false;
        if (deps.isStopped() || this.owner !== owner) return;
        // A change the viewer asked for is still out, and its answer decides what is to be loaded:
        // this retry is left out. Whatever the answer leaves dead is the next one's.
        if (deps.isReplanning()) continue;
        const result = await deps.replan('track_change', {
          position: this.reconnectTo,
          // Read anew: the viewer may have changed the tracks since the last retry.
          tracks: deps.plan()?.selected_tracks,
          forceReload: true,
          autoplay: play,
          reconnect: true,
        });
        if (deps.isStopped() || this.settled(result)) return;
        // The load that ended this reconnect plays on, unless the server has lost the session.
        if (this.owner !== owner && result.kind !== 'gone') return;
        if (result.kind !== 'transient') {
          // Anything but a retryable answer means the session did not survive.
          await this.restart();
          return;
        }
        if (waited >= RECONNECT_BUDGET_MS) {
          deps.fail('failed');
          return;
        }
      }
    } finally {
      if (this.owner === owner) this.owner = null;
    }
  }

  /**
   * The session is gone on the server: a new attempt where the viewer is by now, with the tracks
   * playing now.
   */
  async restart(): Promise<void> {
    if (this.deps.isStopped() || this.owner?.kind === 'restarting') return;
    if (this.restarts >= MAX_RESTARTS) {
      this.deps.sessionGone(false);
      return;
    }
    const position = this.position();
    this.restarts += 1;
    this.own('restarting');
    try {
      this.deps.prepareRestart();
      await this.deps.start(position);
    } finally {
      this.owner = null;
    }
  }

  /** Resolves after `ms`, or early when the session ends. */
  private wait(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const handle = setTimeout(done, ms);
      function done() {
        clearTimeout(handle);
        resolve();
      }
      this.wake = done;
    });
  }

  /** Ends the wait when the session stops or another recovery takes over. */
  cancelWait(): void {
    this.wake?.();
    this.wake = null;
  }
}
