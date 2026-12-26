import { useT, type MessageKey } from '../../i18n';
import type { SettingValues } from './profileSettings';
import type { ReadabilityKey, ReadabilitySettings } from './readability';
import { ActionRow, PillRow, type Choice } from './settingsRows';

export const TEXT_SIZE_KEY = 'settings-text-size';
export const TEXT_WEIGHT_KEY = 'settings-text-weight';
export const CONTRAST_KEY = 'settings-contrast';
export const READABILITY_ALL_KEY = 'settings-readability-all';
export const READABILITY_PROFILE_KEY = 'settings-readability-profile';

/** One of the three settings: the value in effect, and a pick written for this TV. */
function ReadabilityRow<K extends ReadabilityKey>({
  readability,
  id,
  settingKey,
  title,
  choices,
}: {
  readability: ReadabilitySettings;
  id: string;
  settingKey: K;
  title: MessageKey;
  choices: readonly Choice<SettingValues[K]>[];
}) {
  const t = useT();
  return (
    <PillRow
      id={id}
      title={t(title)}
      scope="device"
      choices={choices}
      selected={readability.values[settingKey]}
      onPick={(value) => void readability.setValue(settingKey, value)}
      busy={readability.saving}
      failed={readability.failed === settingKey}
    />
  );
}

export function TextSizeRow({ readability }: { readability: ReadabilitySettings }) {
  const t = useT();
  return (
    <ReadabilityRow
      readability={readability}
      id={TEXT_SIZE_KEY}
      settingKey="ui.text_scale"
      title="settings.textSize.title"
      choices={[
        { value: 'default', label: t('settings.textSize.default') },
        { value: 'large', label: t('settings.textSize.large') },
        { value: 'x-large', label: t('settings.textSize.xLarge') },
      ]}
    />
  );
}

export function TextWeightRow({ readability }: { readability: ReadabilitySettings }) {
  const t = useT();
  return (
    <ReadabilityRow
      readability={readability}
      id={TEXT_WEIGHT_KEY}
      settingKey="ui.text_weight"
      title="settings.textWeight.title"
      choices={[
        { value: 'default', label: t('settings.textWeight.default') },
        { value: 'strong', label: t('settings.textWeight.strong') },
      ]}
    />
  );
}

export function ContrastRow({ readability }: { readability: ReadabilitySettings }) {
  const t = useT();
  return (
    <ReadabilityRow
      readability={readability}
      id={CONTRAST_KEY}
      settingKey="ui.high_contrast"
      title="settings.contrast.title"
      choices={[
        { value: false, label: t('settings.contrast.standard') },
        { value: true, label: t('settings.contrast.high') },
      ]}
    />
  );
}

/** "Apply to all devices", mounted only while this TV holds a value of its own. */
export function ReadabilityAllDevicesRow({ readability }: { readability: ReadabilitySettings }) {
  const t = useT();
  return (
    <ActionRow
      focusKey={READABILITY_ALL_KEY}
      settingKey={TEXT_SIZE_KEY}
      label={t('settings.readability.allDevices')}
      saving={readability.saving}
      failed={readability.failed === 'allDevices'}
      onPress={() => void readability.applyToAllDevices()}
    />
  );
}

/** "Use the profile's values", mounted only while this TV holds a value of its own. */
export function ReadabilityProfileRow({ readability }: { readability: ReadabilitySettings }) {
  const t = useT();
  return (
    <ActionRow
      focusKey={READABILITY_PROFILE_KEY}
      settingKey={TEXT_SIZE_KEY}
      label={t('settings.readability.useProfile')}
      saving={readability.saving}
      failed={readability.failed === 'useProfile'}
      onPress={() => void readability.useProfileValues()}
    />
  );
}
