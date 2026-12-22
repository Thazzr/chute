import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSiloClient } from '../../api/client';
import { Session } from '../../api/session';
import type { Transport } from '../../api/transport';
import { BASE_URL } from '../../test/apiFixtures';
import { memoryStorage } from '../../test/renderFlow';
import { measureDownload, saveSpeedResult, type DownloadOutcome } from './speedRun';

const device = { id: 'a'.repeat(32), name: 'LG webOS TV' };
const REQUESTED = 1_000_000_000;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});

/** A body the test feeds by hand; `bytes` may stand for a size no test could allocate. */
function liveBody() {
  let controller!: ReadableStreamDefaultController<{ byteLength: number }>;
  const body = new ReadableStream<{ byteLength: number }>({
    start: (c) => void (controller = c),
  });
  return {
    body: body as unknown as ReadableStream<Uint8Array>,
    push: (bytes: number) => controller.enqueue({ byteLength: bytes }),
    end: () => controller.close(),
    fail: () => controller.error(new Error('connection lost')),
  };
}

interface Run {
  outcome: Promise<DownloadOutcome>;
  settled: () => DownloadOutcome | null;
  requests: Request[];
  abort: () => void;
  signal: AbortSignal;
  body: ReturnType<typeof liveBody>;
}

/** Starts a download against a transport that answers with `answer` (or the live body). */
function start(
  options: {
    headers?: Record<string, string>;
    status?: number;
    answer?: (request: Request) => Promise<Response>;
    noHeaders?: boolean;
  } = {},
): Run {
  const body = liveBody();
  const requests: Request[] = [];
  const transport: Transport = (request) => {
    requests.push(request);
    if (options.noHeaders) return new Promise(() => undefined);
    if (options.answer) return options.answer(request);
    return Promise.resolve(
      new Response(options.status === undefined || options.status < 300 ? body.body : null, {
        status: options.status ?? 200,
        headers: options.headers,
      }),
    );
  };
  const client = createSiloClient({
    baseUrl: BASE_URL,
    transport,
    session: new Session(memoryStorage()),
    device,
    clientVersion: '1.2.3',
  });
  const control = new AbortController();
  let result: DownloadOutcome | null = null;
  const outcome = measureDownload(client, control.signal).then((value) => (result = value));
  return {
    outcome,
    settled: () => result,
    requests,
    abort: () => control.abort(),
    signal: control.signal,
    body,
  };
}

/** Lets the fake clock run by `ms` while the stream's promises settle in between. */
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/** Pushes `bytes` every 500 ms for `windows` windows, the first push at the current time. */
async function steady(run: Run, bytes: number, windows: number) {
  for (let index = 0; index < windows; index += 1) {
    run.body.push(bytes);
    await advance(500);
  }
}

describe('measureDownload: the request', () => {
  it('asks the probe operation for a gigabyte as a byte stream, with the device headers', async () => {
    const run = start();
    await advance(0);
    const request = run.requests[0]!;
    const url = new URL(request.url);
    expect(request.method).toBe('GET');
    expect(url.pathname).toBe('/api/v2/playback/bandwidth-probe');
    expect(url.search).toBe('?size=1000000000');
    expect(request.headers.get('Accept')).toBe('application/octet-stream');
    expect(request.headers.get('X-Silo-Device-Id')).toBe(device.id);
    run.abort();
    await run.outcome;
  });
});

describe('measureDownload: the clock', () => {
  it('starts at the first byte, not at the request, and ends 10 s later', async () => {
    const run = start();
    await advance(3000);
    // The first chunk comes 3 s after the request; the clock starts here.
    await steady(run, 625_000, 19);
    run.body.push(625_000);
    await advance(499);
    // 9 999 ms after the first byte, and 12 999 ms after the request: still running.
    expect(run.settled()).toBeNull();
    await advance(1);
    expect(await run.outcome).toEqual({
      kind: 'measured',
      receipt: null,
      result: { kbps: 10_000, lowerBound: false, bytes: 3_750_000, durationMs: 3000 },
    });
  });

  it('ends at 10 s by its own ticker although no chunk arrives to ask for it', async () => {
    const run = start();
    await advance(0);
    await steady(run, 625_000, 19);
    // The last chunk came 9 s after the first; then silence.
    await advance(400);
    expect(run.settled()).toBeNull();
    await advance(100);
    expect(run.settled()).toMatchObject({ kind: 'measured' });
  });

  it('fails when the result is below 100 kbit/s', async () => {
    const run = start();
    await advance(0);
    run.body.push(1000);
    await advance(10_000);
    expect(await run.outcome).toEqual({ kind: 'failed' });
  });
});

