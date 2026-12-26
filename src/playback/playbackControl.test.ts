// The controller's seek, replan, reconnect, restart, background, end and stop behaviour, driven
// through a FakeEngine. The request/response side runs against MSW; the reconnect schedule runs
// against a stub client so fake timers cannot starve the network mock.
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSiloClient, type SiloClient } from '../api/client';
import type { components } from '../api/generated/schema';
import { Session } from '../api/session';
import { currentTransport } from '../api/transport';
import { BASE_URL, account, problem } from '../test/apiFixtures';
import { FakeEngine } from '../test/fakeEngine';
import {
  ACCESS_TOKEN,
  LOWER_UUID,
  SESSION_ID,
  allStopped,
  playableDecision,
  playbackCapabilities,
  playbackPlan,
  servePlayback,
  sessionAbandoned,
  until,
  watchDetail,
  watchUserData,
  type PlaybackServerOptions,
} from '../test/playbackFixtures';
import { memoryStorage, testDevice } from '../test/renderFlow';
import type { StartIntent } from './resume';
import { PlaybackController, type ControllerDeps } from './session/PlaybackController';
import { LONG_STALL_MS, STARTUP_GRACE_MS } from './session/bufferingQuality';
import { MAX_RECOVERIES } from './session/replan';
import { PROGRESS_INTERVAL_MS } from './session/ProgressReporter';
import { clearInstallationCache } from './session/startSession';
import type { SessionState } from './session/types';

type S = components['schemas'];
type Json = Record<string, unknown>;

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
const controllers: PlaybackController[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const controller of controllers.splice(0)) controller.dispose();
  await allStopped();
  server.resetHandlers();
});
afterAll(() => server.close());
beforeEach(() => {
  window.localStorage.clear();
  clearInstallationCache();
});

