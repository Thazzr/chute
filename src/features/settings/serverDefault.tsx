import { useEffect, useRef, useState } from 'react';
import { getCurrentFocusKey, setFocus } from '../../app/nav';
import { Button } from '../../app/ui';
import { useT } from '../../i18n';
import {
  useProfileSettings,
  useRereadEffectiveSettings,
  useResetProfileSettingAt,
  useSetProfileSettingAt,
  type SettingValues,
} from './profileSettings';
import { SaveFailed } from './settingsRows';

/** The line that says the value in effect is the server's default, with the shown label of that value. */
export function serverDefaultNote(t: ReturnType<typeof useT>, label: string): string {
  return t('settings.serverDefault.note', { value: label });
}

/**
 * "Use the server's default", mounted only while a value of the profile is stored. When it leaves
 * while it holds the focus (the reset worked), the focus goes to the setting's own row, through
 * the queued `setFocus`: the navigation service removes the row's element in a queue of its own,
 * and `moveFocusTo` would run before that.
 */
export function ServerDefaultReset({
  focusKey,
  settingKey,
  saving,
  failed,
  onReset,
}: {
  focusKey: string;
  /** The focus key of the setting's row, where the focus goes when this row leaves while focused. */
  settingKey: string;
  saving: boolean;
  failed: boolean;
  onReset: () => void;
}) {
  const t = useT();
  useEffect(
    () => () => {
      if (getCurrentFocusKey() === focusKey) void setFocus(settingKey);
    },
    [focusKey, settingKey],
  );
  return (
    <>
      <div className="settings-choices">
        <Button
          focusKey={focusKey}
          className="choice settings-pill"
          data-testid={focusKey}
          aria-disabled={saving}
          onClick={onReset}
        >
          {t('settings.serverDefault.use')}
        </Button>
      </div>
      {failed ? <SaveFailed /> : null}
    </>
  );
}

/** The settings whose default an administrator can change, so the profile may have none of its own. */
type ServerDefaultKey = 'ui.next_up_mode' | 'ui.next_up_new_releases_first';

/** The step that was used last and whose write failed. */
type Step = 'value' | 'reset';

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
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<Step | null>(null);
  // Set at once, where `saving` only shows after the next render: two presses in a row are one run.
  const running = useRef(false);

  const run = async (step: Step, write: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setSaving(true);
    try {
      await write();
      setFailed(null);
    } catch {
      setFailed(step);
    } finally {
      running.current = false;
      setSaving(false);
    }
  };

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
