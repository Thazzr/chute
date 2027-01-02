import { useState } from 'react';
import { getTransportMode } from '../../api/transport';
import { getCurrentFocusKey, isInside } from '../../app/nav';
import { Button, Screen } from '../../app/ui';
import { useT, type MessageKey } from '../../i18n';
import type { ProfileLaunchPrefs } from '../profiles/launchPrefs';
import { getPauseQr, setPauseQr } from '../../playback/pause/pauseQr';
import { REWIND_CHOICES, getResumeRewind, setResumeRewind } from '../../playback/resumeRewind';
import { TIME_MODES, getTimeMode, setTimeMode, type TimeMode } from '../../playback/timeDisplay';
import {
  STILL_WATCHING_CHOICES,
  getStillWatchingThreshold,
  setStillWatchingThreshold,
} from '../../playback/upnext/stillWatching';
import { AboutRow } from './AboutRow';
import {
  BadgesRow,
  CHOOSE_BADGES_KEY,
  ChooseBadgesRow,
  DateFormatRow,
  useCanChooseBadges,
} from './AppearanceRows';
import { useCanArrangeRows } from '../homeRows/queries';
import {
  ARRANGE_ROWS_KEY,
  ArrangeRowsRow,
  NEW_EPISODES_FIRST_KEY,
  NEW_EPISODES_FIRST_RESET_KEY,
  NEXT_UP_MODE_KEY,
  NEXT_UP_MODE_RESET_KEY,
  NewEpisodesFirstRow,
  NextUpModeRow,
} from './HomeRows';
import {
  LIBRARIES_ALL_KEY,
  LIBRARIES_RETRY_KEY,
  LibrariesAllRow,
  LibrariesNone,
  LibraryRow,
  LibraryRowSkeleton,
  libraryKey,
} from './LibrariesRows';
import { FAILURE_LOG_KEY, FailureLogRow, REPORT_KEY, ReportRow } from './DiagnosticsRows';
import { useLibrarySettings } from './libraries';
import { LanguageRow } from './LanguageRow';
import { LAUNCH_KEY, LaunchRow } from './LaunchRow';
import { EXCEPTIONS_KEY, LanguageExceptionsRow } from './LanguageExceptionsRow';
import { getLessMotion, setLessMotion } from './lessMotion';
import { useTVCapabilities } from '../live/capabilities';
import { LiveBufferRow } from './LiveBufferRow';
import {
  LearnedLimitRow,
  LEARNED_LIMIT_KEY,
  useLearnedLimit,
  usePlaybackFeatures,
} from './learnedLimit';
import { useReadabilitySettings } from './readability';
import {
  CONTRAST_KEY,
  ContrastRow,
  READABILITY_ALL_KEY,
  READABILITY_PROFILE_KEY,
  ReadabilityAllDevicesRow,
  ReadabilityProfileRow,
  TEXT_SIZE_KEY,
  TEXT_WEIGHT_KEY,
  TextSizeRow,
  TextWeightRow,
} from './ReadabilityRows';
import { SKIP_SECONDS, useProfileSettings, useServerKnowsSetting } from './profileSettings';
import {
  AppLanguageRow,
  BitrateRow,
  NextUpRow,
  PillRow,
  ProfilePillRow,
  ReadFailed,
  ScopeLine,
  ThisTvRow,
  thisTvKey,
  type Choice,
} from './settingsRows';
import { SPEED_TEST_KEY, SpeedTestRow } from './speedTest';
import { ServerDefaultReset, useServerDefaultSetting } from './serverDefault';
import {
  ROWS_KEY,
  SettingsShell,
  type SettingsRowData,
  type SettingsSectionData,
} from './SettingsShell';
import { SubtitleAppearanceDialog } from './SubtitleAppearanceDialog';
import { summarizeAppearance } from './subtitleOptions';
import { useThisTvSetting } from './thisTv';
import {
  TITLE_ART_ALL_KEY,
  TITLE_ART_KEY,
  TITLE_ART_RESET_KEY,
  TitleArtAllDevicesRow,
  TitleArtResetRow,
  TitleArtRow,
} from './TitleArtRows';
import { useTitleArtSetting } from './titleArt';

/** The capability that says the server takes speed test results. */
const SPEED_FEATURE = 'connection_speed_v1';

const TIME_TEXT: Record<TimeMode, MessageKey> = {
  combined: 'settings.time.combined',
  position: 'settings.time.position',
  remaining: 'settings.time.remaining',
  endsAt: 'settings.time.endsAt',
};