function signedIn() {
  const session = new Session(memoryStorage());
  session.set({
    accessToken: ACCESS_TOKEN,
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  return session;
}

function build(
  client: SiloClient,
  session: Session,
  intent?: StartIntent,
  over: Partial<ControllerDeps> = {},
) {
  const states: SessionState[] = [];
  const onEnded = vi.fn();
  const controller = new PlaybackController({
    client,
    baseUrl: BASE_URL,
    session,
    contentId: 'm1',
    intent,
    onState: (state) => states.push(state),
    onMediaError: () => undefined,
    onEnded,
    ...over,
  });
  controllers.push(controller);
  const engine = new FakeEngine();
  const ready = () => {
    const state = states.at(-1);
    if (state?.kind !== 'ready') throw new Error(`not ready: ${state?.kind}`);
    return state;
  };
  return { controller, engine, states, onEnded, ready };
}

function make(options: { intent?: StartIntent; serve?: PlaybackServerOptions } = {}) {
  const calls = servePlayback(server, options.serve);
  const session = signedIn();
  const client = createSiloClient({
    baseUrl: BASE_URL,
    transport: currentTransport,
    session,
    device: testDevice,
  });
  return { calls, session, ...build(client, session, options.intent) };
}

/** Started, attached to the fake engine and playing. */
async function playing(options: Parameters<typeof make>[0] = {}) {
  const ctx = make(options);
  await ctx.controller.begin();
  ctx.controller.attachEngine(ctx.engine);
  ctx.controller.onLoadedMetadata();
  ctx.engine.paused = false;
  ctx.controller.onPlaying();
  return ctx;
}

function timeline(overrides: Partial<S['TimelineV3']> = {}): S['TimelineV3'] {
  return { ...playbackPlan().timeline, ...overrides };
}

const stuckTimeline = timeline({
  can_seek_anywhere: false,
  seek_restoration: 'source_position',
});

const RECONNECT_TOTAL = 120_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('seekTo', () => {
  it('seeks the engine by itself where the plan can seek anywhere, on the container timeline', async () => {
    const { controller, engine, calls } = await playing({
      serve: {
        start: [
          playableDecision(playbackPlan({ timeline: timeline({ timeline_offset_seconds: 600 }) })),
        ],
      },
    });
    // Matroska in Chromium starts at its first timestamp.
    engine.currentTime = 7;
    controller.onLoadedMetadata();
    await controller.seekTo(650);
    expect(engine.seeks.at(-1)).toBe(57);
    // Before the start: the container origin. After the end: the engine's duration.
    await controller.seekTo(0);
    expect(engine.seeks.at(-1)).toBe(7);
    engine.duration = 100;
    await controller.seekTo(10_000);
    expect(engine.seeks.at(-1)).toBe(100);
    expect(calls.replan).toHaveLength(0);
  });

  it('seeks by itself to a target inside the seekable range, without the server', async () => {
    const { controller, engine, calls } = await playing({
      serve: { start: [playableDecision(playbackPlan({ timeline: stuckTimeline }))] },
    });
    engine.seekable = [{ start: 0, end: 30 }];
    await controller.seekTo(20);
    expect(engine.seeks).toEqual([20]);
    expect(calls.replan).toHaveLength(0);
  });

  it('sends a seek_reanchor outside the seekable range and loads the new plan at the position', async () => {
    const moved = playbackPlan({
      plan_id: 'plan:2',
      plan_attempt_key: 'v3:key-2',
      delivery: 'server_remux_hls',
      stream: {
        header_refresh: 'none',
        headers: {},
        protocol: 'hls',
        url: `/api/v2/playback/transcode/${SESSION_ID}/master.m3u8`,
      },
      timeline: timeline({
        can_seek_anywhere: false,
        seek_restoration: 'source_position',
        source_start_seconds: 900,
        stream_origin_seconds: 900,
        timeline_offset_seconds: 900,
      }),
    });
    const { controller, engine, calls, ready } = await playing({
      serve: {
        start: [playableDecision(playbackPlan({ timeline: stuckTimeline }))],
        replan: [playableDecision(moved)],
      },
    });
    engine.seekable = [{ start: 0, end: 30 }];
    const before = ready().loadId;
    await controller.seekTo(900);

    expect(engine.seeks).toEqual([]);
    expect(calls.replan).toHaveLength(1);
    const { body } = calls.replan[0]!;
    expect(body).toMatchObject({
      operation: 'seek_reanchor',
      position_seconds: 900,
      failed_plan_id: 'plan:1',
      // Nothing failed: the plan that played is not named as a failed one.
      attempted_plan_keys: [],
      quality_preference: 'auto',
    });
    expect(body).not.toHaveProperty('failure');
    expect(body.replan_request_id).toMatch(LOWER_UUID);
    const state = ready();
    expect(state.plan.plan_id).toBe('plan:2');
    // A new stream URL and timeline: the video loads again, and the offset applies to readings.
    expect(state.loadId).toBe(before + 1);
    controller.attachEngine(engine);
    engine.currentTime = 20;
    controller.onPlaying();
    expect(controller.reading()?.position).toBe(920);
  });

  it('keeps a reanchor inside the source: not before 0, not past the runtime', async () => {
    const stuck = (extra: Partial<S['PlaybackPlan']> = {}) =>
      playbackPlan({ timeline: stuckTimeline, ...extra });
    const { controller, engine, calls } = await playing({
      serve: {
        start: [playableDecision(stuck())],
        replan: [playableDecision(stuck({ plan_id: 'plan:2', plan_attempt_key: 'v3:key-2' }))],
      },
    });
    engine.seekable = [];
    await controller.seekTo(-5);
    await controller.seekTo(99_999);
    expect(calls.replan.map((c) => c.body.position_seconds)).toEqual([0, 5400]);
  });
});

describe('replan', () => {
  const FAILURE = { classification: 'decoder_failure', message: 'decode' };
  const keys = (count: number) =>
    Array.from({ length: count }, (_, i) =>
      playableDecision(
        playbackPlan({ plan_id: `plan:${i + 2}`, plan_attempt_key: `v3:key-${i + 2}` }),
      ),
    );

  it.each([
    ['failure_recovery', true],
    ['seek_reanchor', false],
    ['track_change', false],
    ['quality_change', false],
    ['output_change', false],
  ] as const)('%s sends its operation with a fresh request id', async (operation, failure) => {
    const { controller, calls } = await playing();
    await controller.replan(operation, {
      ...(failure ? { failure: FAILURE } : {}),
      ...(operation === 'quality_change' ? { quality: '720p' } : {}),
    });
    expect(calls.replan).toHaveLength(1);
    const { body } = calls.replan[0]!;
    expect(body).toMatchObject({ operation, protocol_version: 3, attempt_count: 1 });
    expect(body.replan_request_id).toMatch(LOWER_UUID);
    if (failure) expect(body.failure).toEqual(FAILURE);
    else expect(body).not.toHaveProperty('failure');
    expect(body.quality_preference).toBe(operation === 'quality_change' ? '720p' : 'auto');
    await controller.replan('track_change');
    expect(calls.replan[1]?.body.replan_request_id).not.toBe(body.replan_request_id);
  });

  it('counts failure recoveries as attempt_count and stops after 8 without asking again', async () => {
    const { controller, calls } = await playing({ serve: { replan: keys(12) } });
    for (let i = 0; i < MAX_RECOVERIES; i += 1) {
      expect(await controller.replan('failure_recovery', { failure: FAILURE })).toEqual({
        kind: 'applied',
      });
    }
    expect(calls.replan.map((c) => c.body.attempt_count)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(calls.replan[7]?.body.attempted_plan_keys).toHaveLength(8);
    expect(await controller.replan('failure_recovery', { failure: FAILURE })).toEqual({
      kind: 'loop',
    });
    expect(calls.replan).toHaveLength(8);
  });

  it('remembers only the last 16 failed plan keys', async () => {
    const { controller, calls } = await playing({ serve: { replan: keys(20) } });
    // A chain of recoveries ends after 8; the way back from a quality records without counting.
    for (let i = 0; i < 19; i += 1) {
      await controller.replan('quality_change', { quality: 'auto', fallback: true });
    }
    // The newest keys stay, the oldest fall away.
    expect(calls.replan.at(-1)?.body.attempted_plan_keys).toEqual(
      Array.from({ length: 16 }, (_, i) => `v3:key-${i + 4}`),
    );
  });

  it('treats a plan already tried as a loop after a failure, but not after a track or quality change', async () => {
    // The default answer is plan:2 with key-2 every time.
    const { controller } = await playing();
    expect(
      await controller.trackChange({ audio: { id: 'file:1:audio:1', index: 1 } }, 'audio'),
    ).toEqual({
      kind: 'applied',
    });
    expect(await controller.qualityChange('720p')).toEqual({ kind: 'applied' });
    expect(await controller.replan('failure_recovery', { failure: FAILURE })).toEqual({
      kind: 'loop',
    });
  });

  it('trackChange sends exactly the picked tracks; qualityChange keeps its label for later replans', async () => {
    const { controller, calls } = await playing();
    await controller.trackChange({ audio: { id: 'file:1:audio:1', index: 1 } }, 'audio');
    expect(calls.replan[0]?.body.selected_tracks).toEqual({
      audio: { id: 'file:1:audio:1', index: 1 },
    });
    expect(calls.replan[0]?.body.operation).toBe('track_change');
    await controller.qualityChange('720p');
    expect(calls.replan[1]?.body).toMatchObject({
      operation: 'quality_change',
      quality_preference: '720p',
    });
    await controller.trackChange({ audio: { id: 'file:1:audio:0', index: 0 } }, 'audio');
    expect(calls.replan[2]?.body.quality_preference).toBe('720p');
  });

  it('keeps the video loaded when the new plan is on the same stream, and reloads for another URL', async () => {
    const other = playableDecision(
      playbackPlan({
        plan_id: 'plan:3',
        plan_attempt_key: 'v3:key-3',
        stream: {
          header_refresh: 'none',
          headers: {},
          protocol: 'hls',
          url: `/api/v2/playback/transcode/${SESSION_ID}/master.m3u8`,
        },
      }),
    );
    const same = playableDecision(
      playbackPlan({ plan_id: 'plan:2', plan_attempt_key: 'v3:key-2' }),
    );
    const { controller, ready, states } = await playing({ serve: { replan: [same, other] } });
    const first = ready().loadId;
    await controller.trackChange({ audio: { id: 'file:1:audio:1', index: 1 } }, 'audio');
    expect(ready().plan.plan_id).toBe('plan:2');
    expect(ready().loadId).toBe(first);
    const count = states.length;
    await controller.qualityChange('480p');
    expect(ready().plan.plan_id).toBe('plan:3');
    expect(ready().loadId).toBe(first + 1);
    expect(states.length).toBeGreaterThan(count);
  });

  describe('media URL and the token', () => {
    const HLS_PATH = `/api/v2/playback/transcode/${SESSION_ID}/master.m3u8?st=signed`;
    const hlsPlan = (over: Parameters<typeof playbackPlan>[0] = {}) =>
      playableDecision(
        playbackPlan({
          stream: { header_refresh: 'none', headers: {}, protocol: 'hls', url: HLS_PATH },
          ...over,
        }),
      );

    it('hands HLS on the server origin to the engine without a token', async () => {
      const { ready } = await playing({ serve: { start: [hlsPlan()] } });
      expect(ready().mediaUrl).toBe(`${BASE_URL}${HLS_PATH}`);
      expect(ready().mediaUrl).not.toContain('token=');
    });

    it('does not reload HLS when the access token was refreshed meanwhile', async () => {
      const { controller, ready, session } = await playing({
        serve: {
          start: [hlsPlan()],
          replan: [hlsPlan({ plan_id: 'plan:2', plan_attempt_key: 'v3:key-2' })],
        },
      });
      const first = ready().loadId;
      session.update({ accessToken: 'refreshed-fake', expiresAt: Date.now() + 3600_000 });
      await controller.trackChange({ audio: { id: 'file:1:audio:1', index: 1 } }, 'audio');
      expect(ready().plan.plan_id).toBe('plan:2');
      expect(ready().loadId).toBe(first);
      expect(ready().mediaUrl).not.toContain('token=');
    });

    it('still reloads direct play for a refreshed token, which sits in its URL', async () => {
      const { controller, ready, session } = await playing({
        serve: { replan: [playableDecision(playbackPlan({ plan_id: 'plan:2' }))] },
      });
      expect(ready().mediaUrl).toContain(`token=${ACCESS_TOKEN}`);
      const first = ready().loadId;
      session.update({ accessToken: 'refreshed-fake' });
      await controller.trackChange({ audio: { id: 'file:1:audio:1', index: 1 } }, 'audio');
      expect(ready().mediaUrl).toContain('token=refreshed-fake');
      expect(ready().loadId).toBe(first + 1);
    });
  });

  it('reloads after a failure recovery even when the stream URL is unchanged', async () => {
    const { controller, ready } = await playing();
    const first = ready().loadId;
    await controller.replan('failure_recovery', { failure: FAILURE });
    expect(ready().loadId).toBe(first + 1);
  });

  it('shows a terminal answer to a seek, track or quality change as the error screen', async () => {
    const { controller, states } = await playing({
      serve: {
        replan: [
          {
            outcome: 'adaptation_unavailable',
            protocol_version: 3,
            server_features: [],
            terminal: {
              message: 'No audio route.',
              reason: 'adaptation_exhausted',
              retryable: false,
            },
          },
        ],
      },
    });
    await controller.trackChange({ audio: { id: 'x', index: 9 } }, 'audio');
    expect(states.at(-1)).toMatchObject({
      kind: 'error',
      reason: 'terminal',
      message: 'No audio route.',
    });
  });
});

describe('progress answers', () => {
  const gone = (status: number, code: string) =>
    http.post(`${BASE_URL}/api/v2/playback/:sessionId/progress`, () =>
      HttpResponse.json({ type: `x/${code}`, title: code, status }, { status }),
    );

  it('starts a new attempt at the last position on a 404, with the tracks that were playing', async () => {
    const second = playableDecision(
      playbackPlan({ plan_id: 'plan:9', session_id: 'session-2' }),
      'session-2',
    );
    const { controller, engine, calls, states, ready } = await playing({
      serve: { start: [playableDecision(), second] },
    });
    server.use(gone(404, 'playback_session_not_found'));
    engine.currentTime = 80;
    controller.onPause();
    await until(() => calls.start.length === 2);
    await until(() => states.at(-1)?.kind === 'ready' && ready().sessionId === 'session-2');

    expect(states.some((s) => s.kind === 'error')).toBe(false);
    expect(calls.start[1]?.body).toMatchObject({
      start_position: 80,
      audio_track_id: 'file:1:audio:0',
      audio_track_index: 0,
    });
    expect(calls.start[1]?.body.playback_attempt_id).not.toBe(
      calls.start[0]?.body.playback_attempt_id,
    );
    // The old session is gone on the server: it gets no stop, and the new one counts from 1.
    expect(calls.stop).toHaveLength(0);
    server.use(
      http.post(`${BASE_URL}/api/v2/playback/:sessionId/progress`, async ({ request, params }) => {
        calls.progress.push({
          sessionId: String(params.sessionId),
          body: (await request.json()) as Json,
        });
        return HttpResponse.json({ outcome: 'applied' });
      }),
    );
    controller.attachEngine(engine);
    controller.onPlaying();
    engine.currentTime = 90;
    controller.onPause();
    await until(() => calls.progress.some((c) => c.sessionId === 'session-2'));
    expect(calls.progress.find((c) => c.sessionId === 'session-2')?.body).toMatchObject({
      sequence: 1,
      position: 90,
    });
  });

  it('gives up with the error screen when the server keeps dropping the new session', async () => {
    const { controller, engine, calls, states } = await playing();
    server.use(gone(404, 'playback_session_not_found'));
    for (let round = 0; round < 3; round += 1) {
      controller.onPlaying();
      controller.onPause();
      await until(() => calls.start.length === round + 2 && states.at(-1)?.kind === 'ready');
      engine.currentTime += 1;
      controller.attachEngine(engine);
    }
    controller.onPlaying();
    controller.onPause();
    await until(() => states.at(-1)?.kind === 'error');
    expect(states.at(-1)).toMatchObject({ kind: 'error', reason: 'sessionEnded' });
    expect(calls.start).toHaveLength(4);
  });

  it('does not restart for a 404 that only says the profile is wrong', async () => {
    const { controller, calls, states } = await playing();
    server.use(gone(404, 'not_found'));
    controller.onPause();
    await sleep(80);
    expect(calls.start).toHaveLength(1);
    expect(states.at(-1)?.kind).toBe('ready');
  });

  it('ends the session on a 410, with no new attempt', async () => {
    const { controller, calls, states } = await playing();
    server.use(gone(410, 'playback_session_ended'));
    controller.onPause();
    await until(() => states.at(-1)?.kind === 'error');
    expect(states.at(-1)).toMatchObject({ kind: 'error', reason: 'sessionEnded' });
    expect(calls.start).toHaveLength(1);
  });

  it('takes a stale_sample or replayed answer as harmless', async () => {
    const { controller, calls, states } = await playing();
    for (const outcome of ['stale_sample', 'replayed']) {
      server.use(
        http.post(`${BASE_URL}/api/v2/playback/:sessionId/progress`, () =>
          HttpResponse.json({ outcome }),
        ),
      );
      controller.onPlaying();
      controller.onPause();
      await sleep(40);
    }
    expect(calls.start).toHaveLength(1);
    expect(states.at(-1)?.kind).toBe('ready');
  });
});

describe('background', () => {
  let visibility: 'visible' | 'hidden' = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  const change = (state: 'visible' | 'hidden') => {
    visibility = state;
    document.dispatchEvent(new Event('visibilitychange'));
  };
  afterEach(() => {
    visibility = 'visible';
  });

  it('pauses and reports the position at once when the document becomes hidden', async () => {
    const { controller, engine, calls } = await playing();
    engine.currentTime = 33;
    change('hidden');
    expect(engine.pause).toHaveBeenCalledTimes(1);
    await until(() => calls.progress.length === 1);
    expect(calls.progress[0]?.body).toMatchObject({ position: 33, is_paused: true });
    // The element's own pause event follows: still one report.
    controller.onPause();
    await sleep(40);
    expect(calls.progress).toHaveLength(1);
  });

  it('leaves a document that becomes visible, or a player that is already paused, alone', async () => {
    const { engine, calls } = await playing();
    change('visible');
    expect(engine.pause).not.toHaveBeenCalled();
    engine.paused = true;
    change('hidden');
    expect(engine.pause).not.toHaveBeenCalled();
    await sleep(40);
    expect(calls.progress).toHaveLength(0);
  });

  describe('coming back', () => {
    const restoreFailed = { code: 4, message: 'MEDIA_ELEMENT_ERROR: Format error' };

    async function back(options: { viewerPausedBefore?: boolean; hide?: boolean } = {}) {
      const ctx = await playing();
      ctx.engine.currentTime = 70;
      if (options.viewerPausedBefore) {
        ctx.engine.paused = true;
        ctx.controller.onPause();
      }
      if (options.hide !== false) {
        change('hidden');
        change('visible');
      }
      return ctx;
    }

    it('reloads the same route after the restore failed, and plays on', async () => {
      const { controller, states, calls } = await back();
      // The TV's restore starts the element by itself, then fails.
      controller.onPlaying();
      void controller.onMediaError(restoreFailed);
      await until(() => calls.replan.length === 1);
      expect(calls.replan[0]?.body).toMatchObject({
        operation: 'track_change',
        position_seconds: 70,
      });
      expect(calls.replan[0]?.body).not.toHaveProperty('failure');
      await until(() => states.at(-1)?.kind === 'ready' && states.length > 2);
      expect(states.at(-1)).toMatchObject({ kind: 'ready', autoplay: true });
    });

    it('plays on although the app paused the element when it was hidden', async () => {
      const { controller, states, calls } = await back();
      // The element reported no play of its own: the app's pause is all the controller saw.
      void controller.onMediaError(restoreFailed);
      await until(() => calls.replan.length === 1);
      await until(() => states.at(-1)?.kind === 'ready' && states.length > 2);
      expect(states.at(-1)).toMatchObject({ kind: 'ready', autoplay: true });
    });

    it('stays paused when the viewer had paused before leaving', async () => {
      const { controller, states, calls } = await back({ viewerPausedBefore: true });
      void controller.onMediaError(restoreFailed);
      await until(() => calls.replan.length === 1);
      await until(() => states.at(-1)?.kind === 'ready' && states.length > 2);
      expect(states.at(-1)).toMatchObject({ kind: 'ready', autoplay: false });
    });

    it('has no window for a page that was never hidden', async () => {
      const { controller, calls } = await back({ hide: false });
      void controller.onMediaError(restoreFailed);
      await until(() => calls.replan.length === 1);
      expect(calls.replan[0]?.body).toMatchObject({
        operation: 'failure_recovery',
        failure: { classification: 'decoder_failure' },
      });
    });

    it('has no window once the page is hidden again', async () => {
      const { controller, calls } = await back();
      change('hidden');
      void controller.onMediaError(restoreFailed);
      await until(() => calls.replan.length === 1);
      expect(calls.replan[0]?.body).toMatchObject({ operation: 'failure_recovery' });
    });
  });

  it('leaves the engine of a stopped controller alone', async () => {
    const { controller, engine, calls } = await playing();
    await controller.stop();
    // A late attach after the stop: the engine plays, but the session is over.
    controller.attachEngine(engine);
    engine.paused = false;
    const reports = calls.progress.length;
    change('hidden');
    await sleep(40);
    expect(engine.pause).not.toHaveBeenCalled();
    expect(calls.progress).toHaveLength(reports);
  });

  it('stops listening once disposed', async () => {
    const { controller, engine } = await playing();
    controller.dispose();
    change('hidden');
    expect(engine.pause).not.toHaveBeenCalled();
  });
});

describe('end of stream', () => {
  it('stops with the end position, then calls onEnded once', async () => {
    const { controller, engine, calls, onEnded } = await playing();
    engine.currentTime = 5400;
    engine.paused = true;
    engine.ended = true;
    controller.onEnded();
    expect(onEnded).toHaveBeenCalledTimes(1);
    await until(() => calls.stop.length === 1);
    expect(calls.stop[0]?.body).toMatchObject({ position: 5400, is_paused: true });
    // Leaving afterwards sends nothing more.
    controller.onEnded();
    controller.dispose();
    await sleep(40);
    expect(onEnded).toHaveBeenCalledTimes(1);
    expect(calls.stop).toHaveLength(1);
  });
});

describe('position before the first frame', () => {
  const resumable = watchDetail({ user_data: watchUserData({ position_seconds: 2700 }) });

  async function started(options: Parameters<typeof make>[0]) {
    const ctx = make(options);
    await ctx.controller.begin();
    ctx.controller.attachEngine(ctx.engine);
    // The element sits at its own 0 until a frame plays.
    ctx.engine.currentTime = 0;
    return ctx;
  }

  it('stops with the resume position when leaving before the first frame', async () => {
    const { controller, calls } = await started({
      intent: { kind: 'resume' },
      serve: { watch: resumable },
    });
    await controller.stop();
    expect(calls.start[0]?.body.start_position).toBe(2693);
    expect(calls.stop[0]?.body).toMatchObject({ position: 2693 });
  });

  it('stops with 0 on a start from the beginning', async () => {
    const { controller, calls } = await started({
      intent: { kind: 'beginning' },
      serve: { watch: resumable },
    });
    await controller.stop();
    expect(calls.stop[0]?.body).toMatchObject({ position: 0 });
  });

  it('reports the attempt start after a restart that has no frame yet', async () => {
    const { controller, engine, calls, states } = await playing();
    server.use(
      http.post(`${BASE_URL}/api/v2/playback/:sessionId/progress`, () =>
        HttpResponse.json({ type: 'x/playback_session_not_found', status: 404 }, { status: 404 }),
      ),
    );
    engine.currentTime = 80;
    controller.onPause();
    await until(() => calls.start.length === 2 && states.at(-1)?.kind === 'ready');
    engine.currentTime = 0;
    await controller.stop();
    expect(calls.stop.at(-1)?.body).toMatchObject({ position: 80 });
  });

  describe('after a reanchor reload that has no frame yet', () => {
    async function reanchored() {
      const moved = playbackPlan({
        plan_id: 'plan:2',
        plan_attempt_key: 'v3:key-2',
        stream: {
          header_refresh: 'none',
          headers: {},
          protocol: 'hls',
          url: `/api/v2/playback/transcode/${SESSION_ID}/master.m3u8`,
        },
        timeline: timeline({
          can_seek_anywhere: false,
          seek_restoration: 'source_position',
          timeline_offset_seconds: 900,
          stream_origin_seconds: 900,
        }),
      });
      const ctx = await playing({
        serve: {
          start: [playableDecision(playbackPlan({ timeline: stuckTimeline }))],
          replan: [playableDecision(moved)],
        },
      });
      ctx.engine.currentTime = 30;
      ctx.engine.seekable = [{ start: 0, end: 30 }];
      await ctx.controller.seekTo(900);
      // The new load has not played yet and the element is back at its own 0.
      ctx.engine.currentTime = 0;
      ctx.controller.attachEngine(ctx.engine);
      return ctx;
    }

    it('stops with the position the reanchor asked for', async () => {
      const { controller, calls } = await reanchored();
      await controller.stop();
      expect(calls.stop[0]?.body).toMatchObject({ position: 900 });
    });

    it('reports a pause with that position too', async () => {
      const { controller, calls } = await reanchored();
      controller.onPause();
      await until(() => calls.progress.length === 1);
      expect(calls.progress[0]?.body).toMatchObject({ position: 900, is_paused: true });
    });
  });

  it('uses the real position once the first frame has played', async () => {
    const { controller, engine, calls } = await started({
      intent: { kind: 'resume' },
      serve: { watch: resumable },
    });
    engine.currentTime = 2750;
    controller.onPlaying();
    await controller.stop();
    expect(calls.stop[0]?.body).toMatchObject({ position: 2750 });
  });

  it('is what a paused timeout reports that comes before the video has an engine', async () => {
    const { controller, states } = make({ serve: { watch: resumable } });
    server.use(
      http.post(`${BASE_URL}/api/v2/playback/sessions/:sessionId/control/ws-ticket`, () =>
        HttpResponse.json(problem('playback_session_paused_timeout', 410), { status: 410 }),
      ),
    );
    await controller.begin();
    await controller.start(2700);
    await until(() => states.at(-1)?.kind === 'pausedTimeout');
    expect(states.at(-1)).toMatchObject({ position: 2700 });
  });
});

describe('start request fields', () => {
  it('leaves the file, track and quality choices out when nothing was picked', async () => {
    const { calls } = await playing();
    const body = calls.start[0]!.body;
    for (const key of [
      'allow_alternate_versions',
      'audio_track_id',
      'audio_track_index',
      'subtitle_track_id',
      'subtitle_track_index',
    ]) {
      expect(body).not.toHaveProperty(key);
    }
    expect(body.quality_preference).toBe('auto');
  });

  it('carries the picked file, tracks and quality, and pins the file', async () => {
    const { calls } = await playing({
      intent: {
        kind: 'beginning',
        fileId: 'file-b',
        audio: { id: 'file:2:audio:3', index: 3 },
        subtitle: { id: 'file:2:sub:1' },
        quality: '720p',
      },
      serve: {
        watch: watchDetail({
          versions: [
            { ...watchDetail().versions[0]!, file_id: 'file-a' },
            { ...watchDetail().versions[0]!, file_id: 'file-b' },
          ],
          user_data: watchUserData({ last_file_id: 'file-a' }),
        }),
      },
    });
    const body = calls.start[0]!.body;
    expect(body).toMatchObject({
      file_id: 'file-b',
      allow_alternate_versions: false,
      audio_track_id: 'file:2:audio:3',
      audio_track_index: 3,
      subtitle_track_id: 'file:2:sub:1',
      quality_preference: '720p',
    });
    expect(body).not.toHaveProperty('subtitle_track_index');
  });
});

describe('stop retries', () => {
  it('retries a stop that got no answer with the same stop_id and the same final sample', async () => {
    const { controller, engine } = await playing();
    const bodies: Json[] = [];
    server.use(
      http.delete(`${BASE_URL}/api/v2/playback/:sessionId`, async ({ request }) => {
        bodies.push((await request.json()) as Json);
        if (bodies.length === 1) return HttpResponse.error();
        return new HttpResponse(null, { status: bodies.length === 2 ? 503 : 204 });
      }),
    );
    engine.currentTime = 61;
    await controller.stop();
    expect(bodies).toHaveLength(3);
    const ids = new Set(bodies.map((b) => b.stop_id));
    expect(ids.size).toBe(1);
    expect([...ids][0]).toMatch(LOWER_UUID);
    // The same final sample each time: one sequence number, not three.
    expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
    expect(bodies[0]).toMatchObject({ position: 61, sequence: 1 });
  }, 10_000);

  it('does not retry a stop the server answered, even with an error', async () => {
    const { controller } = await playing();
    let tries = 0;
    server.use(
      http.delete(`${BASE_URL}/api/v2/playback/:sessionId`, () => {
        tries += 1;
        return new HttpResponse(null, { status: 404 });
      }),
    );
    await controller.stop();
    expect(tries).toBe(1);
  });
});

describe('lost connection (reconnect)', () => {
  const NETWORK = { code: 2, message: 'network' };
  const ok = (status = 200) => new Response(null, { status });

  /** A client that answers the calls a controller makes; `replan` decides the replan answers. */
  function stub(replan: (call: number) => Promise<unknown>) {
    const log = { replan: [] as { at: number; body: Json }[], start: [] as Json[], stop: 0 };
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
          log.start.push(init.body);
          const id = log.start.length === 1 ? SESSION_ID : 'session-2';
          return Promise.resolve({
            data: playableDecision(playbackPlan({ session_id: id }), id),
            response: ok(201),
          });
        }
        if (path.endsWith('/replan')) {
          log.replan.push({ at: Date.now(), body: init.body });
          return replan(log.replan.length);
        }
        return Promise.resolve({ response: ok() });
      }),
      DELETE: vi.fn(() => {
        log.stop += 1;
        return Promise.resolve({ response: ok(204) });
      }),
    };
    return { log, post: client.POST, client: client as unknown as SiloClient };
  }

  async function connected(replan: (call: number) => Promise<unknown>) {
    vi.useFakeTimers();
    const { log, post, client } = stub(replan);
    const ctx = build(client, signedIn());
    await ctx.controller.begin();
    ctx.controller.attachEngine(ctx.engine);
    ctx.engine.currentTime = 70;
    ctx.engine.paused = false;
    ctx.controller.onPlaying();
    return { log, post, ...ctx };
  }

  it('retries an unchanged track_change at 1 s doubling to 15 s for about two minutes, then fails', async () => {
    const { log, controller, states } = await connected(() => Promise.reject(new Error('offline')));
    const t0 = Date.now();
    void controller.onMediaError(NETWORK);
    await vi.advanceTimersByTimeAsync(RECONNECT_TOTAL + 60_000);

    expect(log.replan.map((c) => (c.at - t0) / 1000)).toEqual([
      1, 3, 7, 15, 30, 45, 60, 75, 90, 105, 120,
    ]);
    expect(states.at(-1)).toMatchObject({ kind: 'error', reason: 'failed' });
    const first = log.replan[0]!.body;
    for (const { body } of log.replan) {
      // The route did not fail: no failure_recovery, no failure, the same tracks and position.
      expect(body).toMatchObject({
        operation: 'track_change',
        position_seconds: 70,
        selected_tracks: { audio: { id: 'file:1:audio:0', index: 0 } },
      });
      expect(body).not.toHaveProperty('failure');
    }
    expect(new Set(log.replan.map((c) => c.body.replan_request_id)).size).toBe(11);
    expect(first.attempt_count).toBe(1);
  });

  it('loads the plan the first answered retry brings, playing again', async () => {
    const { log, controller, states, ready } = await connected((call) =>
      call < 3
        ? Promise.resolve({ error: {}, response: ok(503) })
        : Promise.resolve({
            data: playableDecision(
              playbackPlan({ plan_id: 'plan:2', plan_attempt_key: 'v3:key-2' }),
            ),
            response: ok(),
          }),
    );
    const before = ready().loadId;
    void controller.onMediaError(NETWORK);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(log.replan).toHaveLength(3);
    expect(states.at(-1)).toMatchObject({ kind: 'ready', autoplay: true });
    // The dead transport is replaced even though the URL did not change.
    expect(ready().loadId).toBe(before + 1);
  });

  it('does not start playing again after the reconnect when the viewer had paused', async () => {
    const { controller, engine, states } = await connected(() =>
      Promise.resolve({
        data: playableDecision(playbackPlan({ plan_id: 'plan:2', plan_attempt_key: 'v3:key-2' })),
        response: ok(),
      }),
    );
    engine.paused = true;
    controller.onPause();
    void controller.onMediaError(NETWORK);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(states.at(-1)).toMatchObject({ kind: 'ready', autoplay: false });
  });

  it('starts a new attempt at the saved position when the session did not survive (404)', async () => {
    const { log, controller, states, ready } = await connected(() =>
      Promise.resolve({
        error: { type: 'x/playback_session_not_found', status: 404 },
        response: ok(404),
      }),
    );
    void controller.onMediaError(NETWORK);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(log.replan).toHaveLength(1);
    expect(log.start).toHaveLength(2);
    expect(log.start[1]).toMatchObject({ start_position: 70, audio_track_id: 'file:1:audio:0' });
    expect(states.some((s) => s.kind === 'error')).toBe(false);
    expect(ready().sessionId).toBe('session-2');
  });

  it('stops retrying once the session is stopped', async () => {
    const { log, controller } = await connected(() => Promise.reject(new Error('offline')));
    void controller.onMediaError(NETWORK);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(log.replan).toHaveLength(2);
    void controller.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(log.replan).toHaveLength(2);
  });

  it('does not count a network error before the first frame as a lost connection', async () => {
    vi.useFakeTimers();
    const { log, client } = stub(() => Promise.reject(new Error('offline')));
    const ctx = build(client, signedIn());
    await ctx.controller.begin();
    ctx.controller.attachEngine(ctx.engine);
    void ctx.controller.onMediaError(NETWORK);
    await vi.advanceTimersByTimeAsync(0);
    // The ordinary failure path asks at once; the reconnect would have waited 1 s.
    expect(log.replan).toHaveLength(1);
    expect(log.replan[0]?.body.operation).toBe('failure_recovery');
  });

  it('keeps the heartbeat going while reconnecting', async () => {
    const { controller, post } = await connected(() => Promise.reject(new Error('offline')));
    void controller.onMediaError(NETWORK);
    await vi.advanceTimersByTimeAsync(PROGRESS_INTERVAL_MS * 2);
    const progress = (post.mock.calls as unknown as [string, { body: Json }][]).filter(([path]) =>
      path.endsWith('/progress'),
    );
    // One paused report when the connection broke, one per 10 s after.
    expect(progress.length).toBeGreaterThanOrEqual(3);
    expect(progress.every(([, init]) => init.body.is_paused === true)).toBe(true);
  });
});

