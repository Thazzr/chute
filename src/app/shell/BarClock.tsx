import { useEffect, useState } from 'react';
import { useProfileSetting } from '../../features/settings/profileSettings';
import { useLanguage } from '../../i18n';
import { formatWallClock } from '../../i18n/clock';

const MINUTE = 60_000;

/**
 * The time of day in the top bar, in the profile's time format. A component of its own, so that the
 * turn of the minute draws nothing else again. It is no control and no live region: assistive
 * technology finds the time but does not announce it every minute.
 */
export function BarClock() {
  const lang = useLanguage();
  const format = useProfileSetting('ui.time_format').value;
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    // Always read from the clock, never counted on: a timer that was held back in the background
    // still shows the right time, and the next one is due at a full minute again.
    const nextMinute = (Math.floor(now.getTime() / MINUTE) + 1) * MINUTE;
    const id = setTimeout(() => setNow(new Date()), nextMinute - Date.now());
    return () => clearTimeout(id);
  }, [now]);
  return (
    <time
      className="topbar-clock"
      data-testid="topbar-clock"
      dateTime={formatWallClock(now, '24h', lang)}
    >
      {formatWallClock(now, format, lang)}
    </time>
  );
}
