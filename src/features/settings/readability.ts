import {
  useProfileSettings,
  useRereadEffectiveSettings,
  useResetProfileSettingAt,
  useSetProfileSettingAt,
  type SettingValues,
} from './profileSettings';
import { useWriteSequence } from './writeSequence';

const KEYS = ['ui.text_scale', 'ui.text_weight', 'ui.high_contrast'] as const;
export type ReadabilityKey = (typeof KEYS)[number];

/**
 * Text size, text weight and contrast as the rows of the Appearance section edit them. A choice is
 * written for this TV, not for the profile as the web does it: a TV is read from across the room, so
 * its text size should not follow a phone's. One write sequence runs at a time for all the rows.
 */
export function useReadabilitySettings() {
  const { values, sources } = useProfileSettings();
  const setProfile = useSetProfileSettingAt('profile');
  const setDevice = useSetProfileSettingAt('profile_device');
  const resetDevice = useResetProfileSettingAt('profile_device');
  const reread = useRereadEffectiveSettings();
  const { saving, failed, run } = useWriteSequence<ReadabilityKey | 'allDevices' | 'useProfile'>();

  const own = KEYS.filter((key) => sources[key] === 'profile_device');
  const dropOwn = async () => {
    for (const key of own) await resetDevice(key);
  };

  return {
    values,
    /** This TV holds a value of its own for at least one of the three. */
    ownsValue: own.length > 0,
    saving,
    failed,
    setValue: <K extends ReadabilityKey>(key: K, next: SettingValues[K]) =>
      run(key, async () => {
        await setDevice(key, next);
        await reread();
      }),
    /** Makes the three values in effect the profile's; this TV follows the profile from then on. */
    applyToAllDevices: () =>
      run('allDevices', async () => {
        for (const key of KEYS) await setProfile(key, values[key]);
        await dropOwn();
      }),
    useProfileValues: () => run('useProfile', dropOwn),
  };
}

export type ReadabilitySettings = ReturnType<typeof useReadabilitySettings>;
