// The React hook for one playback: it ties the lifetime of a PlaybackController (the protocol
// logic, in ./session) to a component and hands the screen its state and its player callbacks.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSilo } from '../app/SiloContext';
import type { ServerNotice } from './control/commands';
import type { PlayerEngine } from './engine/PlayerEngine';
import type { StartIntent } from './resume';
import type { PlayerRoom } from './room';
import type { BufferingMode } from './session/bufferingQuality';
import {
  NO_BUFFERING_VIEW,
  type BufferingAnswer,
  type BufferingView,
} from './session/BufferingManager';
import {
  PlaybackController,
  type ControllerDeps,
  type PlaybackProtocol,
} from './session/PlaybackController';
import type { SegmentKind } from './skip/segments';
import { SUBTITLE_DEFAULTS, type SubtitleDefaults } from './subtitleAuto';
import type { InventoryItem } from './menus/trackMenus';
import type {
  MediaFailure,
  PlayerReading,
  ReplanResult,
  SelectedTracks,
  SessionState,
} from './session/types';

export interface ProfileQuality {
  known: boolean;
  quality: string;
  /** The profile's `playback.max_bitrate_kbps`: sent on every start and replan; null = uncapped. */
  bandwidthCapKbps?: number | null;
  /** `playback.buffering_quality_mode`; absent = `always`. */
  bufferingMode?: BufferingMode;
  /** The server's settings know that key: the buffering request fields may be sent. */
  bufferingKnown?: boolean;
  /** `playback.subtitle_*` and `show_forced_subtitles`; absent = the contract defaults. */
  subtitle?: SubtitleDefaults;
}

const AUTO_PROFILE: ProfileQuality = { known: true, quality: 'auto' };

export interface PlaybackSession {
  state: SessionState;
  mediaError: MediaFailure | null;
  /** The latest message or notice the server sent over the control channel; null before any. */
  serverNotice: ServerNotice | null;
  /** From the resume prompt: start over (`0`) or at another position, as given. */
  choose(position: number): void;
  /** From the resume prompt: continue at the resume point, rewound. */
  resume(): void;
  /** From the paused-timeout notice: a new session of the same title at `position`, rewound. */
  continueAt(position: number): void;
  bindPlayer(read: (() => PlayerReading | null) | null): void;
  attachEngine(engine: PlayerEngine | null): void;
  /** The position on the source's timeline, for the screen's own display. */
  reading(): PlayerReading | null;
  /** See `PlaybackController.takeStart`. */
  takeStart(): number;
  onLoadedMetadata(): void;
  onPlaying(): void;
  onPause(): void;
  onWaiting(): void;
  onSeeking(): void;
  onEnded(): void;
  onMediaError(failure: MediaFailure): void;
  /** See `PlaybackController.play`. */
  play(): void;
  pause(): void;
  /** See `PlaybackController.seekTo`. */
  seekTo(sourceSeconds: number | 'live', skipped?: SegmentKind): Promise<void>;
  /** See `PlaybackController.seekTarget`. */
  seekTarget(): number | null;
  /** `kind` is what the viewer picked; see `PlaybackController.trackChange`. */
  trackChange(selected: SelectedTracks, kind: 'audio' | 'subtitle'): Promise<ReplanResult>;
  qualityChange(label: string): Promise<ReplanResult>;
  /** See `PlaybackController.subtitleDownload`. */
  subtitleDownload(): (storedId: string) => Promise<InventoryItem | null>;
  stop(): Promise<void>;
  /** What the buffering controller offers: the prompt, the undo pill and the notices. */
  buffering: BufferingView;
  bufferingAnswer(answer: BufferingAnswer): void;
  bufferingShown(id: number): void;
}

/**
 * `onEnded` runs when the stream played to its end and the session is stopped; the screen decides
 * what follows (leave, or the end screen of an episode).
 */
export function usePlaybackSession(
  contentId: string,
  intent?: StartIntent,
  onEnded?: () => void,
  /** The profile's preferred quality and whether its settings are settled; default `auto`, settled. */
  profile: ProfileQuality = AUTO_PROFILE,
  /** The room the title plays in, read once like the intent. */
  room?: Pick<PlayerRoom, 'join' | 'preparation' | 'replace'>,
): PlaybackSession {
  const [createSession] = useState(
    (): ProtocolFactory => (deps) => new PlaybackController({ ...deps, room }),
  );
  return useProtocolSession(contentId, intent, onEnded, profile, createSession);
}

type ProtocolFactory = (deps: ControllerDeps) => PlaybackProtocol;

