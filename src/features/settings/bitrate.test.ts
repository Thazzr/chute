import { describe, expect, it } from 'vitest';
import { translate } from '../../i18n';
import { bitrateOptions, formatBitrate, formatRateFloored } from './bitrate';

const label = (kbps: number, lang: 'en' | 'de') =>
  formatBitrate(kbps, lang, (key, params) => translate(lang, key, params));

describe('bitrateOptions', () => {
  it('lists the steps', () => {
    expect(bitrateOptions(null)).toEqual([
      1500, 2000, 4000, 6000, 10000, 15000, 20000, 40000, 60000, 100000, 200000,
    ]);
    expect(bitrateOptions(4000)).toHaveLength(11);
  });

  it('adds a stored value that is not a step at its sorted place', () => {
    expect(bitrateOptions(3000).slice(0, 4)).toEqual([1500, 2000, 3000, 4000]);
    expect(bitrateOptions(500)[0]).toBe(500);
    expect(bitrateOptions(250000).at(-1)).toBe(250000);
  });
});

describe('formatBitrate', () => {
  it('reads Mbps with at most one decimal in the language number format', () => {
    expect(label(1500, 'en')).toBe('1.5 Mbps');
    expect(label(1500, 'de')).toBe('1,5 Mbps');
    expect(label(2000, 'en')).toBe('2 Mbps');
    expect(label(200000, 'de')).toBe('200 Mbps');
    expect(label(3250, 'en')).toBe('3.3 Mbps');
  });

  it('reads a value under 1000 as kbps', () => {
    expect(label(999, 'en')).toBe('999 kbps');
    expect(label(1000, 'en')).toBe('1 Mbps');
  });
});

describe('formatRateFloored', () => {
  const floored = (kbps: number, lang: 'en' | 'de') =>
    formatRateFloored(kbps, lang, (key, params) => translate(lang, key, params));

  it.each([
    [999, '999 kbps', '999 kbps'],
    [999.9, '999 kbps', '999 kbps'],
    [1000, '1 Mbps', '1 Mbps'],
    [4567, '4.5 Mbps', '4,5 Mbps'],
    [4567.9, '4.5 Mbps', '4,5 Mbps'],
    [9999, '9.9 Mbps', '9,9 Mbps'],
    [10000, '10 Mbps', '10 Mbps'],
    [25999, '25 Mbps', '25 Mbps'],
  ])('reads %s kbit/s cut down, never rounded up', (kbps, en, de) => {
    expect(floored(kbps, 'en')).toBe(en);
    expect(floored(kbps, 'de')).toBe(de);
  });

  it('leaves formatBitrate rounding as it was', () => {
    expect(label(4567, 'en')).toBe('4.6 Mbps');
  });
});
