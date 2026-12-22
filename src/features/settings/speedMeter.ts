/** The arithmetic of the connection speed test, apart from any clock or network. */

/** Bytes are summed per window of this length. */
export const WINDOW_MS = 500;
/** The newest complete windows that make the result. */
const WINDOWS_KEPT = 6;
/** Below this rate the test says nothing (a stalled link), above the cap it only proves a bound. */
const MIN_KBPS = 100;
export const MAX_KBPS = 1_000_000;
/** How long the clock runs from the first byte before the read ends. */
export const MEASURE_MS = 10_000;

export interface SpeedResult {
  kbps: number;
  lowerBound: boolean;
  bytes: number;
  durationMs: number;
}

/** Bytes per window, by `floor(t / WINDOW_MS)` of the time since the first byte. */
export type Windows = readonly (number | undefined)[];

/** Adds `bytes` that arrived `ms` after the first byte; the array grows with gaps read as zero. */
export function addBytes(windows: (number | undefined)[], ms: number, bytes: number): void {
  const index = Math.floor(ms / WINDOW_MS);
  windows[index] = (windows[index] ?? 0) + bytes;
}

function capped(kbps: number): { kbps: number; lowerBound: boolean } {
  return kbps > MAX_KBPS ? { kbps: MAX_KBPS, lowerBound: true } : { kbps, lowerBound: false };
}

/**
 * The rate of the newest complete windows: window 0 never counts (the first bytes carry the
 * connection's start-up), the window that is still running does not either, and silent windows
 * count as zero. Null when no window counts or the rate is below 100 kbit/s.
 */
export function measureWindows(windows: Windows, stopMs: number): SpeedResult | null {
  const complete = Math.floor(stopMs / WINDOW_MS);
  const first = Math.max(1, complete - WINDOWS_KEPT);
  const last = complete - 1;
  if (last < first) return null;
  let bytes = 0;
  for (let index = first; index <= last; index += 1) bytes += windows[index] ?? 0;
  const durationMs = (last - first + 1) * WINDOW_MS;
  const kbps = Math.floor((bytes * 8) / durationMs);
  if (kbps < MIN_KBPS) return null;
  return { ...capped(kbps), bytes, durationMs };
}

/**
 * The result when the body ended by itself `stopMs` after the first byte. A transfer that outlived
 * the first full window is measured like any other. One that ended sooner counts as a whole, but
 * only when every requested byte arrived: it then proves no more than "at least this fast".
 */
export function measureEnded(
  windows: Windows,
  totalBytes: number,
  requestedBytes: number,
  stopMs: number,
): SpeedResult | null {
  const measured = measureWindows(windows, stopMs);
  if (Math.floor(stopMs / WINDOW_MS) >= 2) return measured;
  if (totalBytes < requestedBytes) return null;
  const durationMs = Math.max(Math.round(stopMs), 1);
  return {
    kbps: Math.min(Math.floor((totalBytes * 8) / durationMs), MAX_KBPS),
    lowerBound: true,
    bytes: totalBytes,
    durationMs,
  };
}

/** Seconds to wait after a 429: the header's number rounded up, 30 when it is missing or unreadable. */
export function retrySeconds(header: string | null): number {
  const seconds = header === null || header.trim() === '' ? NaN : Number(header);
  return Number.isFinite(seconds) ? Math.max(Math.ceil(seconds), 1) : 30;
}
