import type { Language } from './translate';

/**
 * 48000 as "48.000" (German) or "48,000" (English). Grouped by hand: a TV's Chromium may ship
 * without the locale data `toLocaleString` needs.
 */
export function groupThousands(value: number, lang: Language): string {
  return String(Math.round(value)).replace(/\B(?=(\d{3})+$)/g, lang === 'de' ? '.' : ',');
}
