// When a load goes wrong: the first-frame watchdog, the classification of a media error, the
// reconnect after a lost connection and the restart of a session the server no longer knows.
import type { PlayerEngine } from '../engine/PlayerEngine';
import type {
  MediaFailure,
  Plan,
  PlayerReading,
  ReplanOperation,
  ReplanOptions,
  ReplanResult,
} from './types';
import { plausible } from './facts';
import type { QualityLoad } from './replan';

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
  loadId(): number;
  /** The load showed a frame: before that the first-frame watchdog owns it. */
  hasPlayed(): boolean;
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
  private load = -1;
  private fired = false;
  /** The position at the last check; null until a check has seen the current stretch of play. */
  private last: number | null = null;
  private stoodMs = 0;
  private played = 0;

  constructor(private readonly deps: FreezeDeps) {}

  /** Seconds of media this load advanced by itself; a seek is no advance. */
  get playedSeconds(): number {
    return this.played;
  }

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
    const loadId = deps.loadId();
    if (loadId !== this.load) {
      this.load = loadId;
      this.fired = false;
      this.played = 0;
      this.reset();
    }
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
      !deps.hasPlayed() ||
      // An unknown time (webOS reports INT64_MAX) says nothing about whether the player moves.
      !plausible(engine.currentTime)
    ) {
      this.reset();
      return;
    }
    const time = engine.currentTime;
    if (this.last !== null) {
      const step = time - this.last;
      if (step > 0 && step <= FREEZE_MAX_STEP_S) this.played += step;
    }
    this.stoodMs = time === this.last ? this.stoodMs + FREEZE_CHECK_MS : 0;
    this.last = time;
    if (this.stoodMs >= FREEZE_AFTER_MS && !this.fired) {
      this.fired = true;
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
  loadId(): number;
  hasPlayed(): boolean;
  /** Seconds this load advanced by itself (the freeze watchdog counts them). */
  playedSeconds(): number;
  /** What the viewer wants: a reload after a lost connection follows it. */
  viewerPaused(): boolean;
  /** When the page last became visible again after being hidden (epoch ms); null if never hidden. */
  shownAt(): number | null;
  startPosition(): number;
  reading(): PlayerReading | null;
  plan(): Plan | null;
  /** Tells the screen that the media element failed. */
  reportFailure(failure: MediaFailure): void;
  markNotPlaying(): void;
  disarmWatchdog(): void;
  takeQualityLoad(): QualityLoad | null;
  replan(operation: ReplanOperation, options?: ReplanOptions): Promise<ReplanResult>;
  /** Where the load that replaces a dead player is to start, when a seek says so; else null. */
  seekTarget(): number | null;
  /** A paused report is the longest grace the server gives a quiet session (§2.5). */
  sendPausedProgress(): void;
  fail(reason: 'terminal' | 'failed', message?: string, code?: string): void;
  sessionGone(pausedTimeout: boolean): void;
  /** Forgets the session and its plans; the position and the tracks playing now carry over. */
  prepareRestart(): void;
  start(position: number): Promise<void>;
}

export class Recovery {
  /** The reconnect that runs, with the load it was started for. */
  private reconnection: { lostLoad: number } | null = null;
  private restarting = false;
  /** An accepted failure is being handled: its replans and what their answers lead to. */
  private recovering: object | null = null;
  private restarts = 0;
  private wake: (() => void) | null = null;
  /** The load whose failure was handled already: one failure is recovered once. */
  private failedLoad = -1;
  /** The return (`shownAt`) whose failed restore was reloaded already: once per return. */
  private reloadedReturn: number | null = null;
  /** The latest failure that arrived while a replan ran, with the load it was for. */
  private heldFailure: {
    loadId: number;
    failure: MediaFailure;
    classification: string | undefined;
  } | null = null;

  constructor(private readonly deps: RecoveryDeps) {}

  /** A reconnect or a restart is running. */
  get active(): boolean {
    return this.reconnection !== null || this.restarting;
  }

  /**
   * The current player is dead or about to go, and what happens next is decided here: also while
   * an accepted failure is handled, from its first replan to the end of the reconnect or restart
   * that may follow it.
   */
  get ownsLoad(): boolean {
    return this.recovering !== null || this.active;
  }

  /**
   * The current load has shown its metadata. When a reconnect still runs for the load before it, a
   * change the viewer asked for between two retries brought this one: the stream is back, and what
   * happens to it from here on is none of that reconnect's business.
   */
  loadShown(): void {
    if (!this.reconnection || this.reconnection.lostLoad === this.deps.loadId()) return;
    this.endReconnect();
  }

  /** The playback failed for good, goes on with another load or starts anew: no retry is wanted. */
  endReconnect(): void {
    this.reconnection = null;
    this.recovering = null;
  }

  /** A MediaError: a lost connection reconnects; any other failure replans for another route. */
  async onMediaError(failure: MediaFailure, classification?: string): Promise<void> {
    const deps = this.deps;
    // Whatever the error is, the load has an answer now and the watchdog has nothing to add.
    deps.disarmWatchdog();
    if (deps.isStopped() || this.active) return;
    if (deps.isReplanning()) {
      // The server switches transports before it answers, so the player being replaced can fail
      // first. Only the answer tells whether this load is still wanted (see `replanEnded`).
      this.heldFailure = { loadId: deps.loadId(), failure, classification };
      return;
    }
    if (!deps.ready()) return;
    // A second report of the same load (an error after the watchdog fired) is not a new failure.
    if (this.failedLoad === deps.loadId()) return;
    this.failedLoad = deps.loadId();
    const run = {};
    this.recovering = run;
    try {
      await this.recover(failure, classification);
    } finally {
      // A later load's failure may be handled by now (see `loadShown`).
      if (this.recovering === run) this.recovering = null;
    }
  }

