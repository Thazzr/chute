// Replans: asking the server for a new plan for the running session. Failure recovery, reconnects,
// seeks that need the server, and the viewer's track and quality changes all go through here. The
// result tells what happened; the callers decide what it means for the screen.
import { toApiError, type SiloClient } from '../../api/client';
import { CLIENT_FEATURES, type ClientCapabilities, type PlaybackContext } from '../deviceProfile';
import type { PlayerEngine } from '../engine/PlayerEngine';
import { uuidV4 } from '../uuid';
import { bufferingFields, clientFeatures, type BufferingMode } from './bufferingQuality';
import { inRanges } from './facts';
import type { Recovery } from './recovery';
import type {
  Load,
  Plan,
  PlayerReading,
  ReplanOperation,
  ReplanOptions,
  ReplanResult,
  SelectedTracks,
} from './types';

/** What a request says about buffering when the controller does not track it. */
const NO_BUFFERING = { feature: false, mode: 'always' as const, keptKbps: null };

/** The recovery chain's bounds: `attempt_count` 1-8 and 16 remembered plan keys (§6). */
export const MAX_RECOVERIES = 8;
export const MAX_ATTEMPTED_KEYS = 16;

/** The problem code of a 410 for a session that stayed paused longer than the server allows. */
export const PAUSED_TIMEOUT_CODE = 'playback_session_paused_timeout';

export function classifyRefusal(status: number, code: string): ReplanResult {
  if (status === 410) return { kind: 'ended', pausedTimeout: code === PAUSED_TIMEOUT_CODE };
  if (status === 404 && code !== 'not_found') return { kind: 'gone' };
  if (status >= 500 || status === 408 || status === 429 || code === 'replan_in_progress') {
    return { kind: 'transient' };
  }
  return { kind: 'refused' };
}

/** What a request is built from besides the plan and the device profile. */
export interface ReplanState {
  sessionId: string;
  installationId: string;
  attemptId: string;
  planAttemptId: string;
  /** The quality preference; null until a start decides it. */
  quality: string | null;
  startPosition: number;
}

export interface ReplanDeps {
  client: SiloClient;
  isStopped(): boolean;
  /** The session's epoch: a new session has a new one. */
  epoch(): number;
  plan(): Plan | null;
  capabilities(): ClientCapabilities | null;
  context(): PlaybackContext | null;
  state(): ReplanState;
  /** The current load. */
  load(): Load;
  reading(): PlayerReading | null;
  /** The profile's bitrate cap in kbit/s; null = none. Sent with every operation. */
  bandwidthCap(): number | null;
  /** What the buffering-quality fields of a request depend on, read anew for each one. */
  buffering?(): { feature: boolean; mode: BufferingMode; keptKbps: number | null };
  /** A quality change that went back to the quality before one that did not play. */
  onQualityFallback?(): void;
  /** Recheck the output or withdraw a failed native route only for the current session. */
  refreshProfile(
    nativeHlsFailed: boolean,
    unwanted: () => boolean,
  ): Promise<{ capabilities: ClientCapabilities; context: PlaybackContext }>;
  /** The load starts here; until its first frame this is the position to report. */
  setStartPosition(position: number): void;
  setQuality(quality: string): void;
  /** Takes the plan as the current one; true when that started a new load. */
  adopt(
    plan: Plan,
    sessionId: string,
    options: { forceReload?: boolean; autoplay?: boolean },
  ): boolean;
  engine(): PlayerEngine | null;
  /**
   * Asked whose the current load is, told when a seek has to wait and when a replan ended, and
   * called for a lost session.
   */
  recovery(): Pick<Recovery, 'ownsLoad' | 'seekAsked' | 'replanEnded' | 'restart'>;
  /** What a replan the viewer asked for leaves to do. */
  fail(reason: 'terminal', message?: string, code?: string): void;
  sessionGone(pausedTimeout: boolean): void;
}

