import { Button } from '../../app/ui';
import { useT } from '../../i18n';
import { serverDefaultNote, type ServerDefaultSetting } from './serverDefault';
import { PillRow, ScopeLine, type Choice } from './settingsRows';

export const ARRANGE_ROWS_KEY = 'settings-arrange-rows';
export const NEXT_UP_MODE_KEY = 'settings-next-up-mode';
export const NEXT_UP_MODE_RESET_KEY = `${NEXT_UP_MODE_KEY}-reset`;
export const NEW_EPISODES_FIRST_KEY = 'settings-new-episodes-first';
export const NEW_EPISODES_FIRST_RESET_KEY = `${NEW_EPISODES_FIRST_KEY}-reset`;

/** "Arrange rows": the way to the page that orders, shows and hides the rows of Home and the libraries. */
export function ArrangeRowsRow({ onOpen }: { onOpen: () => void }) {
  const t = useT();
  return (
    <>
      <p className="settings-name" id={`${ARRANGE_ROWS_KEY}-label`}>
        {t('settings.homeRows.title')}
      </p>
      <p className="settings-hint">{t('settings.homeRows.hint')}</p>
      <ScopeLine scope="profile" />
      <div className="settings-choices">
        <Button
          focusKey={ARRANGE_ROWS_KEY}
          className="choice settings-pill"
          data-testid={ARRANGE_ROWS_KEY}
          aria-describedby={`${ARRANGE_ROWS_KEY}-label`}
          onClick={onOpen}
        >
          {t('settings.homeRows.open')}
        </Button>
      </div>
    </>
  );
}

/**
 * "Next up episodes": with Continue Watching or in a row of their own. While the profile stores
 * none, a line under the hint names the server's default, which is the marked pill.
 */
export function NextUpModeRow({ setting }: { setting: ServerDefaultSetting<'ui.next_up_mode'> }) {
  const t = useT();
  const choices: Choice<'combined' | 'separate'>[] = [
    { value: 'combined', label: t('settings.nextUpMode.combined') },
    { value: 'separate', label: t('settings.nextUpMode.separate') },
  ];
  const label = choices.find((choice) => choice.value === setting.value)!.label;
  return (
    <PillRow
      id={NEXT_UP_MODE_KEY}
      title={t('settings.nextUpMode.title')}
      hint={t('settings.nextUpMode.hint')}
      notice={setting.stored ? undefined : serverDefaultNote(t, label)}
      scope="profile"
      choices={choices}
      selected={setting.value}
      onPick={(value) => void setting.save(value)}
      busy={setting.saving}
      failed={setting.failed === 'value'}
    />
  );
}

/** "Show new episodes first": On or Off, with the server's default named while the profile has none. */
export function NewEpisodesFirstRow({
  setting,
}: {
  setting: ServerDefaultSetting<'ui.next_up_new_releases_first'>;
}) {
  const t = useT();
  const choices: Choice<boolean>[] = [
    { value: true, label: t('settings.on') },
    { value: false, label: t('settings.off') },
  ];
  return (
    <PillRow
      id={NEW_EPISODES_FIRST_KEY}
      title={t('settings.newEpisodesFirst.title')}
      hint={t('settings.newEpisodesFirst.hint')}
      notice={
        setting.stored
          ? undefined
          : serverDefaultNote(t, t(setting.value ? 'settings.on' : 'settings.off'))
      }
      scope="profile"
      choices={choices}
      selected={setting.value}
      onPick={(value) => void setting.save(value)}
      busy={setting.saving}
      failed={setting.failed === 'value'}
    />
  );
}
