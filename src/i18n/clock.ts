import type { Language } from './translate';

/** The profile setting `ui.time_format`. `auto` follows the app language: German 24 h, English 12 h. */
export type TimeFormat = 'auto' | '12h' | '24h';

const two = (n: number) => String(n).padStart(2, '0');

/** "15:26" or "3:26 PM" for a wall-clock moment. */
export function formatWallClock(date: Date, format: TimeFormat, lang: Language): string {
  const twelve = format === '12h' || (format === 'auto' && lang === 'en');
  if (!twelve) return `${two(date.getHours())}:${two(date.getMinutes())}`;
  const hours = date.getHours() % 12 || 12;
  return `${hours}:${two(date.getMinutes())} ${date.getHours() < 12 ? 'AM' : 'PM'}`;
}
