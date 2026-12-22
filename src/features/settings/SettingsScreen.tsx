import { useState, useSyncExternalStore } from 'react';
import { Button, Screen } from '../../app/ui';
import { useT, type MessageKey } from '../../i18n';
import {
  LANGUAGE_CHOICES,
  getLanguageSetting,
  setLanguageSetting,
  subscribeLanguageSetting,
  type LanguageSetting,
} from '../../i18n/languageSetting';
import { REWIND_CHOICES, getResumeRewind, setResumeRewind } from '../../playback/resumeRewind';
import { TIME_MODES, getTimeMode, setTimeMode, type TimeMode } from '../../playback/timeDisplay';
import {
  STILL_WATCHING_CHOICES,
  getStillWatchingThreshold,
  setStillWatchingThreshold,
} from '../../playback/upnext/stillWatching';
import { LanguageRow } from './LanguageRow';
import { LearnedLimitRow, LEARNED_LIMIT_KEY, useLearnedLimit } from './learnedLimit';
import { SKIP_SECONDS, useProfileSettings, useServerKnowsSetting } from './profileSettings';
import {
  BitrateRow,
  NextUpRow,
  PillRow,
  ProfilePillRow,
  ScopeLine,
  type Choice,
} from './settingsRows';
import { SettingsShell, type SettingsRowData, type SettingsSectionData } from './SettingsShell';
import { SubtitleAppearanceDialog } from './SubtitleAppearanceDialog';
import { summarizeAppearance } from './subtitleOptions';

const TIME_TEXT: Record<TimeMode, MessageKey> = {
  combined: 'settings.time.combined',
  position: 'settings.time.position',
  remaining: 'settings.time.remaining',
  endsAt: 'settings.time.endsAt',
};

const LANGUAGE_TEXT: Record<LanguageSetting, MessageKey> = {
  auto: 'settings.language.auto',
  de: 'settings.language.de',
  en: 'settings.language.en',
};

/**
 * The settings screen: sections on the left, the rows of the shown one on the right (see
 * `SettingsShell`). A section is listed here with its rows as elements; a new row is one more
 * element. The profile's rows (quality, skipping, languages, subtitles, …) are stored on the server
 * for the profile, as Silo's web app does; the device rows are kept on this device only (see
 * `resumeRewind`, `timeDisplay`, `languageSetting`).
 */
export function SettingsScreen({ onBack }: { onBack: () => void }) {
  const t = useT();
  // The row only exists where the server knows the setting it edits.
  const knowsSubtitles = useServerKnowsSetting('playback.subtitle_appearance');
  const known = {
    audioLanguage: useServerKnowsSetting('playback.audio_language'),
    metadataLanguage: useServerKnowsSetting('catalog.metadata_language'),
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
  const [rewind, setRewind] = useState(getResumeRewind);
  const [stillWatching, setStillWatching] = useState(() => getStillWatchingThreshold());
  const [timeMode, setMode] = useState(getTimeMode);
  const language = useSyncExternalStore(subscribeLanguageSetting, getLanguageSetting);
  const [appearanceOpen, setAppearanceOpen] = useState(false);

  const languageRow = {
    focusKey: 'settings-language',
    element: (
      <PillRow
        id="settings-language"
        title={t('settings.language.title')}
        hint={t('settings.language.hint')}
        scope="device"
        choices={LANGUAGE_CHOICES.map((choice) => ({
          value: choice,
          label: t(LANGUAGE_TEXT[choice]),
        }))}
        selected={language}
        onPick={setLanguageSetting}
      />
    ),
  };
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

  const playbackRows = [
    ...group('settings.group.quality', [
      known.quality && {
        focusKey: 'settings-quality',
        element: (
          <ProfilePillRow
            id="settings-quality"
            settingKey="playback.preferred_quality"
            title={t('settings.quality.title')}
            hint={(quality) =>
              t(quality === 'auto' ? 'settings.quality.hintAuto' : 'settings.quality.hint')
            }
            choices={[
              { value: 'auto', label: t('settings.quality.auto') },
              { value: '480p', label: '480p' },
              { value: '720p', label: '720p' },
              { value: '1080p', label: '1080p' },
              { value: '2160p', label: '2160p / 4K' },
            ]}
          />
        ),
      },
      known.bitrate && { focusKey: 'settings-bitrate', element: <BitrateRow /> },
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
      languageRow,
      known.audioLanguage && {
        focusKey: 'settings-audio-language',
        element: <LanguageRow id="settings-audio-language" />,
      },
      known.metadataLanguage && {
        focusKey: 'settings-metadata-language',
        element: <LanguageRow id="settings-metadata-language" />,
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
    { id: 'tv', title: 'settings.section.tv', rows: [timeRow, rewindRow, stillWatchingRow] },
  ];

  return (
    <Screen title={t('settings.title')} testId="settings-screen">
      <SettingsShell sections={sections} onLeave={onBack} />
      {appearanceOpen ? (
        <SubtitleAppearanceDialog onClose={() => setAppearanceOpen(false)} />
      ) : null}
    </Screen>
  );
}