describe('heading', () => {
  it('carries the title and, for an episode, the series and its numbers into the ready state', async () => {
    const { ready } = await playing({
      serve: {
        watch: watchDetail({
          title: 'The Pilot',
          type: 'episode',
          series_title: 'Some Show',
          season_number: 1,
          episode_number: 2,
        }),
      },
    });
    expect(ready().heading).toEqual({
      title: 'The Pilot',
      seriesTitle: 'Some Show',
      seasonNumber: 1,
      episodeNumber: 2,
    });
  });

  it('names only the title for a movie', async () => {
    const { ready } = await playing();
    expect(ready().heading).toEqual({ title: 'First Title' });
  });
});

describe('a seek during a replan that starts a new load', () => {
  const planAt = (n: number, url: string, overrides: Partial<S['TimelineV3']> = {}) =>
    playbackPlan({
      plan_id: `plan:${n}`,
      plan_attempt_key: `v3:key-${n}`,
      stream: { ...playbackPlan().stream, url },
      timeline: timeline({ player_start_seconds: 120, ...overrides }),
    });

  /** The first replan answer waits for `release()`, later ones answer at once. */
  function gatedReplans(answers: S['PlaybackDecision'][]) {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let seen = 0;
    server.use(
      http.post(`${BASE_URL}/api/v2/playback/:sessionId/replan`, async () => {
        const at = seen++;
        if (at === 0) await gate;
        return HttpResponse.json(answers[Math.min(at, answers.length - 1)]);
      }),
    );
    return { release, sent: () => seen };
  }

  /** What the screen does when the new view mounts: a new element, a new engine, its metadata. */
  function mountNewLoad(controller: PlaybackController, origin: number) {
    const next = new FakeEngine();
    controller.attachEngine(null);
    controller.attachEngine(next);
    next.currentTime = origin;
    return next;
  }

  it('seeks the new engine once, after its metadata, instead of the plan start and never the old one', async () => {
    const { controller, engine, ready } = await playing({
      serve: { start: [playableDecision(playbackPlan({ timeline: timeline() }))] },
    });
    const { release } = gatedReplans([playableDecision(planAt(2, '/api/v2/stream/other?st=2'))]);
    const change = controller.qualityChange('720p');
    await controller.seekTo(300);
    release();
    expect(await change).toEqual({ kind: 'applied' });
    expect(ready().loadId).toBe(2);
    // The old element is about to be released: it must not have been asked to seek.
    expect(engine.seeks).toEqual([]);
    const next = mountNewLoad(controller, 5);
    controller.onLoadedMetadata();
    expect(next.seeks).toEqual([305]);
    expect(engine.seeks).toEqual([]);
  });

  it('seeks inside the new engine seekable range without a server round trip on a non-seekable plan', async () => {
    const { controller } = await playing({
      serve: { start: [playableDecision(playbackPlan({ timeline: stuckTimeline }))] },
    });
    const { release, sent } = gatedReplans([
      playableDecision(planAt(2, '/api/v2/stream/other?st=2', stuckTimeline)),
    ]);
    const change = controller.qualityChange('720p');
    await controller.seekTo(300);
    release();
    await change;
    const next = mountNewLoad(controller, 5);
    next.seekable = [{ start: 0, end: 1000 }];
    controller.onLoadedMetadata();
    expect(next.seeks).toEqual([305]);
    expect(sent()).toBe(1);
  });

  it('applies the seek at once on the current engine when the stream plays on (no new load)', async () => {
    const { controller, engine, ready } = await playing({
      serve: { start: [playableDecision(playbackPlan({ timeline: timeline() }))] },
    });
    const same = playbackPlan({
      plan_id: 'plan:2',
      plan_attempt_key: 'v3:key-2',
      timeline: timeline(),
    });
    const { release } = gatedReplans([playableDecision(same)]);
    const change = controller.qualityChange('720p');
    await controller.seekTo(300);
    release();
    await change;
    expect(ready().loadId).toBe(1);
    expect(engine.seeks).toEqual([300]);
  });

  it('drops the seek when a stop comes before the new load shows its metadata', async () => {
    const { controller } = await playing({
      serve: { start: [playableDecision(playbackPlan({ timeline: timeline() }))] },
    });
    const { release } = gatedReplans([playableDecision(planAt(2, '/api/v2/stream/other?st=2'))]);
    const change = controller.qualityChange('720p');
    await controller.seekTo(300);
    release();
    await change;
    await controller.stop();
    const next = mountNewLoad(controller, 5);
    expect(next.seeks).not.toContain(305);
    expect(next.seeks).toEqual([]);
  });

  it('hands the seek load 2 has not taken to load 3', async () => {
    const { controller, ready } = await playing({
      serve: { start: [playableDecision(playbackPlan({ timeline: timeline() }))] },
    });
    const { release } = gatedReplans([
      playableDecision(planAt(2, '/api/v2/stream/other?st=2')),
      playableDecision(planAt(3, '/api/v2/stream/third?st=3')),
    ]);
    const change = controller.qualityChange('720p');
    await controller.seekTo(300);
    release();
    await change;
    // Load 2 never showed metadata (it failed); the next replan starts load 3.
    await controller.qualityChange('480p');
    expect(ready().loadId).toBe(3);
    const next = mountNewLoad(controller, 5);
    controller.onLoadedMetadata();
    expect(next.seeks).toEqual([305]);
  });
});

