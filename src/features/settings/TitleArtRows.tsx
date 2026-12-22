import { useEffect } from 'react';
import { getCurrentFocusKey, setFocus } from '../../app/nav';
import { Button } from '../../app/ui';
import { useT } from '../../i18n';
import { PillRow, SaveFailed, type Choice } from './settingsRows';
import type { TitleArtSetting } from './titleArt';

export const TITLE_ART_KEY = 'settings-title-art';
export const TITLE_ART_ALL_KEY = 'settings-title-art-all';
export const TITLE_ART_RESET_KEY = 'settings-title-art-reset';

/** "Show title art": the value in effect, written for every device or for this TV only. */
export function TitleArtRow({ titleArt }: { titleArt: TitleArtSetting }) {
  const t = useT();
  const choices: Choice<boolean>[] = [
    { value: true, label: t('settings.on') },
    { value: false, label: t('settings.off') },
  ];
  return (
    <PillRow
      id={TITLE_ART_KEY}
      title={t('settings.titleArt.title')}
      hint={t('settings.titleArt.hint')}
      scope={null}
      choices={choices}
      selected={titleArt.value}
      onPick={(value) => void titleArt.setValue(value)}
      busy={titleArt.saving}
      failed={titleArt.failed === 'value'}
    />
  );
}

/** "Apply to all devices", and under it the line that says where the value in effect comes from. */
export function TitleArtAllDevicesRow({ titleArt }: { titleArt: TitleArtSetting }) {
  const t = useT();
  const choices: Choice<boolean>[] = [
    { value: true, label: t('settings.on') },
    { value: false, label: t('settings.off') },
  ];
  const note =
    titleArt.source === 'profile'
      ? t('settings.titleArt.note.all')
      : titleArt.source === 'profile_device'
        ? t('settings.titleArt.note.own')
        : t('settings.titleArt.note.default', {
            value: t(titleArt.value ? 'settings.on' : 'settings.off'),
          });
  return (
    <>
      <PillRow
        id={TITLE_ART_ALL_KEY}
        title={t('settings.titleArt.allDevices')}
        hint={t('settings.titleArt.allDevicesHint')}
        scope={null}
        choices={choices}
        selected={titleArt.source === 'profile'}
        onPick={(all) => void titleArt.setAllDevices(all)}
        busy={titleArt.saving}
        failed={titleArt.failed === 'allDevices'}
      />
      <p className="settings-scope" data-testid="settings-title-art-note">
        {note}
      </p>
    </>
  );
}

/**
 * "Use the server's default", mounted only while a value of the profile or this TV is stored. When
 * it leaves while it holds the focus (the reset worked), the focus goes to the first row of the
 * group, through the queued `setFocus`: the navigation service removes the row's element in a queue
 * of its own, and `moveFocusTo` would run before that.
 */
export function TitleArtResetRow({ titleArt }: { titleArt: TitleArtSetting }) {
  const t = useT();
  useEffect(
    () => () => {
      if (getCurrentFocusKey() === TITLE_ART_RESET_KEY) void setFocus(TITLE_ART_KEY);
    },
    [],
  );
  return (
    <>
      <div className="settings-choices">
        <Button
          focusKey={TITLE_ART_RESET_KEY}
          className="choice settings-pill"
          data-testid={TITLE_ART_RESET_KEY}
          aria-disabled={titleArt.saving}
          onClick={() => void titleArt.resetToDefault()}
        >
          {t('settings.titleArt.reset')}
        </Button>
      </div>
      {titleArt.failed === 'reset' ? <SaveFailed /> : null}
    </>
  );
}
