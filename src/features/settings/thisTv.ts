import {
  useProfileSettings,
  useRereadEffectiveSettings,
  useResetProfileSettingAt,
  useSetProfileSettingAt,
  type DeviceSettingKey,
  type SettingValues,
} from './profileSettings';
import { useWriteSequence } from './writeSequence';

/**
 * A setting this TV can hold a value of its own for (`own`), which then outranks the profile's. Not
 * optimistic, and one write runs at a time. Nothing is written before the server has answered: until
 * then the app does not know whose value it shows.
 */
export function useThisTvSetting<K extends DeviceSettingKey>(key: K) {
  const { values, sources, answered } = useProfileSettings();
  const setProfile = useSetProfileSettingAt('profile');
  const resetProfile = useResetProfileSettingAt('profile');
  const setDevice = useSetProfileSettingAt('profile_device');
  const resetDevice = useResetProfileSettingAt('profile_device');
  const reread = useRereadEffectiveSettings();
  const { saving, failed, run } = useWriteSequence<'write'>();

  const source = sources[key];
  const own = source === 'profile_device';
  const write = (sequence: () => Promise<void>) => {
    if (answered) void run('write', sequence);
  };
  /** Stores a value for this TV; null too, as it must outrank a value the profile has. */
  const hold = (next: SettingValues[K]) =>
    write(async () => {
      await setDevice(key, next);
      await reread();
    });
  /** Drops this TV's value, so the profile's applies again. */
  const release = () => write(() => resetDevice(key));

  return {
    value: values[key],
    source,
    own,
    answered,
    busy: saving || !answered,
    failed: failed !== null,
    hold,
    release,
    /** Gives this TV the value in effect as its own, or goes back to the profile's. */
    toggleOwn: () => (own ? release() : hold(values[key])),
    /** Stores a pick where the value in effect lives; null at the profile removes what it stores. */
    pick: (next: SettingValues[K]) => {
      if (own) hold(next);
      else write(() => (next === null ? resetProfile(key) : setProfile(key, next)));
    },
  };
}

export type ThisTvSetting<K extends DeviceSettingKey> = ReturnType<typeof useThisTvSetting<K>>;
