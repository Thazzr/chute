import { describe, expect, it } from 'vitest';
import {
  DATE_FORMATS,
  formatCalendarDate,
  formatDayRange,
  formatWrittenDate,
  type DateFormat,
  type DateStyle,
} from './dates';
import type { Language } from './translate';

const JAN_20 = { year: 2008, month: 1, day: 20 };

describe('formatCalendarDate', () => {
  // [format, language, short, medium, long]
  const CASES: [DateFormat, Language, string, string, string][] = [
    ['auto', 'en', 'Jan 20', 'Jan 20, 2008', 'January 20, 2008'],
    ['auto', 'de', '20. Jan.', '20. Jan. 2008', '20. Januar 2008'],
    ['DD/MM/YYYY', 'en', '20 Jan', '20 Jan 2008', '20 January 2008'],
    ['DD/MM/YYYY', 'de', '20. Jan.', '20. Jan. 2008', '20. Januar 2008'],
    ['MM/DD/YYYY', 'en', 'Jan 20', 'Jan 20, 2008', 'January 20, 2008'],
    ['MM/DD/YYYY', 'de', '20. Jan.', '20. Jan. 2008', '20. Januar 2008'],
    ['YYYY-MM-DD', 'en', '2008-01-20', '2008-01-20', '2008-01-20'],
    ['YYYY-MM-DD', 'de', '2008-01-20', '2008-01-20', '2008-01-20'],
  ];
  const styles: DateStyle[] = ['short', 'medium', 'long'];

  it.each(CASES)('writes %s in %s as the exact text of every style', (format, lang, ...texts) => {
    expect(styles.map((style) => formatCalendarDate(JAN_20, style, lang, format))).toEqual(texts);
  });

  it('covers every format the setting has', () => {
    expect(CASES.map(([format]) => format)).toEqual(expect.arrayContaining([...DATE_FORMATS]));
  });

  it('pads the month and day of the ISO date, and keeps the year at four digits', () => {
    expect(formatCalendarDate({ year: 2008, month: 3, day: 4 }, 'medium', 'en', 'YYYY-MM-DD')).toBe(
      '2008-03-04',
    );
    expect(formatCalendarDate({ year: 987, month: 12, day: 31 }, 'long', 'de', 'YYYY-MM-DD')).toBe(
      '0987-12-31',
    );
  });

  it('keeps the calendar day in a time zone west of UTC, near midnight', () => {
    const before = process.env.TZ;
    process.env.TZ = 'America/Los_Angeles';
    try {
      expect(formatCalendarDate({ year: 2008, month: 1, day: 1 }, 'medium', 'en', 'auto')).toBe(
        'Jan 1, 2008',
      );
      expect(
        formatCalendarDate({ year: 2008, month: 12, day: 31 }, 'medium', 'en', 'DD/MM/YYYY'),
      ).toBe('31 Dec 2008');
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });
});

describe('formatWrittenDate', () => {
  // [format, language, text]: the month is written out in every format, which only sets the order.
  const CASES: [DateFormat, Language, string][] = [
    ['auto', 'en', 'January 20, 2008'],
    ['auto', 'de', '20. Januar 2008'],
    ['DD/MM/YYYY', 'en', '20 January 2008'],
    ['DD/MM/YYYY', 'de', '20. Januar 2008'],
    ['MM/DD/YYYY', 'en', 'January 20, 2008'],
    ['MM/DD/YYYY', 'de', '20. Januar 2008'],
    ['YYYY-MM-DD', 'en', 'January 20, 2008'],
    ['YYYY-MM-DD', 'de', '20. Januar 2008'],
  ];

  it.each(CASES)('writes %s in %s with the month in letters', (format, lang, text) => {
    expect(formatWrittenDate(JAN_20, lang, format)).toBe(text);
  });
});

describe('formatDayRange', () => {
  const from = { year: 2026, month: 12, day: 21 };
  const to = { year: 2026, month: 12, day: 27 };

  it.each<[DateFormat, Language, string]>([
    ['auto', 'en', 'Dec 21 – 27, 2026'],
    ['auto', 'de', '21.–27. Dez. 2026'],
    ['DD/MM/YYYY', 'en', '21 – 27 Dec 2026'],
    ['YYYY-MM-DD', 'de', '2026-12-21 – 2026-12-27'],
  ])('writes a range in %s in %s without what both days share', (format, lang, text) => {
    // Which kind of space stands around the dash changes with the engine's locale data.
    expect(formatDayRange(from, to, lang, format).replace(/\s/g, ' ')).toBe(text);
  });
});
