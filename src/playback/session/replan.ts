// Replans: asking the server for a new plan for the running session. Failure recovery, reconnects,
// seeks that need the server, and the viewer's track and quality changes all go through here. The
// result tells what happened; the callers decide what it means for the screen.
import { toApiError, type SiloClient } from '../../api/client';
import { CLIENT_FEATURES, type ClientCapabilities, type PlaybackContext } from '../deviceProfile';
import type { PlayerEngine } from '../engine/PlayerEngine';
import { uuidV4 } from '../uuid';
import { bufferingFields, clientFeatures, type BufferingMode } from './bufferingQuality';
import { inRanges } from './facts';
import type {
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

/** The load a viewer's quality change started, with the preference from before it. */
export interface QualityLoad {
  loadId: number;
  previous: string;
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
  hasPlayed: boolean;
  loadId: number;
}

export interface ReplanDeps {
  client: SiloClient;
  isStopped(): boolean;
  plan(): Plan | null;
  capabilities(): ClientCapabilities | null;
  context(): PlaybackContext | null;
  state(): ReplanState;
  reading(): PlayerReading | null;
  /** The profile's bitrate cap in kbit/s; null = none. Sent with every operation. */
  bandwidthCap(): number | null;
  /** What the buffering-quality fields of a request depend on, read anew for each one. */
  buffering?(): { feature: boolean; mode: BufferingMode; keptKbps: number | null };
  /** A quality change that went back to the quality before one that did not play. */
  onQualityFallback?(): void;
  /** The display or output changed: the device profile is read again and kept. */
  refreshProfile(): Promise<{ capabilities: ClientCapabilities; context: PlaybackContext }>;
  /** The load starts here; until its first frame this is the position to report. */
  setStartPosition(position: number): void;
  setQuality(quality: string): void;
  /** Takes the plan as the current one (the controller decides whether the video reloads). */
  adopt(
    plan: Plan,
    sessionId: string,
    options: { forceReload?: boolean; autoplay?: boolean },
  ): void;
  /** For seeking: the player and the container's own first timestamp. */
  engine(): PlayerEngine | null;
  origin(): number;
  /** The current load has shown its metadata: its engine can seek and its origin is known. */
  metadataShown(): boolean;
  /** A reconnect or a restart is running: a seek is the target of the load it brings. */
  recoveryActive(): boolean;
  /**
   * A recovery decides what becomes of the current load, which is dead: a queued seek and a
   * pending Restore wait for the load it brings.
   */
  recoveryOwnsLoad(): boolean;
  /** A replan ended and the session goes on: a failure that arrived meanwhile is due now. */
  replanEnded(): void;
  /** What a replan the viewer asked for leaves to do. */
  fail(reason: 'terminal', message?: string, code?: string): void;
  sessionGone(pausedTimeout: boolean): void;
  restartAt(position: number): Promise<void>;
}

export class Replanner {
  /** The replan that waits for its answer; null when none does. */
  private running: object | null = null;
  /** Failure recoveries in this chain: the `attempt_count` of the loop guard. */
  private recoveries = 0;
  /**
   * The keys of the plans that failed in this chain, the newest last. The server excludes these
   * routes from a recovery, so a plan that plays fine must not be among them.
   */
  private failedKeys: string[] = [];
  /**
   * The load a viewer's quality change started, with the preference from before it. While it has
   * not shown its first frame, a failure goes back to that preference instead of recovering.
   */
  private qualityLoad: QualityLoad | null = null;
  /** Fallbacks to the previous quality so far (see `SessionState.qualityFallbacks`). */
  private fallbacks = 0;
  /**
   * The newest seek asked for while a replan ran or a recovery owned the load: one slot, applied
   * when the replan settles, or on the load the recovery brings. With `reload` that load is asked
   * for at the seek's position: the seek came during a reconnect, or the player died under it.
   */
  private queuedSeek: { position: number; reload: boolean } | null = null;
  /**
   * The seek the current load owes until it shows its metadata. When that load fails, the seek goes
   * on to the load its recovery brings.
   */
  private loadSeek: number | null = null;
  /** The newest applied replan's adopt started a new load; false when the stream played on. */
  private reloaded = false;
  /** A Restore that met a running replan: sent when that replan has ended (one at most). */
  private restorePending = false;

  constructor(private readonly deps: ReplanDeps) {}

  get isReplanning(): boolean {
    return this.running !== null;
  }

  get qualityFallbacks(): number {
    return this.fallbacks;
  }

  /**
   * Another session takes this one's place. The answer of a replan still out says nothing about the
   * new session, which starts with a free slot and a chain of its own.
   */
  sessionReplaced(): void {
    this.running = null;
    this.resetFailures();
  }

  /** An applied change that was wanted: the next failure starts a new chain. */
  private resetFailures(): void {
    this.recoveries = 0;
    this.failedKeys = [];
  }

  /** The plan failed, whatever becomes of the request that says so. */
  private recordFailure(key: string): void {
    this.failedKeys = [...this.failedKeys.filter((failed) => failed !== key), key].slice(
      -MAX_ATTEMPTED_KEYS,
    );
  }

  /** A stop, an error or a new start: a seek or a Restore that waited is no longer wanted. */
  dropQueuedSeek(): void {
    this.queuedSeek = null;
    this.loadSeek = null;
    this.restorePending = false;
  }

  /**
   * The seek a new load owes, once its metadata is known (the origin is set then): the position
   * to seek to instead of the plan's start, or null. A load that has failed can still show its
   * metadata: the seek stays for the load its recovery brings. A seek that waited for a recovery
   * this load has ended is owed here too, unless a replan still decides about it.
   */
  takeLoadSeek(): number | null {
    const owed = this.loadSeek ?? (this.running ? null : (this.queuedSeek?.position ?? null));
    if (owed === null || this.deps.recoveryOwnsLoad()) return null;
    this.loadSeek = null;
    this.queuedSeek = null;
    return owed;
  }

  /** Where the load that replaces a dead player is to start, when a seek says so; else null. */
  seekTarget(): number | null {
    return this.queuedSeek?.reload ? this.withinSource(this.queuedSeek.position) : null;
  }

  /** The pending quality load, once: a failure uses it or it is gone. */
  takeQualityLoad(): QualityLoad | null {
    const pick = this.qualityLoad;
    this.qualityLoad = null;
    return pick;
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
    if (this.running || this.deps.recoveryOwnsLoad()) {
      // The running replan or the recovery decides the stream this seek belongs to; the newest one
      // waits for it, and takes the place of one the load still owed.
      this.queuedSeek = { position: sourceSeconds, reload: this.deps.recoveryActive() };
      this.loadSeek = null;
      return;
    }
    const plan = this.deps.plan();
    const engine = this.deps.engine();
    if (!plan || !engine) return;
    if (!this.deps.metadataShown()) {
      // The engine is still the old load's, or it would take the seek for its start position and
      // report that as the container's first timestamp. The newest seek waits for the metadata.
      this.loadSeek = sourceSeconds;
      return;
    }
    const target = this.playerTarget(plan, engine, sourceSeconds);
    if (target !== null) {
      engine.seek(target);
      this.deps.setStartPosition(
        this.withinSource(target - this.deps.origin() + plan.timeline.timeline_offset_seconds),
      );
      return;
    }
    const position = this.withinSource(sourceSeconds);
    await this.settle(await this.replan('seek_reanchor', { position }), position);
  }

  /**
   * Where the player itself can go for a position on the source's timeline, on its own timeline;
   * null when only the server can move there.
   */
  playerTarget(plan: Plan, engine: PlayerEngine, sourceSeconds: number): number | null {
    const origin = this.deps.origin();
    const offset = plan.timeline.timeline_offset_seconds;
    const total = plan.source.duration_seconds;
    const wanted = origin + sourceSeconds - offset;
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
  private async settle(result: ReplanResult, position: number): Promise<void> {
    if (result.kind === 'terminal') this.deps.fail('terminal', result.message, result.reason);
    else if (result.kind === 'ended') this.deps.sessionGone(result.pausedTimeout);
    else if (result.kind === 'gone') await this.deps.restartAt(position);
    // transient, refused and busy: the current plan keeps playing and the request is dropped.
  }

  /**
   * Switches the audio and subtitle (an omitted subtitle means off). A `subtitle_*` terminal comes
   * back as `refused`: the pick is refused and the old tracks play on.
   */
  async trackChange(selected: SelectedTracks): Promise<ReplanResult> {
    const result = await this.replan('track_change', { tracks: selected });
    const state = this.deps.state();
    await this.settle(result, this.deps.reading()?.position ?? state.startPosition);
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
    if (extra.restore && (this.running || this.loadSeek !== null)) {
      // Silo: a Restore that cannot be sent at once is sent after the replan in flight. One that
      // meets a seek the load still owes waits for it, or it would take the seek's place.
      this.restorePending = true;
      return { kind: 'busy' };
    }
    const result = await this.replan('quality_change', { quality: label, ...extra });
    const state = this.deps.state();
    await this.settle(result, this.deps.reading()?.position ?? state.startPosition);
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
    // Until a frame has played, whatever asks for the position gets the start position: the target
    // of a seek while the server is asked for it, and where the load stands when it says no.
    const stood = this.deps.state().startPosition;
    const seek = operation === 'seek_reanchor' ? options.position : undefined;
    if (seek !== undefined) this.deps.setStartPosition(seek);
    let result = await this.run(operation, options);
    // A subtitle no route shows ends in a `subtitle_*` terminal. The viewer's pick is refused; the
    // plan that plays goes on (the session did not end).
    if (
      operation === 'track_change' &&
      result.kind === 'terminal' &&
      result.reason?.startsWith('subtitle_')
    ) {
      result = { kind: 'refused' };
    }
    const over = ['terminal', 'ended', 'gone', 'loop'].includes(result.kind);
    // A seek the server did not take: if the player died meanwhile, its recovery goes to the
    // target, or to that of a later seek. A living player stays where it is, and the seek is
    // dropped. After `busy` nothing plays on: the session was stopped, or replaced by one with a
    // position of its own.
    const failed = seek !== undefined && result.kind !== 'applied' && result.kind !== 'busy';
    const later = this.queuedSeek;
    if (failed) this.queuedSeek = { position: later?.position ?? seek, reload: true };
    // First, so that a queued seek and a Restore see the recovery of a dead player and wait for it.
    if (!over) this.deps.replanEnded();
    if (failed && !this.deps.recoveryOwnsLoad()) {
      this.deps.setStartPosition(stood);
      this.queuedSeek = later;
    }
    this.afterReplan(result);
    if (over) {
      // The session does not go on this way (the caller settles it): a Restore has nothing to do.
      this.restorePending = false;
    } else {
      this.releaseRestore();
    }
    return result;
  }

  /**
   * The Restore that waited for a replan goes out once that replan has ended with an answer under
   * which the session goes on (applied, refused, transient, busy), and only then: after
   * `afterReplan` has applied a queued seek that needs no new load (a seek that starts a replan of
   * its own makes the Restore wait for that one too), and never before the current load has shown
   * its metadata (`releaseRestore` is called from there): a seek owed to that load is taken first,
   * and `run()` would drop it. A load that has shown it may be dead: while a recovery owns the
   * load, the Restore waits for the metadata of the load that one brings. Settling a terminal,
   * ended or gone answer comes first for the caller, so those drop the Restore instead.
   */
  releaseRestore(): void {
    void this.sendPendingRestore().catch(() => undefined);
  }

  private async sendPendingRestore(): Promise<void> {
    if (!this.restorePending || !this.deps.metadataShown()) return;
    if (this.deps.recoveryOwnsLoad()) return;
    this.restorePending = false;
    if (this.deps.isStopped()) return;
    await this.qualityChange('auto', { restore: true });
  }

  /** A position on the source's timeline, never past its ends. */
  private withinSource(seconds: number): number {
    const total = this.deps.plan()?.source.duration_seconds ?? Infinity;
    return Math.max(0, Math.min(total, seconds));
  }

  /**
   * A seek that waited for the replan is applied when it settled as applied, refused or
   * transient. Any other answer (terminal, ended, gone, loop, a stopped session) drops it. A
   * `busy` while another replan still runs is not a settle: the queue stays for that one. It
   * also stays while a recovery owns the load, for the one it brings: the player now is dead.
   */
  private afterReplan(result: ReplanResult): void {
    if (this.queuedSeek === null || this.running) return;
    const newLoad = result.kind === 'applied' && this.reloaded;
    if (!newLoad && this.deps.recoveryOwnsLoad()) return;
    const wanted = this.queuedSeek.position;
    this.queuedSeek = null;
    const settled =
      result.kind === 'applied' || result.kind === 'refused' || result.kind === 'transient';
    if (!settled || this.deps.isStopped()) return;
    if (newLoad) {
      // A new load: the engine and the origin are still the old ones. The seek waits for the
      // load's own metadata and replaces the plan's start seek there. A stream only the server can
      // seek starts at the target when it was asked for there: a second request would load it twice.
      const there =
        this.deps.plan()?.timeline.can_seek_anywhere === false &&
        this.deps.state().startPosition === this.withinSource(wanted);
      if (!there) this.loadSeek = wanted;
      return;
    }
    // The normal path: it clamps, and runs its own replan when the new plan needs one.
    void this.seekTo(wanted);
  }

  private async run(operation: ReplanOperation, options: ReplanOptions): Promise<ReplanResult> {
    const plan = this.deps.plan();
    const capabilities = this.deps.capabilities();
    const context = this.deps.context();
    if (this.deps.isStopped() || this.running || !plan || !capabilities || !context) {
      return { kind: 'busy' };
    }
    const recovery = operation === 'failure_recovery';
    if (recovery && this.recoveries >= MAX_RECOVERIES) return { kind: 'loop' };
    const run = {};
    this.running = run;
    /** The session was stopped, or another one took its place, before the answer. */
    const unwanted = () => this.deps.isStopped() || this.running !== run;
    /** Part of what follows a failure, not something the viewer or the app asked for. */
    const chained = recovery || Boolean(options.reconnect || options.fallback);
    // A new wish supersedes what the load still owed; the recovery of that load carries it over.
    if (!chained) this.loadSeek = null;
    try {
      let profile = { capabilities, context };
      if (operation === 'output_change') profile = await this.deps.refreshProfile();
      if (recovery) this.recoveries += 1;
      if (recovery || options.fallback) this.recordFailure(plan.plan_attempt_key);
      const before = this.deps.state();
      const cap = this.deps.bandwidthCap();
      const buffering = this.deps.buffering?.() ?? NO_BUFFERING;
      const preference = options.quality ?? before.quality ?? 'auto';
      const reading = before.hasPlayed ? this.deps.reading() : null;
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
        const loadBefore = this.deps.state().loadId;
        // After a failure the old transport is dead, so its URL is no reason to keep it.
        this.deps.adopt(next, sessionId, {
          forceReload: options.forceReload || recovery,
          autoplay: options.autoplay,
        });
        // A new load from the viewer's pick may fail before its first frame: then the way back is
        // the quality it came from. The way back itself has no way back.
        const loadAfter = this.deps.state().loadId;
        this.reloaded = loadAfter !== loadBefore;
        this.qualityLoad =
          picked !== undefined && !options.fallback && this.reloaded
            ? { loadId: loadAfter, previous }
            : null;
        // Nothing failed here: routes that failed before are worth trying again from now on.
        if (!chained) this.resetFailures();
        return { kind: 'applied' };
      }
      return { kind: 'terminal', message: data.terminal?.message, reason: data.terminal?.reason };
    } catch {
      return unwanted() ? { kind: 'busy' } : { kind: 'transient' };
    } finally {
      if (this.running === run) this.running = null;
    }
  }
}
