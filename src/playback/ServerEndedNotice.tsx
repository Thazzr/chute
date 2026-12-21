// What the player shows when an administrator ended the playback from Silo's dashboard: a notice
// (not an error) with the message, if there is one, and the way out.
import { Button, Screen } from '../app/ui';
import { useT } from '../i18n';

export interface ServerEndedNoticeProps {
  admin: boolean;
  /** The server's own heading; null = the text for who ended it. */
  title: string | null;
  message: string | null;
  onExit: () => void;
}

export function ServerEndedNotice({ admin, title, message, onExit }: ServerEndedNoticeProps) {
  const t = useT();
  return (
    <Screen
      title={title ?? t(admin ? 'player.server.ended.admin' : 'player.server.ended.other')}
      onBack={onExit}
      testId="player-server-ended"
    >
      {message ? <p role="alert">{message}</p> : null}
      <Button focusKey="player-back" onClick={onExit}>
        {t('player.back')}
      </Button>
    </Screen>
  );
}
