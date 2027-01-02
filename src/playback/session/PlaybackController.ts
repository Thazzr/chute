// One playback through Silo playback protocol v3: capabilities, start, progress, replans (failure
// recovery, reconnect, seek, track and quality changes) and stop. The controller is plain
// TypeScript so the protocol logic does not depend on React; usePlaybackSession ties its lifetime
// to a component. It drives the player only through the PlayerEngine interface.
//
// It holds the session's state and wires the modules next to it: startSession (before a plan
// plays), ProgressReporter, Replanner, Recovery with the first-frame watchdog, StopSequence.
import { CLIENT_NAME, type SiloClient } from '../../api/client';
import type { Session } from '../../api/session';
import { NATIVE_AUDIO_SELECTION } from '../deviceProfile';
import { ControlChannel, type ControlSocket } from '../control/ControlChannel';
import {
  CommandRejected,
  runCommand,
  type CommandActions,
  type ServerEnding,
  type ServerNotice,
} from '../control/commands';
import { controlSocketUrl } from '../control/protocol';
import { mintTicket } from '../control/ticket';
import { isHlsStream, type PlayerEngine } from '../engine/PlayerEngine';
import { mediaUrlWithToken } from '../mediaUrl';
import { audioIdentity, currentAudioIndex, tracksForSubtitlePick } from '../menus/trackMenus';
import { rewound, type StartIntent } from '../resume';
import { getResumeRewind } from '../resumeRewind';
import type { PlayerRoom } from '../room';
import type { SegmentKind } from '../skip/segments';
import {
  playingAudioLanguage,
  resolveSubtitle,
  subtitleSettings,
  type InventoryItem,
  type SubtitleDefaults,
  type SubtitleSettings,
  type SubtitleWatchFields,
} from '../subtitleAuto';
import { uuidV4 } from '../uuid';
import type { BufferingMode } from './bufferingQuality';
import { BufferingManager, type BufferingAnswer, type BufferingView } from './BufferingManager';
import { mediaFacts, plausible, previewFacts, type Item, type Tracks, type Version } from './facts';
import { LedPlayer } from './LedPlayer';
import { ProgressReporter } from './ProgressReporter';
import { AUDIO_TRACK_MISMATCH, FirstFrameWatchdog, FreezeWatchdog, Recovery } from './recovery';
import { Replanner } from './replan';
import { StopSequence } from './StopSequence';
import {
  forgetInstallation,
  interpretStart,
  loadInstallation,
  loadWatch,
  readDeviceProfile,
  requestStart,
  type StartRequest,
  startedSession,
  type DeviceProfile,
  type DolbyVisionMkv,
  type Installation,
} from './startSession';
import {
  Load,
  SessionError,
  type Heading,
  type MediaFailure,
  type Plan,
  type PlayerReading,
  type ReplanOperation,
  type ReplanOptions,
  type ReplanResult,
  type SelectedTracks,
  type SessionFailure,
  type SessionState,
} from './types';

/** So long after the server had no use for what was prepared, the start is tried again. */
const PREPARE_AGAIN_MS = 1000;

export interface ControllerDeps {
  client: SiloClient;
  baseUrl: string;
  session: Session;
  contentId: string;
  /** How to start; without one the player asks when there is something to resume. */
  intent?: StartIntent;
  /** The title plays in a room, which leads the player; the intent is the room's then. */
  room?: Pick<PlayerRoom, 'join' | 'preparation' | 'replace'>;
  /**
   * The profile's preferred quality, for a start whose intent names none. Resolves once the
   * profile's settings are settled (`auto` when they could not be read); without it, `auto`.
   */
  profileQuality?(): Promise<string>;
  /**
   * The profile's subtitle settings, for a title whose watch data stores none; resolves once the
   * profile's settings are settled. Without it, the contract defaults.
   */
  subtitleDefaults?(): Promise<SubtitleDefaults>;
  /** The profile's bitrate cap in kbit/s, read at every start and replan; null or absent = none. */
  bandwidthCap?(): number | null;
  /**
   * The profile's buffering-quality mode and whether the server's settings know it, read anew each
   * time; without it `always`, unknown (no buffering fields are sent).
   */
  buffering?(): { feature: boolean; mode: BufferingMode };
  /** What the buffering controller offers the screen: the prompt, the undo pill, the notices. */
  onBuffering?(view: BufferingView): void;
  /** An administrator's message or a server notice arrived over the control channel. */
  onNotice?(notice: ServerNotice): void;
  /** Opens the control channel's socket; the browser's WebSocket by default (tests fake it). */
  controlSocket?(url: string, protocols: string[]): ControlSocket;
  onState(state: SessionState): void;
  onMediaError(failure: MediaFailure | null): void;
  /** The stream played to its end and the session is stopped. */
  onEnded(): void;
}

/** Policy for a source with its own playback ownership and timeline. */
export interface ProtocolSource {
  readonly fileId: string;
  readonly origin?: StartRequest['origin'];
  acceptFile(fileId: string): void;
  position(): number;
  adoptPlan(plan: Plan, previousFile: string, requestedPosition: number): number;
  seek(position: number | 'live'): number;
}

