import { describe, expect, it } from 'vitest';
import { groupThousands } from './numbers';

describe('groupThousands', () => {
  it.each([
    [0, 'de', '0'],
    [999, 'de', '999'],
    [1000, 'de', '1.000'],
    [48000, 'de', '48.000'],
    [1234567, 'de', '1.234.567'],
    [48000, 'en', '48,000'],
    [44100.4, 'en', '44,100'],
  ] as const)('writes %i as %s in %s', (value, lang, expected) => {
    expect(groupThousands(value, lang)).toBe(expected);
  });
});
