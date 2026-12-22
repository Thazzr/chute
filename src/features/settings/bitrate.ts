import type { Language, MessageKey } from '../../i18n';

/** The steps of the maximum bitrate, in kbit/s (the web app's list). "No limit" is no step. */
export const BITRATE_STEPS = [
  1500, 2000, 4000, 6000, 10000, 15000, 20000, 40000, 60000, 100000, 200000,
] as const;

/** The steps, with a stored value that is not one added at its sorted place so it stays selectable. */
export function bitrateOptions(stored: number | null): number[] {
  const steps: number[] = [...BITRATE_STEPS];
  if (stored === null || steps.includes(stored)) return steps;
  return [...steps, stored].sort((a, b) => a - b);
}

type Translate = (key: MessageKey, params: Record<string, string>) => string;

/** "{n} Mbps" with the German decimal comma. */
function mbpsText(mbps: number, lang: Language, t: Translate): string {
  const n = String(mbps);
  return t('settings.bitrate.mbps', { n: lang === 'de' ? n.replace('.', ',') : n });
}

/** "1.5 Mbps" / "1,5 Mbps", "2 Mbps"; below 1000 kbit/s "{n} kbps". Formatted by hand, as `numbers.ts` is. */
export function formatBitrate(kbps: number, lang: Language, t: Translate): string {
  if (kbps < 1000) return t('settings.bitrate.kbps', { n: String(kbps) });
  return mbpsText(Math.round(kbps / 100) / 10, lang, t);
}

/**
 * A rate cut down, never rounded up, so a limit reads as at most what it is: whole kbit/s, below
 * 10 Mbit/s one decimal, from there whole Mbit/s ("4.5 Mbps" for 4567 kbit/s, "9.9 Mbps" for 9999).
 */
export function formatRateFloored(kbps: number, lang: Language, t: Translate): string {
  const whole = Math.floor(kbps);
  if (whole < 1000) return t('settings.bitrate.kbps', { n: String(whole) });
  return mbpsText(whole < 10000 ? Math.floor(whole / 100) / 10 : Math.floor(whole / 1000), lang, t);
}
