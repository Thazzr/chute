import type { Language } from './translate';

/** The profile setting `ui.date_format`: `auto` follows the app's language, the rest are Silo's choices. */
export const DATE_FORMATS = ['auto', 'DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];

export type DateStyle = 'short' | 'medium' | 'long';

/** A day on the calendar, which has no time zone. */
export interface CalendarDate {
  year: number;
  month: number;
  day: number;
}

const STYLES: Record<DateStyle, Intl.DateTimeFormatOptions> = {
  short: { month: 'short', day: 'numeric' },
  medium: { year: 'numeric', month: 'short', day: 'numeric' },
  long: { year: 'numeric', month: 'long', day: 'numeric' },
};

const two = (n: number) => String(n).padStart(2, '0');

/**
 * A calendar date as the app writes it: with month names in the app's language ("Jan 20, 2008",
 * "20. Jan. 2008"), or as "2008-01-20" in every style for `YYYY-MM-DD`. `DD/MM/YYYY` and
 * `MM/DD/YYYY` only set the order of day and month, and only in English: the German order stays.
 */
export function formatCalendarDate(
  date: CalendarDate,
  style: DateStyle,
  lang: Language,
  format: DateFormat,
): string {
  if (format === 'YYYY-MM-DD') {
    return `${String(date.year).padStart(4, '0')}-${two(date.month)}-${two(date.day)}`;
  }
  const locale =
    lang === 'en' && format === 'DD/MM/YYYY'
      ? 'en-GB'
      : lang === 'en' && format === 'MM/DD/YYYY'
        ? 'en-US'
        : lang;
  // UTC on both sides: a calendar date has no time zone, and local time could shift the day.
  return new Intl.DateTimeFormat(locale, { ...STYLES[style], timeZone: 'UTC' }).format(
    new Date(Date.UTC(date.year, date.month - 1, date.day)),
  );
}