describe('between a new load and its element', () => {
  const planOn = (n: number) =>
    playbackPlan({
      plan_id: `plan:${n}`,
      plan_attempt_key: `v3:key-${n}`,
      stream: { ...playbackPlan().stream, url: `/api/v2/stream/${SESSION_ID}?st=load-${n}` },
      timeline: timeline({ player_start_seconds: 120 }),
    });

  /** Playing at 77 s, then a quality change is applied: load 2 waits for its element. */
  async function replaced() {
    const ctx = await playing({
      serve: { replan: [playableDecision(planOn(2)), playableDecision(planOn(3))] },
    });
    ctx.engine.currentTime = 77;
    expect(await ctx.controller.qualityChange('720p')).toEqual({ kind: 'applied' });
    expect(ctx.ready().loadId).toBe(2);
    const mount = () => {
      const next = new FakeEngine();
      ctx.controller.attachEngine(null);
      ctx.controller.attachEngine(next);
      return next;
    };
    return { ...ctx, mount };
  }

  const FAILURE = { code: 4, message: 'unsupported' };

  it("leaves the new load its seek when the old element's metadata comes late", async () => {
    const { controller, engine, mount } = await replaced();
    await controller.seekTo(300);
    controller.onLoadedMetadata();
    expect(engine.seeks).toEqual([]);
    const next = mount();
    next.currentTime = 5;
    controller.onLoadedMetadata();
    expect(next.seeks).toEqual([305]);
    expect(engine.seeks).toEqual([]);
  });

  it('keeps the way back to the previous quality when the old element still reports playing', async () => {
    const { controller, calls, ready, mount } = await replaced();
    controller.onPlaying();
    mount();
    await controller.onMediaError(FAILURE);
    expect(calls.replan.map((c) => c.body.operation)).toEqual(['quality_change', 'quality_change']);
    expect(calls.replan[1]?.body).toMatchObject({
      quality_preference: 'auto',
      position_seconds: 77,
    });
    expect(ready().qualityFallbacks).toBe(1);
  });

  it('does not take a late pause of the old element for a pause of the new load', async () => {
    const { controller, calls, ready, mount } = await replaced();
    controller.onPause();
    mount();
    // The next plan says what the viewer wants: the new load plays on.
    await controller.trackChange({}, 'audio');
    expect(ready().autoplay).toBe(true);
    expect(calls.progress).toEqual([]);
  });

  it('does not count a late error of the old element as a failure of the new load', async () => {
    const { controller, calls, ready, mount } = await replaced();
    await controller.onMediaError(FAILURE);
    expect(calls.replan).toHaveLength(1);
    expect(ready().loadId).toBe(2);
    // The new load's own failure still counts.
    mount();
    await controller.onMediaError(FAILURE);
    expect(calls.replan).toHaveLength(2);
  });

  it('does not end the session when the old element reports its end', async () => {
    const { controller, calls, onEnded, mount } = await replaced();
    controller.onEnded();
    expect(onEnded).not.toHaveBeenCalled();
    const next = mount();
    controller.onLoadedMetadata();
    expect(next.released).toBe(false);
    controller.onEnded();
    expect(onEnded).toHaveBeenCalledTimes(1);
    await until(() => calls.stop.length === 1);
  });

  it('still listens to the element after a replan that stays on its stream', async () => {
    const { controller, calls } = await playing();
    await controller.trackChange({}, 'audio');
    controller.onPause();
    await until(() => calls.progress.length === 1);
    expect(calls.progress[0]?.body).toMatchObject({ is_paused: true });
  });
});

