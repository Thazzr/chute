import { useState, useSyncExternalStore } from 'react';
import { FocusGroup, Focusable, moveFocusTo, type ArrowHandler } from '../../app/nav';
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
import { useAutoPlayNext } from './autoPlayNext';
import { useProfileSettings, useServerKnowsSetting } from './profileSettings';
import { SettingsShell, type SettingsSectionData } from './SettingsShell';
import { SubtitleAppearanceDialog } from './SubtitleAppearanceDialog';
import { summarizeAppearance } from './subtitleOptions';

/** What a setting applies to: the profile on every device, or this TV only. */
type Scope = 'profile' | 'device';

/** The short line under a row that says what it applies to. */
function ScopeLine({ scope }: { scope: Scope }) {
  const t = useT();
  return <p className="settings-scope">{t(`settings.scope.${scope}`)}</p>;
}

interface Choice<V> {
  value: V;
  label: string;
}

/**
 * One setting as a row of pills. Like the tabs, focus and hover only move the highlight; OK or a
 * click selects and saves at once. A selected value that is not a choice marks no pill; focus then
 * starts on the first. The focus stays on the pill that was pressed.
 */
function PillRow<V extends string | number>({
  id,
  title,
  hint,
  scope,
  choices,
  selected,
  onPick,
}: {
  id: string;
  title: string;
  hint: string;
  scope: Scope;
  choices: readonly Choice<V>[];
  selected: V;
  onPick(value: V): void;
}) {
  const pillKey = (value: V) => `${id}-${value}`;
  const marked = choices.find((choice) => choice.value === selected);
  const start = marked ?? choices[0]!;
  // Left and Right walk the pills by index, so a row that wraps in a narrow window still has them
  // in order. From the first pill Left goes on to the shell (back to the section list).
  const walk: ArrowHandler = (direction, fromKey) => {
    if (direction !== 'left' && direction !== 'right') return false;
    const at = choices.findIndex((choice) => pillKey(choice.value) === fromKey);
    const target = choices[at + (direction === 'right' ? 1 : -1)];
    return target ? moveFocusTo(pillKey(target.value)) : false;
  };
  return (
    <>
      <p className="settings-name" id={`${id}-label`}>
        {title}
      </p>
      <p className="settings-hint">{hint}</p>
      <ScopeLine scope={scope} />
      <FocusGroup
        focusKey={id}
        enterable
        saveLastFocusedChild={false}
        preferredChildFocusKey={pillKey(start.value)}
        onArrow={walk}
        className="settings-choices"
        role="radiogroup"
        aria-labelledby={`${id}-label`}
        data-testid={id}
      >
        {choices.map((choice) => (
          <Focusable
            key={choice.value}
            focusKey={pillKey(choice.value)}
            className={`btn choice settings-pill${choice === marked ? ' selected' : ''}`}
            role="radio"
            aria-checked={choice === marked}
            onClick={() => onPick(choice.value)}
          >
            {choice.label}
          </Focusable>
        ))}
      </FocusGroup>
    </>
  );
}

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
 * element. The profile's rows (auto-play next, the subtitle appearance) are stored on the server
 * for the profile, as Silo's web app does; the device rows are kept on this device only (see
 * `resumeRewind`, `timeDisplay`, `languageSetting`).
 */
export function SettingsScreen({ onBack }: { onBack: () => void }) {
  const t = useT();
  // The row only exists where the server knows the setting it edits.
  const knowsSubtitles = useServerKnowsSetting('playback.subtitle_appearance');
  const { known: knowsAutoPlay, enabled: autoPlay, set: setAutoPlay } = useAutoPlayNext();
  const { values } = useProfileSettings();
  const [rewind, setRewind] = useState(getResumeRewind);
  const [stillWatching, setStillWatching] = useState(() => getStillWatchingThreshold());
  const [timeMode, setMode] = useState(getTimeMode);
  const language = useSyncExternalStore(subscribeLanguageSetting, getLanguageSetting);
  const [appearanceOpen, setAppearanceOpen] = useState(false);

  const autoPlayRow = {
    focusKey: 'settings-autoplay',
    element: (
      <PillRow
        id="settings-autoplay"
        title={t('settings.autoPlay.title')}
        hint={t('settings.autoPlay.hint')}
        scope="profile"
        choices={[
          { value: 'on', label: t('settings.autoPlay.on') },
          { value: 'off', label: t('settings.autoPlay.off') },
        ]}
        selected={autoPlay ? 'on' : 'off'}
        onPick={(value) => void setAutoPlay(value === 'on')}
      />
    ),
  };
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

  const sections: SettingsSectionData[] = [
    {
      id: 'playback',
      title: 'settings.section.playback',
      rows: knowsAutoPlay ? [autoPlayRow] : [],
    },
    {
      id: 'language',
      title: 'settings.section.language',
      rows: knowsSubtitles ? [languageRow, subtitlesRow] : [languageRow],
    },
    { id: 'tv', title: 'settings.section.tv', rows: [timeRow, rewindRow, stillWatchingRow] },
  ];

  return (
    <Screen title={t('settings.title')} onBack={onBack} testId="settings-screen">
      <SettingsShell sections={sections} />
      {appearanceOpen ? (
        <SubtitleAppearanceDialog onClose={() => setAppearanceOpen(false)} />
      ) : null}
    </Screen>
  );
}