describe('measureDownload: the clock of the request', () => {
  it('counts the 10 s for the first byte from the request, not from the start of the clock', async () => {
    // The TV has been running for a minute when the test starts.
    await advance(60_000);
    const run = start();
    await advance(5000);
    run.body.push(1000);
    await advance(100);
    expect(run.settled()).toBeNull();
    run.abort();
    await run.outcome;
  });

  it('ends within one tick after the 10 s when the first byte is at an offset of the tick', async () => {
    const run = start();
    await advance(50);
    await steady(run, 625_000, 20);
    // The clock reads 10 000 ms after the first byte; the tick that sees it comes at most 100 ms later.
    expect(run.settled()).toBeNull();
    await advance(100);
    expect(run.settled()).toMatchObject({ kind: 'measured' });
  });

  describe('on a late main thread', () => {
    /** The clock jumps ahead by `ms` without any timer running meanwhile. */
    function skewClock() {
      const real = performance.now.bind(performance);
      let skew = 0;
      vi.spyOn(performance, 'now').mockImplementation(() => real() + skew);
      return (ms: number) => void (skew = ms);
    }

    it('counts only the windows inside the 10 s when the tick comes late', async () => {
      const skew = skewClock();
      const run = start();
      await advance(0);
      await steady(run, 625_000, 19);
      run.body.push(625_000);
      await advance(0);
      skew(1200);
      await advance(100);
      expect(await run.outcome).toMatchObject({
        kind: 'measured',
        result: { kbps: 10_000, bytes: 3_750_000, durationMs: 3000 },
      });
    });

    it('caps the duration of a body that ends late at the 10 s', async () => {
      const skew = skewClock();
      const run = start();
      await advance(0);
      await steady(run, 625_000, 19);
      run.body.push(625_000);
      await advance(0);
      skew(1200);
      run.body.end();
      expect(await run.outcome).toMatchObject({
        kind: 'measured',
        result: { kbps: 10_000, bytes: 3_750_000, durationMs: 3000 },
      });
    });
  });
});