export class Replanner {
  /** The epoch of the replan that waits for its answer; one of an earlier session holds no slot. */
  private running: number | null = null;
  /** Failure recoveries in this chain: the `attempt_count` of the loop guard. */
  private recoveries = 0;
  /**
   * The keys of the plans that failed in this chain, the newest last. The server excludes these
   * routes from a recovery, so a plan that plays fine must not be among them.
   */
  private failedKeys: string[] = [];
  /** Fallbacks to the previous quality so far (see `SessionState.qualityFallbacks`). */
  private fallbacks = 0;
  /**
   * The newest seek no player has taken yet, in source seconds. It is the position of whatever
   * request goes out next; a load that was requested before takes it at its metadata.
   */
  private seek: number | null = null;
  /** A Restore that met a running replan. */
  private restore = false;
  /** Who waits in `whenFree`. */
  private waiting: (() => void)[] = [];

  constructor(private readonly deps: ReplanDeps) {}

  get isReplanning(): boolean {
    return this.running === this.deps.epoch();
  }

  get qualityFallbacks(): number {
    return this.fallbacks;
  }

  /** An applied change that was wanted, or a new session: the next failure starts a new chain. */
  resetFailures(): void {
    this.recoveries = 0;
    this.failedKeys = [];
  }

  /** The plan failed, whatever becomes of the request that says so. */
  private recordFailure(key: string): void {
    this.failedKeys = [...this.failedKeys.filter((failed) => failed !== key), key].slice(
      -MAX_ATTEMPTED_KEYS,
    );
  }

  /**
   * An error or a new start: a seek or a Restore that waited is no longer wanted. (After a stop
   * nothing is due any more, and only a new start goes on from there.)
   */
  dropPending(): void {
    this.seek = null;
    this.restore = false;
  }

  /** A running replan or a recovery decides which load is next. */
  private get undecided(): boolean {
    return this.isReplanning || this.deps.recovery().ownsLoad;
  }

  /**
   * What is pending can be done: the session goes on, nothing else decides about the load, and the
   * load has shown its metadata (its engine can seek and its origin is known).
   */
  get due(): boolean {
    return !this.deps.isStopped() && !this.undecided && this.deps.load().metadataShown;
  }

  /** The pending seek `settlePending` would do now, or null. */
  dueSeek(): number | null {
    return this.due ? this.seek : null;
  }

  /**
   * Does what is pending once it is due: when the load has shown its metadata, and when a replan
   * ended and the session goes on. The seek is first, so that the Restore reloads at its target;
   * a seek that starts a replan makes the Restore wait for that one too.
   */
  settlePending(): void {
    if (this.due) {
      const { seek, restore } = this;
      this.dropPending();
      if (seek !== null) void this.seekTo(seek);
      if (restore) void this.qualityChange('auto', { restore: true });
    }
    // What was pending goes first: a replan it has started keeps the others waiting.
    if (this.free) this.waiting.splice(0).forEach((resolve) => resolve());
  }

  /** The session goes on, and nothing else decides about its load: a replan goes out at once. */
  private get free(): boolean {
    return !this.deps.isStopped() && !this.undecided && this.deps.plan() !== null;
  }

  /**
   * Resolves when a replan can go out: at once, or after the one that runs and what is pending
   * behind it. Never for a session that ends before that.
   */
  whenFree(): Promise<void> {
    return this.free ? Promise.resolve() : new Promise((resolve) => this.waiting.push(resolve));
  }

  /** The position of the next request when a seek is pending, else null. */
  seekTarget(): number | null {
    return this.seek === null ? null : this.withinSource(this.seek);
  }

  /**
   * Where a new load begins, on the player's timeline from 0: at the pending seek, which the load
   * takes with it, when no replan is out that carries it and the player can go there; else at the
   * plan's start. A recovery that still owns the load before has no say: this load ends it at its
   * metadata, and a retry until then asks for the same position.
   */
  takeStart(plan: Plan, engine: PlayerEngine): number {
    const target =
      this.seek === null || this.isReplanning ? null : this.playerTarget(plan, engine, this.seek);
    if (target === null) return plan.timeline.player_start_seconds;
    this.seek = null;
    this.startsFrom(plan, target);
    return target;
  }

