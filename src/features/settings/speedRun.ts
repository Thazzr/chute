import type { SiloClient } from '../../api/client';
import type { components } from '../../api/generated/schema';
import { MEASURE_MS, addBytes, measureEnded, measureWindows, retrySeconds } from './speedMeter';
import type { SpeedResult } from './speedMeter';

type TransportWord = components['schemas']['PlaybackProbeResultsInputBody']['transport'];

/** What a test asks the server for; the body is never read to its end on purpose. */
const REQUEST_BYTES = 1_000_000_000;
/** No byte within this long of the request: the test fails. */
const FIRST_BYTE_MS = 10_000;
/** How often the clocks are looked at, so a silent link still ends on time. */
const TICK_MS = 100;

export type DownloadOutcome =
  | { kind: 'measured'; result: SpeedResult; receipt: string | null }
  | { kind: 'failed' }
  | { kind: 'limited'; retryAfterSeconds: number }
  /** The caller gave up (the row left the screen): nothing is saved and nothing is said. */
  | { kind: 'abandoned' };

/**
 * Times a download from the server's probe endpoint. The clock starts at the first byte, runs 10 s
 * and counts only whole 500 ms windows (see `speedMeter`); nothing of the body is kept. The reader
 * is cancelled however the test ends. `signal` abandons it; the app being hidden fails it.
 */
export function measureDownload(client: SiloClient, signal: AbortSignal): Promise<DownloadOutcome> {
  return new Promise<DownloadOutcome>((resolve) => {
    const request = new AbortController();
    const requestedAt = performance.now();
    const windows: (number | undefined)[] = [];
    let firstAt: number | null = null;
    let total = 0;
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    let receipt: string | null = null;
    let settled = false;

    const elapsed = () => performance.now() - firstAt!;
    const finish = (outcome: DownloadOutcome) => {
      if (settled) return;
      settled = true;
      clearInterval(ticker);
      document.removeEventListener('visibilitychange', onVisibility);
      signal.removeEventListener('abort', onAbort);
      // Ends a request still waiting for its headers; a running body is ended by the cancel.
      request.abort();
      void reader?.cancel().catch(() => undefined);
      resolve(outcome);
    };
    const failed = () => finish({ kind: 'failed' });
    const measured = (result: SpeedResult | null) =>
      finish(result === null ? { kind: 'failed' } : { kind: 'measured', result, receipt });

    const onAbort = () => finish({ kind: 'abandoned' });
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') failed();
    };
    const ticker = setInterval(() => {
      if (firstAt === null) {
        if (performance.now() - requestedAt >= FIRST_BYTE_MS) failed();
      } else if (elapsed() >= MEASURE_MS) {
        measured(measureWindows(windows, MEASURE_MS));
      }
    }, TICK_MS);
    signal.addEventListener('abort', onAbort);
    document.addEventListener('visibilitychange', onVisibility);

    const pump = async () => {
      const { response } = await client.GET('/api/v2/playback/bandwidth-probe', {
        params: { query: { size: REQUEST_BYTES } },
        headers: { Accept: 'application/octet-stream' },
        parseAs: 'stream',
        signal: request.signal,
      });
      if (response.status === 429) {
        finish({
          kind: 'limited',
          retryAfterSeconds: retrySeconds(response.headers.get('Retry-After')),
        });
        return;
      }
      // Only narrows the type: the client has read a non-OK answer's body before `GET` returns, so
      // that read below ends at once without a byte and the test fails.
      if (response.body === null) return failed();
      receipt = response.headers.get('Silo-Connection-Receipt');
      reader = response.body.getReader();
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) {
          // Ending by itself within the 10 s: measured as far as it ran. No byte at all fails here.
          measured(measureEnded(windows, total, REQUEST_BYTES, Math.min(elapsed(), MEASURE_MS)));
          return;
        }
        firstAt ??= performance.now();
        total += chunk.value.byteLength;
        addBytes(windows, elapsed(), chunk.value.byteLength);
      }
    };
    pump().catch(failed);
  });
}

export interface SpeedReport {
  result: SpeedResult;
  transport: TransportWord;
  receipt: string | null;
}

/** Stores the result for this device on the server; false when the server did not take it. */
export async function saveSpeedResult(client: SiloClient, report: SpeedReport): Promise<boolean> {
  try {
    const { response } = await client.POST('/api/v2/playback/bandwidth-probe/results', {
      body: {
        kbps: report.result.kbps,
        lower_bound: report.result.lowerBound,
        bytes: report.result.bytes,
        duration_ms: report.result.durationMs,
        transport: report.transport,
        manual: true,
        ...(report.receipt === null ? {} : { connection_receipt: report.receipt }),
      },
    });
    return response.ok;
  } catch {
    return false;
  }
}
