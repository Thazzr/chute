import { useSyncExternalStore } from 'react';
import { useT } from '../../i18n';
import { LAUNCH_LABELS, LAUNCH_MODES, type ProfileLaunchPrefs } from '../profiles/launchPrefs';
import { PillRow } from './settingsRows';

/** The focus key of the row's pills group, which is also the row's key in the section. */
export const LAUNCH_KEY = 'settings-launch';

/**
 * "Profile at launch", the same choice the avatar menu offers, over the same store: a pick in
 * either place shows in the other. It is kept on this TV for the current server only.
 */
export function LaunchRow({ prefs, origin }: { prefs: ProfileLaunchPrefs; origin: string }) {
  const t = useT();
  const record = useSyncExternalStore(prefs.subscribe, () => prefs.get(origin));
  return (
    <PillRow
      id={LAUNCH_KEY}
      title={t('launch.title')}
      hint={t('launch.hint')}
      scope="device"
      choices={LAUNCH_MODES.map((mode) => ({ value: mode, label: t(LAUNCH_LABELS[mode]) }))}
      selected={record.mode}
      onPick={(mode) => prefs.setMode(origin, mode)}
    />
  );
}