  /** The player goes to `target`: the start position from then on. */
  private startsFrom(plan: Plan, target: number): void {
    this.deps.setStartPosition(
      this.withinSource(target - this.deps.load().origin + plan.timeline.timeline_offset_seconds),
    );
  }

  // --- Seeking --------------------------------------------------------------------------------

  /**
   * Moves to a position on the source's timeline. The player seeks by itself where the plan lets
   * it (it can seek anywhere, or the target is in the seekable range); otherwise the server moves
   * the timeline (a seek_reanchor replan) and the new plan loads at the position. A seek the player
   * takes is the start position from then on, for whatever asks before a frame has played.
   */
  async seekTo(sourceSeconds: number): Promise<void> {
    if (this.deps.isStopped()) return;
    if (!this.due) {
      // A running replan or a recovery decides the stream this seek belongs to, or the engine is
      // still the old load's (a new one would take the seek for its start position and report that
      // as the container's first timestamp).
      this.seek = sourceSeconds;
      this.deps.recovery().seekAsked(this.withinSource(sourceSeconds));
      return;
    }
    const plan = this.deps.plan();
    const engine = this.deps.engine();
    if (!plan || !engine) return;
    const target = this.playerTarget(plan, engine, sourceSeconds);
    if (target !== null) {
      engine.seek(target);
      this.startsFrom(plan, target);
      return;
    }
    this.seek = sourceSeconds;
    await this.settle(await this.replan('seek_reanchor'));
  }

  /** Whether `seekTo` would get there now without a new stream. */
  canReach(sourceSeconds: number): boolean {
    const plan = this.deps.plan();
    const engine = this.deps.engine();
    return (
      this.due &&
      plan !== null &&
      engine !== null &&
      this.playerTarget(plan, engine, sourceSeconds) !== null
    );
  }

  /**
   * Where the player itself can go for a position on the source's timeline, on its own timeline;
   * null when only the server can move there.
   */
  playerTarget(plan: Plan, engine: PlayerEngine, sourceSeconds: number): number | null {
    const { origin, nativeHls } = this.deps.load();
    const offset = plan.timeline.timeline_offset_seconds;
    const total = plan.source.duration_seconds;
    const wanted = origin + sourceSeconds - offset;
    // The C1 can report a target as seekable but resume near the buffer end instead (#62).
    if (
      nativeHls &&
      plan.delivery === 'server_remux_hls' &&
      plan.claims.video.dolby_vision &&
      !inRanges(engine.buffered, wanted)
    ) {
      return null;
    }
    // Never past the ends: the engine's duration, else the source's own runtime.
    const end = Number.isFinite(engine.duration)
      ? engine.duration
      : total !== undefined
        ? origin + total - offset
        : Infinity;
    if (plan.timeline.can_seek_anywhere) return Math.min(end, Math.max(origin, wanted));
    return inRanges(engine.seekable, wanted) ? wanted : null;
  }

  /** What a replan the viewer asked for (not a failure) leaves to do. */
  private async settle(result: ReplanResult): Promise<void> {
    if (result.kind === 'terminal') this.deps.fail('terminal', result.message, result.reason);
    else if (result.kind === 'ended') this.deps.sessionGone(result.pausedTimeout);
    else if (result.kind === 'gone') await this.deps.recovery().restart();
    // transient, refused and busy: the current plan keeps playing and the request is dropped.
  }

  /**
   * Switches the audio and subtitle (an omitted subtitle means off). A `subtitle_*` terminal comes
   * back as `refused`: the pick is refused and the old tracks play on.
   */
  async trackChange(selected: SelectedTracks): Promise<ReplanResult> {
    const result = await this.replan('track_change', { tracks: selected });
    await this.settle(result);
    return result;
  }