export class PlaybackProtocol {
  private disposed = false;
  private stopped = false;
  /** Counts the starts, whatever asked for them: an answer from before the newest is not wanted. */
  private epoch = 0;
  private profileId = '';
  /** What the server's capabilities say; empty until the first begin. */
  private server: Installation = {
    id: '',
    trickplay: false,
    markerList: false,
    activeQuality: false,
  };
  private fileId = '';
  private versions: Version[] = [];
  private item: Item = { isEpisode: false };
  private attemptId = '';
  private sessionId = '';
  private plan: Plan | null = null;
  private planAttemptId = '';
  private mediaUrl = '';
  private profile: DeviceProfile | null = null;
  private dolbyVisionMkv: DolbyVisionMkv = null;
  private startPosition = 0;
  private resumeAt: number | null = null;
  private heading: Heading | null = null;
  private load = new Load(0);
  /** The quality preference; null until a start decides it (the intent's, else the profile's). */
  private quality: string | null;
  private readonly pinnedFile: boolean;
  private tracks: Tracks;
  private read: (() => PlayerReading | null) | null = null;
  private engine: PlayerEngine | null = null;
  /**
   * The load the attached engine plays. A plan with a new load is adopted before the screen has
   * replaced the element, and until then the old one still reports.
   */
  private engineLoad = this.load;
  /** A mismatch revokes the claim for the rest of this playback attempt. */
  private audioMismatch = false;
  private lastReading: PlayerReading | null = null;
  /** What the viewer wants: a reload after a lost connection or session follows it. */
  private viewerPaused = false;
  /** When the page became visible again after being hidden; the recovery reads the return from it. */
  private shownAt: number | null = null;
  /** The title's stored subtitle settings, and what they resolve to once the first start asks. */
  private subtitleWatch: SubtitleWatchFields = {};
  private subtitle: SubtitleSettings = subtitleSettings({});
  /**
   * Who decides the subtitle: `pending` until the first plan resolves it from the settings,
   * `following` while it is that resolved one (an audio pick resolves it again), `manual` once the
   * viewer or the server changed it, or a start named it. A session that starts anew keeps it.
   */
  private subtitleAuto: 'pending' | 'following' | 'manual';
  /** The subtitle (none = `undefined`) an automatic `track_change` in flight asks the plan for. */
  private requestedSubtitle: { id: string | undefined } | null = null;
  /** Counts the viewer's subtitle picks, the refused ones too. */
  private subtitlePicks = 0;
  /** The screen shows the error: nothing may bring the playback back. */
  private failed = false;
  /** What the screen shows. */
  private state: SessionState = { kind: 'loading' };
  /** The control channel of the session that plays; one per session id. */
  private control: ControlChannel | null = null;
  private noticeId = 0;

  private readonly progress: ProgressReporter;
  private readonly stopSequence: StopSequence;
  private readonly watchdog: FirstFrameWatchdog;
  private readonly freeze: FreezeWatchdog;
  private readonly replanner: Replanner;
  private readonly recovery: Recovery;
  private readonly buffering: BufferingManager;
  /** Set for a title that plays in a room. */
  private readonly led: LedPlayer | null;

