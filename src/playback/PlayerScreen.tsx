import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { suspendWheel, useBackHandler, useKeyHandover } from '../app/nav';
import { Button, Screen } from '../app/ui';
import { useNotify } from '../app/notice';
import { useSilo } from '../app/SiloContext';
import { useLanguage, useT, type MessageKey } from '../i18n';
import { SubtitleAppearanceDialog } from '../features/settings/SubtitleAppearanceDialog';
import { useSubtitleProviders } from '../features/subtitleSearch/queries';
import { SubtitleSearchDialog } from '../features/subtitleSearch/SubtitleSearchDialog';
import {
  useProfileSetting,
  useProfileSettings,
  useServerKnowsSetting,
  type SettingValues,
} from '../features/settings/profileSettings';
import { PausedTimeoutNotice } from './PausedTimeoutNotice';
import { ServerEndedNotice } from './ServerEndedNotice';
import { ServerNoticeCard, useServerNoticeShown } from './ServerNotice';
import { BufferingPill } from './buffering/BufferingPill';
import { useBufferingPill } from './buffering/useBufferingPill';
import { HtmlVideoEngine } from './engine/HtmlVideoEngine';
import type { PlayerEngine } from './engine/PlayerEngine';
import { formatClock, redact } from './format';
import { AudioMenu } from './menus/AudioMenu';
import { ChaptersMenu } from './menus/ChaptersMenu';
import { EpisodesMenu } from './menus/EpisodesMenu';
import { JustSaidMenu } from './menus/JustSaidMenu';
import { textSubtitleLanguage, useJustSaid, type JustSaid } from './menus/justSaid';
import { currentChapter, routeOf, type Route } from './menus/info';
import { InfoColumn } from './menus/InfoColumn';
import { qualityLabel, qualityMenu } from './menus/qualityMenu';
import { SettingsMenu } from './menus/SettingsMenu';
import { useSubtitleDelay } from './menus/subtitleDelay';
import { SubtitlesMenu } from './menus/SubtitlesMenu';
import {
  audioChannelsBadge,
  audioRows,
  currentAudioIndex,
  subtitleRows,
  trackChoice,
  tracksForAudioPick,
  tracksForSubtitlePick,
  type InventoryItem,
  type TrackText,
} from './menus/trackMenus';
import {
  isPopover,
  MENU_ORDER,
  usePanelState,
  type OsdMenu,
  type PanelState,
  type PopoverMenu,
} from './menus/usePanelState';
import { useEpisodeNeighbours, type EpisodeNeighbours } from './episodes/useEpisodeNeighbours';
import { PlayerOsd } from './osd/PlayerOsd';
import { useEpisodeNaming, type CatalogItem } from '../ui/media';
import { bufferedUntil, SPINNER_DELAY_MS, SPINNER_MIN_MS, titleBlock } from './osd/timing';
import { useDelayedFlag } from './osd/useDelayedFlag';
import { usePlayerControls } from './osd/usePlayerControls';
import { useSeekTarget } from './osd/useSeekTarget';
import { useTrickplay } from './osd/useTrickplay';
import { PauseView } from './pause/PauseView';
import { usePauseView } from './pause/usePauseView';
import { useShuffleSource, type ShufflePlay } from './shuffle';
import { provenanceLine } from './skip/provenance';
import { SkipPillButton } from './skip/SkipPill';
import { useSkipPill } from './skip/useSkipPill';
import { PlayerSubtitles } from './subtitles/SubtitleOverlay';
import { EndBackdrop } from './upnext/EndBackdrop';
import { EndScreen } from './upnext/EndScreen';
import { useEpisodeSource, type NextTitle } from './upnext/nextSource';
import { useStartsByItself } from './upnext/startsByItself';
import { recordAutoAdvance, resetStillWatchingStreak } from './upnext/stillWatching';
import type { StartIntent } from './resume';
import type { PlayerRoom } from './room';
import { useSleepTimer, type SleepTimer, type SleepTimerControl } from './sleepTimer';
import { isHlsStream } from './engine/PlayerEngine';
import { authHeadersFor, mediaUrlWithToken } from './mediaUrl';
import { getTimeMode } from './timeDisplay';
import { trackPrefKey, useTrackPrefs, type TrackPrefWriter } from './trackPrefs';
import { useOnceWhen } from './useOnceWhen';
import { usePlaybackSession, type PlaybackSession } from './usePlaybackSession';
import type { Heading, MediaFacts, PreviewFacts, Plan, SessionFailure } from './session/types';

/** How long the hint about a quality that did not play stays on screen. */
export const QUALITY_NOTICE_MS = 4_000;
/** How long the notices about a downloaded subtitle and the sleep timer stay on screen. */
const PASSING_NOTICE_MS = 4_000;
/** How long the buffering notices ("Quality lowered", "can't go lower") stay on screen. */
export const BUFFERING_NOTICE_MS = 5_000;

const ROUTE_TEXT: Record<Route, MessageKey> = {
  direct: 'player.info.routeDirect',
  remux: 'player.info.routeRemux',
  transcode: 'player.info.routeTranscode',
};

const ERROR_TEXT: Record<SessionFailure, MessageKey> = {
  unsupported: 'player.error.unsupported',
  noFile: 'player.error.noFile',
  terminal: 'player.error.terminal',
  failed: 'player.error.failed',
  sessionEnded: 'player.error.sessionEnded',
};

export interface PlayerScreenProps {
  contentId: string;
  title: string;
  /** How to start; the default asks when there is something to resume. */
  intent?: StartIntent;
  onExit: () => void;
  /** Replaces the player with a recommended title's page. */
  onOpenDetail?: (itemId: string) => void;
  /** The stream played to its end and the session is stopped. Defaults to leaving the player. */
  onEnded?: () => void;
  /** The shuffle this title belongs to: it says what comes next, in place of the series. */
  shuffle?: ShufflePlay;
  /** The sleep timer the title before this one left running. */
  sleep?: SleepTimer;
  /**
   * Opens another title (the previous or next episode, a shuffle's next one) in this player's
   * place. `automatic` is set when nobody asked for it: the countdown of the end screen ran out, or
   * the profile skips the credits. `shuffle` is set when the title goes on with it, `sleep` while
   * a sleep timer runs.
   */
  onEpisode: (episode: {
    contentId: string;
    title: string;
    automatic?: true;
    shuffle?: ShufflePlay;
    sleep?: SleepTimer;
  }) => void;
  /**
   * This player was opened by an automatic start. Any other start is the viewer's and clears the
   * count of automatic advances in a row (the still-watching gate).
   */
  automatic?: boolean;
  /**
   * The room this title plays in. It says where the title starts, in place of `intent`, and leads
   * the player. Another file or another room needs a player of its own (a new `key`).
   */
  room?: PlayerRoom;
}