/**
 * The settings screen: sections on the left, the rows of the shown one on the right (see
 * `SettingsShell`). A section is listed here with its rows as elements; a new row is one more
 * element. The profile's rows (quality, skipping, languages, subtitles, …) are stored on the server
 * for the profile, as Silo's web app does; the device rows are kept on this device only (see
 * `resumeRewind`, `timeDisplay`, `lessMotion`).
 */
export function SettingsScreen({
  onBack,
  onArrangeRows,
  onChooseBadges,
  initialSection,
  launchPrefs,
  origin,
}: {
  onBack: () => void;
  /** Opens the page that arranges the rows of Home and the libraries. */
  onArrangeRows: () => void;
  /** Opens the page that turns single badges on posters on and off. */
  onChooseBadges: () => void;
  /** The section to open on, when the viewer comes back from a page one of its rows opened. */
  initialSection?: string;
  /** The store of the profile-at-launch choice, and the server it is read and written for. */
  launchPrefs: ProfileLaunchPrefs;
  origin: string;
}) {
  const t = useT();
  // The row only exists where the server knows the setting it edits.
  const knowsSubtitles = useServerKnowsSetting('playback.subtitle_appearance');
  const liveDefault = useTVCapabilities()?.live_buffer_default_seconds;
  const knowsLiveBuffer = useServerKnowsSetting('tv.live_buffer_seconds');
  const known = {
    appLanguage: useServerKnowsSetting('ui.app_language'),
    audioLanguage: useServerKnowsSetting('playback.audio_language'),
    metadataLanguage: useServerKnowsSetting('catalog.metadata_language'),
    languageExceptions: useServerKnowsSetting('catalog.metadata_language_overrides'),
    subtitleLanguage: useServerKnowsSetting('playback.subtitle_language'),
    subtitleMode: useServerKnowsSetting('playback.subtitle_mode'),
    forcedSubtitles: useServerKnowsSetting('playback.show_forced_subtitles'),
    quality: useServerKnowsSetting('playback.preferred_quality'),
    bitrate: useServerKnowsSetting('playback.max_bitrate_kbps'),
    buffering: useServerKnowsSetting('playback.buffering_quality_mode'),
    intro: useServerKnowsSetting('playback.intro_skip_mode'),
    recap: useServerKnowsSetting('playback.auto_skip_recap'),
    markers: useServerKnowsSetting('playback.show_marker_confidence'),
    credits: useServerKnowsSetting('playback.auto_skip_credits'),
    autoPlay: useServerKnowsSetting('playback.auto_play_next'),
    nextUp: useServerKnowsSetting('playback.next_up_prompt_seconds'),
    skipBack: useServerKnowsSetting('player.video_skip_back_seconds'),
    skipForward: useServerKnowsSetting('player.video_skip_forward_seconds'),
    titleArt: useServerKnowsSetting('ui.title_art'),
    themeMusic: useServerKnowsSetting('ui.theme_music_enabled'),
    themeMusicLoop: useServerKnowsSetting('ui.theme_music_loop'),
    spoilerImages: useServerKnowsSetting('catalog.hide_unwatched_episode_images'),
    spoilerOverviews: useServerKnowsSetting('catalog.hide_unwatched_episode_overviews'),
    badges: useServerKnowsSetting('ui.card_overlays_enabled'),
    dateFormat: useServerKnowsSetting('ui.date_format'),
    timeFormat: useServerKnowsSetting('ui.time_format'),
    textSize: useServerKnowsSetting('ui.text_scale'),
    textWeight: useServerKnowsSetting('ui.text_weight'),
    contrast: useServerKnowsSetting('ui.high_contrast'),
    nextUpMode: useServerKnowsSetting('ui.next_up_mode'),
    newEpisodesFirst: useServerKnowsSetting('ui.next_up_new_releases_first'),
    hideWatched: useServerKnowsSetting('home.hide_watched_items'),
    libraries: useServerKnowsSetting('ui.disabled_library_ids'),
  };
  const onOff: Choice<boolean>[] = [
    { value: true, label: t('settings.on') },
    { value: false, label: t('settings.off') },
  ];
  const seconds: Choice<5 | 10 | 15 | 30 | 45 | 60 | 90>[] = SKIP_SECONDS.map((n) => ({
    value: n,
    label: t('settings.rewind.seconds', { seconds: n }),
  }));
  /** The rows of a group that has any, the first one carrying the group's heading. */
  const group = (
    heading: MessageKey,
    rows: readonly (SettingsRowData | false)[],
  ): SettingsRowData[] => {
    const shown = rows.filter((row): row is SettingsRowData => row !== false);
    return shown.map((row, index) => (index === 0 ? { ...row, heading: t(heading) } : row));
  };
  const { values, known: settled } = useProfileSettings();
  // Asked only once the buffering mode is read: before that it holds its default, not the profile's.
  const learnedLimit = useLearnedLimit(
    known.buffering && settled && values['playback.buffering_quality_mode'] !== 'never',
  );
  // The JS service hands over whole answers, so a download cannot be timed through it.
  const offersSpeedTest =
    (usePlaybackFeatures()?.includes(SPEED_FEATURE) ?? false) && getTransportMode() === 'direct';
  // Whether Connection is listed is decided once, when the sections have settled: an answer that
  // comes later must not move the list under the focus, and counts from the next visit.
  const [listsConnection, setListsConnection] = useState<boolean | null>(null);
  if (settled && listsConnection === null) setListsConnection(offersSpeedTest);
  const quality = useThisTvSetting('playback.preferred_quality');
  const bitrate = useThisTvSetting('playback.max_bitrate_kbps');
  const titleArt = useTitleArtSetting();
  const readability = useReadabilitySettings();
  const canChooseBadges = useCanChooseBadges();
  const nextUpMode = useServerDefaultSetting('ui.next_up_mode');
  const newEpisodesFirst = useServerDefaultSetting('ui.next_up_new_releases_first');
  // The row stands above the others of its section: an answer that comes while the focus is in the
  // rows would push them down under it, and waits until the focus has left.
  const canArrangeRows = useCanArrangeRows();
  const [listsArrangeRows, setListsArrangeRows] = useState(canArrangeRows);
  if (canArrangeRows && !listsArrangeRows && !isInside(getCurrentFocusKey(), ROWS_KEY)) {
    setListsArrangeRows(true);
  }
  // The libraries are read once their section is on show.
  const [shownSection, setShownSection] = useState('');
  const libraries = useLibrarySettings(known.libraries && shownSection === 'home');
  const [rewind, setRewind] = useState(getResumeRewind);
  const [stillWatching, setStillWatching] = useState(() => getStillWatchingThreshold());
  const [timeMode, setMode] = useState(getTimeMode);
  const [lessMotion, setLessMotionShown] = useState(getLessMotion);
  const [pauseQr, setPauseQrShown] = useState(getPauseQr);
  const [appearanceOpen, setAppearanceOpen] = useState(false);

  const subtitlesRow = {
    focusKey: 'settings-subtitles',
    element: (
      <>
        <Button
          focusKey="settings-subtitles"
          className="settings-link"
          data-testid="settings-subtitles"
          onClick={() => setAppearanceOpen(true)}
        >
          <span>{t('settings.subtitles.title')}</span>
          <span className="settings-link-value" data-testid="settings-subtitles-summary">
            {summarizeAppearance(values['playback.subtitle_appearance'], t)}
          </span>
        </Button>
        <ScopeLine scope="profile" />
      </>
    ),
  };
  const timeRow = {
    focusKey: 'settings-time',
    element: (
      <PillRow
        id="settings-time"
        title={t('settings.time.title')}
        hint={t('settings.time.hint')}
        scope="device"
        choices={TIME_MODES.map((mode) => ({ value: mode, label: t(TIME_TEXT[mode]) }))}
        selected={timeMode}
        onPick={(mode) => {
          setTimeMode(mode);
          setMode(mode);
        }}
      />
    ),
  };
  const rewindRow = {
    focusKey: 'settings-rewind',
    element: (
      <PillRow
        id="settings-rewind"
        title={t('settings.rewind.title')}
        hint={t('settings.rewind.hint')}
        scope="device"
        choices={REWIND_CHOICES.map((seconds) => ({
          value: seconds,
          label:
            seconds === 0 ? t('settings.rewind.off') : t('settings.rewind.seconds', { seconds }),
        }))}
        selected={rewind}
        onPick={(seconds) => {
          setResumeRewind(seconds);
          setRewind(seconds);
        }}
      />
    ),
  };
  const stillWatchingRow = {
    focusKey: 'settings-still-watching',
    element: (
      <PillRow
        id="settings-still-watching"
        title={t('settings.stillWatching.title')}
        hint={t('settings.stillWatching.hint')}
        scope="device"
        choices={STILL_WATCHING_CHOICES.map((count) => ({
          value: count,
          label: count === 0 ? t('settings.stillWatching.never') : String(count),
        }))}
        selected={stillWatching}
        onPick={(count) => {
          setStillWatchingThreshold(count);
          setStillWatching(count);
        }}
      />
    ),
  };
  const lessMotionRow = {
    focusKey: 'settings-less-motion',
    element: (
      <PillRow
        id="settings-less-motion"
        title={t('settings.lessMotion.title')}
        hint={t('settings.lessMotion.hint')}
        scope="device"
        choices={onOff}
        selected={lessMotion}
        onPick={(on) => {
          setLessMotion(on);
          setLessMotionShown(on);
        }}
      />
    ),
  };

  const pauseQrRow = {
    focusKey: 'settings-pause-qr',
    element: (
      <PillRow
        id="settings-pause-qr"
        title={t('settings.pauseQr.title')}
        hint={t('settings.pauseQr.hint')}
        scope="device"
        choices={onOff}
        selected={pauseQr}
        onPick={(on) => {
          setPauseQr(on);
          setPauseQrShown(on);
        }}
      />
    ),
  };

  const playbackRows = [
    ...group('settings.group.quality', [
      known.quality && {
        focusKey: 'settings-quality',
        element: (
          <PillRow
            id="settings-quality"
            title={t('settings.quality.title')}
            hint={t(
              quality.value === 'auto' ? 'settings.quality.hintAuto' : 'settings.quality.hint',
            )}
            scope={quality.own ? 'device' : 'profile'}
            choices={[
              { value: 'auto', label: t('settings.quality.auto') },
              { value: '480p', label: '480p' },
              { value: '720p', label: '720p' },
              { value: '1080p', label: '1080p' },
              { value: '2160p', label: '2160p / 4K' },
            ]}
            selected={quality.value}
            onPick={quality.pick}
            busy={quality.busy}
          />
        ),
      },
      known.quality && {
        focusKey: thisTvKey('settings-quality'),
        element: <ThisTvRow id="settings-quality" setting={quality} />,
      },
      known.bitrate && {
        focusKey: 'settings-bitrate',
        element: <BitrateRow bitrate={bitrate} />,
      },
      known.bitrate && {
        focusKey: thisTvKey('settings-bitrate'),
        element: <ThisTvRow id="settings-bitrate" setting={bitrate} />,
      },
      known.buffering && {
        focusKey: 'settings-buffering',
        element: (
          <ProfilePillRow
            id="settings-buffering"
            settingKey="playback.buffering_quality_mode"
            title={t('settings.buffering.title')}
            hint={t('settings.buffering.hint')}
            choices={[
              { value: 'never', label: t('settings.buffering.never') },
              { value: 'ask', label: t('settings.buffering.ask') },
              { value: 'always', label: t('settings.buffering.always') },
            ]}
          />
        ),
      },
      learnedLimit !== null && {
        focusKey: LEARNED_LIMIT_KEY,
        element: <LearnedLimitRow limit={learnedLimit} />,
      },
      knowsLiveBuffer &&
        liveDefault !== undefined && {
          focusKey: 'settings-live-buffer',
          element: <LiveBufferRow serverDefault={liveDefault} />,
        },
    ]),
    ...group('settings.group.skipping', [
      known.intro && {
        focusKey: 'settings-intro-skip',
        element: (
          <ProfilePillRow
            id="settings-intro-skip"
            settingKey="playback.intro_skip_mode"
            title={t('settings.introSkip.title')}
            hint={t('settings.introSkip.hint')}
            choices={[
              { value: 'never', label: t('settings.introSkip.never') },
              { value: 'ask', label: t('settings.introSkip.ask') },
              { value: 'always', label: t('settings.introSkip.always') },
            ]}
          />
        ),
      },
      // One check for both: the web asks for the pair together.
      known.markers && {
        focusKey: 'settings-marker-confidence',
        element: (
          <ProfilePillRow
            id="settings-marker-confidence"
            settingKey="playback.show_marker_confidence"
            title={t('settings.markerConfidence.title')}
            hint={t('settings.markerConfidence.hint')}
            choices={onOff}
          />
        ),
      },
      known.markers && {
        focusKey: 'settings-marker-source',
        element: (
          <ProfilePillRow
            id="settings-marker-source"
            settingKey="playback.show_marker_source"
            title={t('settings.markerSource.title')}
            hint={t('settings.markerSource.hint')}
            choices={onOff}
          />
        ),
      },
      known.recap && {
        focusKey: 'settings-recap-skip',
        element: (
          <ProfilePillRow
            id="settings-recap-skip"
            settingKey="playback.auto_skip_recap"
            title={t('settings.recapSkip.title')}
            hint={t('settings.recapSkip.hint')}
            choices={onOff}
          />
        ),
      },
      known.credits && {
        focusKey: 'settings-credits-skip',
        element: (
          <ProfilePillRow
            id="settings-credits-skip"
            settingKey="playback.auto_skip_credits"
            title={t('settings.creditsSkip.title')}
            hint={t('settings.creditsSkip.hint')}
            choices={onOff}
          />
        ),
      },
    ]),
    ...group('settings.group.next', [
      known.nextUp && { focusKey: 'settings-next-up', element: <NextUpRow /> },
      known.autoPlay && {
        focusKey: 'settings-autoplay',
        element: (
          <ProfilePillRow
            id="settings-autoplay"
            settingKey="playback.auto_play_next"
            title={t('settings.autoPlay.title')}
            hint={t('settings.autoPlay.hint')}
            choices={onOff}
          />
        ),
      },
    ]),
    // Both keys or neither: one jump is no use without the other.
    ...group('settings.group.intervals', [
      known.skipBack &&
        known.skipForward && {
          focusKey: 'settings-skip-back',
          element: (
            <ProfilePillRow
              id="settings-skip-back"
              settingKey="player.video_skip_back_seconds"
              title={t('settings.skipBack.title')}
              hint={t('settings.skipBack.hint')}
              choices={seconds}
            />
          ),
        },
      known.skipBack &&
        known.skipForward && {
          focusKey: 'settings-skip-forward',
          element: (
            <ProfilePillRow
              id="settings-skip-forward"
              settingKey="player.video_skip_forward_seconds"
              title={t('settings.skipForward.title')}
              hint={t('settings.skipForward.hint')}
              choices={seconds}
            />
          ),
        },
    ]),
  ];

  const languageRows = [
    ...group('settings.group.language', [
      known.appLanguage && {
        focusKey: 'settings-language',
        element: <AppLanguageRow />,
      },
      known.audioLanguage && {
        focusKey: 'settings-audio-language',
        element: <LanguageRow id="settings-audio-language" />,
      },
      known.metadataLanguage && {
        focusKey: 'settings-metadata-language',
        element: <LanguageRow id="settings-metadata-language" />,
      },
      known.languageExceptions && {
        focusKey: EXCEPTIONS_KEY,
        element: <LanguageExceptionsRow />,
      },
    ]),
    ...group('settings.group.subtitles', [
      known.subtitleLanguage && {
        focusKey: 'settings-subtitle-language',
        element: <LanguageRow id="settings-subtitle-language" />,
      },
      known.subtitleMode && {
        focusKey: 'settings-subtitle-mode',
        element: (
          <ProfilePillRow
            id="settings-subtitle-mode"
            settingKey="playback.subtitle_mode"
            title={t('settings.subtitleMode.title')}
            hint={t('settings.subtitleMode.hint')}
            choices={[
              { value: 'auto', label: t('settings.subtitleMode.auto') },
              { value: 'always', label: t('settings.subtitleMode.always') },
              { value: 'off', label: t('settings.off') },
            ]}
          />
        ),
      },
      known.forcedSubtitles && {
        focusKey: 'settings-forced-subtitles',
        element: (
          <ProfilePillRow
            id="settings-forced-subtitles"
            settingKey="playback.show_forced_subtitles"
            title={t('settings.forcedSubtitles.title')}
            hint={t('settings.forcedSubtitles.hint')}
            choices={onOff}
          />
        ),
      },
      knowsSubtitles && subtitlesRow,
    ]),
  ];

  const appearanceRows = [
    ...group('settings.group.titlePages', [
      known.titleArt && {
        focusKey: TITLE_ART_KEY,
        element: <TitleArtRow titleArt={titleArt} />,
      },
      known.titleArt && {
        focusKey: TITLE_ART_ALL_KEY,
        element: <TitleArtAllDevicesRow titleArt={titleArt} />,
      },
      // No source arrives for a key the server does not know, so `source` alone gates this row.
      titleArt.source !== 'default' && {
        focusKey: TITLE_ART_RESET_KEY,
        element: <TitleArtResetRow titleArt={titleArt} />,
      },
      known.themeMusic && {
        focusKey: 'settings-theme-music',
        element: (
          <ProfilePillRow
            id="settings-theme-music"
            settingKey="ui.theme_music_enabled"
            title={t('settings.themeMusic.title')}
            hint={t('settings.themeMusic.hint')}
            choices={onOff}
          />
        ),
      },
      // Shown while theme music is off, too, as the web app does.
      known.themeMusicLoop && {
        focusKey: 'settings-theme-music-loop',
        element: (
          <ProfilePillRow
            id="settings-theme-music-loop"
            settingKey="ui.theme_music_loop"
            title={t('settings.themeMusicLoop.title')}
            hint={t('settings.themeMusicLoop.hint')}
            choices={onOff}
          />
        ),
      },
    ]),
    ...group('settings.group.spoilers', [
      known.spoilerImages && {
        focusKey: 'settings-spoiler-images',
        element: (
          <ProfilePillRow
            id="settings-spoiler-images"
            settingKey="catalog.hide_unwatched_episode_images"
            title={t('settings.spoilerImages.title')}
            hint={t('settings.spoilerImages.hint')}
            choices={onOff}
          />
        ),
      },
      known.spoilerOverviews && {
        focusKey: 'settings-spoiler-overviews',
        element: (
          <ProfilePillRow
            id="settings-spoiler-overviews"
            settingKey="catalog.hide_unwatched_episode_overviews"
            title={t('settings.spoilerOverviews.title')}
            hint={t('settings.spoilerOverviews.hint')}
            choices={onOff}
          />
        ),
      },
    ]),
    ...group('settings.group.posters', [
      known.badges && { focusKey: 'settings-badges', element: <BadgesRow /> },
      canChooseBadges && {
        focusKey: CHOOSE_BADGES_KEY,
        element: <ChooseBadgesRow onOpen={onChooseBadges} />,
      },
    ]),
    ...group('settings.group.dateTime', [
      known.dateFormat && { focusKey: 'settings-date-format', element: <DateFormatRow /> },
      known.timeFormat && {
        focusKey: 'settings-time-format',
        element: (
          <ProfilePillRow
            id="settings-time-format"
            settingKey="ui.time_format"
            title={t('settings.timeFormat.title')}
            hint={t('settings.timeFormat.hint')}
            choices={[
              { value: 'auto', label: t('settings.format.auto') },
              { value: '12h', label: t('settings.timeFormat.h12') },
              { value: '24h', label: t('settings.timeFormat.h24') },
            ]}
          />
        ),
      },
    ]),
    ...group('settings.group.readability', [
      known.textSize && {
        focusKey: TEXT_SIZE_KEY,
        element: <TextSizeRow readability={readability} />,
      },
      known.textWeight && {
        focusKey: TEXT_WEIGHT_KEY,
        element: <TextWeightRow readability={readability} />,
      },
      known.contrast && {
        focusKey: CONTRAST_KEY,
        element: <ContrastRow readability={readability} />,
      },
      readability.ownsValue && {
        focusKey: READABILITY_ALL_KEY,
        element: <ReadabilityAllDevicesRow readability={readability} />,
      },
      readability.ownsValue && {
        focusKey: READABILITY_PROFILE_KEY,
        element: <ReadabilityProfileRow readability={readability} />,
      },
    ]),
  ];

  const knowsLibraryLanguages =
    known.audioLanguage && known.subtitleLanguage && known.subtitleMode && known.forcedSubtitles;
  const libraryRows: SettingsRowData[] = libraries.loadFailed
    ? [
        {
          focusKey: LIBRARIES_RETRY_KEY,
          element: (
            <ReadFailed
              text={t('settings.libraries.error')}
              focusKey={LIBRARIES_RETRY_KEY}
              nextKey={LIBRARIES_ALL_KEY}
              onRetry={() => void libraries.query.refetch()}
            />
          ),
        },
      ]
    : libraries.query.isPending
      ? [1, 2, 3].map((n) => ({
          focusKey: `settings-libraries-skeleton-${n}`,
          element: <LibraryRowSkeleton all={n === 1} knowsLanguages={knowsLibraryLanguages} />,
        }))
      : libraries.ordered.length === 0
        ? [{ focusKey: 'settings-libraries-none', element: <LibrariesNone /> }]
        : [
            {
              focusKey: LIBRARIES_ALL_KEY,
              element: <LibrariesAllRow libraries={libraries} />,
            },
            ...libraries.ordered.map((library, index) => ({
              focusKey: libraryKey(library.id),
              element: (
                <LibraryRow
                  library={library}
                  index={index}
                  count={libraries.ordered.length}
                  libraries={libraries}
                  knowsLanguages={knowsLibraryLanguages}
                />
              ),
            })),
          ];

  const homeRows = [
    ...group('settings.group.home', [
      listsArrangeRows && {
        focusKey: ARRANGE_ROWS_KEY,
        element: <ArrangeRowsRow onOpen={onArrangeRows} />,
      },
      known.nextUpMode && {
        focusKey: NEXT_UP_MODE_KEY,
        element: <NextUpModeRow setting={nextUpMode} />,
      },
      // No source arrives for a key the server does not know, so `stored` alone gates a reset row.
      nextUpMode.stored && {
        focusKey: NEXT_UP_MODE_RESET_KEY,
        element: (
          <ServerDefaultReset
            focusKey={NEXT_UP_MODE_RESET_KEY}
            settingKey={NEXT_UP_MODE_KEY}
            saving={nextUpMode.saving}
            failed={nextUpMode.failed === 'reset'}
            onReset={() => void nextUpMode.reset()}
          />
        ),
      },
      known.newEpisodesFirst && {
        focusKey: NEW_EPISODES_FIRST_KEY,
        element: <NewEpisodesFirstRow setting={newEpisodesFirst} />,
      },
      newEpisodesFirst.stored && {
        focusKey: NEW_EPISODES_FIRST_RESET_KEY,
        element: (
          <ServerDefaultReset
            focusKey={NEW_EPISODES_FIRST_RESET_KEY}
            settingKey={NEW_EPISODES_FIRST_KEY}
            saving={newEpisodesFirst.saving}
            failed={newEpisodesFirst.failed === 'reset'}
            onReset={() => void newEpisodesFirst.reset()}
          />
        ),
      },
      known.hideWatched && {
        focusKey: 'settings-hide-watched',
        element: (
          <ProfilePillRow
            id="settings-hide-watched"
            settingKey="home.hide_watched_items"
            title={t('settings.hideWatched.title')}
            hint={t('settings.hideWatched.hint')}
            choices={onOff}
          />
        ),
      },
    ]),
    ...group('settings.group.libraries', known.libraries ? libraryRows : []),
  ];

  const connectionRows =
    (listsConnection ?? offersSpeedTest)
      ? [{ focusKey: SPEED_TEST_KEY, element: <SpeedTestRow /> }]
      : [];

  const sections: SettingsSectionData[] = [
    {
      id: 'playback',
      title: 'settings.section.playback',
      rows: playbackRows,
    },
    {
      id: 'language',
      title: 'settings.section.language',
      rows: languageRows,
    },
    {
      id: 'appearance',
      title: 'settings.section.appearance',
      rows: appearanceRows,
    },
    {
      id: 'home',
      title: 'settings.section.home',
      rows: homeRows,
    },
    { id: 'connection', title: 'settings.section.connection', rows: connectionRows },
    {
      id: 'tv',
      title: 'settings.section.tv',
      rows: [
        {
          focusKey: LAUNCH_KEY,
          element: <LaunchRow prefs={launchPrefs} origin={origin} />,
        },
        timeRow,
        rewindRow,
        stillWatchingRow,
        lessMotionRow,
        pauseQrRow,
        ...group('settings.group.diagnostics', [
          { focusKey: REPORT_KEY, element: <ReportRow /> },
          { focusKey: FAILURE_LOG_KEY, element: <FailureLogRow /> },
        ]),
      ],
    },
    {
      id: 'about',
      title: 'settings.section.about',
      rows: [{ focusKey: 'settings-about', element: <AboutRow /> }],
    },
  ];

  return (
    <Screen title={t('settings.title')} testId="settings-screen">
      <SettingsShell
        sections={sections}
        ready={settled}
        initial={initialSection}
        onLeave={onBack}
        onShown={setShownSection}
      />
      {appearanceOpen ? (
        <SubtitleAppearanceDialog onClose={() => setAppearanceOpen(false)} />
      ) : null}
    </Screen>
  );
}