describe('a seek on a load that has not shown its metadata', () => {
  it('waits for the metadata, then replaces the start seek from the right origin', async () => {
    const { controller, engine, calls } = make({
      serve: {
        start: [
          playableDecision(
            playbackPlan({
              timeline: timeline({ player_start_seconds: 120, timeline_offset_seconds: 60 }),
            }),
          ),
        ],
      },
    });
    await controller.begin();
    controller.attachEngine(engine);
    // Before the metadata a seek would become the element's start position, and be taken for the
    // container's first timestamp.
    await controller.seekTo(200);
    await controller.seekTo(300);
    expect(engine.seeks).toEqual([]);
    engine.currentTime = 7;
    controller.onLoadedMetadata();
    expect(engine.seeks).toEqual([247]);
    // From here on the player seeks at once, also before it plays.
    await controller.seekTo(100);
    expect(engine.seeks).toEqual([247, 47]);
    expect(calls.replan).toEqual([]);
  });

  it('waits again on the next load', async () => {
    const { controller, engine, ready } = await playing();
    controller.onLoadedMetadata();
    await controller.replan('track_change', { forceReload: true });
    expect(ready().loadId).toBe(2);
    const next = new FakeEngine();
    controller.attachEngine(null);
    controller.attachEngine(next);
    await controller.seekTo(300);
    expect(next.seeks).toEqual([]);
    controller.onLoadedMetadata();
    expect(next.seeks).toEqual([300]);
    expect(engine.seeks).toEqual([]);
  });
});

