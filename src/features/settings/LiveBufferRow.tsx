import { useT } from '../../i18n';
import { PillRow } from './settingsRows';
import { useThisTvSetting } from './thisTv';

/** An override on this TV only. Dropping it lets the profile or server decide again. */
export function LiveBufferRow({ serverDefault }: { serverDefault: number }) {
  const t = useT();
  const buffer = useThisTvSetting('tv.live_buffer_seconds');
  const seconds = (n: number) =>
    n === 0 ? t('settings.liveBuffer.auto') : t('settings.rewind.seconds', { seconds: n });
  const inherited = buffer.source === 'profile' ? buffer.value : serverDefault;
  return (
    <PillRow<0 | 5 | 10 | 'inherit'>
      id="settings-live-buffer"
      title={t('settings.liveBuffer.title')}
      hint={t('settings.liveBuffer.hint')}
      scope="device"
      choices={[
        {
          value: 'inherit',
          label: buffer.own
            ? t('settings.liveBuffer.reset')
            : t('settings.liveBuffer.inherit', { value: seconds(inherited) }),
        },
        { value: 0, label: seconds(0) },
        { value: 5, label: seconds(5) },
        { value: 10, label: seconds(10) },
      ]}
      selected={!buffer.answered ? null : buffer.own ? buffer.value : 'inherit'}
      onPick={(value) => {
        if (value !== 'inherit') buffer.hold(value);
        else if (buffer.own) buffer.release();
      }}
      busy={buffer.busy}
      failed={buffer.failed}
    />
  );
}
