import { describe, expect, it } from 'vitest';
import { MAX_KBPS, addBytes, measureEnded, measureWindows, retrySeconds } from './speedMeter';

/** Windows from a list of [index, bytes] pairs; the rest are silent. */
function windowsOf(entries: [number, number][]): (number | undefined)[] {
  const windows: (number | undefined)[] = [];
  for (const [index, bytes] of entries) windows[index] = bytes;
  return windows;
}

describe('addBytes', () => {
  it('puts bytes into the window of floor(ms / 500) and adds up what falls into one', () => {
    const windows: (number | undefined)[] = [];
    addBytes(windows, 0, 1);
    addBytes(windows, 499.9, 10);
    addBytes(windows, 500, 100);
    addBytes(windows, 1250, 1000);
    addBytes(windows, 1499, 10_000);
    expect(windows[0]).toBe(11);
    expect(windows[1]).toBe(100);
    expect(windows[2]).toBe(11_000);
    expect(windows[3]).toBeUndefined();
  });
});

describe('measureWindows', () => {
  it('counts the last six complete windows of a 10 s stream, not window 0 and not the running one', () => {
    // Windows 14 to 19 carry 1 000 000 bytes each (14 carries 200 more); every other window
    // would change the result if it counted.
    const entries: [number, number][] = [[0, 50_000_000]];
    for (let index = 1; index <= 13; index += 1) entries.push([index, 7_000_000]);
    for (let index = 14; index <= 19; index += 1) entries.push([index, 1_000_000]);
    entries.push([14, 1_000_200], [20, 90_000_000]);
    expect(measureWindows(windowsOf(entries), 10_000)).toEqual({
      // 6 000 200 bytes * 8 / 3000 ms = 16 000.53 kbit/s, floored.
      kbps: 16_000,
      lowerBound: false,
      bytes: 6_000_200,
      durationMs: 3000,
    });
  });

  it('counts fewer windows, from window 1, when the stop comes before seven exist', () => {
    // Stopped at 2600 ms: windows 1 to 4 are complete; window 0 and the running window 5 are not.
    const windows = windowsOf([
      [0, 9_000_000],
      [1, 125_000],
      [2, 125_000],
      [3, 125_000],
      [4, 125_000],
      [5, 9_000_000],
    ]);
    expect(measureWindows(windows, 2600)).toEqual({
      kbps: 2000,
      lowerBound: false,
      bytes: 500_000,
      durationMs: 2000,
    });
  });

  it('takes window 1 in when exactly six windows follow it, and drops it with the seventh', () => {
    const windows = windowsOf([
      [1, 5_000_000],
      ...[2, 3, 4, 5, 6, 7].map((index): [number, number] => [index, 250_000]),
    ]);
    // 3500 ms: complete = 7, windows 1..6 count (window 1 included).
    expect(measureWindows(windows, 3500)).toMatchObject({
      bytes: 5_000_000 + 5 * 250_000,
      durationMs: 3000,
    });
    // 4000 ms: complete = 8, windows 2..7 count (window 1 is out).
    expect(measureWindows(windows, 4000)).toEqual({
      kbps: 4000,
      lowerBound: false,
      bytes: 1_500_000,
      durationMs: 3000,
    });
  });

  it('counts a silent window as zero', () => {
    // Stopped at 3000 ms: windows 1 to 5; only window 3 carried bytes.
    expect(measureWindows(windowsOf([[3, 400_000]]), 3000)).toEqual({
      kbps: 1280,
      lowerBound: false,
      bytes: 400_000,
      durationMs: 2500,
    });
  });

  it('measures window 1 alone from 1000 ms, and nothing before', () => {
    const windows = windowsOf([
      [0, 1_000_000],
      [1, 125_000],
    ]);
    expect(measureWindows(windows, 1000)).toEqual({
      kbps: 2000,
      lowerBound: false,
      bytes: 125_000,
      durationMs: 500,
    });
    expect(measureWindows(windows, 999)).toBeNull();
    expect(measureWindows(windows, 0)).toBeNull();
  });

  it('gives no result below 100 kbit/s, and one at 100', () => {
    // Six windows (3000 ms): 37 500 bytes are exactly 100 kbit/s.
    const at = (bytes: number) => windowsOf([[14, bytes]]);
    expect(measureWindows(at(37_499), 10_000)).toBeNull();
    expect(measureWindows(at(37_500), 10_000)).toMatchObject({ kbps: 100, bytes: 37_500 });
  });

  it('caps a rate above 1 000 000 kbit/s and says it is only a lower bound', () => {
    const windows = windowsOf([[14, 600_000_000]]);
    expect(measureWindows(windows, 10_000)).toEqual({
      kbps: MAX_KBPS,
      lowerBound: true,
      bytes: 600_000_000,
      durationMs: 3000,
    });
  });

  it('keeps exactly 1 000 000 kbit/s as a measurement, and caps from the next whole kbit/s', () => {
    // 375 000 000 bytes * 8 / 3000 ms = 1 000 000; 375 000 375 bytes give 1 000 001.
    expect(measureWindows(windowsOf([[14, 375_000_000]]), 10_000)).toMatchObject({
      kbps: 1_000_000,
      lowerBound: false,
    });
    expect(measureWindows(windowsOf([[14, 375_000_375]]), 10_000)).toMatchObject({
      kbps: 1_000_000,
      lowerBound: true,
    });
  });

  it('cuts the rate down, never rounds it up', () => {
    // 6 windows: 1 999 999 bytes * 8 / 3000 = 5333.33; 2 000 249 * 8 / 3000 = 5333.99.
    expect(measureWindows(windowsOf([[14, 2_000_249]]), 10_000)?.kbps).toBe(5333);
    expect(measureWindows(windowsOf([[14, 2_000_250]]), 10_000)?.kbps).toBe(5334);
  });
});