describe('a load whose engine starts at the position by itself (hls.js)', () => {
  const hlsPlan = (n: number, overrides: Partial<S['TimelineV3']> = {}) =>
    playbackPlan({
      plan_id: `plan:${n}`,
      plan_attempt_key: `v3:key-${n}`,
      stream: {
        header_refresh: 'none',
        headers: {},
        protocol: 'hls',
        url: `/api/v2/stream/${SESSION_ID}/index.m3u8?st=${n}`,
      },
      timeline: timeline({ player_start_seconds: 120, ...overrides }),
    });
  const refused = () => HttpResponse.json(problem('bad_request', 400), { status: 400 });

  /** What the screen does for a new load: a new element, and an engine that asks where to begin. */
  function mountHls(controller: PlaybackController) {
    const next = new FakeEngine();
    controller.attachEngine(null);
    controller.attachEngine(next);
    const start = controller.takeStart();
    next.currentTime = start;
    return { next, start };
  }

  /** Playing, then the quality changes at 120 s; `during` runs before the new load has its element. */
  async function changed(
    overrides: Partial<S['TimelineV3']> = {},
    during: (controller: PlaybackController) => Promise<void> = () => Promise.resolve(),
  ) {
    const ctx = await playing({ serve: { replan: [playableDecision(hlsPlan(2, overrides))] } });
    ctx.engine.currentTime = 120;
    expect(await ctx.controller.qualityChange('720p')).toEqual({ kind: 'applied' });
    await during(ctx.controller);
    return { ...ctx, ...mountHls(ctx.controller) };
  }

  it('begins at the plan start after a quality change, with no seek at the metadata', async () => {
    const { controller, next, start } = await changed();
    expect(start).toBe(120);
    controller.onLoadedMetadata();
    expect(next.seeks).toEqual([]);
  });

  it('does not take the start position at the metadata for the container origin', async () => {
    // The transport begins at 60 s of the source: 120 s are 60 s on the player's timeline.
    const { controller, next, start } = await changed({
      player_start_seconds: 60,
      timeline_offset_seconds: 60,
    });
    expect(start).toBe(60);
    controller.onLoadedMetadata();
    expect(controller.reading()?.position).toBe(120);
    controller.onPlaying();
    expect(controller.reading()?.position).toBe(120);
    await controller.seekTo(200);
    expect(next.seeks).toEqual([140]);
  });

  it('begins at a seek made during the change, and seeks no second time', async () => {
    const { controller, next, start } = await changed({ timeline_offset_seconds: 10 }, (c) =>
      c.seekTo(300),
    );
    expect(start).toBe(290);
    expect(controller.reading()?.position).toBe(300);
    controller.onLoadedMetadata();
    expect(next.seeks).toEqual([]);
    controller.onPlaying();
    expect(controller.reading()?.position).toBe(300);
  });

  it('asks for the seek it began at when it fails before its metadata', async () => {
    const { controller, calls } = await changed({}, (c) => c.seekTo(300));
    await controller.onMediaError({ code: 4, message: 'unsupported' });
    expect(calls.replan).toHaveLength(2);
    expect(calls.replan[1]?.body).toMatchObject({ position_seconds: 300 });
  });

  it('still takes a seek made between its start and its metadata', async () => {
    const { controller, next, start } = await changed();
    expect(start).toBe(120);
    await controller.seekTo(300);
    expect(next.seeks).toEqual([]);
    controller.onLoadedMetadata();
    expect(next.seeks).toEqual([300]);
  });

  it('begins at the plan start when only the server can go to the seek, and asks it then', async () => {
    const { controller, next, start, calls } = await changed({ can_seek_anywhere: false }, (c) =>
      c.seekTo(300),
    );
    expect(start).toBe(120);
    controller.onLoadedMetadata();
    await until(() => calls.replan.length === 2);
    expect(calls.replan[1]?.body).toMatchObject({
      operation: 'seek_reanchor',
      position_seconds: 300,
    });
    expect(next.seeks).toEqual([]);
  });

  it('leaves a seek to the replan that runs meanwhile, and takes it when that changed nothing', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let change: Promise<unknown> = Promise.resolve();
    const { controller, next, start } = await changed({}, async (c) => {
      server.use(
        http.post(`${BASE_URL}/api/v2/playback/:sessionId/replan`, async () => {
          await gate;
          return refused();
        }),
      );
      change = c.qualityChange('480p');
      await c.seekTo(300);
    });
    expect(start).toBe(120);
    controller.onLoadedMetadata();
    expect(next.seeks).toEqual([]);
    release();
    await change;
    expect(next.seeks).toEqual([300]);
  });

  describe('while a recovery still runs for the load before', () => {
    const unavailable = () => HttpResponse.json(problem('unavailable', 503), { status: 503 });

    /** The connection is lost at 120 s; the reconnect waits 1 s for its first retry. */
    async function lost(...replan: S['PlaybackPlan'][]) {
      const ctx = await playing({
        serve: { replan: replan.map((plan) => playableDecision(plan)) },
      });
      ctx.engine.currentTime = 120;
      void ctx.controller.onMediaError({ code: 2, message: 'network' });
      return ctx;
    }

    /** The viewer's pick is answered between two retries, then the viewer seeks to 300 s. */
    async function picked(...replan: S['PlaybackPlan'][]) {
      const ctx = await lost(...replan);
      expect(await ctx.controller.qualityChange('720p')).toEqual({ kind: 'applied' });
      await ctx.controller.seekTo(300);
      return ctx;
    }

    it('begins at a seek made after a pick between two retries was answered', async () => {
      const { controller, calls } = await picked(hlsPlan(2));
      const { next, start } = mountHls(controller);
      expect(start).toBe(300);
      expect(controller.reading()?.position).toBe(300);
      controller.onLoadedMetadata();
      expect(next.seeks).toEqual([]);
      controller.onPlaying();
      expect(controller.reading()?.position).toBe(300);
      expect(calls.replan).toHaveLength(1);
    });

    it('sends a retry that comes before the metadata to the seek the load began at', async () => {
      const { controller, calls, ready } = await picked(
        hlsPlan(2),
        hlsPlan(3, { player_start_seconds: 300 }),
      );
      expect(mountHls(controller).start).toBe(300);
      await until(() => ready().plan.plan_id === 'plan:3');
      expect(calls.replan[1]?.body).toMatchObject({
        operation: 'track_change',
        position_seconds: 300,
      });
      const { next, start } = mountHls(controller);
      expect(start).toBe(300);
      controller.onLoadedMetadata();
      expect(next.seeks).toEqual([]);
    });

    it('leaves a seek to a retry that is out when the load mounts', async () => {
      const { controller } = await picked(hlsPlan(2));
      let release = () => {};
      const gate = new Promise<void>((resolve) => (release = resolve));
      let retries = 0;
      server.use(
        http.post(`${BASE_URL}/api/v2/playback/:sessionId/replan`, async () => {
          retries += 1;
          await gate;
          return unavailable();
        }),
      );
      await until(() => retries === 1);
      const { next, start } = mountHls(controller);
      expect(start).toBe(120);
      controller.onLoadedMetadata();
      expect(next.seeks).toEqual([]);
      release();
      await until(() => next.seeks.length > 0);
      expect(next.seeks).toEqual([300]);
    });

    it("begins the retry's own load, on the same plan, at the seek it asked for", async () => {
      const { controller, calls, ready } = await lost(hlsPlan(2));
      expect(await controller.qualityChange('720p')).toEqual({ kind: 'applied' });
      const before = ready().loadId;
      await controller.seekTo(300);
      await until(() => ready().loadId > before);
      expect(calls.replan[1]?.body).toMatchObject({ position_seconds: 300 });
      const { next, start } = mountHls(controller);
      expect(start).toBe(300);
      controller.onLoadedMetadata();
      expect(next.seeks).toEqual([]);
      expect(controller.reading()?.position).toBe(300);
    });

    it('begins the load of a restarted session at a seek made while it started', async () => {
      const { controller, engine, calls, ready } = await playing({
        serve: { start: [playableDecision(), playableDecision(hlsPlan(2))], startDelayMs: 30 },
      });
      engine.currentTime = 120;
      server.use(
        http.post(`${BASE_URL}/api/v2/playback/:sessionId/replan`, () =>
          HttpResponse.json(problem('playback_session_not_found', 404), { status: 404 }),
        ),
      );
      const change = controller.qualityChange('720p');
      await until(() => calls.start.length === 2);
      await controller.seekTo(300);
      await change;
      expect(ready().plan.plan_id).toBe('plan:2');
      const { next, start } = mountHls(controller);
      expect(start).toBe(300);
      controller.onLoadedMetadata();
      expect(next.seeks).toEqual([]);
      expect(controller.reading()?.position).toBe(300);
    });

    it('begins the session after a paused timeout at a seek, with the old recovery still out', async () => {
      const { controller, engine, states } = await playing({
        serve: { start: [playableDecision(), playableDecision(hlsPlan(2))] },
      });
      engine.currentTime = 120;
      let release = () => {};
      const gate = new Promise<void>((resolve) => (release = resolve));
      server.use(
        http.post(`${BASE_URL}/api/v2/playback/:sessionId/replan`, async () => {
          await gate;
          return refused();
        }),
        http.post(`${BASE_URL}/api/v2/playback/:sessionId/progress`, () =>
          HttpResponse.json(problem('playback_session_paused_timeout', 410), { status: 410 }),
        ),
      );
      const recovery = controller.onMediaError({ code: 3, message: 'decode' });
      controller.onPause();
      await until(() => states.at(-1)?.kind === 'pausedTimeout');
      await controller.continueAt(120);
      await controller.seekTo(300);
      const { next, start } = mountHls(controller);
      expect(start).toBe(300);
      controller.onLoadedMetadata();
      release();
      await recovery;
      expect(next.seeks).toEqual([]);
    });
  });
});

