import { describe, expect, it } from 'vitest';
import { formatWallClock } from './clock';

describe('formatWallClock', () => {
  const at = (h: number, m: number) => new Date(2026, 10, 10, h, m);

  it('writes 24 h with two digits', () => {
    expect(formatWallClock(at(15, 26), '24h', 'en')).toBe('15:26');
    expect(formatWallClock(at(7, 5), '24h', 'de')).toBe('07:05');
    expect(formatWallClock(at(0, 0), '24h', 'en')).toBe('00:00');
  });

  it('writes 12 h with AM and PM, noon and midnight as 12', () => {
    expect(formatWallClock(at(15, 26), '12h', 'de')).toBe('3:26 PM');
    expect(formatWallClock(at(7, 5), '12h', 'de')).toBe('7:05 AM');
    expect(formatWallClock(at(0, 5), '12h', 'de')).toBe('12:05 AM');
    expect(formatWallClock(at(12, 0), '12h', 'de')).toBe('12:00 PM');
  });

  it('follows the language for auto: German 24 h, English 12 h', () => {
    expect(formatWallClock(at(15, 26), 'auto', 'de')).toBe('15:26');
    expect(formatWallClock(at(15, 26), 'auto', 'en')).toBe('3:26 PM');
  });
});
