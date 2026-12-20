// What the player shows when the server ended a session that stayed paused too long: a notice (not
// an error), with the way to continue where the viewer left off.
import { useEffect } from 'react';
import { Button, Screen } from '../app/ui';
import { useT } from '../i18n';
import { getPlatform } from '../platform';
import { formatClock } from './format';

export interface PausedTimeoutNoticeProps {
  title: string;
  /** Source seconds to continue at. */
  position: number;
  onContinue: () => void;
  onExit: () => void;
}

export function PausedTimeoutNotice({
  title,
  position,
  onContinue,
  onExit,
}: PausedTimeoutNoticeProps) {
  const t = useT();
  // The remote's Play and Play/Pause keys do what OK on the first button does.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const key = getPlatform().mapKey(e);
      if (key === 'play' || key === 'playPause') {
        e.preventDefault();
        onContinue();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onContinue]);
  return (
    <Screen title={title} onBack={onExit} testId="player-paused-timeout">
      <p role="alert">{t('player.error.pausedTimeout')}</p>
      <Button focusKey="player-continue" autoFocus onClick={onContinue}>
        {t('player.resumeFrom', { time: formatClock(position) })}
      </Button>
      <Button focusKey="player-back" onClick={onExit}>
        {t('player.back')}
      </Button>
    </Screen>
  );
}
