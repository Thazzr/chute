import { ConfirmDialog } from '../../app/nav';
import { useT } from '../../i18n';

/**
 * "Sign out of {server}?" over the profile picker, so nobody signs the household out by accident
 * (a child at the picker). The screen routes Back to `onCancel`.
 */
export function SignOutDialog({
  server,
  ...actions
}: {
  server: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useT();
  return (
    <ConfirmDialog
      name="signout"
      title={t('profiles.signOut.title', { server })}
      cancel={t('profiles.signOut.cancel')}
      confirm={t('profiles.signOut.confirm')}
      {...actions}
    />
  );
}
