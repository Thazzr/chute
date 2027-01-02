import { useState } from 'react';
import { useLanguage, useT } from '../../i18n';
import { formatWallClock } from '../../i18n/clock';
import { formatCalendarDate } from '../../i18n/dates';
import { useOverlayConfig } from '../../ui/media/CardPrefs';
import { useProfileSettingWriter } from './profileSettingWriter';
import { useProfileSetting, useProfileSettings, useServerKnowsSetting } from './profileSettings';
import { OpenPageRow, PillRow, type Choice } from './settingsRows';

/**
 * "Badges on posters": the stored switch of the profile, or the server's default while the profile
 * has none, read from the overlay configuration the cards read too. A pick writes the profile's
 * switch; there is no way back to "none". No pill is marked while the server's default is unknown.
 */
export function BadgesRow() {
  const t = useT();
  const writer = useProfileSettingWriter('ui.card_overlays_enabled');
  const { known } = useProfileSettings();
  const config = useOverlayConfig();
  // A failed read of the defaults leaves the registry's: on, as it does for the cards.
  const serverDefault = known && !config.isPending ? config.data?.enabled !== false : null;
  const choices: Choice<boolean>[] = [
    { value: true, label: t('settings.on') },
    { value: false, label: t('settings.off') },
  ];
  return (
    <PillRow
      id="settings-badges"
      title={t('settings.badges.title')}
      hint={t('settings.badges.hint')}
      scope="profile"
      choices={choices}
      selected={writer.value ?? serverDefault}
      onPick={(value) => void writer.save(value)}
      busy={writer.saving}
      failed={writer.failed}
    />
  );
}

export const CHOOSE_BADGES_KEY = 'settings-choose-badges';

/**
 * Whether the page of the single badges is open to the profile: badges are on, and the server can
 * store a choice. Only once the profile's values and the server's defaults have both been read: a
 * choice is written over them, so without them it would replace what they hold.
 */
export function useCanChooseBadges(): boolean {
  // Newer than the document itself, so a server that knows the switch can store both.
  const known = useServerKnowsSetting('ui.card_overlays_enabled');
  const { values, answered } = useProfileSettings();
  const config = useOverlayConfig().data;
  return (
    known &&
    answered &&
    config !== undefined &&
    (values['ui.card_overlays_enabled'] ?? config.enabled !== false)
  );
}

/** "Choose badges": the way to the page that turns single badges on and off. */
export function ChooseBadgesRow({ onOpen }: { onOpen: () => void }) {
  const t = useT();
  return (
    <OpenPageRow
      focusKey={CHOOSE_BADGES_KEY}
      title={t('badges.title')}
      hint={t('badges.hint')}
      label={t('badges.open')}
      onOpen={onOpen}
    />
  );
}

/**
 * "Date format", with a preview line between its hint and its pills: this moment written by the
 * date and time formats in effect, so it shows next to the pills that change it. The moment is the
 * one the section was opened at; there is no ticking clock.
 */
export function DateFormatRow() {
  const t = useT();
  const lang = useLanguage();
  const writer = useProfileSettingWriter('ui.date_format');
  const timeFormat = useProfileSetting('ui.time_format').value;
  const [now] = useState(() => new Date());
  const date = formatCalendarDate(
    { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() },
    'medium',
    lang,
    writer.value,
  );
  return (
    <PillRow
      id="settings-date-format"
      title={t('settings.dateFormat.title')}
      hint={t('settings.dateFormat.hint')}
      notice={t('settings.dateTime.preview', {
        date,
        time: formatWallClock(now, timeFormat, lang),
      })}
      noticeTestId="settings-datetime-preview"
      scope="profile"
      choices={[
        { value: 'auto', label: t('settings.format.auto') },
        { value: 'DD/MM/YYYY', label: 'DD/MM/YYYY' },
        { value: 'MM/DD/YYYY', label: 'MM/DD/YYYY' },
        { value: 'YYYY-MM-DD', label: 'YYYY-MM-DD' },
      ]}
      selected={writer.value}
      onPick={(value) => void writer.save(value)}
      busy={writer.saving}
      failed={writer.failed}
    />
  );
}
