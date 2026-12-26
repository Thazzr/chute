import { expect, it } from 'vitest';
import { dayIn, weekDays, weekOf } from './week';

it('tells the day of the viewer’s time zone, not that of UTC', () => {
  const now = new Date('2027-01-03T12:30:00Z');
  expect(dayIn('Pacific/Auckland', now)).toBe('2027-01-04');
  expect(dayIn('Europe/Berlin', now)).toBe('2027-01-03');
  expect(dayIn('America/New_York', new Date('2027-01-01T03:00:00Z'))).toBe('2026-12-31');
});

it.each([
  ['a Monday', '2026-12-21', '2026-12-21', '2026-12-27'],
  ['a Sunday', '2026-12-27', '2026-12-21', '2026-12-27'],
  ['a day after the turn of the year', '2027-01-02', '2026-12-28', '2027-01-03'],
  ['the night the clocks go forward', '2026-03-29', '2026-03-23', '2026-03-29'],
  ['the day after they went back', '2026-10-26', '2026-10-26', '2026-11-01'],
])('puts %s in its week from Monday to Sunday', (_, day, monday, sunday) => {
  const days = weekDays(weekOf(day));
  expect(days).toHaveLength(7);
  expect([days[0], days[6]]).toEqual([monday, sunday]);
  expect(days).toContain(day);
});