describe('measureDownload: the first byte', () => {
  it('fails when no byte arrives within 10 s of the request, and cancels the reader', async () => {
    const cancel = vi.spyOn(ReadableStreamDefaultReader.prototype, 'cancel');
    const run = start();
    await advance(9900);
    expect(run.settled()).toBeNull();
    await advance(100);
    expect(await run.outcome).toEqual({ kind: 'failed' });
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('counts the wait for the headers: no answer within 10 s fails and aborts the request', async () => {
    const run = start({ noHeaders: true });
    await advance(9900);
    expect(run.settled()).toBeNull();
    expect(run.requests[0]!.signal.aborted).toBe(false);
    await advance(100);
    expect(await run.outcome).toEqual({ kind: 'failed' });
    expect(run.requests[0]!.signal.aborted).toBe(true);
  });

  it('does not fail a slow start once a byte has come', async () => {
    const run = start();
    await advance(9000);
    await steady(run, 625_000, 1);
    await advance(5000);
    expect(run.settled()).toBeNull();
    run.abort();
    await run.outcome;
  });
});

describe('measureDownload: the body ends by itself', () => {
  it('measures as far as it ran when it outlived the first full window', async () => {
    const run = start();
    await advance(0);
    await steady(run, 625_000, 2);
    run.body.end();
    expect(await run.outcome).toEqual({
      kind: 'measured',
      receipt: null,
      result: { kbps: 10_000, lowerBound: false, bytes: 625_000, durationMs: 500 },
    });
  });

  it('takes a whole transfer within the first window as a lower bound', async () => {
    const run = start();
    await advance(0);
    run.body.push(1000);
    await advance(400);
    run.body.push(REQUESTED - 1000);
    run.body.end();
    expect(await run.outcome).toEqual({
      kind: 'measured',
      receipt: null,
      result: { kbps: 1_000_000, lowerBound: true, bytes: REQUESTED, durationMs: 400 },
    });
  });

  it('fails when it ends early without all its bytes', async () => {
    const run = start();
    await advance(0);
    run.body.push(1_000_000);
    await advance(400);
    run.body.end();
    expect(await run.outcome).toEqual({ kind: 'failed' });
  });

  it('fails when it ends without a single byte', async () => {
    const run = start();
    await advance(0);
    run.body.end();
    expect(await run.outcome).toEqual({ kind: 'failed' });
  });

  it('fails when the read breaks', async () => {
    const run = start();
    await advance(0);
    run.body.push(1000);
    run.body.fail();
    expect(await run.outcome).toEqual({ kind: 'failed' });
  });
});

describe('measureDownload: the answer', () => {
  it.each([
    ['5', 5],
    ['abc', 30],
    [undefined, 30],
    ['0.2', 1],
    ['0', 1],
  ])('a 429 with Retry-After %j asks to wait %i seconds', async (header, seconds) => {
    const run = start({
      status: 429,
      headers: header === undefined ? {} : { 'Retry-After': header },
    });
    expect(await run.outcome).toEqual({ kind: 'limited', retryAfterSeconds: seconds });
  });

  it.each([403, 500, 401, 422, 503])('fails at once on a %i answer', async (status) => {
    const cancel = vi.spyOn(ReadableStreamDefaultReader.prototype, 'cancel');
    const run = start({
      answer: () => Promise.resolve(new Response('{"title":"Forbidden"}', { status })),
    });
    await advance(0);
    expect(run.settled()).toEqual({ kind: 'failed' });
    // A reader of ours would be cancelled when the test ends.
    expect(cancel).not.toHaveBeenCalled();
  });

  it('fails when the answer has no body', async () => {
    const run = start({ answer: () => Promise.resolve(new Response(null, { status: 200 })) });
    expect(await run.outcome).toEqual({ kind: 'failed' });
  });

  it('fails when the request fails', async () => {
    const run = start({ answer: () => Promise.reject(new TypeError('Failed to fetch')) });
    expect(await run.outcome).toEqual({ kind: 'failed' });
  });

  it('hands over the connection receipt of the answer, and null without one', async () => {
    const withReceipt = start({ headers: { 'Silo-Connection-Receipt': 'receipt-1' } });
    await advance(0);
    await steady(withReceipt, 625_000, 20);
    expect(await withReceipt.outcome).toMatchObject({ kind: 'measured', receipt: 'receipt-1' });
    const without = start();
    await advance(0);
    await steady(without, 625_000, 20);
    expect(await without.outcome).toMatchObject({ kind: 'measured', receipt: null });
  });
});

describe('measureDownload: the reader is cancelled however the test ends', () => {
  it('after a measurement', async () => {
    const cancel = vi.spyOn(ReadableStreamDefaultReader.prototype, 'cancel');
    const run = start();
    await advance(0);
    await steady(run, 625_000, 20);
    await run.outcome;
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('after a body that ended by itself', async () => {
    const cancel = vi.spyOn(ReadableStreamDefaultReader.prototype, 'cancel');
    const run = start();
    await advance(0);
    await steady(run, 625_000, 2);
    run.body.end();
    await run.outcome;
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('after a broken read', async () => {
    const cancel = vi.spyOn(ReadableStreamDefaultReader.prototype, 'cancel');
    const run = start();
    await advance(0);
    run.body.push(10);
    run.body.fail();
    await run.outcome;
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('when the row leaves: the test is abandoned, nothing is measured', async () => {
    const cancel = vi.spyOn(ReadableStreamDefaultReader.prototype, 'cancel');
    const run = start();
    await advance(0);
    await steady(run, 625_000, 4);
    run.abort();
    expect(await run.outcome).toEqual({ kind: 'abandoned' });
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('when the row leaves before the headers: the request is aborted', async () => {
    const run = start({ noHeaders: true });
    await advance(100);
    run.abort();
    expect(await run.outcome).toEqual({ kind: 'abandoned' });
    expect(run.requests[0]!.signal.aborted).toBe(true);
  });

  it('when the app is hidden: the test fails', async () => {
    const cancel = vi.spyOn(ReadableStreamDefaultReader.prototype, 'cancel');
    const run = start();
    await advance(0);
    await steady(run, 625_000, 4);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(await run.outcome).toEqual({ kind: 'failed' });
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('is not ended by the app becoming visible again', async () => {
    const run = start();
    await advance(0);
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(100);
    expect(run.settled()).toBeNull();
    run.abort();
    await run.outcome;
  });
});

describe('measureDownload: cleaning up', () => {
  it.each(['abort', 'measured', 'body ends', 'no first byte', 'hidden'])(
    'lets go of the caller’s abort listener when the test ends by: %s',
    async (how) => {
      const remove = vi.spyOn(AbortSignal.prototype, 'removeEventListener');
      const run = start();
      await advance(0);
      if (how === 'abort') run.abort();
      else if (how === 'measured') await steady(run, 625_000, 20);
      else if (how === 'body ends') {
        await steady(run, 625_000, 3);
        run.body.end();
      } else if (how === 'no first byte') await advance(10_000);
      else {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
        document.dispatchEvent(new Event('visibilitychange'));
      }
      await run.outcome;
      const forThisSignal = remove.mock.calls.filter(
        ([type], index) => type === 'abort' && remove.mock.contexts[index] === run.signal,
      );
      expect(forThisSignal).toHaveLength(1);
    },
  );

  it('stops the ticker and lets go of its listeners when the test is over', async () => {
    const documentRemove = vi.spyOn(document, 'removeEventListener');
    const run = start();
    const signalRemove = vi.spyOn(AbortSignal.prototype, 'removeEventListener');
    await advance(0);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    run.abort();
    await run.outcome;
    expect(vi.getTimerCount()).toBe(0);
    expect(documentRemove).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
    expect(signalRemove).toHaveBeenCalledWith('abort', expect.any(Function));
  });

  it('keeps the first outcome when the aborted request fails afterwards', async () => {
    const run = start({
      answer: (request) =>
        new Promise<Response>((_, reject) =>
          request.signal.addEventListener('abort', () =>
            reject(new DOMException('The request was aborted', 'AbortError')),
          ),
        ),
    });
    await advance(0);
    run.abort();
    expect(await run.outcome).toEqual({ kind: 'abandoned' });
    await advance(20_000);
    expect(run.settled()).toEqual({ kind: 'abandoned' });
  });
});

describe('saveSpeedResult', () => {
  const RESULT = { kbps: 4321, lowerBound: true, bytes: 1_620_375, durationMs: 3000 };

  function saver(answer: () => Promise<Response>) {
    const seen: { request: Request; body: unknown }[] = [];
    const transport: Transport = async (request) => {
      seen.push({ request: request.clone(), body: await request.clone().json() });
      return answer();
    };
    const client = createSiloClient({
      baseUrl: BASE_URL,
      transport,
      session: new Session(memoryStorage()),
      device,
    });
    return { client, seen };
  }

  it('posts every field of the result, marked as a test the viewer started', async () => {
    const { client, seen } = saver(() => Promise.resolve(new Response(null, { status: 204 })));
    expect(
      await saveSpeedResult(client, { result: RESULT, transport: 'wifi', receipt: 'receipt-1' }),
    ).toBe(true);
    expect(seen).toHaveLength(1);
    expect(new URL(seen[0]!.request.url).pathname).toBe('/api/v2/playback/bandwidth-probe/results');
    expect(seen[0]!.request.method).toBe('POST');
    expect(seen[0]!.body).toEqual({
      kbps: 4321,
      lower_bound: true,
      bytes: 1_620_375,
      duration_ms: 3000,
      transport: 'wifi',
      manual: true,
      connection_receipt: 'receipt-1',
    });
  });

  it.each(['wifi', 'ethernet', 'other'] as const)('names the transport %s', async (transport) => {
    const { client, seen } = saver(() => Promise.resolve(new Response(null, { status: 204 })));
    await saveSpeedResult(client, { result: RESULT, transport, receipt: null });
    expect(seen[0]!.body).toMatchObject({ transport });
  });

  it('sends no receipt field when the answer carried none, and sends lower_bound false as is', async () => {
    const { client, seen } = saver(() => Promise.resolve(new Response(null, { status: 204 })));
    await saveSpeedResult(client, {
      result: { ...RESULT, lowerBound: false },
      transport: 'other',
      receipt: null,
    });
    expect(seen[0]!.body).not.toHaveProperty('connection_receipt');
    expect(seen[0]!.body).toMatchObject({ lower_bound: false });
  });

  it.each([400, 401, 422, 500])('says it was not saved on a %i answer', async (status) => {
    const { client } = saver(() => Promise.resolve(new Response(null, { status })));
    expect(
      await saveSpeedResult(client, { result: RESULT, transport: 'other', receipt: null }),
    ).toBe(false);
  });

  it('says it was not saved when the request fails', async () => {
    const { client } = saver(() => Promise.reject(new TypeError('Failed to fetch')));
    expect(
      await saveSpeedResult(client, { result: RESULT, transport: 'other', receipt: null }),
    ).toBe(false);
  });
});