describe('measureEnded', () => {
  it('measures a transfer that outlived the first full window like any other', () => {
    const windows = windowsOf([
      [0, 1],
      [1, 125_000],
    ]);
    expect(measureEnded(windows, 1_000_000_000, 1_000_000_000, 1000)).toEqual({
      kbps: 2000,
      lowerBound: false,
      bytes: 125_000,
      durationMs: 500,
    });
  });

  it('gives no result when such a transfer was too slow, although every byte arrived', () => {
    expect(measureEnded(windowsOf([[1, 1]]), 1_000_000, 1_000_000, 2000)).toBeNull();
  });

  it('does not take a transfer that outlived the first full window as a whole, even with all bytes', () => {
    // Stopped at 1200 ms: window 1 is complete and too slow; window 0 holds every requested byte.
    const windows = windowsOf([
      [0, 1_000_000],
      [1, 1],
    ]);
    expect(measureEnded(windows, 1_000_001, 1_000_000, 1200)).toBeNull();
  });

  it('takes a transfer that ended within the first windows as a whole, as a lower bound', () => {
    // 1 000 000 bytes in 700 ms: 11 428.57 kbit/s, cut down.
    expect(measureEnded([], 1_000_000, 1_000_000, 700)).toEqual({
      kbps: 11_428,
      lowerBound: true,
      bytes: 1_000_000,
      durationMs: 700,
    });
    // Just before window 1 is complete.
    expect(measureEnded([], 1_000_000, 1_000_000, 999)).toMatchObject({ durationMs: 999 });
  });

  it('rounds the duration of a whole transfer to the nearest millisecond', () => {
    expect(measureEnded([], 1_000_000, 1_000_000, 300.6)).toMatchObject({
      kbps: 26_578,
      durationMs: 301,
    });
    expect(measureEnded([], 1_000_000, 1_000_000, 300.4)).toMatchObject({ durationMs: 300 });
  });

  it('measures at least one millisecond and caps the rate', () => {
    expect(measureEnded([], 1_000_000, 1_000_000, 0.2)).toEqual({
      kbps: MAX_KBPS,
      lowerBound: true,
      bytes: 1_000_000,
      durationMs: 1,
    });
  });

  it('gives no result when the body ended early without all its bytes', () => {
    expect(measureEnded([], 999_999, 1_000_000, 700)).toBeNull();
  });
});

describe('retrySeconds', () => {
  it.each([
    ['5', 5],
    [' 7 ', 7],
    ['0.2', 1],
    ['2.5', 3],
    ['2.4', 3],
    ['1.1', 2],
    ['0', 1],
    ['-3', 1],
    ['abc', 30],
    ['', 30],
    ['  ', 30],
    ['Infinity', 30],
    [null, 30],
  ])('reads %j as %i seconds', (header, seconds) => {
    expect(retrySeconds(header)).toBe(seconds);
  });
});