/**
 * The profile's settings as they hold in a room, as in Silo's web player: what would seek for
 * everybody, or change the quality, by itself asks instead.
 */
function settingsInRoom(values: SettingValues): SettingValues {
  const asks = <T extends string>(mode: T) => (mode === 'always' ? 'ask' : mode);
  return {
    ...values,
    'playback.intro_skip_mode': asks(values['playback.intro_skip_mode']),
    'playback.auto_skip_recap': false,
    'playback.auto_skip_credits': false,
    'playback.buffering_quality_mode': asks(values['playback.buffering_quality_mode']),
  };
}

/** Plays one title through the playback session: resume prompt, full-screen video, diagnostics. */
export function PlayerScreen({
  contentId,
  title,
  intent,
  shuffle,
  sleep: carriedSleep,
  onExit,
  onOpenDetail = onExit,
  onEnded,
  onEpisode,
  automatic = false,
  room,
}: PlayerScreenProps) {
  const t = useT();
  const { session: auth } = useSilo();
  const panel = usePanelState();
  useEffect(() => {
    if (!automatic) resetStillWatchingStreak();
  }, [automatic]);
  // The session has shown its first frame. It lives here, above the playing view: a reload of the
  // stream (a replan, a seek that needs a new stream) mounts a new view, and the keys must not
  // go dead until a frame plays again (a paused reload never plays one).
  const [started, setStarted] = useState(false);
  const markStarted = useCallback(() => setStarted(true), []);
  const popoverOpen = isPopover(panel.open);
  // A start with no quality of its own sends the profile's preferred one, once it is known.
  const ownSettings = useProfileSettings();
  const profileSettings = room
    ? { ...ownSettings, values: settingsInRoom(ownSettings.values) }
    : ownSettings;
  const preferredQuality = profileSettings.values['playback.preferred_quality'];
  const bandwidthCapKbps = profileSettings.values['playback.max_bitrate_kbps'];
  const bufferingMode = profileSettings.values['playback.buffering_quality_mode'];
  // "Show Next Up": when the end screen comes. Off: none, and an episode's end closes the player,
  // while a shuffle still asks at the end of the stream. On: `nextUpSeconds` before the end (0:
  // only at the end of the stream).
  const nextUpEnabled = profileSettings.values['playback.next_up_enabled'];
  const nextUpSeconds = profileSettings.values['playback.next_up_prompt_seconds'];
  // A server whose settings do not know the key runs `always` and gets no buffering fields.
  const bufferingKnown = useServerKnowsSetting('playback.buffering_quality_mode');
  // The fallback for a title whose watch data stores no subtitle settings of its own.
  const subtitleMode = profileSettings.values['playback.subtitle_mode'];
  const subtitleLanguage = profileSettings.values['playback.subtitle_language'];
  const showForced = profileSettings.values['playback.show_forced_subtitles'];
  const profile = useMemo(
    () => ({
      known: profileSettings.known,
      quality: preferredQuality,
      bandwidthCapKbps,
      bufferingMode,
      bufferingKnown,
      subtitle: { mode: subtitleMode, language: subtitleLanguage, showForced },
    }),
    [
      profileSettings.known,
      preferredQuality,
      bandwidthCapKbps,
      bufferingMode,
      bufferingKnown,
      subtitleMode,
      subtitleLanguage,
      showForced,
    ],
  );
  // A title with something to follow it (an episode, or any title of a shuffle) that played to its
  // end is the end screen's, or, with Show Next Up off, closes the player; anything else leaves.
  const [ended, setEnded] = useState(false);
  const hasSource = useRef(false);
  const handleEnded = useCallback(() => {
    if (hasSource.current) setEnded(true);
    else (onEnded ?? onExit)();
  }, [onEnded, onExit]);
  const playback = usePlaybackSession(
    contentId,
    room ? { kind: 'room', fileId: room.fileId, position: room.position } : intent,
    handleEnded,
    profile,
    room,
  );
  const { state, stop } = playback;
  const ready = state.kind === 'ready' ? state : null;
  // What follows a title in a room is the room's to say.
  const isEpisode = !room && ready?.media.isEpisode === true;
  const followed = shuffle !== undefined || isEpisode;
  useLayoutEffect(() => {
    hasSource.current = followed;
  });
  // The end screen: from the moment Show Next Up names, or when the stream ended before that was
  // noticed (which is also the only moment of "At the end"). The early moment brings the stream's
  // length with it, which the countdown needs; 0 until then.
  const [streamLength, setStreamLength] = useState(0);
  // The early moment brings the end screen up once at most: the trigger is used up when the viewer
  // went back from the mini player to the picture. The end of the stream still brings it up.
  const [triggerUsed, setTriggerUsed] = useState(false);
  const asksAtEnd = nextUpEnabled || shuffle !== undefined;
  const postRoll = (ended && asksAtEnd) || (streamLength > 0 && !triggerUsed);
  // The player has its own keys; the wheel would only press Up and Down there. An open menu is a
  // list like any other, and so is the end screen, so the wheel moves their focus while they show.
  const wheelFree = popoverOpen || postRoll;
  useEffect(() => (wheelFree ? undefined : suspendWheel()), [wheelFree]);
  const returnToPicture = useCallback(() => setTriggerUsed(true), []);
  const { reading } = playback;
  const secondsLeft = useCallback(
    () => streamLength - (reading()?.position ?? 0),
    [streamLength, reading],
  );
  // The next and previous episode, read here so a reloaded stream and the end screen share them. A
  // shuffle takes the place of the series' order.
  const seriesId = isEpisode && !shuffle ? ready?.media.seriesId : undefined;
  const neighbours = useEpisodeNeighbours(
    seriesId,
    ready?.heading?.seasonNumber ?? 0,
    ready?.heading?.episodeNumber ?? 0,
  );
  // The sleep timer goes with the player from title to title. It is carried only while its moment is
  // still to come: the end of this title, once reached, turns it off, and so does a viewer who goes
  // on after the time was up.
  const sleep = useSleepTimer(carriedSleep);
  const startsByItself = useStartsByItself(sleep.holds);
  const nextSleep = ended && sleep.timer === 'end' ? undefined : sleep.timer;
  // The session ends as Back ends it; the host swaps this entry for the title, which starts by the
  // resume rule (from the beginning in a shuffle) with no tracks carried over.
  const startEpisode = useCallback(
    (target: { contentId: string; title: string }, byItself: boolean, inShuffle?: ShufflePlay) => {
      void stop();
      if (byItself) recordAutoAdvance();
      onEpisode({
        contentId: target.contentId,
        title: target.title,
        automatic: byItself ? true : undefined,
        shuffle: inShuffle,
        sleep: nextSleep,
      });
    },
    [stop, onEpisode, nextSleep],
  );
  const leave = useCallback(() => {
    void stop();
    onExit();
  }, [stop, onExit]);
  const openSimilar = useCallback(
    (item: CatalogItem) => {
      void stop();
      onOpenDetail(item.content_id);
    },
    [stop, onOpenDetail],
  );
  const episodeSource = useEpisodeSource(neighbours, ready?.heading ?? null);
  const { playNext: playNextOfShuffle, ...shuffleSource } = useShuffleSource(
    shuffle,
    contentId,
    postRoll,
    (item, byItself) =>
      startEpisode({ contentId: item.content_id, title: item.title }, byItself, shuffle),
    leave,
  );
  const source = shuffle ? shuffleSource : episodeSource;
  // The subtitle delay and the track saves live here, above the playing view: a track change may
  // reload the stream and mount a new view while a write is still due.
  const subtitleDelay = useSubtitleDelay();
  const trackPrefs = useTrackPrefs();
  const token = auth.get()?.accessToken;
  // A view that mounted for a pick that closed its menu has taken the arrival by now.
  const settlePanel = panel.settle;
  useEffect(() => settlePanel());

  // The hint for a quality change that went back to the quality before. It lives here, above the
  // playing view, which is mounted anew for every load (the fallback is one).
  const fallbacks = state.kind === 'ready' ? state.qualityFallbacks : 0;
  const [notice, setNotice] = useState(false);
  const seenFallbacks = useRef(0);
  useEffect(() => {
    if (fallbacks <= seenFallbacks.current) return undefined;
    seenFallbacks.current = fallbacks;
    setNotice(true);
    const handle = setTimeout(() => setNotice(false), QUALITY_NOTICE_MS);
    return () => clearTimeout(handle);
  }, [fallbacks]);

  // The buffering controller's notices, with the same reason as above to live here.
  const bufferingNotice = playback.buffering.notice;
  const [goneNotice, setGoneNotice] = useState(0);
  const noticeId = bufferingNotice?.id ?? 0;
  useEffect(() => {
    if (noticeId === 0) return undefined;
    const handle = setTimeout(() => setGoneNotice(noticeId), BUFFERING_NOTICE_MS);
    return () => clearTimeout(handle);
  }, [noticeId]);
  const shownNotice = bufferingNotice && bufferingNotice.id !== goneNotice ? bufferingNotice : null;
  // Asked here and not in the playing view, which every load mounts anew.
  const searchOffered = useSubtitleProviders();
  // The end screen covers the menu, so nothing is read for it then.
  const justSaid = useJustSaid(panel.open === 'justSaid' && !postRoll);
  const notify = useNotify();
  // A downloaded subtitle does not play (the new plan lacks it, or the viewer picked another one),
  // or its download failed after the dialog was closed; or the sleep timer has paused playback.
  const [passingNotice, setPassingNotice] = useState<MessageKey | null>(null);
  useEffect(() => {
    if (!passingNotice) return undefined;
    const handle = setTimeout(() => setPassingNotice(null), PASSING_NOTICE_MS);
    return () => clearTimeout(handle);
  }, [passingNotice]);
  const passing = room?.notice ?? (passingNotice && t(passingNotice));
  const noticeSlept = useCallback(
    () => setPassingNotice('player.sleep.paused'),
    [setPassingNotice],
  );
  // A message from the server; like the notices above it outlives the playing view.
  const serverNoticeShown = useServerNoticeShown(playback.serverNotice);
  // A server end that carries nothing to read (no administrator, no message) leaves as Back does.
  const silentEnd = state.kind === 'endedByServer' && !state.admin && state.message === null;
  useOnceWhen(silentEnd, leave);
  // An episode that ends with Show Next Up off starts nothing and leaves as the end screen's Close does.
  useOnceWhen(ended && !asksAtEnd, leave);
  // The server ended a session that was paused for too long: nothing plays that the timer could pause,
  // and it must not pause what the viewer continues later.
  useOnceWhen(sleep.due && state.kind === 'pausedTimeout', () => sleep.choose(undefined));

  const passingLine = passing ? (
    <p
      className="player-notice player-passing-notice"
      role="status"
      // Where a pause brings up its view, it gives way.
      data-top={room?.notice !== undefined || passingNotice === 'player.sleep.paused'}
    >
      {passing}
    </p>
  ) : null;

  // What has gone wrong is said once nothing covers it, as it takes the focus.
  if (state.kind === 'loading' || state.kind === 'starting' || (room?.covered && !ready))
    return (
      <>
        <LoadingView text={room?.cue} onExit={onExit} />
        {room?.notice === undefined ? null : passingLine}
      </>
    );

  if (state.kind === 'prompt') {
    return (
      <Screen title={title} onBack={onExit} testId="resume-prompt">
        <Button focusKey="resume" autoFocus onClick={() => playback.resume()}>
          {t('player.resumeFrom', { time: formatClock(state.positionSeconds) })}
        </Button>
        <Button focusKey="start-over" onClick={() => playback.choose(0)}>
          {t('player.startOver')}
        </Button>
      </Screen>
    );
  }

  if (state.kind === 'pausedTimeout') {
    return (
      <PausedTimeoutNotice
        title={title}
        position={state.position}
        onContinue={() => playback.continueAt(state.position)}
        onExit={onExit}
      />
    );
  }

  if (state.kind === 'endedByServer') {
    // Nothing is drawn for a silent end: the effect above has left already.
    return silentEnd ? null : (
      <ServerEndedNotice
        admin={state.admin}
        title={state.title}
        message={state.message}
        onExit={onExit}
      />
    );
  }

  if (state.kind === 'error') {
    const route = state.plan ? routeOf(state.plan.delivery) : null;
    const details = [
      route ? t(ROUTE_TEXT[route]) : '-',
      playback.mediaError ? String(playback.mediaError.code) : (state.code ?? '-'),
      state.sessionId ? state.sessionId.slice(0, 8) : '-',
    ].join(' · ');
    return (
      <Screen title={title} onBack={onExit} testId="player-error">
        <p role="alert" className="error">
          {t(ERROR_TEXT[state.reason])}
        </p>
        {state.message ? <p>{redact(state.message, [token, state.mediaUrl])}</p> : null}
        {/* The route, the error's code and a short session id: enough to tell a report apart. */}
        <p className="player-error-details" data-testid="player-error-details">
          {redact(details, [token, state.mediaUrl])}
        </p>
        <Button focusKey="player-back" autoFocus onClick={onExit}>
          {t('player.back')}
        </Button>
      </Screen>
    );
  }

  return (
    <>
      <PlayingView
        key={state.loadId}
        plan={state.plan}
        mediaUrl={state.mediaUrl}
        nativeHls={state.nativeHls}
        autoplay={state.autoplay}
        heading={state.heading}
        previews={state.previews}
        media={state.media}
        quality={state.quality}
        settings={profileSettings}
        room={room}
        activeQualityFeature={state.activeQualityFeature}
        panel={panel}
        subtitleDelay={subtitleDelay}
        trackPrefs={trackPrefs}
        searchOffered={searchOffered}
        justSaid={justSaid}
        onSubtitleNotice={(key) => {
          setPassingNotice(key);
          // The app's notice is quiet over the player; it shows when the viewer has left it.
          notify(t(key));
        }}
        sleep={sleep}
        onSlept={noticeSlept}
        startsByItself={startsByItself}
        started={started}
        onStarted={markStarted}
        contentId={contentId}
        title={title}
        token={token}
        playback={playback}
        seriesId={seriesId}
        neighbours={neighbours}
        next={source.next}
        postRoll={postRoll}
        ended={ended}
        nextUpSeconds={followed && nextUpEnabled ? nextUpSeconds : 0}
        onPostRoll={setStreamLength}
        leave={leave}
        startEpisode={startEpisode}
      />
      {notice && !postRoll ? (
        <p className="player-notice" role="status" data-testid="player-quality-notice">
          {t('player.menu.quality.unavailable')}
        </p>
      ) : null}
      {postRoll ? null : passingLine}
      {shownNotice && !postRoll ? (
        <p className="player-notice" role="status" data-testid="player-buffering-notice">
          {t(
            shownNotice.kind === 'cantLower'
              ? 'player.buffering.cantLower'
              : 'player.buffering.lowered',
          )}
        </p>
      ) : null}
      {postRoll ? (
        <EndScreen
          seriesId={state.media.seriesId}
          onOpenSimilar={seriesId ? openSimilar : undefined}
          source={source}
          ended={ended}
          startsByItself={startsByItself}
          secondsLeft={secondsLeft}
          onPlayNext={(byItself) => {
            if (shuffle) playNextOfShuffle(byItself);
            // Narrowing only: the screen offers Play now only with a next episode.
            else if (neighbours.next) startEpisode(neighbours.next, byItself);
          }}
          onPlayItem={(item) =>
            startEpisode({ contentId: item.content_id, title: item.title }, false)
          }
          onReturn={returnToPicture}
          onClose={leave}
        />
      ) : null}
      <ServerNoticeCard notice={playback.serverNotice} shown={serverNoticeShown} />
    </>
  );
}