describe('a seek that waits for a replan, then the session starts over or stops', () => {
  /** The replan answer waits for `release()`; it answers applied (same stream) or refused. */
  function gated(kind: 'applied' | 'refused') {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let sent = 0;
    server.use(
      http.post(`${BASE_URL}/api/v2/playback/:sessionId/replan`, async () => {
        sent += 1;
        await gate;
        return kind === 'refused'
          ? HttpResponse.json(problem('bad_request', 400), { status: 400 })
          : HttpResponse.json(
              playableDecision(
                playbackPlan({
                  plan_id: 'plan:2',
                  plan_attempt_key: 'v3:key-2',
                  timeline: timeline(),
                }),
              ),
            );
      }),
    );
    return { release, sent: () => sent };
  }

  it.each(['applied', 'refused'] as const)(
    'drops the queued seek on a new start, also when the replan then settles %s',
    async (kind) => {
      const { controller, engine } = await playing({
        serve: { start: [playableDecision(playbackPlan({ timeline: timeline() }))] },
      });
      const replan = gated(kind);
      const change = controller.qualityChange('720p');
      await controller.seekTo(300);
      await controller.start(50);
      sessionAbandoned();
      replan.release();
      await change;
      await sleep(20);
      expect(engine.seeks).toEqual([]);
      expect(replan.sent()).toBe(1);
    },
  );

  it('sends no reanchor for the stale position after a new start', async () => {
    const { controller } = await playing({
      serve: { start: [playableDecision(playbackPlan({ timeline: stuckTimeline }))] },
    });
    const replan = gated('refused');
    const change = controller.qualityChange('720p');
    await controller.seekTo(300);
    await controller.start(50);
    sessionAbandoned();
    replan.release();
    await change;
    await sleep(20);
    expect(replan.sent()).toBe(1);
  });

  it.each(['applied', 'refused'] as const)(
    'drops the queued seek on a stop, also when the replan then settles %s',
    async (kind) => {
      const { controller, engine } = await playing({
        serve: { start: [playableDecision(playbackPlan({ timeline: timeline() }))] },
      });
      const replan = gated(kind);
      const change = controller.qualityChange('720p');
      await controller.seekTo(300);
      await controller.stop();
      replan.release();
      await change;
      await sleep(20);
      expect(engine.seeks).toEqual([]);
      expect(replan.sent()).toBe(1);
    },
  );
});

