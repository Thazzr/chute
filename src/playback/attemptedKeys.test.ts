// Which plan keys a failure recovery names as failed, and when that list starts over: the
// controller's side, on a stub client under fake timers.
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
  watchDetail,
} from '../test/playbackFixtures';
import { memoryStorage } from '../test/renderFlow';
import { stopTiming } from './stopTiming';
import { PlaybackController } from './session/PlaybackController';
import { MAX_RECOVERIES } from './session/replan';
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

/** A plan on a stream of its own, so adopting it loads the video again. */
const planOnStream = (n: number, timeline: Partial<S['TimelineV3']> = {}) =>
  playbackPlan({
    plan_id: `plan:${n}`,
    plan_attempt_key: `v3:key-${n}`,
    stream: {
      container: 'mp4',
      header_refresh: 'none',
      headers: {},
      protocol: 'http',
      url: `/api/v2/stream/${SESSION_ID}?st=signed-${n}`,
    },
    timeline: { ...playbackPlan().timeline, ...timeline },
  });

/** What a replan answers: a plan, or a problem with this status. */
type Answer = S['PlaybackDecision'] | number;

/** Without an answer of its own, replan n brings a plan nobody has seen: key n + 1. */
function setup(answers: Answer[] = []) {
  const replans: Json[] = [];
  const starts: Json[] = [];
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
    POST: vi.fn((path: string, init: { body: Json }) => {
      if (path.endsWith('/start')) {
        starts.push(init.body);
        return Promise.resolve({
          data: playableDecision(planOnStream(1), SESSION_ID),
          response: ok(201),
        });
      }
      if (path.endsWith('/replan')) {
        // As sent: what the controller does to its own state afterwards is not in the request.
        replans.push(structuredClone(init.body));
        const answer =
          answers[replans.length - 1] ?? playableDecision(planOnStream(replans.length + 1));
        return Promise.resolve(
          typeof answer === 'number'
            ? {
                error: { type: 'about:blank', title: 'Problem', status: answer, code: 'x' },
                response: ok(answer),
              }
            : { data: answer, response: ok() },
        );
      }
      return Promise.resolve({ response: ok() });
    }),
    DELETE: vi.fn(() => Promise.resolve({ response: ok(204) })),
  };
  const states: SessionState[] = [];
  const controller = new PlaybackController({
    client: client as unknown as SiloClient,
    baseUrl: BASE_URL,
    session,
    contentId: 'm1',
    onState: (state) => states.push(state),
    onMediaError: () => undefined,
    onEnded: () => undefined,
  });
  /** The screen mounts a new element for the current load. */
  const mount = () => {
    controller.attachEngine(null);
    const engine = new FakeEngine();
    controller.attachEngine(engine);
    return engine;
  };
  /** The current load shows its first frame in an element of its own. */
  const play = (position = 77) => {
    const engine = mount();
    controller.onLoadedMetadata();
    engine.currentTime = position;
    engine.paused = false;
    controller.onPlaying();
    return engine;
  };
  return { controller, replans, starts, states, mount, play };
}

/** Playing on the first stream (`v3:key-1`). */
async function playing(answers: Answer[] = []) {
  const ctx = setup(answers);
  await ctx.controller.begin();
  ctx.play();
  return ctx;
}

const failure = { code: 3, message: 'decode' };

describe('the plan keys a failure recovery names', () => {
  it('names only the plan that failed, not the one that played before a quality change', async () => {
    const { controller, replans, play } = await playing();
    expect(await controller.qualityChange('480p')).toEqual({ kind: 'applied' });
    play();
    await controller.onMediaError(failure);
    expect(replans[1]).toMatchObject({ operation: 'failure_recovery' });
    expect(replans[1]!.attempted_plan_keys).toEqual(['v3:key-2']);
  });

  it('adds each plan that failed in one chain, and counts the attempts', async () => {
    const { controller, replans, play } = await playing();
    await controller.onMediaError(failure);
    play();
    await controller.onMediaError(failure);
    expect(replans.map((body) => [body.attempted_plan_keys, body.attempt_count])).toEqual([
      [['v3:key-1'], 1],
      [['v3:key-1', 'v3:key-2'], 2],
    ]);
  });

  it('ends in the error state when a recovery brings back a plan that failed', async () => {
    const { controller, replans, states, play } = await playing([
      playableDecision(planOnStream(2)),
      playableDecision(planOnStream(1)),
    ]);
    await controller.onMediaError(failure);
    play();
    await controller.onMediaError(failure);
    expect(states.at(-1)).toMatchObject({ kind: 'error', reason: 'failed' });
    expect(replans).toHaveLength(2);
  });

  it('plays a recovery that goes back to the plan from before the quality change', async () => {
    const { controller, states, play } = await playing([
      playableDecision(planOnStream(2)),
      playableDecision(planOnStream(1)),
    ]);
    await controller.qualityChange('480p');
    play();
    await controller.onMediaError(failure);
    expect(states.at(-1)).toMatchObject({
      kind: 'ready',
      plan: { plan_attempt_key: 'v3:key-1' },
    });
  });
});

