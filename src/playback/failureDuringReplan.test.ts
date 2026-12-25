// A player that fails while a replan is in flight: the server switches transports before it
// answers, so the failure waits for the answer. The controller on a stub client, fake timers.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SiloClient } from '../api/client';
import type { components } from '../api/generated/schema';
import { Session } from '../api/session';
import { BASE_URL, account } from '../test/apiFixtures';
import { FakeEngine } from '../test/fakeEngine';
import {
  ACCESS_TOKEN,
  SESSION_ID,
  playableDecision,
  playbackCapabilities,
  playbackPlan,
  terminalDecision,
  watchDetail,
} from '../test/playbackFixtures';
import { memoryStorage } from '../test/renderFlow';
import { stopTiming } from './stopTiming';
import { PlaybackController } from './session/PlaybackController';
import { clearInstallationCache } from './session/startSession';
import type { SessionState } from './session/types';

type S = components['schemas'];
type Json = Record<string, unknown>;

beforeEach(() => {
  vi.useFakeTimers();
  stopTiming.delayMs = 0;
  clearInstallationCache();
});
afterEach(() => {
  vi.useRealTimers();
  stopTiming.delayMs = undefined;
  stopTiming.waiting = 0;
});

const ok = (status = 200) => new Response(null, { status });

/** Plan `n`; its stream is its own unless `stream` names the one it shares. */
const planN = (n: number, stream = n) =>
  playbackPlan({
    plan_id: `plan:${n}`,
    plan_attempt_key: `v3:key-${n}`,
    stream: {
      container: 'mp4',
      header_refresh: 'none',
      headers: {},
      protocol: 'http',
      url: `/api/v2/stream/${SESSION_ID}?st=signed-${stream}`,
    },
  });

/** What a replan answers: a plan, or a problem with this status. */
type Answer = S['PlaybackDecision'] | number;

/**
 * Playing at 77 s on the first stream, with a quality change in flight. `answer` answers it, and
 * every later replan gets the next of `later` at once, or else a plan on a stream of its own.
 */