describe('frozen playback', () => {
  const okStatus = (status = 200) => new Response(null, { status });
  const applied = () =>
    Promise.resolve({
      data: playableDecision(
        playbackPlan({ plan_id: 'plan:2', plan_attempt_key: 'v3:key-2', session_id: SESSION_ID }),
        SESSION_ID,
      ),
      response: okStatus(),
    });
  const terminal = () =>
    Promise.resolve({
      data: {
        outcome: 'adaptation_unavailable',
        protocol_version: 3,
        server_features: [],
        terminal: { message: 'No route.', reason: 'adaptation_exhausted', retryable: false },
      },
      response: okStatus(),
    });

  const endedBy = (code: string) => () =>
    Promise.resolve({ error: { type: `x/${code}`, status: 410 }, response: okStatus(410) });
  const pausedTimeout = endedBy('playback_session_paused_timeout');

  // The element reports no waiting and no error; only the position stands still.
  it('reloads the same route at the frozen position once the position stood for 5 s', async () => {
    const { log, engine, ready } = await playingFor(12);
    const before = ready().loadId;
    engine.currentTime = 90;
    await vi.advanceTimersByTimeAsync(6_000);
    expect(log.replan).toHaveLength(1);
    expect(log.replan[0]!.body).toMatchObject({
      operation: 'track_change',
      position_seconds: 90,
    });
    expect(ready().loadId).toBeGreaterThan(before);
  });

  it('does not reload a paused player', async () => {
    const { log, engine } = await playingFor(12);
    engine.paused = true;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(log.replan).toHaveLength(0);
  });

  it('counts the 5 s afresh after a seek', async () => {
    const { log, controller, engine } = await playingFor(12);
    engine.currentTime = 90;
    await vi.advanceTimersByTimeAsync(4_000);
    controller.onSeeking();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(log.replan).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(log.replan).toHaveLength(1);
  });

  it('takes the failure path, not a second reload, when the reloaded load freezes after a few seconds', async () => {
    const { log, controller, engine } = await playingFor(12);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(log.replan.map((c) => c.body.operation)).toEqual(['track_change']);
    // The reload loads and plays for 3 s, then freezes again.
    engine.currentTime = 0;
    controller.attachEngine(engine);
    controller.onLoadedMetadata();
    controller.onPlaying();
    for (let i = 0; i < 4; i++) {
      engine.currentTime += 1;
      await vi.advanceTimersByTimeAsync(1_000);
    }
    await vi.advanceTimersByTimeAsync(7_000);
    expect(log.replan.map((c) => c.body.operation)).toEqual(['track_change', 'failure_recovery']);
    expect(log.replan[1]!.body).toMatchObject({ failure: { classification: 'decoder_failure' } });
  });

  it('takes the failure path for a load that froze after a few seconds of play', async () => {
    const { log } = await playingFor(4);
    await vi.advanceTimersByTimeAsync(7_000);
    expect(log.replan).toHaveLength(1);
    expect(log.replan[0]!.body).toMatchObject({
      operation: 'failure_recovery',
      failure: { classification: 'decoder_failure' },
    });
  });

  it('is not used up by a standing position during a replan that brings no new load', async () => {
    let release = () => {};
    const { log, controller } = await playingFor(12, (call) =>
      call === 1 ? new Promise((r) => (release = () => r(applied()))) : applied(),
    );
    const change = controller.replan('track_change', {});
    await vi.advanceTimersByTimeAsync(8_000);
    release();
    await change;
    expect(log.replan).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(7_000);
    expect(log.replan.map((c) => c.body.operation)).toEqual(['track_change', 'track_change']);
  });

  it('does not reload after the session failed for good', async () => {
    const { log, controller, states } = await playingFor(12, terminal);
    void controller.onMediaError({ code: 2, message: 'network' });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(states.at(-1)).toMatchObject({ kind: 'error', reason: 'terminal' });
    expect(log.replan).toHaveLength(1);
  });

  it('sends the stop and nothing else after stop', async () => {
    const { log, controller, states } = await playingFor(12);
    const sent = log.requests.length;
    const shown = states.length;
    void controller.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(log.requests.slice(sent)).toEqual(['DELETE /api/v2/playback/{session_id}']);
    expect(states).toHaveLength(shown);
  });

  describe.each([
    ['a paused timeout', 'playback_session_paused_timeout', 'pausedTimeout'],
    ['any other end by the server', 'playback_session_ended', 'error'],
  ])('sends and shows nothing more once it is disposed after %s', (_name, code, kind) => {
    const gone = endedBy(code);

    it('that a pick met during a stall, before the metadata', async () => {
      const { log, controller, engine, states } = await begun(gone);
      controller.attachEngine(engine);
      engine.paused = false;
      controller.onPlaying();
      controller.onWaiting();
      await controller.qualityChange('720p');
      expect(states.at(-1)?.kind).toBe(kind);
      const sent = log.requests.length;
      const shown = states.length;
      controller.dispose();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(log.requests).toHaveLength(sent);
      expect(states).toHaveLength(shown);
    });

    it('that came while a reconnect was waiting', async () => {
      const { log, controller, engine, states } = await begun(applied, gone);
      controller.attachEngine(engine);
      engine.paused = false;
      controller.onPlaying();
      void controller.onMediaError({ code: 2, message: 'network' });
      await vi.advanceTimersByTimeAsync(0);
      expect(states.at(-1)?.kind).toBe(kind);
      const sent = log.requests.length;
      const shown = states.length;
      controller.dispose();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(log.requests).toHaveLength(sent);
      expect(states).toHaveLength(shown);
    });
  });

  it('shows nothing about buffering behind the notice when a pick during a stall ended the session', async () => {
    const onBuffering = vi.fn();
    const { controller, engine, states } = await begun(pausedTimeout, undefined, {
      buffering: () => ({ feature: true, mode: 'ask' }),
      onBuffering,
    });
    engine.autoAdvance = true;
    controller.attachEngine(engine);
    controller.onLoadedMetadata();
    engine.paused = false;
    controller.onPlaying();
    await vi.advanceTimersByTimeAsync(STARTUP_GRACE_MS + 1);
    // Data keeps arriving, so the wait is a stall and no outage. The pick is sent a second before
    // the stall is long enough for the offer.
    engine.emit('data');
    engine.waiting = true;
    controller.onWaiting();
    for (let ms = 1_000; ms < LONG_STALL_MS; ms += 1_000) {
      await vi.advanceTimersByTimeAsync(1_000);
      engine.emit('data');
    }
    await controller.qualityChange('720p');
    expect(states.at(-1)?.kind).toBe('pausedTimeout');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(onBuffering).not.toHaveBeenCalled();
  });

  it('retries nothing of the old session once the viewer continues after a paused timeout', async () => {
    const { log, controller, engine, states } = await begun(applied, pausedTimeout);
    controller.attachEngine(engine);
    engine.paused = false;
    controller.onPlaying();
    void controller.onMediaError({ code: 2, message: 'network' });
    await vi.advanceTimersByTimeAsync(0);
    expect(states.at(-1)?.kind).toBe('pausedTimeout');
    controller.attachEngine(null);
    await controller.continueAt(10);
    expect(states.at(-1)?.kind).toBe('ready');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(log.replan).toHaveLength(0);
  });

  it('recovers nothing once the engine is detached before its metadata', async () => {
    const { log, controller, engine, states } = await begun();
    controller.attachEngine(engine);
    const shown = states.length;
    controller.attachEngine(null);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(log.replan).toHaveLength(0);
    expect(states).toHaveLength(shown);
  });

  it('recovers nothing for an engine attached after stop', async () => {
    const { log, controller, engine, states } = await begun();
    void controller.stop();
    await vi.advanceTimersByTimeAsync(1_000);
    const sent = log.requests.length;
    const shown = states.length;
    controller.attachEngine(engine);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(log.requests).toHaveLength(sent);
    expect(states).toHaveLength(shown);
  });

  /** A controller that began and has not attached an engine. */
  async function begun(
    answer: (call: number) => Promise<unknown> = applied,
    progress: () => Promise<unknown> = () => Promise.resolve({ response: okStatus() }),
    over: Partial<ControllerDeps> = {},
  ) {
    vi.useFakeTimers();
    const log = { replan: [] as { body: Json }[], requests: [] as string[] };
    const client = {
      GET: vi.fn((path: string) =>
        Promise.resolve(
          path.includes('capabilities')
            ? { data: playbackCapabilities(), response: okStatus() }
            : { data: watchDetail(), response: okStatus() },
        ),
      ),
      POST: vi.fn((path: string, init: { body: Json }) => {
        log.requests.push(`POST ${path}`);
        if (path.endsWith('/start')) {
          return Promise.resolve({
            data: playableDecision(playbackPlan({ session_id: SESSION_ID }), SESSION_ID),
            response: okStatus(201),
          });
        }
        if (path.endsWith('/replan')) {
          log.replan.push({ body: init.body });
          return answer(log.replan.length);
        }
        return path.endsWith('/progress') ? progress() : Promise.resolve({ response: okStatus() });
      }),
      DELETE: vi.fn((path: string) => {
        log.requests.push(`DELETE ${path}`);
        return Promise.resolve({ response: okStatus(204) });
      }),
    } as unknown as SiloClient;
    const ctx = build(client, signedIn(), undefined, over);
    await ctx.controller.begin();
    return { log, ...ctx };
  }

  /** Playing for `seconds` of real advance, then the position stands. */
  async function playingFor(seconds: number, answer?: (call: number) => Promise<unknown>) {
    const ctx = await begun(answer);
    ctx.controller.attachEngine(ctx.engine);
    ctx.engine.paused = false;
    ctx.controller.onLoadedMetadata();
    ctx.controller.onPlaying();
    // The first check only takes the position, so the first step is not counted.
    for (let i = 0; i < seconds + 1; i++) {
      ctx.engine.currentTime += 1;
      await vi.advanceTimersByTimeAsync(1_000);
    }
    return ctx;
  }
});
