import { useT } from '../../i18n';
import { getPlatform } from '../../platform';
import { ConfirmDialog } from './Dialog';

/**
 * "Exit the app?" over the current screen; the Navigator routes Back to `onClose`. Exit asks the
 * platform to close the app and then closes the popup too, which is what remains visible where the
 * platform cannot close the app (the browser).
 */
export function ExitDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  return (
    <ConfirmDialog
      name="exit"
      title={t('exit.title')}
      cancel={t('exit.cancel')}
      confirm={t('exit.confirm')}
      onCancel={onClose}
      onConfirm={() => {
        getPlatform().exitApp();
        // Where the app cannot be closed (the browser) nothing happened: back to the screen.
        onClose();
      }}
    />
  );
}