async function changing(later: Answer[] = []) {
  const replans: Json[] = [];
  const starts: Json[] = [];
  let answerFirst: (answer: Answer) => void = () => {};
  const first = new Promise<Answer>((resolve) => (answerFirst = resolve));
  const session = new Session(memoryStorage());
  session.set({
    accessToken: ACCESS_TOKEN,
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  const client = {
    GET: vi.fn((path: string) =>
      Promise.resolve(
        path.includes('capabilities')
          ? { data: playbackCapabilities(), response: ok() }
          : { data: watchDetail(), response: ok() },
      ),
    ),
    POST: vi.fn(async (path: string, init: { body: Json }) => {
      if (path.endsWith('/start')) {
        starts.push(init.body);
        return { data: playableDecision(planN(1), SESSION_ID), response: ok(201) };
      }
      if (!path.endsWith('/replan')) return { response: ok() };
      replans.push(structuredClone(init.body));
      const at = replans.length;
      const answer = at === 1 ? await first : (later[at - 2] ?? playableDecision(planN(at + 1)));
      return typeof answer === 'number'
        ? {
            error: { type: 'about:blank', title: 'Problem', status: answer, code: 'x' },
            response: ok(answer),
          }
        : { data: answer, response: ok() };
    }),
    DELETE: vi.fn(() => Promise.resolve({ response: ok(204) })),
  };
  const states: SessionState[] = [];
  const reported = vi.fn();
  const controller = new PlaybackController({
    client: client as unknown as SiloClient,
    baseUrl: BASE_URL,
    session,
    contentId: 'm1',
    onState: (state) => states.push(state),
    onMediaError: reported,
    onEnded: () => undefined,
  });
  /** The screen mounts a new element for the current load, and it plays. */
  const play = () => {
    controller.attachEngine(null);
    const engine = new FakeEngine();
    controller.attachEngine(engine);
    controller.onLoadedMetadata();
    // A position that stood still would be a frozen pipeline.
    engine.autoAdvance = true;
    engine.currentTime = 77;
    engine.paused = false;
    controller.onPlaying();
    return engine;
  };
  await controller.begin();
  const engine = play();
  engine.seeks.length = 0;
  const change = controller.qualityChange('480p');
  await vi.advanceTimersByTimeAsync(0);
  expect(replans).toHaveLength(1);
  return {
    controller,
    engine,
    replans,
    starts,
    states,
    reported,
    play,
    /** Answers the quality change, and lets the first wait of a reconnect pass. */
    answer: async (answer: Answer) => {
      answerFirst(answer);
      const result = await change;
      await vi.advanceTimersByTimeAsync(1_000);
      return result;
    },
    operations: () => replans.map((body) => body.operation),
    loadId: () => {
      const state = states.at(-1);
      return state?.kind === 'ready' ? state.loadId : null;
    },
  };
}

const network = { code: 2, message: 'hls.js networkError: fragLoadError' };
const decode = { code: 3, message: 'decode' };

describe('a player that fails while a quality change is in flight', () => {
  it.each([
    ['refused', 400, 'refused'],
    ['transient', 503, 'transient'],
    ['applied on the same stream', playableDecision(planN(2, 1)), 'applied'],
  ] as [string, Answer, string][])(
    'reconnects once after a network failure when the change is %s',
    async (_name, first, kind) => {
      const t = await changing();
      await t.controller.onMediaError(network);
      expect(t.reported).not.toHaveBeenCalled();
      expect(await t.answer(first)).toEqual({ kind });
      expect(t.operations()).toEqual(['quality_change', 'track_change']);
      expect(t.replans[1]).toMatchObject({ position_seconds: 77, attempted_plan_keys: [] });
      expect(t.reported).toHaveBeenCalledTimes(1);
      expect(t.loadId()).toBe(2);
      t.play();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(t.operations()).toHaveLength(2);
    },
  );

  it('leaves the new stream alone when the change brought one', async () => {
    const t = await changing();
    await t.controller.onMediaError(network);
    expect(await t.answer(playableDecision(planN(2)))).toEqual({ kind: 'applied' });
    t.play();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.operations()).toEqual(['quality_change']);
    expect(t.reported).not.toHaveBeenCalled();
    expect(t.loadId()).toBe(2);
  });

  it('recovers once after a decode failure when the change is refused', async () => {
    const t = await changing();
    await t.controller.onMediaError(decode);
    await t.answer(400);
    expect(t.operations()).toEqual(['quality_change', 'failure_recovery']);
    expect(t.replans[1]).toMatchObject({
      failure: { classification: 'decoder_failure', message: 'decode' },
      attempted_plan_keys: ['v3:key-1'],
    });
    expect(t.loadId()).toBe(2);
  });

  it('does nothing when the session is stopped before the answer', async () => {
    const t = await changing();
    await t.controller.onMediaError(network);
    void t.controller.stop();
    await t.answer(400);
    expect(t.operations()).toEqual(['quality_change']);
    expect(t.reported).not.toHaveBeenCalled();
  });

  it('shows only the error when the change ends the playback', async () => {
    const t = await changing();
    await t.controller.onMediaError(network);
    await t.answer(terminalDecision('Nothing fits.'));
    expect(t.operations()).toEqual(['quality_change']);
    expect(t.reported).not.toHaveBeenCalled();
    expect(t.states.at(-1)).toMatchObject({ kind: 'error', reason: 'terminal' });
  });

  it('handles two failures once, the latest one', async () => {
    const t = await changing();
    await t.controller.onMediaError(decode);
    await t.controller.onMediaError(network);
    await t.answer(400);
    expect(t.operations()).toEqual(['quality_change', 'track_change']);
    expect(t.reported.mock.calls).toEqual([[network]]);
  });

  it('sends nothing more after a refused change when nothing failed', async () => {
    const t = await changing();
    await t.answer(400);
    expect(t.operations()).toEqual(['quality_change']);
    expect(t.reported).not.toHaveBeenCalled();
    expect(t.loadId()).toBe(1);
  });
});

describe('a seek that waits for the same change', () => {
  it.each([
    ['a reconnect', network, []],
    ['a reconnect that needs a second attempt', network, [503]],
    ['a failure recovery', decode, []],
  ] as [string, typeof network, Answer[]][])(
    'goes to the load of %s, never to the dead player',
    async (_name, failure, later) => {
      const t = await changing(later);
      await t.controller.onMediaError(failure);
      await t.controller.seekTo(300);
      await t.answer(400);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(t.loadId()).toBe(2);
      expect(t.engine.seeks).toEqual([]);
      expect(t.play().seeks).toEqual([300]);
    },
  );
});