  /** What an accepted failure of the current load leads to. */
  private async recover(failure: MediaFailure, classification?: string): Promise<void> {
    const deps = this.deps;
    deps.reportFailure(failure);
    deps.markNotPlaying();
    // A quality the viewer picked that does not play before its first frame goes back to the
    // quality before it, at the same position. If that is not possible, the failure path below runs.
    const pick = deps.takeQualityLoad();
    if (pick && pick.loadId === deps.loadId() && !deps.hasPlayed()) {
      const back = await deps.replan('quality_change', {
        quality: pick.previous,
        position: deps.reading()?.position ?? deps.startPosition(),
        forceReload: true,
        fallback: true,
      });
      if (back.kind === 'applied' || deps.isStopped()) return;
    }
    // The TV's restore after the viewer came back failed, the route did not: load the same
    // route again at the saved position, at once (there is no network to wait for). A second
    // failure in the same return takes the normal path, so a title that cannot play does not loop.
    const shown = deps.shownAt();
    if (
      shown !== null &&
      Date.now() - shown <= RETURN_WINDOW_MS &&
      shown !== this.reloadedReturn &&
      deps.hasPlayed() &&
      !classification
    ) {
      this.reloadedReturn = shown;
      await this.reconnect(true);
      return;
    }
    // A network error after the first frame is a lost connection, not a failed route (§6.2).
    // A caller that names the classification (the watchdog) has decided it is a route failure.
    if (failure.code === MEDIA_ERR_NETWORK && deps.hasPlayed() && !classification) {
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
    switch (result.kind) {
      case 'applied':
      case 'busy':
        return;
      case 'terminal':
        deps.fail('terminal', result.message, result.reason);
        return;
      case 'ended':
        deps.sessionGone(result.pausedTimeout);
        return;
      case 'gone':
        await this.restartAt(deps.reading()?.position ?? deps.startPosition());
        return;
      case 'transient':
        // The recovery could not reach the server: it joins the reconnect.
        await this.reconnect();
        return;
      default:
        deps.fail('failed');
    }
  }

  /**
   * A replan ended and the session goes on: a failure that arrived meanwhile is handled now, as if
   * it had just happened, unless the replan started a new load. `onMediaError` recovers a load only
   * once, so a later replan's end changes nothing, and it holds the failure on while another
   * replan runs.
   */
  replanEnded(): void {
    const held = this.heldFailure;
    if (held?.loadId !== this.deps.loadId()) return;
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
    if (deps.playedSeconds() >= FREEZE_PLAYED_S) {
      deps.markNotPlaying();
      await this.reconnect(true);
      return;
    }
    await this.onMediaError(
      { code: 0, message: 'playback froze with data buffered' },
      'decoder_failure',
    );
  }

  /**
   * The route did not fail, the connection did: retry an unchanged track_change at the saved
   * position, or at the newest seek asked meanwhile (the replan puts it in its place), 1 s
   * doubling to 15 s, for about two minutes. A session the server no longer knows starts anew
   * there. The budget running out is a failure as before. `immediate` skips the first wait (the
   * failure was not a lost connection). A load that came by another way ends it (see `loadShown`),
   * and so does a change of the viewer's that ends the session.
   */
  private async reconnect(immediate = false): Promise<void> {
    const deps = this.deps;
    if (this.reconnection || !deps.plan()) return;
    const run = { lostLoad: deps.loadId() };
    this.reconnection = run;
    const saved = deps.reading()?.position ?? deps.startPosition();
    const play = !deps.viewerPaused();
    deps.sendPausedProgress();
    let restart = false;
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
        if (deps.isStopped() || this.reconnection !== run) return;
        // A change the viewer asked for is still out, and its answer decides what is to be loaded:
        // this retry is left out. Whatever the answer leaves dead is the next one's.
        if (deps.isReplanning()) continue;
        const result = await deps.replan('track_change', {
          position: saved,
          // Read anew: the viewer may have changed the tracks since the last retry.
          tracks: deps.plan()?.selected_tracks,
          forceReload: true,
          autoplay: play,
          reconnect: true,
        });
        if (deps.isStopped()) return;
        if (result.kind === 'applied' || result.kind === 'busy') return;
        if (result.kind === 'terminal') {
          deps.fail('terminal', result.message, result.reason);
          return;
        }
        if (result.kind === 'ended') {
          deps.sessionGone(result.pausedTimeout);
          return;
        }
        // The load that ended this reconnect plays on, unless the server has lost the session.
        if (this.reconnection !== run && result.kind !== 'gone') return;
        if (result.kind !== 'transient') {
          // Anything but a retryable answer means the session did not survive.
          restart = true;
          return;
        }
        if (waited >= RECONNECT_BUDGET_MS) {
          deps.fail('failed');
          return;
        }
      }
    } finally {
      if (this.reconnection === run) this.reconnection = null;
      if (restart) await this.restartAt(saved);
    }
  }

  /**
   * The session is gone on the server: a new attempt at `position`, or at the seek that is the
   * target of the recovery, with the tracks playing now.
   */
  async restartAt(position: number): Promise<void> {
    if (this.deps.isStopped() || this.restarting) return;
    if (this.restarts >= MAX_RESTARTS) {
      this.deps.sessionGone(false);
      return;
    }
    const target = this.deps.seekTarget() ?? position;
    this.restarts += 1;
    this.restarting = true;
    this.endReconnect();
    try {
      this.deps.prepareRestart();
      await this.deps.start(target);
    } finally {
      this.restarting = false;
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

  /** Ends a running wait at once (the session is stopping). */
  cancelWait(): void {
    this.wake?.();
    this.wake = null;
  }
}