  /**
   * Switches to a quality label from the plan's `available_qualities` (or `auto`). `extra` carries
   * the buffering controller's own lowering or restore.
   */
  async qualityChange(
    label: string,
    extra: Pick<ReplanOptions, 'lowering' | 'restore'> = {},
  ): Promise<ReplanResult> {
    if (extra.restore && this.isReplanning) {
      // Silo: a Restore that cannot be sent at once is sent after the replan in flight.
      this.restore = true;
      return { kind: 'busy' };
    }
    const result = await this.replan('quality_change', { quality: label, ...extra });
    await this.settle(result);
    return result;
  }

  // --- Replan ----------------------------------------------------------------------------------

  /**
   * Any replan operation of the protocol, with a fresh request id each time. Failure recoveries
   * count against the loop guard (`attempt_count` up to 8, the keys of the last 16 failed plans),
   * and a plan they bring back that already failed is a loop. A track, quality or seek replan may
   * bring such a plan back: that is not a loop, and once applied it ends the chain. A reconnect and
   * the way back from a quality that did not play are part of the chain and leave it as it is. The
   * result tells what happened; the caller decides what it means for the screen.
   */
  async replan(operation: ReplanOperation, options: ReplanOptions = {}): Promise<ReplanResult> {
    const asked = this.seek;
    let result = await this.run(operation, options);
    // Nothing was decided: another replan runs, or the session was stopped or replaced.
    if (result.kind === 'busy') return result;
    // A subtitle no route shows ends in a `subtitle_*` terminal. The viewer's pick is refused; the
    // plan that plays goes on (the session did not end).
    if (
      operation === 'track_change' &&
      result.kind === 'terminal' &&
      result.reason?.startsWith('subtitle_')
    ) {
      result = { kind: 'refused' };
    }
    if (['terminal', 'ended', 'gone', 'loop'].includes(result.kind)) {
      // The session does not go on this way (the caller settles it): a Restore has nothing to do.
      this.restore = false;
      return result;
    }
    // First, so that what is pending sees the recovery of a dead player and is left to it.
    this.deps.recovery().replanEnded();
    // The server has answered the seek. Applied, the new load starts there; if not, a living player
    // stays where it is. Only a recovery that has just begun still goes to the target.
    if (operation === 'seek_reanchor' && !this.undecided && this.seek === asked) {
      this.seek = null;
    }
    this.settlePending();
    return result;
  }

  /** A position on the source's timeline, never past its ends. */
  private withinSource(seconds: number): number {
    const total = this.deps.plan()?.source.duration_seconds ?? Infinity;
    return Math.max(0, Math.min(total, seconds));
  }