describe('when the list of failed plans starts over', () => {
  it.each([
    ['quality change', (c: PlaybackController) => c.qualityChange('480p')],
    [
      'audio change',
      (c: PlaybackController) =>
        c.trackChange({ audio: { id: 'file:1:audio:1', index: 1 } }, 'audio'),
    ],
    ['seek the server answers', (c: PlaybackController) => c.seekTo(900)],
  ])("after the viewer's applied %s", async (_name, act) => {
    const { controller, replans, play } = await playing([
      // A stream the player cannot seek in by itself.
      playableDecision(planOnStream(2, { can_seek_anywhere: false })),
    ]);
    await controller.onMediaError(failure);
    play();
    await act(controller);
    expect(replans).toHaveLength(2);
    play();
    await controller.onMediaError(failure);
    expect(replans[2]).toMatchObject({
      operation: 'failure_recovery',
      attempted_plan_keys: ['v3:key-3'],
      attempt_count: 1,
    });
  });

  it('not after a refused quality change', async () => {
    const { controller, replans, play } = await playing([playableDecision(planOnStream(2)), 400]);
    await controller.onMediaError(failure);
    play();
    expect(await controller.qualityChange('480p')).toEqual({ kind: 'refused' });
    await controller.onMediaError(failure);
    expect(replans[2]).toMatchObject({
      operation: 'failure_recovery',
      attempted_plan_keys: ['v3:key-1', 'v3:key-2'],
      attempt_count: 2,
    });
  });

  it('not after the reconnect a recovery without an answer turned into', async () => {
    const { controller, replans, play } = await playing([503]);
    const recovering = controller.onMediaError(failure);
    await vi.advanceTimersByTimeAsync(1_000);
    await recovering;
    expect(replans.map((body) => body.operation)).toEqual(['failure_recovery', 'track_change']);
    play();
    await controller.onMediaError(failure);
    expect(replans[2]).toMatchObject({
      operation: 'failure_recovery',
      attempted_plan_keys: ['v3:key-1', 'v3:key-3'],
      attempt_count: 2,
    });
  });

  it('with a new session, after the server forgot the old one', async () => {
    const { controller, replans, starts, play } = await playing([
      playableDecision(planOnStream(2)),
      404,
    ]);
    await controller.onMediaError(failure);
    play();
    await controller.onMediaError(failure);
    expect(starts).toHaveLength(2);
    play();
    await controller.onMediaError(failure);
    // The new session plays the first plan again; only its own failure counts.
    expect(replans[2]).toMatchObject({
      operation: 'failure_recovery',
      attempted_plan_keys: ['v3:key-1'],
      attempt_count: 1,
    });
  });
});

describe('a picked quality that never plays', () => {
  /** The pick failed before its first frame, and so did the load of the way back. */
  async function bothFailed() {
    const ctx = await playing();
    await ctx.controller.qualityChange('480p');
    ctx.mount();
    await ctx.controller.onMediaError(failure);
    ctx.mount();
    await ctx.controller.onMediaError(failure);
    return ctx;
  }

  it('names the pick and the way back as failed, in the first counted recovery', async () => {
    const { replans } = await bothFailed();
    expect(replans.map((body) => body.operation)).toEqual([
      'quality_change',
      'quality_change',
      'failure_recovery',
    ]);
    expect(replans[2]).toMatchObject({
      attempted_plan_keys: ['v3:key-2', 'v3:key-3'],
      attempt_count: 1,
    });
  });

  it('names the pick once when the way back is refused', async () => {
    const { controller, replans, mount } = await playing([playableDecision(planOnStream(2)), 400]);
    await controller.qualityChange('480p');
    mount();
    await controller.onMediaError(failure);
    expect(replans[2]).toMatchObject({
      operation: 'failure_recovery',
      attempted_plan_keys: ['v3:key-2'],
    });
  });

  it.each([
    ['fails before its first frame', false],
    ['plays, then fails', true],
  ])('ends in the error state when every new plan %s', async (_name, plays) => {
    const { controller, replans, states, mount, play } = await bothFailed();
    // Far more failures than the chain may answer.
    for (let i = 0; i < 3 * MAX_RECOVERIES && states.at(-1)?.kind !== 'error'; i += 1) {
      if (plays) play();
      else mount();
      await controller.onMediaError(failure);
    }
    expect(states.at(-1)).toMatchObject({ kind: 'error', reason: 'failed' });
    expect(replans.map((body) => body.operation)).toEqual([
      'quality_change',
      'quality_change',
      ...Array.from({ length: MAX_RECOVERIES }, () => 'failure_recovery'),
    ]);
  });
});
