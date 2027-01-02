import type { ComponentProps } from 'react';
import { useT, type Translate } from '../../i18n';
import {
  useProfileSettings,
  useRereadEffectiveSettings,
  useResetProfileSettingAt,
  useSetProfileSettingAt,
  type SettingValues,
} from './profileSettings';
import { ActionRow } from './settingsRows';
import { useWriteSequence } from './writeSequence';

/** The line that says the value in effect is the server's default, with the shown label of that value. */
export function serverDefaultNote(t: Translate, label: string): string {
  return t('settings.serverDefault.note', { value: label });
}

/** "Use the server's default", mounted only while a value of the profile is stored. */
export function ServerDefaultReset({
  onReset,
  ...row
}: Omit<ComponentProps<typeof ActionRow>, 'label' | 'onPress'> & { onReset: () => void }) {
  const t = useT();
  return <ActionRow {...row} label={t('settings.serverDefault.use')} onPress={onReset} />;
}

/** The settings whose default an administrator can change, so the profile may have none of its own. */
type ServerDefaultKey = 'ui.next_up_mode' | 'ui.next_up_new_releases_first';

/**
 * A profile setting that may hold no value of its own: while nothing is stored the server's
 * default is in effect (`value`, and `stored` is false). A pick is written at the profile and
 * the effective values are read again, so `stored` follows; `reset` removes the stored value.
 * Not optimistic. One write runs at a time; a press meanwhile does nothing. A failed step sets
 * `failed` to the one that was used.
 */
export function useServerDefaultSetting<K extends ServerDefaultKey>(key: K) {
  const { values, sources } = useProfileSettings();
  const setProfile = useSetProfileSettingAt('profile');
  const resetProfile = useResetProfileSettingAt('profile');
  const reread = useRereadEffectiveSettings();
  const { saving, failed, run } = useWriteSequence<'value' | 'reset'>();

  return {
    value: values[key],
    stored: sources[key] === 'profile',
    saving,
    failed,
    save: (next: SettingValues[K]) =>
      run('value', async () => {
        await setProfile(key, next);
        await reread();
      }),
    reset: () => run('reset', () => resetProfile(key)),
  };
}

export type ServerDefaultSetting<K extends ServerDefaultKey> = ReturnType<
  typeof useServerDefaultSetting<K>
>;
