import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useSilo } from '../../app/SiloContext';
import {
  useProfileSettings,
  useResetProfileSettingAt,
  useSetProfileSettingAt,
} from './profileSettings';

const KEY = 'ui.title_art';

/** Where the effective value comes from: the profile (every device), this TV, or the server's default. */
export type TitleArtSource = 'profile' | 'profile_device' | 'default';

/** The row that was used last and whose write failed. */
export type TitleArtStep = 'value' | 'allDevices' | 'reset';

/**
 * `ui.title_art` as the three rows of the Appearance section edit it. Unlike the other settings
 * the profile's value outranks this TV's own one, so "apply to all devices" is the profile's
 * value standing, and the profile's value is the only one a device cannot override. One write
 * sequence runs at a time for the three rows together (`saving`); a press meanwhile does nothing.
 * Not optimistic: after a sequence the effective values are read again, and a failed step stops
 * the sequence and sets `failed` to the row that was used.
 */
export function useTitleArtSetting() {
  const { baseUrl, session } = useSilo();
  const queryClient = useQueryClient();
  const { values, sources } = useProfileSettings();
  const setProfile = useSetProfileSettingAt('profile');
  const setDevice = useSetProfileSettingAt('profile_device');
  const resetProfile = useResetProfileSettingAt('profile');
  const resetDevice = useResetProfileSettingAt('profile_device');
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<TitleArtStep | null>(null);
  // Set at once, where `saving` only shows after the next render: two presses in a row are one run.
  const running = useRef(false);

  const value = values[KEY];
  const stored = sources[KEY];
  const source: TitleArtSource =
    stored === 'profile' || stored === 'profile_device' ? stored : 'default';

  const run = async (step: TitleArtStep, sequence: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setSaving(true);
    try {
      await sequence();
      setFailed(null);
    } catch {
      setFailed(step);
    } finally {
      running.current = false;
      setSaving(false);
    }
  };

  /** Resolves once the effective values have been read again, so the rows show what the server holds. */
  const reread = () =>
    queryClient.invalidateQueries({
      queryKey: ['settings', 'effective', baseUrl, session.get()?.profileId ?? ''],
    });

  return {
    value,
    source,
    saving,
    failed,
    /** Picks the value, for every device when the profile's value stands, else for this TV. */
    setValue: (next: boolean) =>
      run('value', async () => {
        await (source === 'profile' ? setProfile(KEY, next) : setDevice(KEY, next));
        await reread();
      }),
    /** Makes the value in effect the profile's (on) or this TV's own again (off). */
    setAllDevices: (all: boolean) => {
      if (all === (source === 'profile')) return Promise.resolve();
      return run('allDevices', async () => {
        if (all) {
          await setProfile(KEY, value);
          await reread();
        } else {
          // The TV's value is stored first: dropping the profile's would otherwise leave nothing.
          await setDevice(KEY, value);
          await resetProfile(KEY);
        }
      });
    },
    /** Drops the profile's and this TV's value, so the server's default applies. */
    resetToDefault: () =>
      run('reset', async () => {
        await resetDevice(KEY);
        if (source === 'profile') await resetProfile(KEY);
      }),
  };
}

export type TitleArtSetting = ReturnType<typeof useTitleArtSetting>;
