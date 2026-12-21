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

/** "1.5 Mbps" / "1,5 Mbps", "2 Mbps"; below 1000 kbit/s "{n} kbps". Formatted by hand, as `numbers.ts` is. */
export function formatBitrate(
  kbps: number,
  lang: Language,
  t: (key: MessageKey, params: Record<string, string>) => string,
): string {
  if (kbps < 1000) return t('settings.bitrate.kbps', { n: String(kbps) });
  const mbps = String(Math.round(kbps / 100) / 10);
  return t('settings.bitrate.mbps', { n: lang === 'de' ? mbps.replace('.', ',') : mbps });
}
