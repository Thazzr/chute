import type { MessageKey } from '../../i18n';

/** The moments the list offers, in seconds before the end; 0 is the end of the stream itself. */
export const NEXT_UP_SECONDS = [0, 10, 30, 60, 120] as const;

type Translate = (key: MessageKey, params?: Record<string, string>) => string;

/**
 * One moment as text: at or below 0 "at the end", a whole number of minutes as minutes, anything
 * else (also a stored value the list does not offer) as seconds.
 */
export function nextUpLabel(seconds: number, t: Translate): string {
  if (seconds <= 0) return t('settings.nextUp.atEnd');
  if (seconds % 60 !== 0) return t('settings.nextUp.seconds', { n: String(seconds) });
  const minutes = seconds / 60;
  return minutes === 1
    ? t('settings.nextUp.minute')
    : t('settings.nextUp.minutes', { n: String(minutes) });
}