/**
 * What answers a click itself: the controls, the open panels and the prompts. Any other click
 * inside the player lands on the picture, whichever layer of the overlay it hit.
 */
const OWN_CLICK =
  'button, [role="slider"], .player-popover, .player-info, .player-buffering, .dialog-backdrop';

/**
 * The centred spinner both loading views show, so the hand-over from one to the other is invisible.
 * `text` says what is waited for when it is not the stream.
 */
function LoadingCue({ text }: { text: string | undefined }) {
  const t = useT();
  return (
    <p className="player-cue loading" role="status" data-testid="player-cue">
      <span className="spinner" aria-hidden="true" />
      {text ?? t('player.loading')}
    </p>
  );
}

/** While the session starts: the black player layer with the cue, as the playing view waits. */
function LoadingView({ text, onExit }: { text: string | undefined; onExit: () => void }) {
  // Back leaves, as on any screen.
  useBackHandler(onExit);
  return (
    <div className="player" data-testid="player-loading">
      <LoadingCue text={text} />
    </div>
  );
}

function PlayingView({
  plan,
  mediaUrl,
  nativeHls,
  autoplay,
  heading,
  previews,
  media,
  quality,
  settings,
  room,
  activeQualityFeature,
  panel,
  subtitleDelay,
  trackPrefs,
  searchOffered,
  justSaid,
  onSubtitleNotice,
  sleep,
  onSlept,
  startsByItself,
  started,
  onStarted,
  contentId,
  title,
  token,
  playback,
  seriesId,
  neighbours,
  next,
  postRoll,
  ended,
  nextUpSeconds,
  onPostRoll,
  leave,
  startEpisode,
}: {
  plan: Plan;
  mediaUrl: string;
  nativeHls: boolean;
  autoplay: boolean;
  heading: Heading | null;
  previews: PreviewFacts;
  media: MediaFacts;
  quality: string;
  /** The profile's settings as they hold here. */
  settings: { values: SettingValues; known: boolean };
  room: PlayerRoom | undefined;
  activeQualityFeature: boolean;
  panel: PanelState;
  subtitleDelay: ReturnType<typeof useSubtitleDelay>;
  trackPrefs: TrackPrefWriter;
  /** The server can search its subtitle providers. */
  searchOffered: boolean;
  justSaid: JustSaid;
  /** Says what became of a download that does not play. */
  onSubtitleNotice(key: MessageKey): void;
  sleep: SleepTimerControl;
  /** The sleep timer has paused playback. */
  onSlept(): void;
  /** The next title may start with nobody asking for it. */
  startsByItself: boolean;
  started: boolean;
  onStarted(): void;
  contentId: string;
  title: string;
  token: string | undefined;
  playback: PlaybackSession;
  /** The series whose episodes the player lists; undefined for a movie and in a shuffle. */
  seriesId: string | undefined;
  neighbours: EpisodeNeighbours;
  /** What the end screen offers: its picture is the background. */
  next: NextTitle | null;
  /** The end screen is up: it has the keys, and the corner pills give way. */
  postRoll: boolean;
  /** The stream has played to its end: the mini player of the end screen fades out. */
  ended: boolean;
  /** The end screen comes this many seconds before the end; 0: never before the end of the stream. */
  nextUpSeconds: number;
  /** The playhead is inside the last `nextUpSeconds` of a stream this long. */
  onPostRoll(streamLength: number): void;
  leave(): void;
  /** Stops this session and opens an episode in its place; `byItself` for an automatic start. */
  startEpisode(target: { contentId: string; title: string }, byItself: boolean): void;
}) {
  const t = useT();
  const lang = useLanguage();
  const { baseUrl, session } = useSilo();
  const {
    attachEngine,
    reading,
    takeStart,
    onLoadedMetadata,
    onPlaying,
    onPause,
    onWaiting,
    onSeeking,
    onEnded,
    onMediaError,
    play,
    pause: pausePlayback,
    mediaError,
  } = playback;
  const { seek, target: seekTarget } = useSeekTarget(playback);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const [engine, setEngine] = useState<PlayerEngine | null>(null);
  const engineRef = useRef<PlayerEngine | null>(null);
  // `showing`: a frame is on screen now; `started`: the first frame has played.
  const [showing, setShowing] = useState(false);
  // No frame has been decoded in this load yet: the picture is black, whatever the view before it.
  const [framed, setFramed] = useState(false);
  const [paused, setPaused] = useState(!autoplay);
  // Nothing has been shown before this load: the keys wait for its first frame.
  const [firstLoad] = useState(!started);
  const [position, setPosition] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const skipBack = useProfileSetting('player.video_skip_back_seconds').value;
  const skipForward = useProfileSetting('player.video_skip_forward_seconds').value;
  const timeFormat = useProfileSetting('ui.time_format').value;
  // The device's choice, read when the player opens.
  const [timeMode] = useState(getTimeMode);
  // The appearance dialog over the player; the Subtitles menu under it stays open, so the overlay
  // stays up and the video keeps playing.
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  // The subtitle search, over the player in the same way.
  const [searchOpen, setSearchOpen] = useState(false);
  const knowsAppearance = useServerKnowsSetting('playback.subtitle_appearance');
  const total = plan.source.duration_seconds;
  const popoverOpen = isPopover(panel.open);

  // The menu buttons the playing file has something for, in the order of the row. Audio needs a
  // choice between tracks; Subtitles has the delay besides the tracks, so any subtitle is enough,
  // and the search finds one where there is none. The gear always has the sleep timer, which a room
  // does not offer.
  const qualities = useMemo(
    () => qualityMenu(plan, quality, activeQualityFeature),
    [plan, quality, activeQualityFeature],
  );
  const inRoom = room !== undefined;
  const sleepOffered = !inRoom;
  const hasSettings = sleepOffered || qualities !== null;
  const hasEpisodes = seriesId !== undefined;
  const hasChapters = previews.chapters.length > 0;
  const justSaidOffered = justSaid.offered && (media.isMovie === true || media.isEpisode);
  const [hasJustSaid, setHasJustSaid] = useState(justSaidOffered);
  const hasAudio = media.audioTracks.length > 1;
  const hasSubtitles = searchOffered || plan.subtitle.inventory.length > 0;
  const menus = useMemo(() => {
    const present: Record<OsdMenu, boolean> = {
      episodes: hasEpisodes,
      audio: hasAudio,
      chapters: hasChapters,
      justSaid: hasJustSaid,
      subtitles: hasSubtitles,
      settings: hasSettings,
      people: inRoom,
      info: true,
    };
    return MENU_ORDER.filter((id) => present[id]);
  }, [hasEpisodes, hasAudio, hasSubtitles, hasChapters, hasJustSaid, hasSettings, inRoom]);
  // A menu the new stream has nothing for (its chapters or choices are gone) closes.
  const hidePanel = panel.hide;
  useEffect(() => {
    if (panel.open && !menus.includes(panel.open)) hidePanel();
  }, [panel.open, menus, hidePanel]);

  // The element is rendered here; everything that controls playback goes through its engine.
  const setRef = useCallback(
    (element: HTMLVideoElement | null) => {
      setVideo(element);
      if (element) {
        const created = new HtmlVideoEngine(element);
        engineRef.current = created;
        attachEngine(created);
        setEngine(created);
      } else {
        // The controller takes the last position first, then the decoder is freed.
        attachEngine(null);
        engineRef.current?.release();
        engineRef.current = null;
        setEngine(null);
      }
    },
    [attachEngine],
  );

  // The episode buttons, as the web player has them: with at least one neighbour both slots are
  // reserved and the missing one is a spacer; with none (a movie, or the season lists not in yet
  // or failed) there are no slots. Only an episode has neighbours: another title of a series
  // (an extra) may carry the series id too.
  const episodes =
    neighbours.previous || neighbours.next
      ? { previous: neighbours.previous !== null, next: neighbours.next !== null }
      : null;
  const openEpisode = (which: 'previous' | 'next') => {
    const target = neighbours[which];
    // Narrowing only: a slot without a neighbour is a spacer, which cannot be pressed.
    if (!target) return;
    startEpisode(target, false);
  };

  const nextEpisode = neighbours.next;
  const duration = total ?? (video && Number.isFinite(video.duration) ? video.duration : 0);
  const buffering = !showing && !paused;
  // What a viewer takes for paused. In a room the picture can stand while it gets into step.
  const stands = room ? room.paused : paused;
  // The pill waits for the first frame and for the profile's values, so a mode that skips by
  // itself is never taken for "ask" while the settings are still loading.
  const skip = useSkipPill({
    enabled: started && settings.known && room?.canSeek !== false,
    segments: previews.segments,
    position,
    duration,
    introMode: settings.values['playback.intro_skip_mode'],
    autoSkipRecap: settings.values['playback.auto_skip_recap'],
    autoSkipCredits: settings.values['playback.auto_skip_credits'],
    seekTo: seek,
    startNext: nextEpisode && ((byItself) => startEpisode(nextEpisode, byItself)),
    startsByItself: startsByItself && settings.values['playback.next_up_enabled'],
  });
  // The buffering prompt or undo pill takes the skip pill's corner once the skip pill is gone,
  // and the end screen takes everything.
  const skipPill = postRoll ? null : skip.pill;
  // A pill only shows once the profile's values are known, so the two switches are settled here.
  const skipProvenance = skipPill
    ? provenanceLine(
        skipPill.provenance,
        {
          showConfidence: settings.values['playback.show_marker_confidence'],
          showSource: settings.values['playback.show_marker_source'],
        },
        t,
      )
    : null;
  const skipShowing = skipPill !== null && !popoverOpen;
  const bufferingOffer = playback.buffering.offer;
  const bufferingPill = useBufferingPill({
    offer: bufferingOffer,
    slotFree: started && !skipShowing && !postRoll && !popoverOpen,
    paused,
    answer: playback.bufferingAnswer,
    shown: playback.bufferingShown,
  });
  // The moment Show Next Up names brings up the end screen; 0 seconds is the end of the stream
  // alone, or a title with nothing to follow it. While the end screen shows, its count needs the
  // length wherever the playhead is: a stream can turn out longer than it was.
  const stretch = postRoll ? Infinity : nextUpSeconds;
  const remaining = duration - position;
  const lastStretch =
    stretch > 0 && started && position > 0 && remaining >= 0 && remaining <= stretch;
  useEffect(() => {
    if (lastStretch) onPostRoll(duration);
  }, [lastStretch, onPostRoll, duration]);
  const { due: sleepDue, choose: chooseSleep } = sleep;
  const covered = postRoll || room?.covered === true;
  // Null: the controls have the keys. The subtitle search reports its own coming and going.
  useKeyHandover(covered ? 'end' : appearanceOpen ? 'appearance' : panel.open);
  const controls = usePlayerControls({
    engine: room ?? engine,
    started,
    locked: covered || searchOpen,
    paused: stands,
    buffering,
    position,
    duration,
    read: () => reading()?.position ?? null,
    play: () => {
      if (sleepDue) chooseSleep(undefined);
      play();
    },
    pause: pausePlayback,
    seekTo: seek,
    seekTarget: room && seekTarget,
    leave,
    skipBackSeconds: skipBack,
    skipForwardSeconds: skipForward,
    menus,
    episodes,
    onEpisode: openEpisode,
    panel: {
      ...panel,
      show: (menu) => {
        if (menu === 'justSaid') {
          justSaid.look({
            contentId,
            fileId: media.fileId,
            at: Math.floor(reading()?.position ?? 0),
            language: textSubtitleLanguage(plan),
          });
        }
        panel.show(menu);
      },
    },
    pill:
      skipPill !== null || !bufferingPill.visible
        ? {
            shown: skipPill !== null,
            // The skip pill holds the focus for as long as it shows, so OK skips the whole segment.
            holdsFocus: skipPill !== null,
            appeared: skipPill !== null ? skip.key : null,
            activate: skip.activate,
            dismiss: skip.dismiss,
          }
        : {
            shown: true,
            // The prompt holds the focus for its whole 15 s, not only for the first seconds.
            holdsFocus: true,
            activate: bufferingPill.activate,
            dismiss: () => {
              bufferingPill.dismiss();
              return true;
            },
            move: bufferingPill.move,
          },
  });
  // The sleep timer's time is up. It pauses as the viewer's press does, which needs a picture: a
  // load that has none yet has nothing to pause. That turns it off, except under the end screen,
  // where it goes on holding what comes next. When playback is paused already, the viewer's Play
  // turns it off (`play` above) and nothing else: after the Home key the TV plays on by itself.
  useEffect(() => {
    if (!sleepDue || paused || !showing) return;
    pausePlayback();
    onSlept();
    if (!postRoll) chooseSleep(undefined);
  }, [sleepDue, paused, postRoll, showing, pausePlayback, chooseSleep, onSlept]);
  // What covers the player takes the bar's place; the controls alone would keep it up, in a pause for good.
  const barUp = controls.visible && !covered;
  // The button comes only while the bar is away: in front of the viewer it would push its neighbours
  // aside, and with them the one that has the focus.
  if (justSaidOffered !== hasJustSaid && !barUp) setHasJustSaid(justSaidOffered);

  // Back goes through the screen stack like everywhere else; the controls decide what it does.
  useBackHandler(covered ? leave : controls.back);

  // A plan on the same stream may bring another `autoplay`: the effect below must not run again for
  // it, because that would load the source anew.
  const autoplayRef = useRef(autoplay);
  useLayoutEffect(() => {
    autoplayRef.current = autoplay;
  }, [autoplay]);

  // Subscribed before the source is set, so no early event is missed.
  const hls = isHlsStream(plan.stream);
  useLayoutEffect(() => {
    if (!engine) return;
    // The TV fires `playing` while the start position is still being sought, before any frame of
    // it exists. Such a `playing` waits: the frame counts at the next one that fires outside a
    // seek, or, when the data is already there and none comes, at the first moved clock after
    // the seek (`seekEnd` is where the seek ended; `swallowed` says a `playing` is being waited for).
    let swallowed = false;
    let seekEnd: number | null = null;
    const frame = () => {
      swallowed = false;
      setShowing(true);
      setFramed(true);
      onStarted();
      setPaused(false);
      onPlaying();
    };
    // A paused load (no autoplay) never plays a frame: its first decoded one counts as shown, so
    // there is no spinner and the keys work. Of a first load, which only a room pauses, it is the
    // one where the start seek has landed.
    let stands = false;
    const stand = () => {
      stands = false;
      // A room may have paused it after this view was mounted to play.
      setPaused(engine.paused);
      setShowing(true);
      setFramed(true);
      onStarted();
    };
    const off = [
      engine.on('loadedmetadata', onLoadedMetadata),
      engine.on('playing', () => {
        if (engine.seeking) {
          swallowed = true;
          return;
        }
        frame();
      }),
      engine.on('seeked', () => {
        seekEnd = engine.currentTime;
        if (stands) stand();
      }),
      engine.on('loadeddata', () => {
        // From here the controller's reading is the attempt's start, so the time and the scrubber
        // show where this load begins instead of 0:00 until playback resumes.
        setPosition(reading()?.position ?? 0);
        if (autoplayRef.current) return;
        if (firstLoad && engine.seeking) stands = true;
        else stand();
      }),
      engine.on('waiting', () => {
        setShowing(false);
        onWaiting();
      }),
      engine.on('seeking', onSeeking),
      engine.on('pause', () => {
        // The pause that comes with the end of the stream is not the viewer's.
        if (engine.ended) return;
        setPaused(true);
        onPause();
      }),
      engine.on('ended', onEnded),
      engine.on('timeupdate', () => {
        const now = reading()?.position ?? 0;
        setPosition(now);
        setBufferedEnd(bufferedUntil(engine.buffered, engine.currentTime, now));
        if (
          swallowed &&
          seekEnd !== null &&
          !engine.seeking &&
          !engine.paused &&
          engine.currentTime !== seekEnd
        ) {
          frame();
        }
      }),
      engine.on('error', () => {
        setShowing(false);
        const error = engine.error;
        onMediaError({ code: error?.code ?? 0, message: error?.message ?? '' });
      }),
    ];
    // hls.js authenticates with headers read per request; the native player needs the token in
    // the URL (a media element cannot send headers), built only if that path is taken.
    engine.setSource(
      mediaUrl,
      hls
        ? {
            hls,
            nativeHls,
            headers: (url) => authHeadersFor(url, baseUrl, session.get()),
            nativeUrl: () => mediaUrlWithToken(mediaUrl, baseUrl, session.get()?.accessToken),
            startAt: takeStart,
          }
        : { hls },
    );
    return () => off.forEach((unsubscribe) => unsubscribe());
  }, [
    engine,
    mediaUrl,
    hls,
    nativeHls,
    baseUrl,
    session,
    reading,
    takeStart,
    firstLoad,
    onStarted,
    onLoadedMetadata,
    onPlaying,
    onPause,
    onWaiting,
    onSeeking,
    onEnded,
    onMediaError,
  ]);

  // Read once per file, only when the server and this file's version both offer previews.
  const trickplay = useTrickplay(contentId, previews.fileId, previews.trickplay);
  // Before the first frame of a load the flag is on from the first render, so the cue comes with
  // no delay: the loading view showed it already and the black picture has nothing else to say, a
  // paused load included. A stall after a frame waits for the delay.
  const cue = useDelayedFlag(buffering || !framed, SPINNER_DELAY_MS, SPINNER_MIN_MS);
  // The menus, Info and the preview card of a seek stand where the pause view does: it gives way.
  // In a small window (player-pause.css) a pill does too; in a large one it only stands over the
  // last of the cast.
  const pillShowing = skipShowing || bufferingPill.visible;
  const pause = usePauseView({
    contentId,
    seriesId: media.isEpisode ? media.seriesId : undefined,
    singleEpisode: neighbours.singleEpisode,
    framed,
    paused: stands,
    free: barUp && panel.open === null && !room?.cue && !(pillShowing && window.innerWidth <= 1600),
    seeking: controls.scrub !== null || controls.skipPending,
  });
  const nameEpisode = useEpisodeNaming();
  const block = titleBlock(heading, title, media.year, t, nameEpisode, neighbours.lastNumber);
  const qualityInUse = qualities ? qualityLabel(qualities, quality) : null;

  const trackText: TrackText = {
    unknown: (n) => t('player.menu.track.unknown', { n }),
    audio: t('player.menu.audio.generic'),
    stereo: t('player.menu.audio.stereo'),
    bitDepth: (depth) => t('player.menu.audio.bitDepth', { depth }),
    forced: t('player.menu.subtitles.forced'),
    sdh: t('player.menu.subtitles.sdh'),
  };
  // The menu buttons say what is in effect: the plan's tracks, which the menus check too. The audio's
  // channels and the name of Chapters give their room to "Just said" when it is there.
  const playingAudio = media.audioTracks[currentAudioIndex(plan) ?? -1];
  const playingSubtitle = plan.selected_tracks.subtitle;
  const choices = {
    audio: trackChoice(
      playingAudio,
      lang,
      t('player.menu.audio.heading'),
      trackText,
      hasJustSaid ? null : audioChannelsBadge(playingAudio?.channels, trackText.stereo),
    ),
    subtitles: playingSubtitle
      ? trackChoice(
          plan.subtitle.inventory.find((item) => item.track_id === playingSubtitle.id),
          lang,
          t('player.menu.subtitles'),
          trackText,
        )
      : t('player.menu.subtitles.off'),
    chapters: hasJustSaid ? null : t('player.menu.chapters'),
    settings: qualityInUse?.kind === 'auto' ? t('player.menu.quality.auto') : qualityInUse?.name,
  };
  // Where a pick is remembered: the episode's series, else the movie.
  const prefKey = trackPrefKey(media, contentId);
  const saveSubtitle = (item: InventoryItem | null) => {
    if (prefKey) void trackPrefs.subtitle(prefKey, item);
  };
  /** The jump shows: the menu closes and the overlay stays on its button. */
  const jumpTo = (sourceSeconds: number) => {
    seek(sourceSeconds);
    controls.closeMenu();
  };
  /** The popover of each menu, drawn above its button by the overlay. */
  const popovers: Record<PopoverMenu, () => ReactNode> = {
    episodes: () =>
      seriesId !== undefined && (
        <EpisodesMenu
          seriesId={seriesId}
          playing={{ season: heading?.seasonNumber ?? 0, episode: heading?.episodeNumber ?? 0 }}
          labels={heading?.episodeLabels}
          onChoose={(episode) => startEpisode(episode, false)}
          onCurrent={controls.closeMenu}
          remember={panel.remember}
          recall={panel.recall}
          onSide={controls.menuSide}
        />
      ),
    audio: () => (
      <AudioMenu
        rows={audioRows(plan, media, lang, trackText)}
        pick={(index) => playback.trackChange(tracksForAudioPick(plan, index), 'audio')}
        save={(index, track) => {
          if (prefKey) void trackPrefs.audio(prefKey, index, track);
        }}
        onApplied={() => panel.finish('audio')}
        remember={panel.remember}
        recall={panel.recall}
        onSide={controls.menuSide}
      />
    ),
    subtitles: () => (
      <SubtitlesMenu
        rows={subtitleRows(plan, lang, trackText)}
        offChecked={playingSubtitle === undefined}
        delayMs={subtitleDelay.delayMs}
        pick={(item) => playback.trackChange(tracksForSubtitlePick(plan, item), 'subtitle')}
        save={saveSubtitle}
        onDelay={subtitleDelay.nudge}
        onDelayReset={subtitleDelay.reset}
        onApplied={() => panel.finish('subtitles')}
        onAppearance={knowsAppearance ? () => setAppearanceOpen(true) : undefined}
        onSearch={searchOffered ? () => setSearchOpen(true) : undefined}
        remember={panel.remember}
        recall={panel.recall}
        onSide={controls.menuSide}
      />
    ),
    settings: () => (
      <SettingsMenu
        menu={qualities}
        preference={quality}
        qualityChange={playback.qualityChange}
        onApplied={() => panel.finish('settings')}
        sleep={sleepOffered ? sleep : undefined}
        isEpisode={media.isEpisode}
        onSleepChosen={controls.closeMenu}
        remember={panel.remember}
        recall={panel.recall}
        onSide={controls.menuSide}
      />
    ),
    chapters: () => (
      <ChaptersMenu
        chapters={previews.chapters}
        current={currentChapter(previews.chapters, position)}
        images={trickplay}
        remember={panel.remember}
        recall={panel.recall}
        onSide={controls.menuSide}
        onChoose={jumpTo}
      />
    ),
    justSaid: () => (
      <JustSaidMenu
        justSaid={justSaid}
        remember={panel.remember}
        recall={panel.recall}
        onSide={controls.menuSide}
        onChoose={jumpTo}
      />
    ),
    people: () => room?.people(controls.menuSide),
  };

  return (
    <div
      className="player"
      data-testid="player"
      // The end screen shrinks the picture into its mini player; the stream's end fades it out.
      data-end={postRoll ? (ended ? 'ended' : 'mini') : undefined}
      onMouseMove={controls.pointerMoved}
      onClick={(e) => {
        if (!(e.target instanceof Element) || e.target.closest(OWN_CLICK)) return;
        controls.pictureClicked();
      }}
    >
      {postRoll ? (
        <EndBackdrop
          thumbhash={next && !next.picture.protect ? next.picture.thumbhash : undefined}
        />
      ) : null}
      <video ref={setRef} className="player-video" preload="auto" autoPlay={autoplay} />
      {(cue || room?.cue) && !postRoll ? <LoadingCue text={room?.cue} /> : null}
      {postRoll ? null : (
        <PlayerSubtitles
          plan={plan}
          position={position}
          lifted={controls.visible}
          offsetMs={subtitleDelay.delayMs}
          hidden={pause.shown}
        />
      )}
      {/* The pause view's shade is no part of the overlay, which would draw it over Exit. */}
      <div className="player-pause-shade" data-visible={pause.shown} />
      <PlayerOsd
        visible={barUp}
        title={block.title}
        detail={block.detail}
        position={controls.shownPosition}
        duration={duration}
        bufferedEnd={bufferedEnd}
        focus={controls.focus}
        paused={stands}
        skipBackSeconds={skipBack}
        skipForwardSeconds={skipForward}
        scrub={controls.scrub}
        skipPending={controls.skipPending}
        chapters={previews.chapters}
        segments={previews.segments}
        previews={trickplay}
        menus={menus}
        episodes={episodes}
        subtitlesOn={playingSubtitle !== undefined}
        openMenu={panel.open}
        choices={choices}
        timeMode={timeMode}
        timeFormat={timeFormat}
        popover={isPopover(panel.open) ? popovers[panel.open]() : null}
        info={
          panel.open === 'info' ? (
            <InfoColumn
              plan={plan}
              media={media}
              video={video}
              engine={engine}
              qualityName={qualityInUse?.kind === 'name' ? qualityInUse.name : quality}
              bandwidthCapKbps={settings.values['playback.max_bitrate_kbps']}
              mediaError={mediaError}
              secrets={[mediaUrl, token]}
            />
          ) : null
        }
        pauseView={
          <PauseView
            visible={pause.shown}
            pill={pillShowing}
            detail={pause.detail}
            series={pause.series}
            link={pause.link}
            title={block.title}
            duration={duration}
            settings={settings.values}
            nameEpisode={nameEpisode}
            lastNumber={neighbours.lastNumber}
          />
        }
        onFocus={controls.setFocus}
        onSeekFraction={controls.seekToFraction}
        onAction={controls.action}
      />
      {appearanceOpen ? (
        <SubtitleAppearanceDialog onClose={() => setAppearanceOpen(false)} />
      ) : null}
      {searchOpen && !postRoll ? (
        <SubtitleSearchDialog
          mediaFileId={media.fileId}
          onDownload={() => {
            const play = playback.subtitleDownload();
            return (storedId) => {
              if (storedId === null) return onSubtitleNotice('subtitleSearch.downloadFailed');
              void play(storedId).then((item) => {
                // It plays like a pick in the menu, and is remembered like one.
                if (item) saveSubtitle(item);
                else onSubtitleNotice('subtitleSearch.downloaded');
              });
            };
          }}
          onClose={(downloaded) => {
            setSearchOpen(false);
            if (downloaded) controls.closeMenu();
          }}
        />
      ) : null}
      {bufferingOffer && bufferingPill.visible ? (
        <BufferingPill
          offer={bufferingOffer}
          focused={controls.focus === 'pill'}
          choice={bufferingPill.choice}
          raised={controls.visible}
          running={bufferingPill.running}
          elapsedMs={bufferingPill.elapsedMs}
          onLower={bufferingPill.lower}
          onKeep={bufferingPill.keep}
          onRestore={bufferingPill.restore}
          onFocus={(choice) => {
            bufferingPill.setChoice(choice);
            controls.setFocus('pill');
          }}
        />
      ) : null}
      {skipPill && !popoverOpen ? (
        <SkipPillButton
          pill={skipPill}
          focused={controls.focus === 'pill'}
          filling={skipPill.mode === 'watch'}
          raised={controls.visible}
          provenance={skipProvenance}
          onActivate={skip.activate}
          onFocus={() => controls.setFocus('pill')}
        />
      ) : null}
    </div>
  );
}
