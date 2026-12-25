import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FREEZE_AFTER_MS,
  FREEZE_CHECK_MS,
  FREEZE_PLAYED_S,
  FirstFrameWatchdog,
  FreezeWatchdog,
  type FreezeDeps,
  METADATA_TIMEOUT_MS,
  RECONNECT_BUDGET_MS,
  RETURN_WINDOW_MS,
  Recovery,
  type RecoveryDeps,
  type WatchdogDeps,
} from './recovery';
import type { QualityLoad } from './replan';
import type {
  MediaFailure,
  Plan,
  PlayerReading,
  ReplanOperation,
  ReplanOptions,
  ReplanResult,
} from './types';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setVisibility(state: 'visible' | 'hidden') {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
}

// --- First-frame watchdog ------------------------------------------------------------------------

function makeWatchdog(over: Partial<WatchdogDeps> & { buffered?: number } = {}) {
  const { buffered = 0, ...rest } = over;
  const deps = {
    isStopped: vi.fn(() => false),
    engine: vi.fn(() => ({ buffered: { length: buffered } }) as never),
    onStall: vi.fn(),
    ...rest,
  };
  return { deps, dog: new FirstFrameWatchdog(deps) };
}

describe('FirstFrameWatchdog', () => {
  it('does not run before a load announced itself', () => {
    const { dog } = makeWatchdog();
    dog.arm();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('fires exactly after the metadata timeout, naming the seconds', () => {
    const { deps, dog } = makeWatchdog();
    dog.expect(true);
    vi.advanceTimersByTime(METADATA_TIMEOUT_MS - 1);
    expect(deps.onStall).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(deps.onStall).toHaveBeenCalledTimes(1);
    expect(deps.onStall).toHaveBeenCalledWith(
      { code: 2, message: 'No metadata within 20 s' },
      'transport_stall',
    );
    expect(vi.getTimerCount()).toBe(0);
  });

  it('classifies buffered data without metadata as a decoder failure', () => {
    const { deps, dog } = makeWatchdog({ buffered: 1 });
    dog.expect(true);
    vi.advanceTimersByTime(METADATA_TIMEOUT_MS);
    expect(deps.onStall).toHaveBeenCalledWith(
      { code: 3, message: 'No metadata within 20 s' },
      'decoder_failure',
    );
  });

  it('fires only once per load', () => {
    const { deps, dog } = makeWatchdog();
    dog.expect(true);
    vi.advanceTimersByTime(METADATA_TIMEOUT_MS * 3);
    expect(deps.onStall).toHaveBeenCalledTimes(1);
  });

  it('does not run for a gone element', () => {
    const { dog } = makeWatchdog();
    dog.expect(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not run once the session is stopped', () => {
    const { dog } = makeWatchdog({ isStopped: () => true });
    dog.expect(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not run while the page is hidden, and arms again when it is visible', () => {
    const { deps, dog } = makeWatchdog();
    setVisibility('hidden');
    dog.expect(true);
    expect(vi.getTimerCount()).toBe(0);
    setVisibility('visible');
    dog.arm();
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(METADATA_TIMEOUT_MS);
    expect(deps.onStall).toHaveBeenCalledTimes(1);
  });

  it('arms with a visible page, a running session and a load in progress', () => {
    const { dog } = makeWatchdog();
    setVisibility('visible');
    dog.expect(true);
    expect(vi.getTimerCount()).toBe(1);
  });

  it('restarts the countdown when armed again', () => {
    const { deps, dog } = makeWatchdog();
    dog.expect(true);
    vi.advanceTimersByTime(METADATA_TIMEOUT_MS - 1_000);
    dog.arm();
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(METADATA_TIMEOUT_MS - 1);
    expect(deps.onStall).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(deps.onStall).toHaveBeenCalledTimes(1);
  });

  it('clear stops the countdown without forgetting the load', () => {
    const { deps, dog } = makeWatchdog();
    dog.expect(true);
    dog.clear();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(METADATA_TIMEOUT_MS * 2);
    expect(deps.onStall).not.toHaveBeenCalled();
    dog.arm();
    expect(vi.getTimerCount()).toBe(1);
  });

  it('disarm stops the countdown and the next arm does nothing', () => {
    const { deps, dog } = makeWatchdog();
    dog.expect(true);
    dog.disarm();
    expect(vi.getTimerCount()).toBe(0);
    dog.arm();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(METADATA_TIMEOUT_MS * 2);
    expect(deps.onStall).not.toHaveBeenCalled();
  });

  describe('when the timeout fires', () => {
    // The timeout handler checks again what arm() checked, because the state may have changed
    // while the timer ran; it is called directly for the cases a clear() would prevent.
    const fire = (dog: FirstFrameWatchdog) =>
      (dog as unknown as { onTimeout: () => void }).onTimeout();

    it('stalls nothing without an engine', () => {
      const { deps, dog } = makeWatchdog({ engine: () => null });
      dog.expect(true);
      fire(dog);
      expect(deps.onStall).not.toHaveBeenCalled();
    });

    it('stalls nothing when no load is awaited any more', () => {
      const { deps, dog } = makeWatchdog();
      fire(dog);
      expect(deps.onStall).not.toHaveBeenCalled();
    });

    it('stalls nothing when the session stopped meanwhile', () => {
      let stopped = false;
      const { deps, dog } = makeWatchdog({ isStopped: () => stopped });
      dog.expect(true);
      stopped = true;
      fire(dog);
      expect(deps.onStall).not.toHaveBeenCalled();
    });

    it('stalls once, then no longer awaits the load', () => {
      const { deps, dog } = makeWatchdog();
      dog.expect(true);
      fire(dog);
      fire(dog);
      expect(deps.onStall).toHaveBeenCalledTimes(1);
    });
  });
});

// --- Freeze watchdog -----------------------------------------------------------------------------

interface FakeFreezeEngine {
  currentTime: number;
  paused: boolean;
  ended: boolean;
  waiting: boolean;
}

function makeFreeze(over: Partial<Record<keyof FreezeDeps, unknown>> = {}) {
  const engine: FakeFreezeEngine = {
    currentTime: 100,
    paused: false,
    ended: false,
    waiting: false,
  };
  const deps = {
    isReplanning: vi.fn(() => false),
    loadId: vi.fn(() => 1),
    hasPlayed: vi.fn(() => true),
    engine: vi.fn((): FakeFreezeEngine | null => engine),
    onFreeze: vi.fn(),
    ...over,
  } as unknown as FreezeDeps & { onFreeze: ReturnType<typeof vi.fn> } & Record<
      'isReplanning' | 'loadId' | 'hasPlayed' | 'engine',
      ReturnType<typeof vi.fn>
    >;
  return { engine, deps, dog: new FreezeWatchdog(deps) };
}

const sec = (n: number) => vi.advanceTimersByTime(n * 1_000);

describe('FreezeWatchdog', () => {
  it('fires after 5 s of an unchanged position, not at 4 s', () => {
    const { deps, dog } = makeFreeze();
    dog.start();
    // The first check only takes the position; the count runs from it.
    sec(4);
    expect(deps.onFreeze).not.toHaveBeenCalled();
    sec(1);
    expect(deps.onFreeze).not.toHaveBeenCalled();
    sec(1);
    expect(deps.onFreeze).toHaveBeenCalledTimes(1);
    expect(FREEZE_AFTER_MS / FREEZE_CHECK_MS).toBe(5);
  });

  it('fires once while the position keeps standing', () => {
    const { deps, dog } = makeFreeze();
    dog.start();
    sec(30);
    expect(deps.onFreeze).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['forward', 1],
    ['backward', -1],
  ])('starts over when the position changes %s', (_name, step) => {
    const { engine, deps, dog } = makeFreeze();
    dog.start();
    sec(4);
    engine.currentTime += step;
    sec(1);
    sec(4);
    expect(deps.onFreeze).not.toHaveBeenCalled();
    sec(1);
    expect(deps.onFreeze).toHaveBeenCalledTimes(1);
  });

  it('never fires while the position advances', () => {
    const { engine, deps, dog } = makeFreeze();
    dog.start();
    for (let i = 0; i < 30; i++) {
      engine.currentTime += 1;
      sec(1);
    }
    expect(deps.onFreeze).not.toHaveBeenCalled();
  });

  const conditions: [string, (h: ReturnType<typeof makeFreeze>, on: boolean) => void][] = [
    ['paused', (h, on) => (h.engine.paused = on)],
    ['ended', (h, on) => (h.engine.ended = on)],
    ['waiting', (h, on) => (h.engine.waiting = on)],
    ['hidden', (_h, on) => setVisibility(on ? 'hidden' : 'visible')],
    ['replanning', (h, on) => h.deps.isReplanning.mockReturnValue(on)],
    ['before the load played', (h, on) => h.deps.hasPlayed.mockReturnValue(!on)],
    ['at an implausible time', (h, on) => (h.engine.currentTime = on ? 9.2e18 : 100)],
    ['without an engine', (h, on) => h.deps.engine.mockReturnValue(on ? null : h.engine)],
  ];

  it.each(conditions)('does not fire while %s, and counts 5 s afresh afterwards', (_n, set) => {
    const h = makeFreeze();
    set(h, true);
    h.dog.start();
    sec(30);
    expect(h.deps.onFreeze).not.toHaveBeenCalled();
    set(h, false);
    sec(5);
    expect(h.deps.onFreeze).not.toHaveBeenCalled();
    sec(1);
    expect(h.deps.onFreeze).toHaveBeenCalledTimes(1);
  });

  it('forgets a count that was interrupted by a condition', () => {
    const h = makeFreeze();
    h.dog.start();
    sec(4);
    h.engine.paused = true;
    sec(1);
    h.engine.paused = false;
    sec(5);
    expect(h.deps.onFreeze).not.toHaveBeenCalled();
  });

  it('counts 5 s afresh when it is started again at the same position', () => {
    const { deps, dog } = makeFreeze();
    dog.start();
    sec(4);
    dog.start();
    sec(5);
    expect(deps.onFreeze).not.toHaveBeenCalled();
    sec(1);
    expect(deps.onFreeze).toHaveBeenCalledTimes(1);
  });

  it('counts from 0 when the load changes while the position stands', () => {
    const { deps, dog } = makeFreeze();
    dog.start();
    sec(3);
    deps.loadId.mockReturnValue(2);
    sec(5);
    expect(deps.onFreeze).not.toHaveBeenCalled();
    sec(1);
    expect(deps.onFreeze).toHaveBeenCalledTimes(1);
  });

  it('counts a step of exactly 2 s as play and a larger one as a seek', () => {
    const { engine, dog } = makeFreeze();
    dog.start();
    sec(1);
    engine.currentTime += 2;
    sec(1);
    expect(dog.playedSeconds).toBe(2);
    engine.currentTime += 2.5;
    sec(1);
    expect(dog.playedSeconds).toBe(2);
  });

  it('starts over after reset (a seek)', () => {
    const { deps, dog } = makeFreeze();
    dog.start();
    sec(4);
    dog.reset();
    sec(5);
    expect(deps.onFreeze).not.toHaveBeenCalled();
    sec(1);
    expect(deps.onFreeze).toHaveBeenCalledTimes(1);
  });

  it('watches a new load again after the old one fired', () => {
    const { deps, dog } = makeFreeze();
    dog.start();
    sec(10);
    expect(deps.onFreeze).toHaveBeenCalledTimes(1);
    deps.loadId.mockReturnValue(2);
    sec(10);
    expect(deps.onFreeze).toHaveBeenCalledTimes(2);
  });

  it('counts the seconds the position advanced by itself, and not a seek jump', () => {
    const { engine, dog } = makeFreeze();
    dog.start();
    for (let i = 0; i < 4; i++) {
      engine.currentTime += 1;
      sec(1);
    }
    // The first check only takes the position, so three steps are counted.
    expect(dog.playedSeconds).toBe(3);
    engine.currentTime += 60;
    sec(1);
    expect(dog.playedSeconds).toBe(3);
    engine.currentTime -= 30;
    sec(1);
    expect(dog.playedSeconds).toBe(3);
    engine.currentTime += 1;
    sec(1);
    expect(dog.playedSeconds).toBe(4);
  });

  it('counts the played seconds anew for a new load', () => {
    const { engine, deps, dog } = makeFreeze();
    dog.start();
    for (let i = 0; i < 4; i++) {
      engine.currentTime += 1;
      sec(1);
    }
    deps.loadId.mockReturnValue(2);
    sec(1);
    expect(dog.playedSeconds).toBe(0);
  });

  it('clear stops the timer', () => {
    const { deps, dog } = makeFreeze();
    dog.start();
    expect(vi.getTimerCount()).toBe(1);
    dog.clear();
    expect(vi.getTimerCount()).toBe(0);
    sec(30);
    expect(deps.onFreeze).not.toHaveBeenCalled();
  });

  it('start twice leaves one timer', () => {
    const { dog } = makeFreeze();
    dog.start();
    dog.start();
    expect(vi.getTimerCount()).toBe(1);
  });
});

// --- Recovery ------------------------------------------------------------------------------------

const PLAN = { selected_tracks: { audio_index: 1 } } as unknown as Plan;
const FAIL: MediaFailure = { code: 3, message: 'decode' };

interface Harness {
  deps: RecoveryDeps & {
    isStopped: ReturnType<typeof vi.fn>;
    isReplanning: ReturnType<typeof vi.fn>;
    ready: ReturnType<typeof vi.fn>;
    loadId: ReturnType<typeof vi.fn>;
    hasPlayed: ReturnType<typeof vi.fn>;
    playedSeconds: ReturnType<typeof vi.fn>;
    viewerPaused: ReturnType<typeof vi.fn>;
    shownAt: ReturnType<typeof vi.fn>;
    startPosition: ReturnType<typeof vi.fn>;
    reading: ReturnType<typeof vi.fn>;
    plan: ReturnType<typeof vi.fn>;
    reportFailure: ReturnType<typeof vi.fn>;
    markNotPlaying: ReturnType<typeof vi.fn>;
    disarmWatchdog: ReturnType<typeof vi.fn>;
    takeQualityLoad: ReturnType<typeof vi.fn>;
    replan: ReturnType<typeof vi.fn>;
    sendPausedProgress: ReturnType<typeof vi.fn>;
    fail: ReturnType<typeof vi.fn>;
    sessionGone: ReturnType<typeof vi.fn>;
    prepareRestart: ReturnType<typeof vi.fn>;
    start: ReturnType<typeof vi.fn>;
  };
  rec: Recovery;
}

function make(over: Partial<Record<keyof RecoveryDeps, unknown>> = {}): Harness {
  const deps = {
    isStopped: vi.fn(() => false),
    isReplanning: vi.fn(() => false),
    ready: vi.fn(() => true),
    loadId: vi.fn(() => 1),
    hasPlayed: vi.fn(() => false),
    playedSeconds: vi.fn(() => 0),
    viewerPaused: vi.fn(() => false),
    shownAt: vi.fn((): number | null => null),
    startPosition: vi.fn(() => 11),
    reading: vi.fn((): PlayerReading | null => ({ position: 42, paused: false })),
    plan: vi.fn((): Plan | null => PLAN),
    reportFailure: vi.fn(),
    markNotPlaying: vi.fn(),
    disarmWatchdog: vi.fn(),
    takeQualityLoad: vi.fn((): QualityLoad | null => null),
    replan: vi.fn(async (...args: [ReplanOperation, ReplanOptions?]): Promise<ReplanResult> => {
      void args;
      return { kind: 'applied' };
    }),
    seekTarget: vi.fn((): number | null => null),
    sendPausedProgress: vi.fn(),
    fail: vi.fn(),
    sessionGone: vi.fn(),
    prepareRestart: vi.fn(),
    start: vi.fn(async (...args: [number]) => void args),
    ...over,
  } as unknown as Harness['deps'];
  return { deps, rec: new Recovery(deps) };
}

const replanCalls = (h: Harness) => h.deps.replan.mock.calls as [ReplanOperation, ReplanOptions][];
const result = (kind: ReplanResult['kind'], extra: object = {}) =>
  vi.fn(async (): Promise<ReplanResult> => ({ kind, ...extra }) as ReplanResult);

describe('Recovery guards', () => {
  it('always tells the watchdog that the load has an answer, even when it then does nothing', async () => {
    const h = make({ isStopped: vi.fn(() => true) });
    await h.rec.onMediaError(FAIL);
    expect(h.deps.disarmWatchdog).toHaveBeenCalledTimes(1);
    expect(h.deps.reportFailure).not.toHaveBeenCalled();
  });

  it.each([
    ['stopped', { isStopped: vi.fn(() => true) }],
    ['replanning', { isReplanning: vi.fn(() => true) }],
    ['not ready', { ready: vi.fn(() => false) }],
  ])('does nothing when the session is %s', async (_name, over) => {
    const h = make(over);
    await h.rec.onMediaError(FAIL);
    expect(h.deps.reportFailure).not.toHaveBeenCalled();
    expect(h.deps.markNotPlaying).not.toHaveBeenCalled();
    expect(h.deps.replan).not.toHaveBeenCalled();
  });

  it('recovers one load once, and a later load again', async () => {
    const h = make();
    await h.rec.onMediaError(FAIL);
    await h.rec.onMediaError(FAIL);
    expect(h.deps.reportFailure).toHaveBeenCalledTimes(1);
    expect(h.deps.replan).toHaveBeenCalledTimes(1);
    h.deps.loadId.mockReturnValue(2);
    await h.rec.onMediaError(FAIL);
    expect(h.deps.reportFailure).toHaveBeenCalledTimes(2);
    expect(h.deps.replan).toHaveBeenCalledTimes(2);
  });

  it('reports the failure and marks playback stopped before it replans', async () => {
    const h = make();
    await h.rec.onMediaError(FAIL);
    expect(h.deps.reportFailure).toHaveBeenCalledWith(FAIL);
    expect(h.deps.markNotPlaying).toHaveBeenCalledTimes(1);
    expect(h.deps.reportFailure.mock.invocationCallOrder[0]).toBeLessThan(
      h.deps.replan.mock.invocationCallOrder[0]!,
    );
  });

  it('ignores a second error while a reconnect runs, and is active meanwhile', async () => {
    const h = make({ hasPlayed: vi.fn(() => true), replan: result('transient') });
    expect(h.rec.active).toBe(false);
    const first = h.rec.onMediaError({ code: 2, message: 'net' });
    expect(h.rec.active).toBe(true);
    h.deps.loadId.mockReturnValue(2);
    await h.rec.onMediaError({ code: 2, message: 'net' });
    expect(h.deps.reportFailure).toHaveBeenCalledTimes(1);
    h.rec.cancelWait();
    h.deps.isStopped.mockReturnValue(true);
    await first;
  });

  it('ignores a second error while a restart runs, and is active meanwhile', async () => {
    let release = () => {};
    const h = make({
      start: vi.fn(() => new Promise<void>((r) => (release = r))),
    });
    expect(h.rec.active).toBe(false);
    const restart = h.rec.restartAt(5);
    expect(h.rec.active).toBe(true);
    await h.rec.onMediaError(FAIL);
    expect(h.deps.reportFailure).not.toHaveBeenCalled();
    expect(h.deps.replan).not.toHaveBeenCalled();
    release();
    await restart;
    expect(h.rec.active).toBe(false);
  });
});

describe('Recovery.ownsLoad', () => {
  it('holds while an accepted failure is handled, although no reconnect runs yet', async () => {
    let answer: (result: ReplanResult) => void = () => {};
    const h = make({
      replan: vi.fn(() => new Promise<ReplanResult>((resolve) => (answer = resolve))),
    });
    expect(h.rec.ownsLoad).toBe(false);
    const running = h.rec.onMediaError(FAIL);
    expect(h.rec.ownsLoad).toBe(true);
    // A seek is queued now; only a reconnect or a restart ignores it.
    expect(h.rec.active).toBe(false);
    answer({ kind: 'applied' });
    await running;
    expect(h.rec.ownsLoad).toBe(false);
  });

  it('holds while the reload after a freeze runs, which no media error started', async () => {
    let answer: (result: ReplanResult) => void = () => {};
    const h = make({
      playedSeconds: vi.fn(() => FREEZE_PLAYED_S),
      replan: vi.fn(() => new Promise<ReplanResult>((resolve) => (answer = resolve))),
    });
    const running = h.rec.onFreeze();
    expect(h.rec.ownsLoad).toBe(true);
    answer({ kind: 'applied' });
    await running;
    expect(h.rec.ownsLoad).toBe(false);
  });

  it('goes on when the same load reports again while its failure is handled', async () => {
    let answer: (result: ReplanResult) => void = () => {};
    const h = make({
      replan: vi.fn(() => new Promise<ReplanResult>((resolve) => (answer = resolve))),
    });
    const running = h.rec.onMediaError(FAIL);
    await h.rec.onMediaError(FAIL);
    expect(h.rec.ownsLoad).toBe(true);
    answer({ kind: 'applied' });
    await running;
    expect(h.rec.ownsLoad).toBe(false);
  });

  it('does not start again when the same load reports after its failure was handled', async () => {
    const h = make();
    await h.rec.onMediaError(FAIL);
    await h.rec.onMediaError(FAIL);
    expect(h.rec.ownsLoad).toBe(false);
  });

  it('ends when the restart after a failure throws', async () => {
    const h = make({
      replan: result('gone'),
      start: vi.fn(() => Promise.reject(new Error('boom'))),
    });
    await expect(h.rec.onMediaError(FAIL)).rejects.toThrow('boom');
    expect(h.rec.ownsLoad).toBe(false);
  });
});

describe('Recovery of a failure that arrived during a replan', () => {
  /** A replan runs when the failure arrives; `end` ends it, on this load unless told otherwise. */
  async function held(over: Parameters<typeof make>[0] = {}, classification?: string) {
    const h = make({ isReplanning: vi.fn(() => true), ...over });
    await h.rec.onMediaError(FAIL, classification);
    const end = () => {
      h.deps.isReplanning.mockReturnValue(false);
      h.rec.replanEnded();
    };
    return { h, end };
  }

  it('handles it when the replan has ended, with the classification it came with', async () => {
    const { h, end } = await held({}, 'transport_stall');
    expect(h.deps.reportFailure).not.toHaveBeenCalled();
    end();
    expect(h.deps.reportFailure.mock.calls).toEqual([[FAIL]]);
    expect(replanCalls(h)).toEqual([
      ['failure_recovery', { failure: { classification: 'transport_stall', message: 'decode' } }],
    ]);
  });

  it('handles the latest of two, once', async () => {
    const { h, end } = await held();
    const later = { code: 4, message: 'later' };
    await h.rec.onMediaError(later);
    end();
    end();
    expect(h.deps.reportFailure.mock.calls).toEqual([[later]]);
  });

  it('keeps it while another replan still runs', async () => {
    const { h, end } = await held({}, 'transport_stall');
    h.rec.replanEnded();
    expect(h.deps.reportFailure).not.toHaveBeenCalled();
    end();
    expect(replanCalls(h)).toEqual([
      ['failure_recovery', { failure: { classification: 'transport_stall', message: 'decode' } }],
    ]);
  });

  it('forgets it when the replan started a new load, whose watchdog goes on', async () => {
    const { h, end } = await held();
    h.deps.disarmWatchdog.mockClear();
    h.deps.loadId.mockReturnValue(2);
    end();
    expect(h.deps.reportFailure).not.toHaveBeenCalled();
    expect(h.deps.disarmWatchdog).not.toHaveBeenCalled();
  });

  it('does nothing after a stop', async () => {
    const { h, end } = await held();
    h.deps.isStopped.mockReturnValue(true);
    end();
    expect(h.deps.reportFailure).not.toHaveBeenCalled();
    expect(h.deps.replan).not.toHaveBeenCalled();
  });

  it("remembers nothing during a reconnect's own replan", async () => {
    let answer: (result: ReplanResult) => void = () => {};
    const h = make({
      hasPlayed: vi.fn(() => true),
      shownAt: vi.fn(() => Date.now()),
      replan: vi.fn(() => new Promise<ReplanResult>((resolve) => (answer = resolve))),
    });
    // The return from the background reconnects without a wait: its replan is in flight at once.
    const running = h.rec.onMediaError(FAIL);
    h.deps.isReplanning.mockReturnValue(true);
    // A load the reconnect did not start: only what is remembered could bring it back.
    h.deps.loadId.mockReturnValue(2);
    await h.rec.onMediaError(FAIL);
    h.deps.isReplanning.mockReturnValue(false);
    answer({ kind: 'busy' });
    await running;
    h.rec.replanEnded();
    expect(h.deps.reportFailure).toHaveBeenCalledTimes(1);
  });
});

describe('Recovery failure classification', () => {
  it.each([
    [1, 'transport_stall'],
    [2, 'transport_stall'],
    [3, 'decoder_failure'],
    [4, 'decoder_failure'],
    [5, 'transport_stall'],
  ])('sends media error code %i as %s', async (code, classification) => {
    const h = make();
    await h.rec.onMediaError({ code, message: 'm' });
    expect(replanCalls(h)).toEqual([
      ['failure_recovery', { failure: { classification, message: 'm' } }],
    ]);
  });

  it('lets a caller that names the classification decide it', async () => {
    const h = make();
    await h.rec.onMediaError({ code: 3, message: 'm' }, 'transport_stall');
    expect(replanCalls(h)[0]![1].failure?.classification).toBe('transport_stall');
  });

  it('cuts the message to 512 characters', async () => {
    const h = make();
    await h.rec.onMediaError({ code: 3, message: 'x'.repeat(600) });
    expect(replanCalls(h)[0]![1].failure?.message).toBe('x'.repeat(512));
  });
});

describe('Recovery quality fallback', () => {
  const pick = (loadId: number): QualityLoad => ({ loadId, previous: '720p' }) as QualityLoad;

  it('goes back to the quality before, at the position, with a forced reload', async () => {
    const h = make({ takeQualityLoad: vi.fn(() => pick(1)) });
    await h.rec.onMediaError(FAIL);
    expect(replanCalls(h)).toEqual([
      ['quality_change', { quality: '720p', position: 42, forceReload: true, fallback: true }],
    ]);
  });

  it('takes the start position when the player has not reported one', async () => {
    const h = make({ takeQualityLoad: vi.fn(() => pick(1)), reading: vi.fn(() => null) });
    await h.rec.onMediaError(FAIL);
    expect(replanCalls(h)[0]![1].position).toBe(11);
  });

  it('keeps a reported position of zero', async () => {
    const h = make({
      takeQualityLoad: vi.fn(() => pick(1)),
      reading: vi.fn(() => ({ position: 0, paused: false })),
    });
    await h.rec.onMediaError(FAIL);
    expect(replanCalls(h)[0]![1].position).toBe(0);
  });

  it('stops there when the fallback applied', async () => {
    const h = make({ takeQualityLoad: vi.fn(() => pick(1)) });
    await h.rec.onMediaError(FAIL);
    expect(h.deps.replan).toHaveBeenCalledTimes(1);
    expect(h.deps.fail).not.toHaveBeenCalled();
  });

  it('runs the failure path when the fallback was not possible', async () => {
    const h = make({ takeQualityLoad: vi.fn(() => pick(1)) });
    h.deps.replan.mockResolvedValueOnce({ kind: 'refused' });
    await h.rec.onMediaError(FAIL);
    expect(replanCalls(h).map(([op]) => op)).toEqual(['quality_change', 'failure_recovery']);
  });

  it('does not continue when the session stopped during the fallback', async () => {
    const h = make({ takeQualityLoad: vi.fn(() => pick(1)) });
    h.deps.replan.mockImplementationOnce(async () => {
      h.deps.isStopped.mockReturnValue(true);
      return { kind: 'refused' };
    });
    await h.rec.onMediaError(FAIL);
    expect(h.deps.replan).toHaveBeenCalledTimes(1);
  });

  it('ignores a quality pick of another load', async () => {
    const h = make({ takeQualityLoad: vi.fn(() => pick(9)) });
    await h.rec.onMediaError(FAIL);
    expect(replanCalls(h).map(([op]) => op)).toEqual(['failure_recovery']);
  });

  it('ignores the quality pick once the video has played', async () => {
    const h = make({ takeQualityLoad: vi.fn(() => pick(1)), hasPlayed: vi.fn(() => true) });
    await h.rec.onMediaError(FAIL);
    expect(replanCalls(h).map(([op]) => op)).toEqual(['failure_recovery']);
  });
});

describe('Recovery results of a failure recovery', () => {
  it.each([['applied'], ['busy']] as const)('%s ends the matter', async (kind) => {
    const h = make({ replan: result(kind) });
    await h.rec.onMediaError(FAIL);
    expect(h.deps.fail).not.toHaveBeenCalled();
    expect(h.deps.sessionGone).not.toHaveBeenCalled();
    expect(h.deps.start).not.toHaveBeenCalled();
    expect(h.deps.replan).toHaveBeenCalledTimes(1);
  });

  it('shows a terminal answer with its message and reason', async () => {
    const h = make({ replan: result('terminal', { message: 'nope', reason: 'no_route' }) });
    await h.rec.onMediaError(FAIL);
    expect(h.deps.fail).toHaveBeenCalledWith('terminal', 'nope', 'no_route');
    expect(h.deps.sessionGone).not.toHaveBeenCalled();
  });

  it.each([false, true])('reports an ended session as gone (paused timeout: %s)', async (flag) => {
    const h = make({ replan: result('ended', { pausedTimeout: flag }) });
    await h.rec.onMediaError(FAIL);
    expect(h.deps.sessionGone).toHaveBeenCalledTimes(1);
    expect(h.deps.sessionGone).toHaveBeenCalledWith(flag);
    expect(h.deps.fail).not.toHaveBeenCalled();
    expect(h.deps.start).not.toHaveBeenCalled();
  });

  it('restarts a session the server forgot at the reported position', async () => {
    const h = make({ replan: result('gone') });
    await h.rec.onMediaError(FAIL);
    expect(h.deps.prepareRestart).toHaveBeenCalledTimes(1);
    expect(h.deps.start).toHaveBeenCalledWith(42);
    expect(h.deps.sessionGone).not.toHaveBeenCalled();
  });

  it('restarts at the start position when nothing was reported', async () => {
    const h = make({ replan: result('gone'), reading: vi.fn(() => null) });
    await h.rec.onMediaError(FAIL);
    expect(h.deps.start).toHaveBeenCalledWith(11);
  });

  it('restarts at position zero when that is where the player is', async () => {
    const h = make({
      replan: result('gone'),
      reading: vi.fn(() => ({ position: 0, paused: false })),
    });
    await h.rec.onMediaError(FAIL);
    expect(h.deps.start).toHaveBeenCalledWith(0);
  });

  it.each([['refused'], ['loop']] as const)('fails on %s without details', async (kind) => {
    const h = make({ replan: result(kind) });
    await h.rec.onMediaError(FAIL);
    expect(h.deps.fail).toHaveBeenCalledTimes(1);
    expect(h.deps.fail).toHaveBeenCalledWith('failed');
  });

  it('joins the reconnect on a transient answer', async () => {
    const h = make({ replan: result('transient') });
    const run = h.rec.onMediaError(FAIL);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(replanCalls(h).map(([op]) => op)).toEqual(['failure_recovery', 'track_change']);
    h.rec.cancelWait();
    h.deps.isStopped.mockReturnValue(true);
    await vi.advanceTimersByTimeAsync(RECONNECT_BUDGET_MS);
    await run;
  });
});

describe('Recovery reconnect', () => {
  const lost: MediaFailure = { code: 2, message: 'net' };

  /** A lost connection: a network error after the first frame. */
  function lostConnection(over: Partial<Record<keyof RecoveryDeps, unknown>> = {}) {
    return make({ hasPlayed: vi.fn(() => true), replan: result('transient'), ...over });
  }

  it('does not use the reconnect for a network error before the first frame', async () => {
    const h = make();
    await h.rec.onMediaError(lost);
    expect(replanCalls(h).map(([op]) => op)).toEqual(['failure_recovery']);
    expect(h.deps.sendPausedProgress).not.toHaveBeenCalled();
  });

  it('does not use the reconnect when the watchdog named the classification', async () => {
    const h = make({ hasPlayed: vi.fn(() => true) });
    await h.rec.onMediaError(lost, 'transport_stall');
    expect(replanCalls(h).map(([op]) => op)).toEqual(['failure_recovery']);
  });

  it('does not use the reconnect for another error after the first frame', async () => {
    const h = make({ hasPlayed: vi.fn(() => true) });
    await h.rec.onMediaError(FAIL);
    expect(replanCalls(h).map(([op]) => op)).toEqual(['failure_recovery']);
  });

  it('sends a paused progress first, then retries the track change after one second', async () => {
    const h = lostConnection({ replan: result('applied') });
    const run = h.rec.onMediaError(lost);
    expect(h.deps.sendPausedProgress).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(h.deps.replan).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await run;
    expect(replanCalls(h)).toEqual([
      [
        'track_change',
        {
          position: 42,
          tracks: PLAN.selected_tracks,
          forceReload: true,
          autoplay: true,
          reconnect: true,
        },
      ],
    ]);
    expect(h.rec.active).toBe(false);
  });

  it('keeps a paused viewer paused after the reload', async () => {
    const h = lostConnection({ replan: result('applied'), viewerPaused: vi.fn(() => true) });
    const run = h.rec.onMediaError(lost);
    await vi.advanceTimersByTimeAsync(1_000);
    await run;
    expect(replanCalls(h)[0]![1].autoplay).toBe(false);
  });

  it('uses the start position when the player reported none', async () => {
    const h = lostConnection({ replan: result('applied'), reading: vi.fn(() => null) });
    const run = h.rec.onMediaError(lost);
    await vi.advanceTimersByTimeAsync(1_000);
    await run;
    expect(replanCalls(h)[0]![1].position).toBe(11);
  });

  it('keeps the position seen when the reconnect began, and zero', async () => {
    const h = lostConnection({
      replan: result('applied'),
      reading: vi.fn(() => ({ position: 0, paused: false })),
    });
    const run = h.rec.onMediaError(lost);
    await vi.advanceTimersByTimeAsync(1_000);
    await run;
    expect(replanCalls(h)[0]![1].position).toBe(0);
  });

  it('does nothing without a plan', async () => {
    const h = lostConnection({ plan: vi.fn(() => null) });
    await h.rec.onMediaError(lost);
    expect(h.deps.sendPausedProgress).not.toHaveBeenCalled();
    expect(h.deps.replan).not.toHaveBeenCalled();
    expect(h.rec.active).toBe(false);
  });

  it('retries after 1, 2, 4, 8 and then every 15 seconds, and gives up after the budget', async () => {
    const h = lostConnection();
    const run = h.rec.onMediaError(lost);
    const attempts: number[] = [];
    const start = Date.now();
    h.deps.replan.mockImplementation(async () => {
      attempts.push(Date.now() - start);
      return { kind: 'transient' };
    });
    await vi.advanceTimersByTimeAsync(RECONNECT_BUDGET_MS);
    await run;
    expect(attempts).toEqual([
      1_000, 3_000, 7_000, 15_000, 30_000, 45_000, 60_000, 75_000, 90_000, 105_000, 120_000,
    ]);
    expect(h.deps.fail).toHaveBeenCalledTimes(1);
    expect(h.deps.fail).toHaveBeenCalledWith('failed');
    expect(h.rec.active).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('fails right at the budget, not before', async () => {
    const h = lostConnection();
    const run = h.rec.onMediaError(lost);
    await vi.advanceTimersByTimeAsync(RECONNECT_BUDGET_MS - 1);
    expect(h.deps.fail).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await run;
    expect(h.deps.fail).toHaveBeenCalledTimes(1);
  });

  it('stops retrying when the session stopped while waiting', async () => {
    const h = lostConnection();
    const run = h.rec.onMediaError(lost);
    h.deps.isStopped.mockReturnValue(true);
    await vi.advanceTimersByTimeAsync(1_000);
    await run;
    expect(h.deps.replan).not.toHaveBeenCalled();
    expect(h.deps.fail).not.toHaveBeenCalled();
    expect(h.rec.active).toBe(false);
  });

  it('drops the answer when the session stopped during the replan', async () => {
    const h = lostConnection();
    h.deps.replan.mockImplementation(async () => {
      h.deps.isStopped.mockReturnValue(true);
      return { kind: 'terminal', message: 'late' };
    });
    const run = h.rec.onMediaError(lost);
    await vi.advanceTimersByTimeAsync(1_000);
    await run;
    expect(h.deps.fail).not.toHaveBeenCalled();
    expect(h.deps.sessionGone).not.toHaveBeenCalled();
    expect(h.deps.start).not.toHaveBeenCalled();
  });

  it('a busy answer ends the reconnect quietly', async () => {
    const h = lostConnection({ replan: result('busy') });
    const run = h.rec.onMediaError(lost);
    await vi.advanceTimersByTimeAsync(1_000);
    await run;
    expect(h.deps.replan).toHaveBeenCalledTimes(1);
    expect(h.deps.fail).not.toHaveBeenCalled();
    expect(h.deps.start).not.toHaveBeenCalled();
    expect(h.rec.active).toBe(false);
  });

  it('shows a terminal answer', async () => {
    const h = lostConnection({ replan: result('terminal', { message: 'm', reason: 'r' }) });
    const run = h.rec.onMediaError(lost);
    await vi.advanceTimersByTimeAsync(1_000);
    await run;
    expect(h.deps.fail).toHaveBeenCalledWith('terminal', 'm', 'r');
    expect(h.deps.start).not.toHaveBeenCalled();
    expect(h.rec.active).toBe(false);
  });

  it.each([false, true])('reports an ended session as gone (paused timeout: %s)', async (flag) => {
    const h = lostConnection({ replan: result('ended', { pausedTimeout: flag }) });
    const run = h.rec.onMediaError(lost);
    await vi.advanceTimersByTimeAsync(1_000);
    await run;
    expect(h.deps.sessionGone).toHaveBeenCalledTimes(1);
    expect(h.deps.sessionGone).toHaveBeenCalledWith(flag);
    expect(h.deps.start).not.toHaveBeenCalled();
    expect(h.deps.fail).not.toHaveBeenCalled();
  });

  it.each([['gone'], ['refused'], ['loop']] as const)(
    'restarts at the saved position when the answer is %s',
    async (kind) => {
      const h = lostConnection({ replan: result(kind) });
      const run = h.rec.onMediaError(lost);
      await vi.advanceTimersByTimeAsync(1_000);
      await run;
      expect(h.deps.prepareRestart).toHaveBeenCalledTimes(1);
      expect(h.deps.start).toHaveBeenCalledWith(42);
      expect(h.deps.fail).not.toHaveBeenCalled();
      expect(h.rec.active).toBe(false);
    },
  );

  it('a restart after a reconnect is a restart like any other and counts against the limit', async () => {
    const h = lostConnection({ replan: result('gone') });
    for (let load = 1; load <= 4; load++) {
      h.deps.loadId.mockReturnValue(load);
      const run = h.rec.onMediaError(lost);
      await vi.advanceTimersByTimeAsync(1_000);
      await run;
    }
    expect(h.deps.start).toHaveBeenCalledTimes(3);
    expect(h.deps.sessionGone).toHaveBeenCalledTimes(1);
  });

  it('cancelWait ends the wait at once and leaves no timer behind', async () => {
    const h = lostConnection();
    const run = h.rec.onMediaError(lost);
    expect(vi.getTimerCount()).toBe(1);
    h.deps.isStopped.mockReturnValue(true);
    h.rec.cancelWait();
    await run;
    expect(vi.getTimerCount()).toBe(0);
    expect(h.deps.replan).not.toHaveBeenCalled();
  });

  it('cancelWait without a wait, or twice, does nothing', () => {
    const h = make();
    expect(() => {
      h.rec.cancelWait();
      h.rec.cancelWait();
    }).not.toThrow();
  });
});

describe('Recovery return from the background', () => {
  const restoreFailed: MediaFailure = { code: 4, message: 'MEDIA_ELEMENT_ERROR: Format error' };

  /** A load that played, the page shown `ago` ms before the error. */
  function returned(ago: number | null, over: Partial<Record<keyof RecoveryDeps, unknown>> = {}) {
    return make({
      hasPlayed: vi.fn(() => true),
      shownAt: vi.fn(() => (ago === null ? null : Date.now() - ago)),
      replan: result('applied'),
      ...over,
    });
  }

  it('reloads the same route at once at the saved position, playing on', async () => {
    const h = returned(250);
    await h.rec.onMediaError(restoreFailed);
    // No timer was advanced: there is no first reconnect delay.
    expect(replanCalls(h)).toEqual([
      [
        'track_change',
        {
          position: 42,
          tracks: PLAN.selected_tracks,
          forceReload: true,
          autoplay: true,
          reconnect: true,
        },
      ],
    ]);
    expect(h.deps.sendPausedProgress).toHaveBeenCalledTimes(1);
    expect(h.rec.active).toBe(false);
  });

  it('stays paused when the viewer had paused', async () => {
    const h = returned(250, { viewerPaused: vi.fn(() => true) });
    await h.rec.onMediaError(restoreFailed);
    expect(replanCalls(h)[0]![1].autoplay).toBe(false);
  });

  it('takes an error exactly at the end of the window, and not one millisecond after', async () => {
    const inside = returned(RETURN_WINDOW_MS);
    await inside.rec.onMediaError(restoreFailed);
    expect(replanCalls(inside).map(([op]) => op)).toEqual(['track_change']);
    const outside = returned(RETURN_WINDOW_MS + 1);
    await outside.rec.onMediaError(restoreFailed);
    expect(replanCalls(outside)[0]).toEqual([
      'failure_recovery',
      { failure: { classification: 'decoder_failure', message: restoreFailed.message } },
    ]);
  });

  it('has no window for a page that was never hidden', async () => {
    const h = returned(null);
    await h.rec.onMediaError(restoreFailed);
    expect(replanCalls(h).map(([op]) => op)).toEqual(['failure_recovery']);
  });

  it('takes the normal path for a load that never played', async () => {
    const h = returned(250, { hasPlayed: vi.fn(() => false) });
    await h.rec.onMediaError(restoreFailed);
    expect(replanCalls(h).map(([op]) => op)).toEqual(['failure_recovery']);
  });

  it('takes the normal path when the caller names the classification', async () => {
    const h = returned(250);
    await h.rec.onMediaError(restoreFailed, 'decoder_failure');
    expect(replanCalls(h).map(([op]) => op)).toEqual(['failure_recovery']);
  });

  it('does not reload a picked quality that has not played, but falls back first', async () => {
    const pick: QualityLoad = { loadId: 1, previous: 'orig' } as unknown as QualityLoad;
    const h = returned(250, {
      hasPlayed: vi.fn(() => false),
      takeQualityLoad: vi.fn(() => pick),
      replan: result('applied'),
    });
    await h.rec.onMediaError(restoreFailed);
    expect(replanCalls(h).map(([op]) => op)).toEqual(['quality_change']);
  });

  it('reloads once per return: a failure of the reloaded stream replans for another route', async () => {
    const shown = Date.now() - 250;
    const h = returned(null, { shownAt: vi.fn(() => shown), loadId: vi.fn(() => 1) });
    await h.rec.onMediaError(restoreFailed);
    h.deps.loadId.mockReturnValue(2);
    await h.rec.onMediaError(restoreFailed);
    expect(replanCalls(h).map(([op]) => op)).toEqual(['track_change', 'failure_recovery']);
  });

  it('has no window once the page is hidden again, even after a reloaded return', async () => {
    const h = returned(250, { loadId: vi.fn(() => 1) });
    await h.rec.onMediaError(restoreFailed);
    h.deps.shownAt.mockReturnValue(null);
    h.deps.loadId.mockReturnValue(2);
    await h.rec.onMediaError(restoreFailed);
    expect(replanCalls(h).map(([op]) => op)).toEqual(['track_change', 'failure_recovery']);
  });

  it('reloads again after the next return', async () => {
    const h = returned(250, { loadId: vi.fn(() => 1) });
    await h.rec.onMediaError(restoreFailed);
    vi.advanceTimersByTime(60_000);
    h.deps.shownAt.mockReturnValue(Date.now() - 250);
    h.deps.loadId.mockReturnValue(2);
    await h.rec.onMediaError(restoreFailed);
    expect(replanCalls(h).map(([op]) => op)).toEqual(['track_change', 'track_change']);
  });

  it('treats code 3 like code 4', async () => {
    const h = returned(250);
    await h.rec.onMediaError({ code: 3, message: 'decode' });
    expect(replanCalls(h).map(([op]) => op)).toEqual(['track_change']);
  });

  it('reloads a network error inside the window without the first delay', async () => {
    const h = returned(250);
    await h.rec.onMediaError({ code: 2, message: 'net' });
    expect(replanCalls(h).map(([op]) => op)).toEqual(['track_change']);
  });

  it('keeps the delayed reconnect for a network error outside the window', async () => {
    const h = returned(RETURN_WINDOW_MS + 1);
    const run = h.rec.onMediaError({ code: 2, message: 'net' });
    await vi.advanceTimersByTimeAsync(999);
    expect(h.deps.replan).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await run;
    expect(replanCalls(h).map(([op]) => op)).toEqual(['track_change']);
  });

  it('retries a transient answer after the first delay, not at once', async () => {
    // A third call would mean the wait was skipped again; the stop bounds such a loop.
    let calls = 0;
    const replan = vi.fn(async (): Promise<ReplanResult> => {
      calls += 1;
      return { kind: 'transient' };
    });
    const h = returned(250, { replan, isStopped: vi.fn(() => calls >= 3) });
    const run = h.rec.onMediaError(restoreFailed);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(0);
    expect(replan).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(replan).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(replan).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(RECONNECT_BUDGET_MS);
    await run;
  });

  it('gives up after the same real waits as a normal reconnect, the skipped round not counted', async () => {
    const waits = async (h: Harness, first: Promise<void>) => {
      await vi.advanceTimersByTimeAsync(RECONNECT_BUDGET_MS + 60_000);
      await first;
      return h.deps.replan.mock.calls.length;
    };
    // The stop after 40 replans bounds a reconnect that never waits.
    const counted = () => {
      let calls = 0;
      return {
        replan: vi.fn(async (): Promise<ReplanResult> => {
          calls += 1;
          return { kind: 'transient' };
        }),
        isStopped: vi.fn(() => calls >= 40),
      };
    };
    const immediate = returned(250, counted());
    const normal = make({ hasPlayed: vi.fn(() => true), ...counted() });
    const a = await waits(immediate, immediate.rec.onMediaError(restoreFailed));
    const b = await waits(normal, normal.rec.onMediaError({ code: 2, message: 'net' }));
    // One replan more: the immediate one has no wait before it.
    expect(a).toBe(b + 1);
    expect(immediate.deps.fail).toHaveBeenCalledWith('failed');
    expect(normal.deps.fail).toHaveBeenCalledWith('failed');
  });

  it('calls the session gone when the reload is answered with ended', async () => {
    const h = returned(250, { replan: result('ended', { pausedTimeout: true }) });
    await h.rec.onMediaError(restoreFailed);
    expect(h.deps.sessionGone).toHaveBeenCalledWith(true);
  });

  it('fails on a terminal answer to the reload', async () => {
    const h = returned(250, { replan: result('terminal', { message: 'm', reason: 'r' }) });
    await h.rec.onMediaError(restoreFailed);
    expect(h.deps.fail).toHaveBeenCalledWith('terminal', 'm', 'r');
  });
});

describe('Recovery restartAt', () => {
  it('prepares, then starts at the position', async () => {
    const h = make();
    await h.rec.restartAt(7);
    expect(h.deps.prepareRestart).toHaveBeenCalledTimes(1);
    expect(h.deps.start).toHaveBeenCalledWith(7);
    expect(h.deps.prepareRestart.mock.invocationCallOrder[0]).toBeLessThan(
      h.deps.start.mock.invocationCallOrder[0]!,
    );
    expect(h.deps.sessionGone).not.toHaveBeenCalled();
  });

  it('does nothing once the session is stopped', async () => {
    const h = make({ isStopped: vi.fn(() => true) });
    await h.rec.restartAt(7);
    expect(h.deps.prepareRestart).not.toHaveBeenCalled();
    expect(h.deps.start).not.toHaveBeenCalled();
    expect(h.deps.sessionGone).not.toHaveBeenCalled();
  });

  it('allows three restarts, then calls the session gone', async () => {
    const h = make();
    await h.rec.restartAt(1);
    await h.rec.restartAt(2);
    await h.rec.restartAt(3);
    expect(h.deps.start).toHaveBeenCalledTimes(3);
    expect(h.deps.sessionGone).not.toHaveBeenCalled();
    await h.rec.restartAt(4);
    expect(h.deps.start).toHaveBeenCalledTimes(3);
    expect(h.deps.prepareRestart).toHaveBeenCalledTimes(3);
    expect(h.deps.sessionGone).toHaveBeenCalledTimes(1);
    expect(h.deps.sessionGone).toHaveBeenCalledWith(false);
  });

  it('ignores a second restart while one runs', async () => {
    let release = () => {};
    const h = make({ start: vi.fn(() => new Promise<void>((r) => (release = r))) });
    const first = h.rec.restartAt(1);
    await h.rec.restartAt(2);
    expect(h.deps.prepareRestart).toHaveBeenCalledTimes(1);
    expect(h.deps.start).toHaveBeenCalledTimes(1);
    release();
    await first;
  });

  it('is not stuck after a start that threw', async () => {
    const h = make();
    h.deps.start.mockRejectedValueOnce(new Error('boom'));
    await expect(h.rec.restartAt(1)).rejects.toThrow('boom');
    expect(h.rec.active).toBe(false);
    await h.rec.restartAt(2);
    expect(h.deps.start).toHaveBeenLastCalledWith(2);
  });
});

describe('Recovery onFreeze', () => {
  it('reloads a load that played for a while, at the frozen position and at once', async () => {
    const h = make({ playedSeconds: vi.fn(() => FREEZE_PLAYED_S) });
    await h.rec.onFreeze();
    expect(replanCalls(h)).toEqual([
      [
        'track_change',
        {
          position: 42,
          tracks: PLAN.selected_tracks,
          forceReload: true,
          autoplay: true,
          reconnect: true,
        },
      ],
    ]);
    expect(h.deps.markNotPlaying).toHaveBeenCalledTimes(1);
    expect(h.deps.sendPausedProgress).toHaveBeenCalledTimes(1);
    expect(h.deps.reportFailure).not.toHaveBeenCalled();
  });

  it('does not wait before the reload', async () => {
    const h = make({ playedSeconds: vi.fn(() => FREEZE_PLAYED_S) });
    const done = h.rec.onFreeze();
    await Promise.resolve();
    await Promise.resolve();
    expect(h.deps.replan).toHaveBeenCalledTimes(1);
    await done;
  });

  it('reloads at 10 s of play and takes the failure path at 9 s', async () => {
    const ten = make({ playedSeconds: vi.fn(() => 10) });
    await ten.rec.onFreeze();
    expect(replanCalls(ten).map((c) => c[0])).toEqual(['track_change']);
    const nine = make({ playedSeconds: vi.fn(() => 9) });
    await nine.rec.onFreeze();
    expect(replanCalls(nine).map((c) => c[0])).toEqual(['failure_recovery']);
  });

  it('sends the failure path for a load that froze before it played enough', async () => {
    const h = make({ playedSeconds: vi.fn(() => FREEZE_PLAYED_S - 0.5) });
    await h.rec.onFreeze();
    expect(h.deps.reportFailure).toHaveBeenCalledWith({
      code: 0,
      message: 'playback froze with data buffered',
    });
    expect(replanCalls(h)).toEqual([
      [
        'failure_recovery',
        {
          failure: {
            classification: 'decoder_failure',
            message: 'playback froze with data buffered',
          },
        },
      ],
    ]);
    expect(h.deps.markNotPlaying).toHaveBeenCalledTimes(1);
  });

  it('takes the failure path for a load that was seeked far ahead and froze', async () => {
    // The watchdog does not count a jump, so only the few seconds played after it are reported.
    const h = make({ playedSeconds: vi.fn(() => 3), hasPlayed: vi.fn(() => true) });
    await h.rec.onFreeze();
    expect(replanCalls(h).map((c) => c[0])).toEqual(['failure_recovery']);
  });

  it('does not take the return-window reconnect for a freeze', async () => {
    const h = make({
      shownAt: vi.fn(() => Date.now()),
      hasPlayed: vi.fn(() => true),
      playedSeconds: vi.fn(() => 1),
    });
    await h.rec.onFreeze();
    expect(replanCalls(h).map((c) => c[0])).toEqual(['failure_recovery']);
  });

  it('recovers one frozen load once', async () => {
    const h = make({ playedSeconds: vi.fn(() => 1) });
    await h.rec.onFreeze();
    await h.rec.onFreeze();
    expect(h.deps.replan).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['stopped', { isStopped: vi.fn(() => true) }],
    ['replanning', { isReplanning: vi.fn(() => true) }],
    ['not ready', { ready: vi.fn(() => false) }],
  ])('does nothing when the session is %s', async (_name, over) => {
    const h = make({ playedSeconds: vi.fn(() => 60), ...over });
    await h.rec.onFreeze();
    expect(h.deps.markNotPlaying).not.toHaveBeenCalled();
    expect(h.deps.replan).not.toHaveBeenCalled();
    expect(h.deps.reportFailure).not.toHaveBeenCalled();
  });

  it('does nothing while a reconnect runs', async () => {
    const h = make({ hasPlayed: vi.fn(() => true), replan: result('transient') });
    const running = h.rec.onMediaError({ code: 2, message: 'net' });
    h.deps.replan.mockClear();
    h.deps.playedSeconds.mockReturnValue(60);
    await h.rec.onFreeze();
    expect(h.deps.markNotPlaying).toHaveBeenCalledTimes(1);
    expect(h.deps.replan).not.toHaveBeenCalled();
    h.rec.cancelWait();
    h.deps.isStopped.mockReturnValue(true);
    await running;
  });

  it('does nothing while a restart runs', async () => {
    let release = () => {};
    const h = make({
      playedSeconds: vi.fn(() => 60),
      start: vi.fn(() => new Promise<void>((r) => (release = r))),
    });
    const restart = h.rec.restartAt(5);
    await h.rec.onFreeze();
    expect(h.deps.replan).not.toHaveBeenCalled();
    release();
    await restart;
  });
});
