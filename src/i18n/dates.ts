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
  return formatInLocale(date, STYLES[style], lang, format);
}

/**
 * The date with the month written out ("January 20, 2008", "20. Januar 2008") in every format: the
 * format only sets the order of day and month (the same mapping as `formatCalendarDate`), and
 * `YYYY-MM-DD` leaves the order to the app's language.
 */
export function formatWrittenDate(date: CalendarDate, lang: Language, format: DateFormat): string {
  return formatInLocale(date, STYLES.long, lang, format);
}

/** A day as a heading over what happens on it: "Monday, December 21", "Montag, 21. Dezember". */
export function formatDayHeading(date: CalendarDate, lang: Language, format: DateFormat): string {
  return formatInLocale(date, { weekday: 'long', month: 'long', day: 'numeric' }, lang, format);
}

/** "Mon", "Mo". */
export function formatShortWeekday(date: CalendarDate, lang: Language): string {
  return formatInLocale(date, { weekday: 'short' }, lang, 'auto');
}

/** From one day to another, without what both share: "Dec 21 – 27, 2026", "21.–27. Dez. 2026"; one day is itself. */
export function formatDayRange(
  from: CalendarDate,
  to: CalendarDate,
  lang: Language,
  format: DateFormat,
): string {
  if (format === 'YYYY-MM-DD') {
    const ends = [from, to].map((date) => formatCalendarDate(date, 'medium', lang, format));
    return [...new Set(ends)].join(' – ');
  }
  return formatterFor(STYLES.medium, lang, format).formatRange(utcDate(from), utcDate(to));
}

function formatInLocale(
  date: CalendarDate,
  options: Intl.DateTimeFormatOptions,
  lang: Language,
  format: DateFormat,
): string {
  return formatterFor(options, lang, format).format(utcDate(date));
}

const utcDate = ({ year, month, day }: CalendarDate) => new Date(Date.UTC(year, month - 1, day));

function formatterFor(
  options: Intl.DateTimeFormatOptions,
  lang: Language,
  format: DateFormat,
): Intl.DateTimeFormat {
  const locale =
    lang === 'en' && format === 'DD/MM/YYYY'
      ? 'en-GB'
      : lang === 'en' && format === 'MM/DD/YYYY'
        ? 'en-US'
        : lang;
  // UTC on both sides: a calendar date has no time zone, and local time could shift the day.
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });
}