  private async run(operation: ReplanOperation, options: ReplanOptions): Promise<ReplanResult> {
    const plan = this.deps.plan();
    const capabilities = this.deps.capabilities();
    const context = this.deps.context();
    if (this.deps.isStopped() || this.isReplanning || !plan || !capabilities || !context) {
      return { kind: 'busy' };
    }
    const recovery = operation === 'failure_recovery';
    if (recovery && this.recoveries >= MAX_RECOVERIES) return { kind: 'loop' };
    const epoch = this.deps.epoch();
    this.running = epoch;
    /** The session was stopped, or another one took its place, before the answer. */
    const unwanted = () => this.deps.isStopped() || this.deps.epoch() !== epoch;
    const failed = recovery || Boolean(options.fallback);
    /** A reconnect continues the chain without ruling out the current route. */
    const chained = failed || Boolean(options.reconnect);
    try {
      let profile = { capabilities, context };
      const nativeHlsFailed = failed && this.deps.load().nativeHls;
      if (operation === 'output_change' || nativeHlsFailed) {
        profile = await this.deps.refreshProfile(nativeHlsFailed, unwanted);
        if (unwanted()) return { kind: 'busy' };
      }
      if (recovery) this.recoveries += 1;
      if (failed) this.recordFailure(plan.plan_attempt_key);
      const before = this.deps.state();
      const cap = this.deps.bandwidthCap();
      const buffering = this.deps.buffering?.() ?? NO_BUFFERING;
      const preference = options.quality ?? before.quality ?? 'auto';
      const reading = this.deps.load().hasPlayed ? this.deps.reading() : null;
      const position =
        this.seekTarget() ?? options.position ?? reading?.position ?? before.startPosition;
      const { data, error, response } = await this.deps.client.POST(
        '/api/v2/playback/{session_id}/replan',
        {
          params: { path: { session_id: before.sessionId } },
          body: {
            installation_id: before.installationId,
            protocol_version: 3,
            operation,
            ...(options.failure ? { failure: options.failure } : {}),
            client_features: clientFeatures(CLIENT_FEATURES, buffering.feature),
            playback_attempt_id: before.attemptId,
            replan_request_id: uuidV4(),
            failed_plan_id: plan.plan_id,
            plan_attempt_id: before.planAttemptId,
            plan_attempt_key: plan.plan_attempt_key,
            attempted_plan_keys: this.failedKeys,
            attempt_count: Math.max(1, this.recoveries),
            quality_preference: preference,
            ...(cap !== null ? { bandwidth_cap_kbps: cap } : {}),
            ...bufferingFields({
              ...buffering,
              auto: preference === 'auto',
              lowering: options.lowering,
              restore: options.restore,
              fallback: options.fallback,
            }),
            position_seconds: position,
            selected_tracks: options.tracks ?? plan.selected_tracks,
            client_capabilities: profile.capabilities,
            client_playback_context: profile.context,
          },
        },
      );
      if (unwanted()) return { kind: 'busy' };
      if (!data) {
        const problem = toApiError(error, response);
        return classifyRefusal(problem.status, problem.code);
      }
      const now = this.deps.state();
      const sessionId = data.session_id ?? data.playback_plan?.session_id ?? now.sessionId;
      if (data.outcome === 'playable' && data.playback_plan) {
        const next = data.playback_plan;
        if (recovery && this.failedKeys.includes(next.plan_attempt_key)) {
          return { kind: 'loop' };
        }
        // The new load starts here; until its first frame this is the position to report.
        this.deps.setStartPosition(position);
        // The viewer's pick is the preference from the plan on, so the state that comes with
        // the new plan already carries it.
        const previous = now.quality ?? 'auto';
        const picked = operation === 'quality_change' ? options.quality : undefined;
        if (picked !== undefined) this.deps.setQuality(picked);
        if (picked !== undefined && options.fallback) {
          this.fallbacks += 1;
          // The stepped-down plan did not play: what it was lowered with is no longer wanted.
          this.deps.onQualityFallback?.();
        }
        // After a failure the old transport is dead, so its URL is no reason to keep it.
        const reloaded = this.deps.adopt(next, sessionId, {
          forceReload: options.forceReload || recovery,
          autoplay: options.autoplay,
        });
        // A new load from the viewer's pick may fail before its first frame: then the way back is
        // the quality it came from. The way back itself has no way back.
        this.deps.load().qualityBefore =
          picked !== undefined && !options.fallback && reloaded ? previous : null;
        // A stream only the server can seek starts at the target when it was asked for there: a
        // second request would load it twice.
        if (reloaded && !next.timeline.can_seek_anywhere && this.seekTarget() === position) {
          this.seek = null;
        }
        // Nothing failed here: routes that failed before are worth trying again from now on.
        if (!chained) this.resetFailures();
        return { kind: 'applied' };
      }
      return { kind: 'terminal', message: data.terminal?.message, reason: data.terminal?.reason };
    } catch {
      return unwanted() ? { kind: 'busy' } : { kind: 'transient' };
    } finally {
      if (this.running === epoch) this.running = null;
    }
  }
}
