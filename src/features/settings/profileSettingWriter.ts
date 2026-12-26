import { useCallback } from 'react';
import {
  hasDeviceScope,
  useHoldsDeviceValue,
  useProfileSetting,
  useResetProfileSettingAt,
  useServerKnowsSetting,
  useSetProfileSettingAt,
  type ProfileSettingKey,
  type SettingValues,
} from './profileSettings';
import { useWriteSequence } from './writeSequence';

/**
 * One profile setting for a row that edits it, written the way Silo's web app writes it. Not
 * optimistic: `value` is what the server answered last, so after a write it is the value the
 * server answered to it (a value this TV held is dropped, and the effective values are read again
 * then). Only one write runs at a time (`saving`); a press meanwhile does
 * nothing. A failed write leaves `value` as it was and sets `failed` until the next write succeeds.
 */
export function useProfileSettingWriter<K extends ProfileSettingKey>(
  key: K,
): {
  /** The server's settings know the key; without it nothing can be saved. */
  known: boolean;
  value: SettingValues[K];
  saving: boolean;
  failed: boolean;
  /**
   * Stores the value for the profile; this TV's own value, which would outrank it, is dropped.
   * Resolves to whether the write went through (false: it failed, or another write was running).
   */
  save(value: SettingValues[K]): Promise<boolean>;
  /** Removes the stored value (and this TV's own), so the server's default applies. */
  reset(): Promise<boolean>;
} {
  const known = useServerKnowsSetting(key);
  const { value } = useProfileSetting(key);
  const ownedByDevice = useHoldsDeviceValue(key);
  const setProfile = useSetProfileSettingAt('profile');
  const resetProfile = useResetProfileSettingAt('profile');
  const resetDevice = useResetProfileSettingAt('profile_device');
  const { saving, failed, run } = useWriteSequence<'write'>();

  const save = useCallback(
    (next: SettingValues[K]) =>
      run('write', async () => {
        await setProfile(key, next);
        if (ownedByDevice && hasDeviceScope(key)) await resetDevice(key);
      }),
    [run, ownedByDevice, setProfile, key, resetDevice],
  );

  const reset = useCallback(
    () =>
      run('write', async () => {
        await resetProfile(key);
        if (hasDeviceScope(key)) await resetDevice(key);
      }),
    [run, resetProfile, key, resetDevice],
  );

  return { known, value, saving, failed: failed !== null, save, reset };
}