  constructor(
    private readonly deps: ControllerDeps,
    private readonly source?: ProtocolSource,
  ) {
    this.quality = deps.intent?.quality ?? null;
    this.pinnedFile = !source && deps.intent?.fileId !== undefined;
    this.tracks = { audio: deps.intent?.audio, subtitle: deps.intent?.subtitle };
    // A start that names a subtitle is the viewer's pick: the settings do not overrule it.
    this.subtitleAuto = deps.intent?.subtitle !== undefined ? 'manual' : 'pending';
    this.progress = new ProgressReporter({
      client: deps.client,
      installationId: () => this.server.id,
      sessionId: () => this.sessionId,
      isStopped: () => this.stopped,
      isHeld: () => this.held,
      reading: () => this.reading(),
      hasPlayed: () => this.load.hasPlayed,
      isPlaying: () => this.load.playing,
      onEnded: (pausedTimeout) => this.sessionGone(pausedTimeout),
      onExpired: () => void this.recovery.restart(),
    });
    this.stopSequence = new StopSequence({
      client: deps.client,
      installationId: () => this.server.id,
      nextSequence: () => this.progress.nextSequence(),
    });
    this.watchdog = new FirstFrameWatchdog({
      isStopped: () => this.stopped,
      engine: () => this.engine,
      onStall: (failure, classification) =>
        void this.recovery.onMediaError(failure, classification),
    });
    this.freeze = new FreezeWatchdog({
      isReplanning: () => this.replanner.isReplanning,
      load: () => this.load,
      engine: () => this.engine,
      onFreeze: () => void this.recovery.onFreeze(),
    });
    this.replanner = new Replanner({
      client: deps.client,
      isStopped: () => this.stopped,
      epoch: () => this.epoch,
      plan: () => this.plan,
      capabilities: () => this.profile?.capabilities ?? null,
      context: () => this.profile?.context ?? null,
      state: () => ({
        sessionId: this.sessionId,
        installationId: this.server.id,
        attemptId: this.attemptId,
        planAttemptId: this.planAttemptId,
        quality: this.quality,
        startPosition: this.startPosition,
      }),
      load: () => this.load,
      reading: () => this.reading(),
      bandwidthCap: () => this.deps.bandwidthCap?.() ?? null,
      buffering: () => ({ ...this.bufferingSettings(), keptKbps: this.buffering.keptKbps }),
      onQualityFallback: () => this.buffering.qualityFellBack(),
      refreshProfile: async (nativeHlsFailed, unwanted) => {
        const profile = await readDeviceProfile(
          this.server,
          this.dolbyVisionMkv,
          nativeHlsFailed || this.profile!.nativeHlsFailed,
        );
        if (!unwanted()) {
          this.profile = profile;
          if (this.audioMismatch) this.withdrawAudioClaim();
        }
        return profile;
      },
      setStartPosition: (position) => {
        this.startPosition = position;
      },
      setQuality: (quality) => {
        this.quality = quality;
      },
      adopt: (plan, sessionId, options) => this.adopt(plan, sessionId, options),
      engine: () => this.engine,
      recovery: () => this.recovery,
      fail: (reason, message, code) => this.fail(reason, message, code),
      sessionGone: (pausedTimeout) => this.sessionGone(pausedTimeout),
    });
    this.recovery = new Recovery({
      isStopped: () => this.stopped,
      isReplanning: () => this.replanner.isReplanning,
      ready: () => Boolean(this.plan && this.profile),
      load: () => this.load,
      viewerPaused: () => this.viewerPaused,
      shownAt: () => this.shownAt,
      startPosition: () => this.startPosition,
      reading: () => this.reading(),
      plan: () => this.plan,
      reportFailure: (failure) => this.deps.onMediaError(failure),
      disarmWatchdog: () => this.watchdog.disarm(),
      replan: (operation, options) => this.replanner.replan(operation, options),
      seekTarget: () => this.replanner.seekTarget(),
      sendPausedProgress: () => this.progress.send(true),
      fail: (reason, message, code) => this.fail(reason, message, code),
      sessionGone: (pausedTimeout) => this.sessionGone(pausedTimeout),
      prepareRestart: () => this.prepareRestart(),
      start: (position) => this.start(position),
    });
    this.buffering = new BufferingManager({
      settings: () => this.bufferingSettings(),
      plan: () => this.plan,
      quality: () => this.quality,
      engine: () => this.engine,
      isStopped: () => this.stopped,
      isReplanning: () => this.replanner.isReplanning,
      recoveryActive: () => this.recovery.active,
      qualityChange: (label, extra) => this.replanner.qualityChange(label, extra),
      onView: (view) => {
        if (!this.disposed) this.deps.onBuffering?.(view);
      },
    });
    this.led = deps.room
      ? new LedPlayer({
          join: deps.room.join,
          engine: () => this.engine,
          load: () => this.load,
          plan: () => this.plan,
          reading: () => this.reading(),
          replanner: this.replanner,
          onPaused: () => {
            if (this.state.kind === 'ready') this.set({ ...this.state, autoplay: this.autoplay() });
          },
        })
      : null;
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  /** What plays was prepared for a room that has not begun: the viewer has seen nothing of it. */
  private get held(): boolean {
    return this.led?.prepared === true;
  }

  private bufferingSettings(): { feature: boolean; mode: BufferingMode } {
    return this.deps.buffering?.() ?? { feature: false, mode: 'always' };
  }

  private set(state: SessionState): void {
    this.state = state;
    if (!this.disposed) this.deps.onState(state);
  }

  private fail(reason: SessionFailure, message?: string, code?: string): void {
    this.failed = true;
    // An errored session is not worth a heartbeat, nor a control channel, nor a room's wait.
    this.closeControl();
    this.led?.leave();
    this.progress.clearTimer();
    this.watchdog.disarm();
    this.freeze.clear();
    this.recovery.release();
    // What waited for the load of a recovery that failed must not bring the playback back.
    this.replanner.dropPending();
    const error: SessionState = {
      kind: 'error',
      reason,
      ...(message ? { message } : {}),
      ...(code ? { code } : {}),
      ...(this.plan ? { plan: this.plan } : {}),
      ...(this.sessionId ? { sessionId: this.sessionId } : {}),
      ...(this.mediaUrl ? { mediaUrl: this.mediaUrl } : {}),
    };
    const replaced = code && this.deps.room?.replace(code);
    if (!replaced) return this.set(error);
    this.set({ kind: 'loading' });
    void replaced.then((another) => another || this.set(error));
  }

  /**
   * The server ended the session (410): nothing is sent for it any more, no stop either. One that
   * stayed paused too long (`pausedTimeout`) carries the position the viewer may continue at.
   * Any other end is an error; the session stays stopped for good.
   */
  private sessionGone(pausedTimeout: boolean): void {
    if (this.stopped) return;
    this.stopped = true;
    this.closeControl();
    // The viewer may continue (`continueAt`): the old heartbeat must not run beside the new
    // session's, and a reconnect still waiting must not start a session behind the notice. A
    // `dispose` clears nothing any more: it finds the session stopped.
    this.clearTimers();
    if (pausedTimeout) {
      // Where the viewer paused: the last reading, else where the session started.
      this.set({
        kind: 'pausedTimeout',
        position: this.reading()?.position ?? this.startPosition,
      });
    } else {
      this.fail('sessionEnded');
    }
  }

  /**
   * After a paused timeout: a new session of the same title at `position` (where the viewer
   * paused), moved back by the "Rewind on resume" setting like `resume()`, with the tracks and the
   * quality that played, and it plays by itself. It is the viewer's own start, so the recovery's
   * restart limit does not apply, and it works again after the next timeout.
   */
  async continueAt(position: number): Promise<void> {
    // Only an ended session continues (a second press before the screen changed does nothing).
    if (!this.stopped) return;
    this.stopped = false;
    this.viewerPaused = false;
    this.prepareRestart();
    await this.start(rewound(position, getResumeRewind()));
  }

  // --- Preparation ---------------------------------------------------------------------------

  /** Capabilities and the watch state; then either the resume prompt or the start. */
  async begin(): Promise<void> {
    const profileId = this.deps.session.get()?.profileId;
    if (!profileId) {
      this.fail('failed');
      return;
    }
    this.profileId = profileId;
    try {
      const [server, watch] = await Promise.all([
        loadInstallation(this.deps.client, this.deps.baseUrl),
        loadWatch(
          this.deps.client,
          this.deps.contentId,
          this.source?.fileId ?? this.deps.intent?.fileId,
          () => this.startQuality(),
        ),
      ]);
      if (this.stopped) return;
      this.server = server;
      this.versions = watch.versions;
      this.item = watch.item;
      this.fileId = watch.fileId;
      this.dolbyVisionMkv = watch.dolbyVisionMkv;
      this.resumeAt = watch.resume;
      this.heading = watch.heading;
      this.subtitleWatch = watch.subtitles;
      const intent = this.deps.intent;
      if (this.source) {
        this.source.acceptFile(this.fileId);
        await this.start(this.source.position());
      } else if (intent?.kind === 'room') {
        if (this.fileId !== intent.fileId) throw new SessionError('noFile');
        await this.start(intent.position);
      } else if (intent?.kind === 'beginning') {
        await this.start(0);
      } else if (intent?.kind === 'resume') {
        await this.resume();
      } else if (watch.resume !== null) {
        this.set({ kind: 'prompt', positionSeconds: watch.resume });
      } else {
        await this.start(0);
      }
    } catch (error) {
      if (this.stopped) return;
      this.fail(error instanceof SessionError ? error.reason : 'failed');
    }
  }

  // --- Start ---------------------------------------------------------------------------------

  /**
   * Starts at the resume point, moved back by the "Rewind on resume" setting (read now, so a
   * change applies to the next start); from the beginning when there is no resume point.
   */
  async resume(): Promise<void> {
    await this.start(this.resumeAt === null ? 0 : rewound(this.resumeAt, getResumeRewind()));
  }

  /**
   * The first start decides the quality: the intent's, else what the profile prefers (the server
   * does not apply that setting itself). Later starts keep what the viewer picked.
   */
  private async startQuality(): Promise<string> {
    return this.quality ?? (await this.deps.profileQuality?.()) ?? 'auto';
  }

  /** Starts the playback at `position` seconds (0 means from the beginning). */
  async start(position: number, retryInstallation = true): Promise<void> {
    const epoch = ++this.epoch;
    /** The session was stopped, or started again, while this start waited. */
    const unwanted = () => this.stopped || this.epoch !== epoch;
    this.set({ kind: 'starting' });
    this.replanner.dropPending();
    this.buffering.started();
    this.startPosition = position;
    try {
      const quality = await this.startQuality();
      // Read before the start, not after it: a start that is left in flight must not wait on this.
      const subtitle =
        this.subtitleAuto === 'pending'
          ? subtitleSettings(this.subtitleWatch, await this.deps.subtitleDefaults?.())
          : this.subtitle;
      const profile = await readDeviceProfile(this.server, this.dolbyVisionMkv);
      if (unwanted()) return;
      // A quality the viewer picked during the wait (the plan before still plays) stays.
      this.quality ??= quality;
      this.subtitle = subtitle;
      this.profile = profile;
      this.attemptId = uuidV4();
      this.audioMismatch = false;
      const preparation = this.deps.room?.preparation();
      const answer = await requestStart(this.deps.client, {
        installationId: this.server.id,
        fileId: this.fileId,
        pinnedFile: this.pinnedFile,
        origin: this.source?.origin,
        preparation,
        profileId: this.profileId,
        attemptId: this.attemptId,
        quality: this.quality,
        bandwidthCapKbps: this.deps.bandwidthCap?.() ?? null,
        buffering: this.bufferingSettings(),
        position,
        tracks: this.tracks,
        capabilities: profile.capabilities,
        context: profile.context,
      });
      if (unwanted()) {
        // End the session the server just created.
        const sessionId = startedSession(answer);
        if (sessionId) await this.stopSequence.send(sessionId);
        return;
      }
      const outcome = interpretStart(answer, retryInstallation);
      if (outcome.kind === 'installationChanged') {
        // The server was replaced or restored: read its capabilities again, new attempt.
        forgetInstallation(this.deps.baseUrl);
        const server = await loadInstallation(this.deps.client, this.deps.baseUrl);
        if (unwanted()) return;
        this.server = server;
        await this.start(this.replanner.seekTarget() ?? position, false);
      } else if (preparation && answer.response.status === 409) {
        // The room has begun or given up meanwhile, or the session this profile prepared before is
        // still being stopped. What holds then is asked again.
        await new Promise((resolve) => setTimeout(resolve, PREPARE_AGAIN_MS));
        await this.start(position);
      } else if (outcome.kind === 'failed') {
        this.fail(outcome.reason);
      } else if (outcome.kind === 'playable') {
        if (this.led) this.led.prepared = preparation !== undefined;
        await this.adoptFirst(outcome.plan, outcome.sessionId);
      } else {
        this.fail('terminal', outcome.message, outcome.reason);
      }
    } catch (error) {
      if (unwanted()) return;
      this.fail(error instanceof SessionError ? error.reason : 'failed');
    }
  }

  /**
   * Takes a plan as the current one. The video loads again only when the stream is another one
   * (a new URL or timeline) or the old transport is dead; a plan on the same stream plays on.
   * Returns whether it loads again.
   */
  private adopt(
    plan: Plan,
    sessionId: string,
    options: { forceReload?: boolean; autoplay?: boolean; hold?: boolean } = {},
  ): boolean {
    const previous = this.plan;
    if (this.source) {
      this.startPosition = this.source.adoptPlan(
        plan,
        previous?.effective_media_file_id ?? this.fileId!,
        this.startPosition,
      );
    }
    // A replan that moved the subtitle by itself (not to the one just asked for) made the server's
    // choice: it stays, and the settings no longer decide.
    if (this.subtitleAuto === 'following' && previous) {
      const expected = this.requestedSubtitle
        ? this.requestedSubtitle.id
        : previous.selected_tracks.subtitle?.id;
      if (plan.selected_tracks.subtitle?.id !== expected) this.subtitleAuto = 'manual';
    }
    // HLS keeps a stable URL across token refreshes. The screen authenticates at load time.
    const hls = isHlsStream(plan.stream);
    const nativeHls = hls && this.profile!.nativeHls(plan);
    const url = mediaUrlWithToken(
      plan.stream.url,
      this.deps.baseUrl,
      hls ? undefined : this.deps.session.get()?.accessToken,
    );
    const reload =
      !previous ||
      Boolean(options.forceReload) ||
      sessionId !== this.sessionId ||
      url !== this.mediaUrl ||
      nativeHls !== this.load.nativeHls ||
      previous.timeline.timeline_offset_seconds !== plan.timeline.timeline_offset_seconds ||
      previous.timeline.stream_origin_seconds !== plan.timeline.stream_origin_seconds;
    this.plan = plan;
    this.sessionId = sessionId;
    this.syncControl();
    this.planAttemptId = uuidV4();
    this.mediaUrl = url;
    this.buffering.adopted(reload);
    if (reload) {
      this.load = new Load(this.load.id + 1, nativeHls);
      // The old element is replaced; the new one arms the watchdog when it is attached.
      this.watchdog.disarm();
    } else if (this.load.metadataShown && this.engine && !this.applyAudio(plan, this.engine)) {
      return false;
    }
    // `hold`: the plan is the current one, but the screen waits for the replan that follows.
    if (!options.hold) this.publishReady(plan, options.autoplay);
    return reload;
  }

  private publishReady(plan: Plan, autoplay?: boolean): void {
    this.set({
      kind: 'ready',
      plan,
      sessionId: this.sessionId,
      mediaUrl: this.mediaUrl,
      nativeHls: this.load.nativeHls,
      loadId: this.load.id,
      autoplay: this.autoplay(autoplay),
      heading: this.heading,
      previews: previewFacts(plan, this.versions, this.server),
      media: mediaFacts(plan, this.versions, this.item),
      quality: this.quality ?? 'auto',
      activeQualityFeature: this.server.activeQuality,
      qualityFallbacks: this.replanner.qualityFallbacks,
    });
  }

  /**
   * Whether a load plays by itself: as the room has it now, else as `asked`, else as the viewer
   * left the player.
   */
  private autoplay(asked = !this.viewerPaused): boolean {
    return this.led ? !this.led.paused : asked;
  }

  /**
   * The first plan of a viewing. Silo's server names no subtitle by itself, so the profile's
   * subtitle settings are resolved here; when the result is not what the plan plays, one
   * `track_change` goes out before the video shows, so the stream loads once. A refused or failed
   * change leaves the plan as it is, without a word.
   */
  private async adoptFirst(plan: Plan, sessionId: string): Promise<void> {
    if (this.subtitleAuto !== 'pending') {
      this.adopt(plan, sessionId);
      return;
    }
    this.subtitleAuto = 'following';
    const wanted = this.resolveSubtitle(plan, plan.selected_tracks.audio?.index);
    if (wanted?.track_id === plan.selected_tracks.subtitle?.id) {
      this.adopt(plan, sessionId);
      return;
    }
    this.adopt(plan, sessionId, { hold: true });
    const result = await this.automaticTrackChange(
      { ...(plan.selected_tracks.audio ? { audio: plan.selected_tracks.audio } : {}) },
      wanted,
    );
    // An applied change was shown by its own plan; a failure that ended the session shows the error.
    if (['refused', 'transient', 'busy'].includes(result.kind) && !this.stopped) {
      this.publishReady(plan);
    }
  }

  /** What the settings pick for the audio at `audioIndex`, from the plan's subtitle inventory. */
  private resolveSubtitle(plan: Plan, audioIndex: number | undefined): InventoryItem | null {
    const version = this.versions.find((v) => v.fileId === plan.effective_media_file_id);
    return resolveSubtitle(
      this.subtitle,
      plan.subtitle.inventory,
      playingAudioLanguage(version, audioIndex),
    );
  }

  /**
   * A `track_change` the settings ask for: `selected` plus `wanted` (none = no subtitle member).
   * One that did not take effect is pinned like a viewer's pick, so the settings do not ask again
   * (the web player does the same after a refused automatic change).
   */
  private async automaticTrackChange(
    selected: SelectedTracks,
    wanted: InventoryItem | null,
  ): Promise<ReplanResult> {
    this.requestedSubtitle = { id: wanted?.track_id };
    const tracks: SelectedTracks = {
      ...selected,
      ...(wanted ? { subtitle: { id: wanted.track_id, index: wanted.combined_index } } : {}),
    };
    try {
      const result = await this.replanner.trackChange(tracks);
      if (result.kind !== 'applied') this.subtitleAuto = 'manual';
      return result;
    } finally {
      this.requestedSubtitle = null;
    }
  }

  /** The session is gone on the server: forget it, but keep the tracks playing now. */
  private prepareRestart(): void {
    // A session that starts anew is the same viewing: it carries the tracks that play now. When no
    // plan came yet, nothing played, and it starts like the one before.
    if (this.plan) {
      this.subtitleAuto = 'manual';
      if (this.source) this.fileId = this.plan.effective_media_file_id;
      this.tracks = {
        audio: this.plan.selected_tracks.audio,
        subtitle: this.plan.selected_tracks.subtitle,
      };
    }
    // Nothing to stop on the server any more; the new session counts from its own start.
    this.closeControl();
    this.sessionId = '';
    this.progress.reset();
    this.replanner.resetFailures();
    this.plan = null;
    this.load.hasPlayed = false;
  }

  // --- Player ---------------------------------------------------------------------------------

  /** Overrides how the position is read; the engine is the normal source. */
  bindPlayer(read: (() => PlayerReading | null) | null): void {
    this.read = read;
  }

  /** The screen hands over the engine of its video; null when the video goes away. */
  attachEngine(engine: PlayerEngine | null): void {
    // The last position must be taken while the engine can still tell it.
    if (!engine) this.reading();
    this.engine = engine;
    this.engineLoad = this.load;
    this.buffering.attach(engine);
    this.watchdog.expect(engine !== null && !this.stopped);
    if (engine && !this.stopped) this.freeze.start();
    else this.freeze.clear();
  }

  /** What the attached engine reports is about a load that another one has replaced. */
  private get outdated(): boolean {
    return this.engineLoad !== this.load;
  }

  /** Unloads the video: the decoder is freed and the element has no source. Safe to repeat. */
  private unload(): void {
    const engine = this.engine;
    this.engine = null;
    engine?.release();
  }

  /** The position on the source's timeline: player time minus the container origin plus the offset. */
  reading(): PlayerReading | null {
    const raw = this.read?.() ?? this.readEngine();
    // An implausible time (webOS reports INT64_MAX nanoseconds for "unknown") is no position.
    if (raw && !plausible(raw.position)) {
      return this.lastReading ?? { position: this.startPosition, paused: raw.paused };
    }
    // Until a frame has played the element is at its own 0: the plan's start is the position.
    const live = raw && !this.load.hasPlayed ? { ...raw, position: this.startPosition } : raw;
    if (live) this.lastReading = live;
    return live ?? this.lastReading;
  }

  private readEngine(): PlayerReading | null {
    const engine = this.engine;
    if (!engine) return null;
    const offset = this.plan?.timeline.timeline_offset_seconds ?? 0;
    return {
      // NaN for a time that cannot be one, which reading() turns into the last good position.
      position: plausible(engine.currentTime)
        ? Math.max(0, engine.currentTime - this.load.origin) + offset
        : Number.NaN,
      paused: engine.paused,
    };
  }

  private withdrawAudioClaim(): void {
    const direct = this.profile!.context.deliveries.original_http!;
    direct.validated_claims = direct.validated_claims.filter(
      (claim) => claim !== NATIVE_AUDIO_SELECTION,
    );
  }

  private applyAudio(plan: Plan, engine: PlayerEngine): boolean {
    const audio = plan.selected_tracks.audio;
    if (!audio || plan.delivery !== 'original_http' || isHlsStream(plan.stream)) return true;
    const direct = this.profile?.context.deliveries.original_http;
    if (!this.audioMismatch && !direct?.validated_claims.includes(NATIVE_AUDIO_SELECTION))
      return true;

    const version = this.versions.find((v) => v.fileId === plan.effective_media_file_id);
    const index = currentAudioIndex(plan);
    if (
      index !== undefined &&
      version?.audioTracks[index] &&
      audio.id === audioIdentity(plan, index).id &&
      engine.selectAudioTrack?.(index, version)
    )
      return true;

    // Capture the position before detaching. Pausing instead would change the viewer's intent.
    this.reading();
    this.unload();
    if (this.audioMismatch) {
      this.fail('failed');
      return false;
    }
    this.audioMismatch = true;
    this.withdrawAudioClaim();
    void this.onMediaError(
      { code: 3, message: 'Native audio selection failed' },
      AUDIO_TRACK_MISMATCH,
    );
    return false;
  }

  /**
   * The start position for an engine that begins there by itself. hls.js places the segments by
   * playlist time, so the load's origin stays 0, whatever the element's time is at the metadata.
   */
  takeStart(): number {
    const { engine, plan } = this;
    if (!engine || !plan) return 0;
    this.load.startsItself = true;
    return this.replanner.takeStart(plan, engine);
  }

  /** The load can seek now: what waited for that is done. */
  onLoadedMetadata(): void {
    if (this.outdated) return;
    const engine = this.engine;
    const plan = this.plan;
    this.watchdog.disarm();
    if (!engine || !plan) return;
    this.load.metadataShown = true;
    // First: what still runs for the load before would keep the seek and the Restore from it.
    this.recovery.loadShown();
    // A native audio mismatch reads the position before detaching the engine.
    const origin = this.load.startsItself ? 0 : engine.currentTime;
    this.load.origin = plausible(origin) ? origin : 0;
    if (!this.applyAudio(plan, engine)) return;
    // Before the seek: one sent while paused makes the TV slower to play on.
    this.led?.playLoaded();
    if (!this.load.startsItself) this.seekToStart(engine, plan);
    this.replanner.settlePending();
  }

  private seekToStart(engine: PlayerEngine, plan: Plan): void {
    // A seek the viewer asked for before this, on this load or during the replan that started it,
    // replaces the plan's start seek: one seek, from the new origin. One that only the server can
    // do leaves the player at the plan's start until the server has answered.
    const owed = this.replanner.dueSeek();
    const start = plan.timeline.player_start_seconds;
    if (start > 0 && (owed === null || this.replanner.playerTarget(plan, engine, owed) === null)) {
      engine.seek(this.load.origin + start);
    }
  }

  onPlaying(): void {
    if (this.stopped || this.outdated) return;
    this.load.hasPlayed = true;
    this.load.playing = true;
    this.buffering.playing();
    this.viewerPaused = false;
    if (this.load.wasPaused) {
      this.load.wasPaused = false;
      this.progress.send(false);
    }
    this.progress.startHeartbeat();
  }

  /** The player ran out of data: the buffering controller decides whether that is a stall. */
  onWaiting(): void {
    this.buffering.waiting();
  }

  /** The player seeks: the buffering that follows belongs to the seek. */
  onSeeking(): void {
    this.buffering.seeking();
    this.freeze.reset();
  }

  onPause(): void {
    // The element's own pause event follows a pause made here: report once.
    if (this.stopped || this.outdated || this.load.wasPaused) return;
    this.buffering.paused();
    this.load.playing = false;
    this.load.wasPaused = true;
    this.viewerPaused = true;
    this.progress.send(true);
  }

  /** The stream played to its end: stop with the end position, then hand over. */
  onEnded(): void {
    if (this.stopped || this.outdated) return;
    this.buffering.interrupted();
    void this.stop();
    this.deps.onEnded();
  }

  /** A MediaError: a lost connection reconnects; any other failure replans for another route. */
  async onMediaError(failure: MediaFailure, classification?: string): Promise<void> {
    if (this.outdated) return;
    this.buffering.interrupted();
    await this.recovery.onMediaError(failure, classification);
  }

  /** A hidden document (the viewer left the app) pauses and reports at once. */
  private readonly onVisibility = (): void => {
    // The watchdog does not run while the page is hidden; it starts over when it is shown again.
    if (document.visibilityState === 'hidden') this.watchdog.clear();
    else this.watchdog.arm();
    if (document.visibilityState !== 'hidden') {
      this.shownAt = Date.now();
      return;
    }
    this.shownAt = null;
    if (this.stopped) return;
    // A room brings the player back into step after the return, and nothing else starts it.
    this.led?.hold();
    const engine = this.engine;
    if (!engine || engine.paused) return;
    engine.pause();
    this.onPause();
    // The pause above is the app's, not the viewer's: coming back continues what was playing.
    this.viewerPaused = false;
  };

  // --- What a viewer asks of the picture, and replans --------------------------------------------

  /**
   * Plays on, for a viewer. What the app does by itself (a hidden page, a load) stays the engine's.
   * In a room this, `pause` and `seekTo` only ask the room, which then leads the player.
   */
  async play(): Promise<void> {
    if (this.led) return this.led.lead?.play();
    await this.engine?.play();
  }

  /** Pauses, for a viewer; see `play`. */
  pause(): void {
    if (this.led) this.led.lead?.pause();
    else this.engine?.pause();
  }

  /**
   * Moves to a position on the source's timeline; the server moves the timeline when it must.
   * `skipped` is for a room, see `RoomLead`.
   */
  async seekTo(sourceSeconds: number | 'live', skipped?: SegmentKind): Promise<void> {
    if (this.source) return this.replanner.seekTo(this.source.seek(sourceSeconds));
    if (sourceSeconds === 'live') return;
    if (this.led) return this.led.lead?.seek(sourceSeconds, skipped);
    return this.replanner.seekTo(sourceSeconds);
  }

  /** Where the viewer's last seek wants to go while the room has not answered it, else null. */
  seekTarget(): number | null {
    return this.led?.lead?.seekTarget ?? null;
  }

  /**
   * Switches the audio and subtitle (an omitted subtitle means off); `kind` is what the viewer
   * picked. A subtitle pick, even a refused one, ends the settings' choice for this session; one
   * that comes before a plan is dropped and changes nothing. An audio pick, while the subtitle is
   * still the one the settings chose, chooses again for the new audio and sends the result with the
   * audio change, as Silo's web player does.
   */
  trackChange(selected: SelectedTracks, kind: 'audio' | 'subtitle'): Promise<ReplanResult> {
    const plan = this.plan;
    if (kind === 'subtitle') {
      if (plan) this.subtitleAuto = 'manual';
      this.subtitlePicks += 1;
    }
    if (this.subtitleAuto !== 'following' || !plan) return this.replanner.trackChange(selected);
    const wanted = this.resolveSubtitle(plan, selected.audio?.index);
    return this.automaticTrackChange(
      { ...(selected.audio ? { audio: selected.audio } : {}) },
      wanted,
    );
  }

  /**
   * A subtitle download for the playing file begins. The function this returns takes the id of the
   * stored subtitle once the server has it, and plays it: a `track_change` that changes nothing
   * brings the plan that lists it, because a track can only be picked by its place in the plan's
   * inventory (protocol §8), and then it is picked like any other. It resolves with the track that
   * plays, or null when that did not happen; a subtitle the viewer picked since the beginning stays.
   */
  subtitleDownload(): (storedId: string) => Promise<InventoryItem | null> {
    const picks = this.subtitlePicks;
    return async (storedId) => {
      if (this.failed) return null;
      await this.replanner.whenFree();
      const listed = await this.replanner.trackChange(this.plan!.selected_tracks);
      if (listed.kind !== 'applied') return null;
      await this.replanner.whenFree();
      const plan = this.plan!;
      const item = plan.subtitle.inventory.find(
        (track) => String(track.stored_subtitle_id) === storedId,
      );
      if (!item || picks !== this.subtitlePicks) return null;
      const picked = await this.trackChange(tracksForSubtitlePick(plan, item), 'subtitle');
      return picked.kind === 'applied' ? item : null;
    };
  }

  /** Switches to a quality label from the plan's `available_qualities` (or `auto`). */
  async qualityChange(label: string): Promise<ReplanResult> {
    // The viewer's pick: its pills go now; the answer and the kept estimate change when it is adopted.
    this.buffering.pickSent();
    const result = await this.replanner.qualityChange(label);
    if (result.kind === 'applied') this.buffering.pickApplied();
    else this.buffering.pickFailed();
    return result;
  }

  /** The viewer's answer to the buffering prompt or the undo pill, or its timeout. */
  bufferingAnswer(answer: BufferingAnswer): void {
    this.buffering.answer(answer);
  }

  /** The buffering offer with this id is on screen now. */
  bufferingShown(id: number): void {
    this.buffering.shown(id);
  }

  /** Any replan operation of the protocol; the result tells what happened. */
  replan(operation: ReplanOperation, options: ReplanOptions = {}): Promise<ReplanResult> {
    return this.replanner.replan(operation, options);
  }

  // --- Stop ----------------------------------------------------------------------------------

  /** Ends the session on the server with the final position. Safe to call more than once. */
  stop(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    this.closeControl();
    return this.endSession();
  }

  /** The stop sequence itself, which leaves the control channel as it is (see `endByServer`). */
  private endSession(): Promise<void> {
    this.stopped = true;
    this.clearTimers();
    this.progress.dropPending();
    // The final reading first, then the unload, then (later) the stop: see STOP_AFTER_UNLOAD_MS.
    const reading = this.sessionId && !this.held ? this.reading() : null;
    this.unload();
    if (!this.sessionId) return Promise.resolve();
    return this.stopSequence.send(this.sessionId, reading);
  }

  /** Everything that runs on a timer for the session that is over, a room's beat included. */
  private clearTimers(): void {
    this.led?.leave();
    this.buffering.dispose();
    this.progress.clearTimer();
    this.recovery.cancelWait();
    this.watchdog.disarm();
    this.freeze.clear();
  }

  // --- Control channel -----------------------------------------------------------------------

  /**
   * One channel per session id: the id changed (a restart, a replan that moved), so a new one, and
   * a room hears of it.
   */
  private syncControl(): void {
    if (this.control?.sessionId === this.sessionId) return;
    this.closeControl();
    const sessionId = this.sessionId;
    const channel = new ControlChannel({
      sessionId,
      url: controlSocketUrl(this.deps.baseUrl, sessionId),
      client: { name: CLIENT_NAME, version: __APP_VERSION__ },
      mint: () => mintTicket(this.deps.client, sessionId, this.server.id),
      createSocket: this.deps.controlSocket ?? ((url, protocols) => new WebSocket(url, protocols)),
      run: (command) => runCommand(command, this.controlActions),
      onPausedTimeout: () => this.sessionGone(true),
    });
    this.control = channel;
    channel.start();
    this.led?.attach(sessionId);
  }

  private closeControl(): void {
    this.control?.close();
    this.control = null;
  }

  private requireEngine(): PlayerEngine {
    if (!this.engine) throw new CommandRejected('player_not_ready');
    return this.engine;
  }

  /** What the server's commands do here: what the remote's keys do, through the same calls. */
  private readonly controlActions: CommandActions = {
    notice: (notice) => {
      this.noticeId += 1;
      this.deps.onNotice?.({ id: this.noticeId, ...notice });
    },
    pause: () => this.pause(),
    unpause: async () => {
      this.requireEngine();
      await this.play();
    },
    playPause: async () => {
      if (this.requireEngine().paused) await this.play();
      else this.pause();
    },
    seek: async (seconds) => {
      this.requireEngine();
      await this.seekTo(seconds);
    },
    end: (ending) => this.endByServer(ending),
  };

  /**
   * The server's stop or terminate: the normal stop sequence, with what the viewer is to see shown
   * at once (the video is unloaded by then). The channel stays up until the result is sent: the
   * promise resolves when the stop request is through, and the channel closes after its answer.
   */
  private async endByServer(ending: ServerEnding): Promise<void> {
    if (this.stopped) return;
    const sent = this.endSession();
    this.set({ kind: 'endedByServer', ...ending });
    await sent;
  }

  /** The screen is gone: end the session, and one still being started when it arrives. */
  dispose(): void {
    void this.stop();
    this.disposed = true;
    document.removeEventListener('visibilitychange', this.onVisibility);
  }
}

/** Library playback uses an ordinary resume policy and its own protocol instance. */
export class PlaybackController extends PlaybackProtocol {}