/** Shared React binding; each playback owner supplies its own protocol session factory. */
export function useProtocolSession(
  contentId: string,
  intent: StartIntent | undefined,
  onEnded: (() => void) | undefined,
  profile: ProfileQuality,
  createSession: ProtocolFactory,
): PlaybackSession {
  const { client, baseUrl, session } = useSilo();
  const [state, setState] = useState<SessionState>({ kind: 'loading' });
  const [buffering, setBuffering] = useState<BufferingView>(NO_BUFFERING_VIEW);
  const [mediaError, setMediaError] = useState<MediaFailure | null>(null);
  const [serverNotice, setServerNotice] = useState<ServerNotice | null>(null);
  const controller = useRef<PlaybackProtocol | null>(null);
  const ended = useRef(onEnded);
  useEffect(() => {
    ended.current = onEnded;
  }, [onEnded]);
  // A start waits here until the profile's settings are settled; a settled answer never waits.
  const profileRef = useRef({ profile, waiters: [] as ((settled: ProfileQuality) => void)[] });
  useEffect(() => {
    const entry = profileRef.current;
    entry.profile = profile;
    if (profile.known) entry.waiters.splice(0).forEach((resolve) => resolve(profile));
  }, [profile]);
  const settled = useCallback(
    () =>
      profileRef.current.profile.known
        ? Promise.resolve(profileRef.current.profile)
        : new Promise<ProfileQuality>((resolve) => profileRef.current.waiters.push(resolve)),
    [],
  );
  const bandwidthCap = useCallback(() => profileRef.current.profile.bandwidthCapKbps ?? null, []);
  const bufferingSettings = useCallback(
    () => ({
      feature: profileRef.current.profile.bufferingKnown ?? false,
      mode: profileRef.current.profile.bufferingMode ?? 'always',
    }),
    [],
  );
  const profileQuality = useCallback(async () => (await settled()).quality, [settled]);
  const subtitleDefaults = useCallback(
    async () => (await settled()).subtitle ?? SUBTITLE_DEFAULTS,
    [settled],
  );

  useEffect(() => {
    const created = createSession({
      client,
      baseUrl,
      session,
      contentId,
      intent,
      profileQuality,
      subtitleDefaults,
      bandwidthCap,
      buffering: bufferingSettings,
      onBuffering: setBuffering,
      onNotice: setServerNotice,
      onState: setState,
      onMediaError: setMediaError,
      onEnded: () => ended.current?.(),
    });
    controller.current = created;
    void created.begin();
    return () => {
      created.dispose();
      controller.current = null;
    };
    // The intent is a plain value: its kind restarts the session, a new object of the same kind must not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    client,
    baseUrl,
    session,
    contentId,
    intent?.kind,
    createSession,
    profileQuality,
    subtitleDefaults,
    bandwidthCap,
    bufferingSettings,
  ]);

  const choose = useCallback((position: number) => void controller.current?.start(position), []);
  const resume = useCallback(() => void controller.current?.resume(), []);
  const continueAt = useCallback(
    (position: number) => void controller.current?.continueAt(position),
    [],
  );
  const bindPlayer = useCallback(
    (read: (() => PlayerReading | null) | null) => controller.current?.bindPlayer(read),
    [],
  );
  const attachEngine = useCallback(
    (engine: PlayerEngine | null) => controller.current?.attachEngine(engine),
    [],
  );
  const reading = useCallback(() => controller.current?.reading() ?? null, []);
  const takeStart = useCallback(() => controller.current?.takeStart() ?? 0, []);
  const onLoadedMetadata = useCallback(() => controller.current?.onLoadedMetadata(), []);
  const onPlaying = useCallback(() => controller.current?.onPlaying(), []);
  const onPause = useCallback(() => controller.current?.onPause(), []);
  const onWaiting = useCallback(() => controller.current?.onWaiting(), []);
  const onSeeking = useCallback(() => controller.current?.onSeeking(), []);
  const bufferingAnswer = useCallback(
    (answer: BufferingAnswer) => controller.current?.bufferingAnswer(answer),
    [],
  );
  const bufferingShown = useCallback((id: number) => controller.current?.bufferingShown(id), []);
  const onEnd = useCallback(() => controller.current?.onEnded(), []);
  const onMediaError = useCallback(
    (failure: MediaFailure) => void controller.current?.onMediaError(failure),
    [],
  );
  const play = useCallback(() => void controller.current?.play(), []);
  const pause = useCallback(() => controller.current?.pause(), []);
  const seekTo = useCallback(
    (sourceSeconds: number | 'live', skipped?: SegmentKind) =>
      controller.current?.seekTo(sourceSeconds, skipped) ?? Promise.resolve(),
    [],
  );
  const seekTarget = useCallback(() => controller.current?.seekTarget() ?? null, []);
  const trackChange = useCallback(
    (selected: SelectedTracks, kind: 'audio' | 'subtitle') =>
      controller.current?.trackChange(selected, kind) ??
      Promise.resolve<ReplanResult>({ kind: 'busy' }),
    [],
  );
  const qualityChange = useCallback(
    (label: string) =>
      controller.current?.qualityChange(label) ?? Promise.resolve<ReplanResult>({ kind: 'busy' }),
    [],
  );
  const subtitleDownload = useCallback(
    () => controller.current?.subtitleDownload() ?? (() => Promise.resolve(null)),
    [],
  );
  const stop = useCallback(() => controller.current?.stop() ?? Promise.resolve(), []);

  return useMemo(
    () => ({
      state,
      mediaError,
      serverNotice,
      choose,
      resume,
      continueAt,
      bindPlayer,
      attachEngine,
      reading,
      takeStart,
      onLoadedMetadata,
      onPlaying,
      onPause,
      onWaiting,
      onSeeking,
      onEnded: onEnd,
      onMediaError,
      play,
      pause,
      seekTo,
      seekTarget,
      trackChange,
      qualityChange,
      subtitleDownload,
      stop,
      buffering,
      bufferingAnswer,
      bufferingShown,
    }),
    [
      state,
      mediaError,
      serverNotice,
      choose,
      resume,
      continueAt,
      bindPlayer,
      attachEngine,
      reading,
      takeStart,
      onLoadedMetadata,
      onPlaying,
      onPause,
      onWaiting,
      onSeeking,
      onEnd,
      onMediaError,
      play,
      pause,
      seekTo,
      seekTarget,
      trackChange,
      qualityChange,
      subtitleDownload,
      stop,
      buffering,
      bufferingAnswer,
      bufferingShown,
    ],
  );
}
