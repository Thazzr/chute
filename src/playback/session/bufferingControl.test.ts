// The buffering controller through the playback controller: what a stall sequence does in each
// mode, on Auto and on a quality the viewer picked, and what the start and replan bodies carry.
// A stub client and a fake clock keep it exact; the pure rules have their own tests.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SiloClient } from '../../api/client';
import type { components } from '../../api/generated/schema';
import { Session } from '../../api/session';
import { BASE_URL, account } from '../../test/apiFixtures';
import { FakeEngine } from '../../test/fakeEngine';
import {
  ACCESS_TOKEN,
  SESSION_ID,
  playableDecision,
  terminalDecision,
  playbackCapabilities,
  playbackPlan,
  watchDetail,
} from '../../test/playbackFixtures';
import { memoryStorage } from '../../test/renderFlow';
import type { StartIntent } from '../resume';
import {
  LONG_STALL_MS,
  NO_LOWER_COOLDOWN_MS,
  REARM_AFTER_UNADOPTED_MS,
  REOFFER_MIN_MS,
  STARTUP_GRACE_MS,
  type BufferingMode,
} from './bufferingQuality';
import type { BufferingView } from './BufferingManager';
import { METADATA_TIMEOUT_MS } from './recovery';
import type { SessionState } from './types';
import { PlaybackController } from './PlaybackController';
import { clearInstallationCache } from './startSession';

type S = components['schemas'];
type Json = Record<string, unknown>;

const RUNGS: S['AvailableQualityV3'][] = [
  { label: '1080p', preserves_source: false, bitrate_kbps: 8000 },
  { label: '720p', preserves_source: false, bitrate_kbps: 4000 },
  { label: '480p', preserves_source: false, bitrate_kbps: 1500 },
];

/** A plan on its own stream (a new plan is a new load); `kbps` is the delivered bitrate. */
function plan(n: number, kbps?: number, extra: Partial<S['PlaybackPlan']> = {}) {
  return playbackPlan({
    plan_id: `plan:${n}`,
    plan_attempt_key: `v3:key-${n}`,
    stream: {
      container: 'mp4',
      header_refresh: 'none',
      headers: {},
      protocol: 'http',
      url: `/api/v2/stream/${SESSION_ID}?st=signed-${n}`,
    },
    effective_recipe: {
      video_codec: 'h264',
      audio_codec: 'aac',
      ...(kbps !== undefined ? { bitrate_kbps: kbps } : {}),
    },
    available_qualities: RUNGS,
    ...extra,
  });
}

const ok = (status = 200) => new Response(null, { status });

interface Options {
  mode?: BufferingMode;
  /** The server's settings know the key (the buffering request fields are allowed). */
  feature?: boolean;
  intent?: StartIntent;
  /** The plan the start answers with; default 10 Mbit/s on Auto. */
  start?: S['PlaybackPlan'];
  /** The plans the replans answer with, in order; the last one repeats. */
  replans?: S['PlaybackPlan'][];
  /** The replan answers with this status instead. */
  replanFails?: number;
  /** The profile's bitrate cap in kbit/s. */
  cap?: number | null;
  /** The engine reports media data every second (default); false: no `data` events at all. */
  data?: boolean;
  /** Replans (1-based call number) the server answers with a session that is gone, ended or terminal. */
  replanKinds?: Record<
    number,
    'gone' | 'ended' | 'pausedTimeout' | 'terminal' | 'refused' | 'transient'
  >;
  /** The controller is built without the buffering dependency (its defaults apply). */
  noBufferingDep?: boolean;
}

async function setup(options: Options = {}) {
  vi.useFakeTimers();
  const log = { start: [] as Json[], replan: [] as Json[], progress: [] as Json[] };
  const settings = { mode: options.mode ?? 'always', feature: options.feature ?? true };
  const replans = options.replans ?? [plan(2, 6000)];
  /** The next replan answers only when this resolves (a replan in flight). */
  const hold: { next: Promise<void> | null } = { next: null };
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
        return Promise.resolve({
          data: playableDecision(options.start ?? plan(1, 10_000)),
          response: ok(201),
        });
      }
      if (path.endsWith('/replan')) {
        log.replan.push(init.body);
        if (options.replanFails) {
          return Promise.resolve({ error: {}, response: ok(options.replanFails) });
        }
        const answer = replans[Math.min(log.replan.length - 1, replans.length - 1)]!;
        const kind = options.replanKinds?.[log.replan.length];
        const gate = hold.next ?? Promise.resolve();
        hold.next = null;
        if (kind === 'gone') {
          return gate.then(() => ({
            error: { type: 'x/playback_session_not_found', status: 404 },
            response: ok(404),
          }));
        }
        if (kind === 'transient') return gate.then(() => ({ error: {}, response: ok(503) }));
        if (kind === 'refused') return gate.then(() => ({ error: {}, response: ok(400) }));
        if (kind === 'ended') return gate.then(() => ({ error: {}, response: ok(410) }));
        if (kind === 'pausedTimeout') {
          return gate.then(() => ({
            error: { type: 'x/playback_session_paused_timeout', status: 410 },
            response: ok(410),
          }));
        }
        if (kind === 'terminal') {
          return gate.then(() => ({ data: terminalDecision(), response: ok() }));
        }
        return gate.then(() => ({ data: playableDecision(answer), response: ok() }));
      }
      if (path.endsWith('/progress')) log.progress.push(init.body);
      return Promise.resolve({ response: ok() });
    }),
    DELETE: vi.fn(() => Promise.resolve({ response: ok(204) })),
  } as unknown as SiloClient;
  const session = new Session(memoryStorage());
  session.set({
    accessToken: ACCESS_TOKEN,
    refreshToken: 'r',
    expiresAt: Date.now() + 3_600_000,
    user: account,
    profileId: 'p1',
  });
  const views: BufferingView[] = [];
  const states: SessionState[] = [];
  const controller = new PlaybackController({
    client,
    baseUrl: BASE_URL,
    session,
    contentId: 'm1',
    intent: options.intent ?? { kind: 'beginning' },
    buffering: options.noBufferingDep ? undefined : () => settings,
    bandwidthCap: () => options.cap ?? null,
    onBuffering: (view) => views.push(view),
    onState: (state) => {
      states.push(state);
      // The screen replaces the element of a new load; one fake engine stands in for all of them.
      if (state.kind !== 'ready' || state.loadId === mounted) return;
      mounted = state.loadId;
      if (mounted > 1) controller.attachEngine(engine);
    },
    onMediaError: () => undefined,
    onEnded: () => undefined,
  });
  let mounted = 0;
  const engine = new FakeEngine();
  // A playing element advances; a stood-still position would be a frozen pipeline.
  engine.autoAdvance = true;
  await controller.begin();
  controller.attachEngine(engine);
  // The metadata arrived: the first-frame watchdog has nothing to say.
  controller.onLoadedMetadata();
  engine.paused = false;
  controller.onPlaying();
  // Media data keeps arriving (a quiet link), until a test stops it.
  const data = options.data === false ? null : setInterval(() => engine.emit('data'), 1000);
  await vi.advanceTimersByTimeAsync(STARTUP_GRACE_MS + 1);
  const ctx = {
    controller,
    engine,
    hold,
    states,
    stopData: () => {
      if (data) clearInterval(data);
    },
    log,
    settings,
    views,
    view: () => views.at(-1) ?? { offer: null, notice: null },
    /** The player waits for `ms` of media, then a frame plays. */
    async stall(ms: number) {
      controller.onWaiting();
      engine.waiting = true;
      await vi.advanceTimersByTimeAsync(ms);
      engine.waiting = false;
      controller.onPlaying();
      await vi.advanceTimersByTimeAsync(1);
    },
    /** Two counted stalls: what triggers. */
    async twoStalls() {
      await ctx.stall(1500);
      await vi.advanceTimersByTimeAsync(1000);
      await ctx.stall(1500);
    },
    async wait(ms: number) {
      await vi.advanceTimersByTimeAsync(ms);
    },
  };
  return ctx;
}

beforeEach(() => {
  window.localStorage.clear();
  clearInstallationCache();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('always, on Auto', () => {
  it('lowers at once on two counted stalls with the step-down estimate, and offers the undo', async () => {
    const ctx = await setup({ feature: true });
    ctx.engine.bandwidthEstimate = 4_000_000;
    await ctx.twoStalls();
    expect(ctx.log.replan).toHaveLength(1);
    expect(ctx.log.replan[0]).toMatchObject({
      operation: 'quality_change',
      quality_preference: 'auto',
      bandwidth_estimate_kbps: 7000,
      bandwidth_estimate_source: 'observed_rebuffer',
      observed_throughput_kbps: 4000,
      client_features: ['playback_plan_v3', 'paused_timeout_v1', 'buffering_quality_v1'],
    });
    expect(ctx.log.replan[0]).not.toHaveProperty('learned_limit');
    expect(ctx.view().offer?.kind).toBe('undo');
    expect(ctx.view().notice).toBeNull();
  });

  it('lowers at 6 s of one stall while it still lasts, not before', async () => {
    const ctx = await setup();
    ctx.controller.onWaiting();
    await ctx.wait(LONG_STALL_MS - 1);
    expect(ctx.log.replan).toHaveLength(0);
    await ctx.wait(1);
    expect(ctx.log.replan).toHaveLength(1);
    expect(ctx.log.replan[0]).toMatchObject({ bandwidth_estimate_kbps: 7000 });
    expect(ctx.view().offer?.kind).toBe('undo');
  });

  it('omits the observed throughput when the engine has no measurement', async () => {
    const ctx = await setup();
    await ctx.twoStalls();
    expect(ctx.log.replan[0]).toMatchObject({ bandwidth_estimate_source: 'observed_rebuffer' });
    expect(ctx.log.replan[0]).not.toHaveProperty('observed_throughput_kbps');
  });

  it('sends only the estimate, no source, throughput or feature, when the server does not know the setting', async () => {
    const ctx = await setup({ feature: false, mode: 'never' });
    // Behaves as `always` toward the server's older fields: the mode is whatever the screen says.
    ctx.settings.mode = 'always';
    ctx.engine.bandwidthEstimate = 4_000_000;
    await ctx.twoStalls();
    const body = ctx.log.replan[0]!;
    expect(body).toMatchObject({
      bandwidth_estimate_kbps: 7000,
      client_features: ['playback_plan_v3', 'paused_timeout_v1'],
    });
    for (const field of [
      'bandwidth_estimate_source',
      'observed_throughput_kbps',
      'learned_limit',
    ]) {
      expect(body).not.toHaveProperty(field);
    }
    expect(ctx.log.start[0]).toMatchObject({
      client_features: ['playback_plan_v3', 'paused_timeout_v1'],
    });
    expect(ctx.log.start[0]).not.toHaveProperty('learned_limit');
  });

  it('keeps the bitrate cap on the start, the lowering and the undo', async () => {
    const ctx = await setup({ cap: 5000 });
    await ctx.twoStalls();
    ctx.controller.bufferingAnswer('restore');
    await ctx.wait(1);
    expect(ctx.log.start[0]).toMatchObject({ bandwidth_cap_kbps: 5000 });
    expect(ctx.log.replan).toHaveLength(2);
    for (const body of ctx.log.replan) expect(body).toMatchObject({ bandwidth_cap_kbps: 5000 });
  });

  it('sends no cap when there is none', async () => {
    const ctx = await setup();
    await ctx.twoStalls();
    expect(ctx.log.replan[0]).not.toHaveProperty('bandwidth_cap_kbps');
  });

  it('does not lower twice while the undo pill shows, and watches the next plan fresh', async () => {
    const ctx = await setup();
    await ctx.twoStalls();
    expect(ctx.log.replan).toHaveLength(1);
    // The undo pill is up: more stalls change nothing.
    await ctx.wait(STARTUP_GRACE_MS + 1);
    await ctx.twoStalls();
    expect(ctx.log.replan).toHaveLength(1);
  });

  it("shows the can't-go-lower notice once per title when there is no delivered bitrate, and sends nothing", async () => {
    const ctx = await setup({ start: plan(1) });
    await ctx.twoStalls();
    expect(ctx.log.replan).toHaveLength(0);
    expect(ctx.view().notice?.kind).toBe('cantLower');
    const first = ctx.view().notice;
    // Left alone for 300 s; then once more triggers nothing visible.
    await ctx.wait(NO_LOWER_COOLDOWN_MS - 5000);
    await ctx.twoStalls();
    expect(ctx.view().notice).toBe(first);
    await ctx.wait(NO_LOWER_COOLDOWN_MS);
    await ctx.twoStalls();
    expect(ctx.log.replan).toHaveLength(0);
    expect(ctx.view().notice).toBe(first);
  });

  it('says there is nothing lower when the estimate would be below 100 kbps', async () => {
    const ctx = await setup({ start: plan(1, 142) });
    await ctx.twoStalls();
    expect(ctx.log.replan).toHaveLength(0);
    expect(ctx.view().notice?.kind).toBe('cantLower');
  });

  it('says so, on every such adoption, when the lowered plan is no lower', async () => {
    const ctx = await setup({ replans: [plan(2, 10_000)] });
    await ctx.twoStalls();
    expect(ctx.log.replan).toHaveLength(1);
    expect(ctx.view().offer).toBeNull();
    expect(ctx.view().notice?.kind).toBe('cantLower');
  });

  it('keeps playing and watches again after a minute when the replan fails', async () => {
    const ctx = await setup({ replanFails: 503 });
    await ctx.twoStalls();
    expect(ctx.log.replan).toHaveLength(1);
    expect(ctx.view().offer).toBeNull();
    // Within the minute nothing is sent again...
    await ctx.wait(REARM_AFTER_UNADOPTED_MS - 5000);
    await ctx.twoStalls();
    expect(ctx.log.replan).toHaveLength(1);
    await ctx.wait(10_000);
    // ...and after it the history starts fresh: one stall is not two.
    await ctx.stall(1500);
    expect(ctx.log.replan).toHaveLength(1);
    await ctx.wait(1000);
    await ctx.stall(1500);
    expect(ctx.log.replan).toHaveLength(2);
  });
});

describe('what is not a stall', () => {
  it('counts neither a seek, a pause nor the end', async () => {
    const ctx = await setup();
    for (let i = 0; i < 3; i += 1) {
      ctx.controller.onSeeking();
      await ctx.stall(8000);
      await ctx.wait(1000);
    }
    ctx.engine.paused = true;
    ctx.controller.onWaiting();
    await ctx.wait(10_000);
    ctx.engine.paused = false;
    ctx.controller.onPlaying();
    expect(ctx.log.replan).toHaveLength(0);
    expect(ctx.view().offer).toBeNull();
  });

  it('does not count a wait while the media buffered ahead is more than a second', async () => {
    const ctx = await setup();
    ctx.engine.currentTime = 100;
    ctx.engine.buffered = [{ start: 0, end: 102 }];
    await ctx.stall(LONG_STALL_MS + 1000);
    await ctx.stall(LONG_STALL_MS + 1000);
    expect(ctx.log.replan).toHaveLength(0);
  });

  it('does not count a wait in a reconnect, or after a media error', async () => {
    const ctx = await setup();
    void ctx.controller.onMediaError({ code: 2, message: 'network' });
    ctx.controller.onWaiting();
    await ctx.wait(8000);
    expect(ctx.log.replan.filter((b) => b.operation === 'quality_change')).toHaveLength(0);
  });

  it('needs a measured throughput below the delivered bitrate before the first frame', async () => {
    const run = async (measured: number | null) => {
      vi.useFakeTimers();
      const ctx = await setupUnplayed();
      ctx.engine.bandwidthEstimate = measured;
      ctx.controller.onWaiting();
      await ctx.wait(STARTUP_GRACE_MS + LONG_STALL_MS + 1000);
      return ctx.log.replan.filter((b) => b.operation === 'quality_change').length;
    };
    expect(await run(null)).toBe(0);
    // 10 Mbit/s is not below the 10 Mbit/s delivered; 2 Mbit/s is.
    expect(await run(10_000_000)).toBe(0);
    expect(await run(2_000_000)).toBe(1);
  });
});

/** A started plan that has not shown a frame. */
async function setupUnplayed() {
  vi.useFakeTimers();
  const log = { replan: [] as Json[] };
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
        return Promise.resolve({ data: playableDecision(plan(1, 10_000)), response: ok(201) });
      }
      if (path.endsWith('/replan')) {
        log.replan.push(init.body);
        return Promise.resolve({ data: playableDecision(plan(2, 6000)), response: ok() });
      }
      return Promise.resolve({ response: ok() });
    }),
    DELETE: vi.fn(() => Promise.resolve({ response: ok(204) })),
  } as unknown as SiloClient;
  const session = new Session(memoryStorage());
  session.set({
    accessToken: ACCESS_TOKEN,
    refreshToken: 'r',
    expiresAt: Date.now() + 3_600_000,
    user: account,
    profileId: 'p1',
  });
  const controller = new PlaybackController({
    client,
    baseUrl: BASE_URL,
    session,
    contentId: 'm1',
    intent: { kind: 'beginning' },
    buffering: () => ({ mode: 'always', feature: true }),
    onState: () => undefined,
    onMediaError: () => undefined,
    onEnded: () => undefined,
  });
  const engine = new FakeEngine();
  await controller.begin();
  controller.attachEngine(engine);
  controller.onLoadedMetadata();
  engine.paused = false;
  setInterval(() => engine.emit('data'), 1000);
  return {
    controller,
    engine,
    log,
    wait: (ms: number) => vi.advanceTimersByTimeAsync(ms),
  };
}

describe('ask, on Auto', () => {
  it('shows the prompt and sends nothing until the viewer answers', async () => {
    const ctx = await setup({ mode: 'ask' });
    await ctx.twoStalls();
    expect(ctx.log.replan).toHaveLength(0);
    expect(ctx.view().offer?.kind).toBe('prompt');
  });

  it('Lower sends the same replan as always, then offers the undo', async () => {
    const ctx = await setup({ mode: 'ask' });
    ctx.engine.bandwidthEstimate = 4_000_000;
    await ctx.twoStalls();
    ctx.controller.bufferingAnswer('lower');
    await ctx.wait(1);
    expect(ctx.log.replan).toHaveLength(1);
    expect(ctx.log.replan[0]).toMatchObject({
      operation: 'quality_change',
      quality_preference: 'auto',
      bandwidth_estimate_kbps: 7000,
      bandwidth_estimate_source: 'observed_rebuffer',
      observed_throughput_kbps: 4000,
    });
    expect(ctx.view().offer?.kind).toBe('undo');
  });

  it('Keep answers the title: no more prompts until the quality changes', async () => {
    const ctx = await setup({ mode: 'ask' });
    await ctx.twoStalls();
    ctx.controller.bufferingAnswer('keep');
    expect(ctx.view().offer).toBeNull();
    await ctx.wait(REOFFER_MIN_MS * 3);
    await ctx.twoStalls();
    expect(ctx.view().offer).toBeNull();
    expect(ctx.log.replan).toHaveLength(0);
    // A pick from the menu changes the quality, and with it the answer.
    await ctx.controller.qualityChange('720p');
    await ctx.wait(STARTUP_GRACE_MS + 1);
    ctx.controller.onPlaying();
    await ctx.wait(STARTUP_GRACE_MS + 1);
    await ctx.twoStalls();
    expect(ctx.view().offer?.kind).toBe('prompt');
  });

  it('a timeout starts over and offers again no sooner than 120 s after the prompt first showed', async () => {
    const ctx = await setup({ mode: 'ask' });
    await ctx.twoStalls();
    const id = ctx.view().offer!.id;
    ctx.controller.bufferingShown(id);
    await ctx.wait(15_000);
    ctx.controller.bufferingAnswer('expire');
    expect(ctx.view().offer).toBeNull();
    // History is gone: two more stalls inside the wait do nothing.
    await ctx.twoStalls();
    expect(ctx.view().offer).toBeNull();
    await ctx.wait(REOFFER_MIN_MS);
    await ctx.twoStalls();
    expect(ctx.view().offer?.kind).toBe('prompt');
  });

  it('a prompt that was not answered does not come back while it still shows', async () => {
    const ctx = await setup({ mode: 'ask' });
    await ctx.twoStalls();
    const first = ctx.view().offer;
    await ctx.wait(STARTUP_GRACE_MS);
    await ctx.twoStalls();
    expect(ctx.view().offer).toBe(first);
  });
});

describe('never', () => {
  it('only detects: no prompt, no replan, and the learned limit is ignored on start and replans', async () => {
    const ctx = await setup({ mode: 'never', feature: true });
    await ctx.twoStalls();
    ctx.controller.onWaiting();
    await ctx.wait(LONG_STALL_MS * 2);
    expect(ctx.view().offer).toBeNull();
    expect(ctx.log.replan).toHaveLength(0);
    expect(ctx.log.start[0]).toMatchObject({ learned_limit: 'ignore' });
    ctx.controller.onPlaying();
    await ctx.controller.trackChange({ audio: { id: 'file:1:audio:0', index: 0 } }, 'audio');
    expect(ctx.log.replan[0]).toMatchObject({ learned_limit: 'ignore' });
  });

  it('sends no learned-limit control without the feature', async () => {
    const ctx = await setup({ mode: 'never', feature: false });
    await ctx.controller.trackChange({ audio: { id: 'file:1:audio:0', index: 0 } }, 'audio');
    expect(ctx.log.start[0]).not.toHaveProperty('learned_limit');
    expect(ctx.log.replan[0]).not.toHaveProperty('learned_limit');
  });

  it('sends no learned-limit control in the other modes', async () => {
    for (const mode of ['always', 'ask'] as const) {
      const ctx = await setup({ mode });
      expect(ctx.log.start[0]).not.toHaveProperty('learned_limit');
      expect(ctx.log.start[0]).toMatchObject({
        client_features: ['playback_plan_v3', 'paused_timeout_v1', 'buffering_quality_v1'],
      });
    }
  });
});

describe('on a quality the viewer picked', () => {
  const picked: StartIntent = { kind: 'beginning', quality: '1080p' };

  it('asks first even in always mode, and Lower sends the next lower entry without an estimate', async () => {
    const ctx = await setup({
      intent: picked,
      mode: 'always',
      start: plan(1, 8000),
      replans: [plan(2, 4000)],
    });
    ctx.engine.bandwidthEstimate = 4_000_000;
    await ctx.twoStalls();
    expect(ctx.log.replan).toHaveLength(0);
    expect(ctx.view().offer?.kind).toBe('prompt');
    ctx.controller.bufferingAnswer('lower');
    await ctx.wait(1);
    expect(ctx.log.replan).toHaveLength(1);
    expect(ctx.log.replan[0]).toMatchObject({
      operation: 'quality_change',
      quality_preference: '720p',
    });
    for (const field of [
      'bandwidth_estimate_kbps',
      'bandwidth_estimate_source',
      'observed_throughput_kbps',
      'learned_limit',
    ]) {
      expect(ctx.log.replan[0]).not.toHaveProperty(field);
    }
    // Nothing was learned and nothing needs undoing: a notice, no undo pill.
    expect(ctx.view().offer).toBeNull();
    expect(ctx.view().notice?.kind).toBe('lowered');
  });

  it('asks in ask mode too, and says nothing is lower when the pick is the lowest rung', async () => {
    const ctx = await setup({
      intent: { kind: 'beginning', quality: '480p' },
      mode: 'ask',
      start: plan(1, 1500),
    });
    await ctx.twoStalls();
    expect(ctx.view().offer).toBeNull();
    expect(ctx.view().notice?.kind).toBe('cantLower');
    expect(ctx.log.replan).toHaveLength(0);
  });

  it('does not lower silently when the mode is never', async () => {
    const ctx = await setup({ intent: picked, mode: 'never', start: plan(1, 8000) });
    await ctx.twoStalls();
    expect(ctx.view().offer).toBeNull();
    expect(ctx.log.replan).toHaveLength(0);
  });
});

describe('Restore quality', () => {
  it('goes back to Auto with no estimate and clears the learned limit, and answers the title', async () => {
    const ctx = await setup({ feature: true });
    await ctx.twoStalls();
    expect(ctx.view().offer?.kind).toBe('undo');
    ctx.controller.bufferingAnswer('restore');
    await ctx.wait(1);
    expect(ctx.log.replan).toHaveLength(2);
    expect(ctx.log.replan[1]).toMatchObject({
      operation: 'quality_change',
      quality_preference: 'auto',
      learned_limit: 'clear',
    });
    for (const field of ['bandwidth_estimate_kbps', 'bandwidth_estimate_source']) {
      expect(ctx.log.replan[1]).not.toHaveProperty(field);
    }
    expect(ctx.view().offer).toBeNull();
    // The title is answered: more stalls lower nothing.
    await ctx.wait(STARTUP_GRACE_MS + 1);
    ctx.controller.onLoadedMetadata();
    ctx.controller.onPlaying();
    await ctx.wait(STARTUP_GRACE_MS + 1);
    await ctx.twoStalls();
    expect(ctx.log.replan).toHaveLength(2);
  });

  it('sends no learned-limit control without the feature', async () => {
    const ctx = await setup({ feature: false });
    await ctx.twoStalls();
    ctx.controller.bufferingAnswer('restore');
    await ctx.wait(1);
    expect(ctx.log.replan[1]).not.toHaveProperty('learned_limit');
  });

  it('hiding the undo pill (Back or the timer) does not answer the title', async () => {
    const ctx = await setup();
    await ctx.twoStalls();
    ctx.controller.bufferingAnswer('hide');
    expect(ctx.view().offer).toBeNull();
    // The lowered plan keeps buffering: it lowers again from its own bitrate.
    await ctx.wait(STARTUP_GRACE_MS + 1);
    ctx.controller.onLoadedMetadata();
    ctx.controller.onPlaying();
    await ctx.wait(STARTUP_GRACE_MS + 1);
    await ctx.twoStalls();
    expect(ctx.log.replan).toHaveLength(2);
    expect(ctx.log.replan[1]).toMatchObject({ bandwidth_estimate_kbps: 4200 });
  });
});

describe('the kept estimate', () => {
  const track = { audio: { id: 'file:1:audio:0', index: 0 } };

  it('is repeated by later Auto replans without a source', async () => {
    const ctx = await setup({ feature: true });
    await ctx.twoStalls();
    await ctx.controller.trackChange(track, 'audio');
    expect(ctx.log.replan[1]).toMatchObject({
      operation: 'track_change',
      bandwidth_estimate_kbps: 7000,
    });
    expect(ctx.log.replan[1]).not.toHaveProperty('bandwidth_estimate_source');
    expect(ctx.log.replan[1]).not.toHaveProperty('observed_throughput_kbps');
    // A replan the controller did not send took the undo pill away.
    expect(ctx.view().offer).toBeNull();
  });

  it('is dropped by Restore', async () => {
    const ctx = await setup({ feature: true });
    await ctx.twoStalls();
    ctx.controller.bufferingAnswer('restore');
    await ctx.wait(1);
    await ctx.controller.trackChange(track, 'audio');
    expect(ctx.log.replan.at(-1)).toMatchObject({ operation: 'track_change' });
    expect(ctx.log.replan.at(-1)).not.toHaveProperty('bandwidth_estimate_kbps');
  });

  it('is dropped by a quality the viewer picks, and a later Auto does not bring it back', async () => {
    const ctx = await setup();
    await ctx.twoStalls();
    await ctx.controller.qualityChange('720p');
    expect(ctx.log.replan[1]).not.toHaveProperty('bandwidth_estimate_kbps');
    await ctx.controller.qualityChange('auto');
    expect(ctx.log.replan[2]).not.toHaveProperty('bandwidth_estimate_kbps');
  });

  it('is not repeated on a picked quality', async () => {
    const ctx = await setup();
    await ctx.twoStalls();
    // A track change while the preference is no longer Auto carries no estimate.
    await ctx.controller.qualityChange('720p');
    await ctx.controller.trackChange(track, 'audio');
    expect(ctx.log.replan.at(-1)).not.toHaveProperty('bandwidth_estimate_kbps');
  });

  it('is dropped by a new start', async () => {
    const ctx = await setup({ replans: [plan(2, 6000)] });
    await ctx.twoStalls();
    await ctx.controller.start(0);
    expect(ctx.log.start[1]).not.toHaveProperty('bandwidth_estimate_kbps');
    await ctx.controller.trackChange(track, 'audio');
    expect(ctx.log.replan.at(-1)).not.toHaveProperty('bandwidth_estimate_kbps');
  });

  it('is dropped when the stepped-down plan does not play and the quality falls back', async () => {
    const ctx = await setup({ replans: [plan(2, 6000), plan(3, 6000)] });
    await ctx.twoStalls();
    // The lowered plan loaded anew and fails before its first frame: back to the quality before.
    await ctx.controller.onMediaError({ code: 3, message: 'decode' });
    const back = ctx.log.replan[1]!;
    expect(back).toMatchObject({ operation: 'quality_change', quality_preference: 'auto' });
    expect(back).not.toHaveProperty('bandwidth_estimate_kbps');
    await ctx.controller.trackChange(track, 'audio');
    expect(ctx.log.replan.at(-1)).not.toHaveProperty('bandwidth_estimate_kbps');
  });
});

describe('the bodies without any buffering event', () => {
  it('a start on Auto carries no buffering fields besides the feature', async () => {
    const ctx = await setup({ feature: true });
    const start = ctx.log.start[0]!;
    for (const field of [
      'bandwidth_estimate_kbps',
      'bandwidth_estimate_source',
      'observed_throughput_kbps',
      'learned_limit',
    ]) {
      expect(start).not.toHaveProperty(field);
    }
    expect(start).toMatchObject({
      client_features: ['playback_plan_v3', 'paused_timeout_v1', 'buffering_quality_v1'],
    });
  });
});

describe('the end of a seek', () => {
  it('counts the stalls after a seek into buffered data that raised no playing', async () => {
    const ctx = await setup();
    ctx.controller.onSeeking();
    ctx.engine.emit('seeked');
    await ctx.twoStalls();
    expect(ctx.log.replan).toHaveLength(1);
  });

  it('keeps the seek exemption at seeked while paused or without data for the next frame', async () => {
    const ctx = await setup();
    ctx.engine.hasFutureData = false;
    ctx.controller.onSeeking();
    ctx.engine.emit('seeked');
    ctx.controller.onWaiting();
    await ctx.wait(LONG_STALL_MS + 1000);
    expect(ctx.log.replan).toHaveLength(0);
    ctx.engine.hasFutureData = true;
    ctx.engine.paused = true;
    ctx.controller.onSeeking();
    ctx.engine.emit('seeked');
    ctx.engine.paused = false;
    ctx.controller.onPlaying();
    // paused at seeked: the exemption ended at the frame, so this wait counts, but only once.
    await ctx.stall(1500);
    expect(ctx.log.replan).toHaveLength(0);
  });
});

describe('an outage', () => {
  it('does not lower for a link that has gone silent, on direct play', async () => {
    const ctx = await setup();
    ctx.stopData();
    ctx.controller.onWaiting();
    await ctx.wait(LONG_STALL_MS + 2000);
    expect(ctx.log.replan).toHaveLength(0);
  });

  it('lowers when data keeps arriving during the wait', async () => {
    const ctx = await setup();
    ctx.controller.onWaiting();
    await ctx.wait(LONG_STALL_MS);
    expect(ctx.log.replan).toHaveLength(1);
  });

  it('times the wait again from the data that ends an outage', async () => {
    const ctx = await setup();
    ctx.stopData();
    ctx.controller.onWaiting();
    await ctx.wait(5000);
    ctx.engine.emit('data');
    // The link works again: data keeps arriving.
    setInterval(() => ctx.engine.emit('data'), 1000);
    await ctx.wait(LONG_STALL_MS - 1);
    expect(ctx.log.replan).toHaveLength(0);
    await ctx.wait(1);
    expect(ctx.log.replan).toHaveLength(1);
  });

  it('allows 15 s of silence on HLS before it is an outage', async () => {
    const ctx = await setup();
    ctx.stopData();
    ctx.engine.decoder = 'hlsjs';
    ctx.controller.onWaiting();
    await ctx.wait(LONG_STALL_MS);
    expect(ctx.log.replan).toHaveLength(1);
  });
});

describe('a renderer wait', () => {
  it('turns into a stall when the buffer runs down, and lowers 6 s after that', async () => {
    const ctx = await setup();
    ctx.engine.currentTime = 100;
    ctx.engine.buffered = [{ start: 0, end: 103 }];
    ctx.controller.onWaiting();
    ctx.engine.waiting = true;
    await ctx.wait(LONG_STALL_MS * 2);
    expect(ctx.log.replan).toHaveLength(0);
    ctx.engine.buffered = [{ start: 0, end: 100.5 }];
    await ctx.wait(500);
    expect(ctx.log.replan).toHaveLength(0);
    await ctx.wait(LONG_STALL_MS - 1);
    expect(ctx.log.replan).toHaveLength(0);
    await ctx.wait(1);
    expect(ctx.log.replan).toHaveLength(1);
  });
});

describe('a lowering that goes wrong', () => {
  it('takes a plan without degradation warnings as a lowering', async () => {
    const answer = {
      ...plan(2, 6000),
      degradation_warnings: undefined,
    } as unknown as S['PlaybackPlan'];
    const ctx = await setup({ replans: [answer] });
    await ctx.twoStalls();
    expect(ctx.view().offer?.kind).toBe('undo');
  });
});

describe('a growing buffered end is media data', () => {
  /** A direct-play wait at the end of the buffer; `grow` seconds are added every 500 ms. */
  async function waitAtBufferEnd(grow: number, options: Options = {}) {
    const ctx = await setup({ data: false, ...options });
    // Playing: the buffer's end is noted, then it grows up to the playhead (data the element never
    // announced) before the wait begins.
    ctx.engine.currentTime = 98;
    ctx.engine.buffered = [{ start: 0, end: 99 }];
    ctx.controller.onPlaying();
    await ctx.wait(1000);
    ctx.engine.currentTime = 100;
    let end = 100;
    ctx.engine.buffered = [{ start: 0, end }];
    ctx.controller.onWaiting();
    ctx.engine.waiting = true;
    const timer = setInterval(() => {
      end += grow;
      ctx.engine.buffered = [{ start: 0, end }];
    }, 500);
    return { ctx, timer, end: () => end };
  }

  it('lowers at 6 s when the buffer grows slowly, with no data events at all', async () => {
    const { ctx, timer } = await waitAtBufferEnd(0.05);
    await ctx.wait(LONG_STALL_MS - 1);
    expect(ctx.log.replan).toHaveLength(0);
    await ctx.wait(1);
    expect(ctx.log.replan).toHaveLength(1);
    clearInterval(timer);
  });

  it('is an outage at 4 s when the buffered end is frozen: nothing is lowered', async () => {
    const { ctx, timer } = await waitAtBufferEnd(0);
    await ctx.wait(LONG_STALL_MS + 3000);
    expect(ctx.log.replan).toHaveLength(0);
    clearInterval(timer);
  });

  /** Plays and stalls once at 100 s (a sample of the buffered end), then the playhead jumps. */
  async function sampledThenJumped() {
    const ctx = await setup({ data: false });
    ctx.engine.currentTime = 100;
    ctx.engine.buffered = [{ start: 0, end: 100.2 }];
    await ctx.stall(1500);
    ctx.engine.currentTime = 500;
    ctx.engine.buffered = [
      { start: 0, end: 100.2 },
      { start: 450, end: 500.2 },
    ];
    return ctx;
  }

  it('does not take the jump of the buffered end after a seek for data', async () => {
    const ctx = await sampledThenJumped();
    ctx.controller.onSeeking();
    ctx.engine.emit('seeked');
    ctx.controller.onWaiting();
    await ctx.wait(LONG_STALL_MS + 3000);
    expect(ctx.log.replan).toHaveLength(0);
  });

  it('does not take the jump of the buffered end under a new plan for data', async () => {
    const ctx = await sampledThenJumped();
    await ctx.controller.trackChange({ audio: { id: 'file:1:audio:0', index: 0 } }, 'audio');
    ctx.controller.onPlaying();
    ctx.engine.currentTime = 500;
    ctx.controller.onWaiting();
    await ctx.wait(LONG_STALL_MS + 3000);
    expect(ctx.log.replan.filter((b) => b.operation === 'quality_change')).toHaveLength(0);
  });

  it('stops sampling once playback runs again: growth meanwhile is data for the next wait', async () => {
    const ctx = await setup({ data: false });
    ctx.engine.currentTime = 100;
    ctx.engine.buffered = [{ start: 0, end: 100.2 }];
    ctx.controller.onWaiting();
    ctx.controller.onPlaying();
    ctx.engine.buffered = [{ start: 0, end: 105.5 }];
    await ctx.wait(5000);
    // Seen only now, the growth makes this wait a stall from its start, not an outage.
    ctx.controller.onWaiting();
    ctx.engine.waiting = true;
    await ctx.wait(3000);
    ctx.engine.emit('data');
    await ctx.wait(LONG_STALL_MS - 3000 - 1);
    expect(ctx.log.replan).toHaveLength(0);
    await ctx.wait(1);
    expect(ctx.log.replan).toHaveLength(1);
  });
});

describe('a Restore that meets a replan in flight', () => {
  const track = { audio: { id: 'file:1:audio:0', index: 0 } };
  const replans = [plan(2, 6000), plan(3, 6000), plan(4, 6000)];

  /** A track change is in flight, the undo pill is up and Restore is pressed. */
  async function pressed(options: Options = {}) {
    const ctx = await setup({ replans, ...options });
    await ctx.twoStalls();
    expect(ctx.view().offer?.kind).toBe('undo');
    let release = () => {};
    ctx.hold.next = new Promise<void>((resolve) => (release = resolve));
    const change = ctx.controller.trackChange(track, 'audio');
    await ctx.wait(1);
    ctx.controller.bufferingAnswer('restore');
    await ctx.wait(1);
    return { ctx, release, change };
  }

  it('is sent once the replan has ended, as the only quality_change after the lowering', async () => {
    const { ctx, release, change } = await pressed();
    expect(ctx.log.replan).toHaveLength(2);
    release();
    await change;
    ctx.controller.onLoadedMetadata();
    await ctx.wait(1);
    expect(ctx.log.replan).toHaveLength(3);
    const restore = ctx.log.replan[2]!;
    expect(restore).toMatchObject({
      operation: 'quality_change',
      quality_preference: 'auto',
      learned_limit: 'clear',
    });
    expect(restore).not.toHaveProperty('bandwidth_estimate_kbps');
    await ctx.wait(5000);
    expect(ctx.log.replan).toHaveLength(3);
  });

  it('is sent without learned_limit, still on Auto, when the server lacks the feature', async () => {
    const { ctx, release, change } = await pressed({ feature: false });
    release();
    await change;
    ctx.controller.onLoadedMetadata();
    await ctx.wait(1);
    expect(ctx.log.replan[2]).toMatchObject({
      operation: 'quality_change',
      quality_preference: 'auto',
    });
    expect(ctx.log.replan[2]).not.toHaveProperty('learned_limit');
  });

  it('waits for the seek that is owed to the load the replan started, then sends after it', async () => {
    const { ctx, release, change } = await pressed();
    ctx.engine.duration = 5400;
    // The seek target is the container origin plus the start: a position that drifts would move it.
    ctx.engine.autoAdvance = false;
    ctx.engine.currentTime = 0;
    await ctx.controller.seekTo(1234);
    release();
    await change;
    await ctx.wait(1);
    // The Restore would null the owed seek: it waits for the load's metadata.
    expect(ctx.log.replan).toHaveLength(2);
    ctx.engine.seeks.length = 0;
    ctx.controller.onLoadedMetadata();
    await ctx.wait(1);
    expect(ctx.engine.seeks).toEqual([1234]);
    expect(ctx.log.replan.map((b) => b.operation)).toEqual([
      'quality_change',
      'track_change',
      'quality_change',
    ]);
    expect(ctx.log.replan[2]).toMatchObject({ quality_preference: 'auto', learned_limit: 'clear' });
  });

  it('is not sent when the session was stopped meanwhile', async () => {
    const { ctx, release, change } = await pressed();
    void ctx.controller.stop();
    release();
    await change;
    await ctx.wait(5000);
    expect(ctx.log.replan).toHaveLength(2);
  });
});

describe('a pending Restore when the replan in flight ends without a session', () => {
  const track = { audio: { id: 'file:1:audio:0', index: 0 } };

  async function pendingOver(kind: 'gone' | 'ended' | 'terminal') {
    // Call 1 is the lowering, call 2 the track change that ends badly.
    const ctx = await setup({ replans: [plan(2, 6000)], replanKinds: { 2: kind } });
    await ctx.twoStalls();
    let release = () => {};
    ctx.hold.next = new Promise<void>((resolve) => (release = resolve));
    const change = ctx.controller.trackChange(track, 'audio');
    await ctx.wait(1);
    ctx.controller.bufferingAnswer('restore');
    await ctx.wait(1);
    release();
    await change;
    await ctx.wait(1000);
    return ctx;
  }

  it('gone: the session restarts once and no Restore is sent', async () => {
    const ctx = await pendingOver('gone');
    expect(ctx.log.replan).toHaveLength(2);
    expect(ctx.log.start).toHaveLength(2);
  });

  it('ended: the session ends once and no Restore is sent', async () => {
    const ctx = await pendingOver('ended');
    expect(ctx.log.replan).toHaveLength(2);
    expect(ctx.states.filter((state) => state.kind === 'error')).toHaveLength(1);
  });

  it('terminal: the screen fails once and no Restore is sent', async () => {
    const ctx = await pendingOver('terminal');
    expect(ctx.log.replan).toHaveLength(2);
    expect(ctx.states.filter((state) => state.kind === 'error')).toHaveLength(1);
  });
});

describe('the controller around the buffering controller', () => {
  it('a pause during a wait counts nothing', async () => {
    const ctx = await setup();
    ctx.controller.onWaiting();
    ctx.engine.paused = true;
    ctx.controller.onPause();
    await ctx.wait(8000);
    expect(ctx.log.replan).toHaveLength(0);
  });

  it('a media error ends the wait it came in: the wait after the recovery is no stall', async () => {
    const ctx = await setup();
    ctx.controller.onWaiting();
    await ctx.controller.onMediaError({ code: 3, message: 'decode' });
    await ctx.wait(8000);
    expect(ctx.log.replan.filter((b) => b.operation === 'quality_change')).toHaveLength(0);
  });

  it('nothing is lowered or reported after a stop, whatever the media still says', async () => {
    const ctx = await setup();
    ctx.controller.onWaiting();
    void ctx.controller.stop();
    const reported = ctx.log.progress.length;
    ctx.engine.emit('data');
    ctx.controller.onWaiting();
    await ctx.wait(60_000);
    expect(ctx.log.replan).toHaveLength(0);
    expect(ctx.log.progress).toHaveLength(reported);
  });

  it('a pick takes the offer away at once; an applied pick answers the title anew, a failed one does not', async () => {
    const ctx = await setup({ mode: 'ask', replanKinds: { 1: 'refused' } });
    await ctx.twoStalls();
    expect(ctx.view().offer?.kind).toBe('prompt');
    ctx.controller.bufferingAnswer('keep');
    // A failed pick (refused): the answer stays, and nothing is offered again.
    await ctx.controller.qualityChange('720p');
    await ctx.wait(10_001);
    await ctx.twoStalls();
    expect(ctx.view().offer).toBeNull();
    // An applied pick starts over: the prompt can come back.
    await ctx.controller.qualityChange('1080p');
    await ctx.wait(10_001);
    ctx.controller.onPlaying();
    await ctx.wait(10_001);
    await ctx.twoStalls();
    expect(ctx.view().offer?.kind).toBe('prompt');
  });

  it('a pick sent clears the offer before its answer arrives', async () => {
    const ctx = await setup({ mode: 'ask' });
    await ctx.twoStalls();
    let release = () => {};
    ctx.hold.next = new Promise<void>((resolve) => (release = resolve));
    const pick = ctx.controller.qualityChange('720p');
    await ctx.wait(1);
    expect(ctx.view().offer).toBeNull();
    release();
    await pick;
  });

  it('tells the screen nothing after the session was disposed', async () => {
    const ctx = await setup();
    let release = () => {};
    ctx.hold.next = new Promise<void>((resolve) => (release = resolve));
    await ctx.twoStalls();
    const shown = ctx.views.length;
    ctx.controller.dispose();
    release();
    await ctx.wait(1000);
    expect(ctx.views).toHaveLength(shown);
  });

  it('without a buffering dependency it runs always and does not claim the feature', async () => {
    const ctx = await setup({ noBufferingDep: true });
    expect(ctx.log.start[0]).toMatchObject({
      client_features: ['playback_plan_v3', 'paused_timeout_v1'],
    });
    expect(ctx.log.start[0]).not.toHaveProperty('learned_limit');
    await ctx.twoStalls();
    expect(ctx.log.replan[0]).toMatchObject({ bandwidth_estimate_kbps: 7000 });
    expect(ctx.log.replan[0]).not.toHaveProperty('bandwidth_estimate_source');
  });
});

describe('a session continued after a paused timeout', () => {
  /** The first session ends, the viewer continues, and the new video plays past the grace. */
  async function continued() {
    const ctx = await setup({ replanKinds: { 1: 'pausedTimeout' } });
    await ctx.controller.qualityChange('720p');
    expect(ctx.states.at(-1)?.kind).toBe('pausedTimeout');
    ctx.controller.attachEngine(null);
    await ctx.controller.continueAt(100);
    expect(ctx.log.start).toHaveLength(2);
    const engine = new FakeEngine();
    engine.autoAdvance = true;
    ctx.controller.attachEngine(engine);
    ctx.controller.onLoadedMetadata();
    engine.paused = false;
    ctx.controller.onPlaying();
    setInterval(() => engine.emit('data'), 1000);
    await ctx.wait(STARTUP_GRACE_MS + 1);
    return { ...ctx, engine };
  }

  it('lowers at 6 s of one stall, as a first session does', async () => {
    const ctx = await continued();
    ctx.controller.onWaiting();
    ctx.engine.waiting = true;
    await ctx.wait(LONG_STALL_MS - 1);
    expect(ctx.log.replan).toHaveLength(1);
    await ctx.wait(1);
    expect(ctx.log.replan).toHaveLength(2);
    expect(ctx.log.replan[1]).toMatchObject({ bandwidth_estimate_kbps: 7000 });
    expect(ctx.view().offer?.kind).toBe('undo');
  });

  it('counts a stall after a seek into buffered data again', async () => {
    const ctx = await continued();
    ctx.controller.onSeeking();
    ctx.engine.emit('seeked');
    ctx.controller.onWaiting();
    ctx.engine.waiting = true;
    await ctx.wait(LONG_STALL_MS);
    expect(ctx.log.replan).toHaveLength(2);
    expect(ctx.view().offer?.kind).toBe('undo');
  });
});

describe('a pending Restore, by how the replan in flight ends', () => {
  const track = { audio: { id: 'file:1:audio:0', index: 0 } };

  /** The undo pill is up, a track change is held, Restore is pressed; the held replan is returned. */
  async function pressed(options: Options = {}) {
    const ctx = await setup(options);
    await ctx.twoStalls();
    let release = () => {};
    ctx.hold.next = new Promise<void>((resolve) => (release = resolve));
    const change = ctx.controller.trackChange(track, 'audio');
    await ctx.wait(1);
    ctx.controller.bufferingAnswer('restore');
    await ctx.wait(1);
    return { ctx, release, change };
  }
  const restores = (ctx: Awaited<ReturnType<typeof setup>>) =>
    ctx.log.replan.filter((b) => b.operation === 'quality_change' && b.learned_limit === 'clear');

  it.each(['refused', 'transient'] as const)(
    'is still sent once behind a replan that ended %s',
    async (kind) => {
      const { ctx, release, change } = await pressed({
        replans: [plan(2, 6000), plan(3, 6000)],
        replanKinds: { 2: kind },
      });
      ctx.controller.onLoadedMetadata();
      release();
      await change;
      await ctx.wait(1000);
      expect(restores(ctx)).toHaveLength(1);
      expect(ctx.log.replan).toHaveLength(3);
    },
  );

  it.each(['refused', 'transient'] as const)(
    'waits for the load of the reconnect when the player failed behind a replan that ended %s',
    async (kind) => {
      const { ctx, release, change } = await pressed({
        replans: [plan(2, 6000), plan(3, 6000), plan(4, 6000)],
        replanKinds: { 2: kind },
      });
      ctx.controller.onPlaying();
      await ctx.controller.onMediaError({ code: 2, message: 'net' });
      release();
      await change;
      await ctx.wait(2000);
      // Sent earlier, it would load the video once for itself and once more for the reconnect.
      expect(ctx.log.replan.map((b) => b.operation)).toEqual([
        'quality_change',
        'track_change',
        'track_change',
      ]);
      ctx.controller.onLoadedMetadata();
      await ctx.wait(1);
      expect(restores(ctx)).toHaveLength(1);
      expect(ctx.log.replan).toHaveLength(4);
    },
  );

  it('is not sent behind a replan that ended in a loop', async () => {
    // Plan 2 plays when the recovery is asked for: bringing the failed plan back is a loop.
    const ctx = await setup({ replans: [plan(2, 6000), plan(2, 6000)] });
    await ctx.twoStalls();
    let release = () => {};
    ctx.hold.next = new Promise<void>((resolve) => (release = resolve));
    const recovery = ctx.controller.replan('failure_recovery', {
      failure: { classification: 'transport_stall' },
    });
    await ctx.wait(1);
    ctx.controller.bufferingAnswer('restore');
    await ctx.wait(1);
    release();
    expect((await recovery).kind).toBe('loop');
    await ctx.wait(1000);
    expect(restores(ctx)).toHaveLength(0);
  });

  it('is dropped by a new start, and not sent when the replan then ends', async () => {
    const { ctx, release, change } = await pressed();
    await ctx.controller.start(0);
    release();
    await change;
    await ctx.wait(1000);
    expect(restores(ctx)).toHaveLength(0);
  });

  it('a lowering that meets a running replan is busy and queues nothing', async () => {
    const ctx = await setup();
    let release = () => {};
    ctx.hold.next = new Promise<void>((resolve) => (release = resolve));
    const change = ctx.controller.trackChange(track, 'audio');
    await ctx.wait(1);
    const replanner = (
      ctx.controller as unknown as {
        replanner: {
          qualityChange(
            label: string,
            extra: { lowering: { estimateKbps: number; observedKbps: null } },
          ): Promise<{ kind: string }>;
        };
      }
    ).replanner;
    const answer = await replanner.qualityChange('auto', {
      lowering: { estimateKbps: 7000, observedKbps: null },
    });
    expect(answer.kind).toBe('busy');
    release();
    await change;
    await ctx.wait(1000);
    expect(ctx.log.replan.map((b) => b.operation)).toEqual(['track_change']);
  });
});

describe('the controller, with its real manager, in the hard cases', () => {
  const track = { audio: { id: 'file:1:audio:0', index: 0 } };
  const ops = (ctx: Awaited<ReturnType<typeof setup>>) => ctx.log.replan.map((b) => b.operation);
  /** `ms` of waiting with media data arriving every second. */
  async function feed(ctx: Awaited<ReturnType<typeof setup>>, ms: number) {
    for (let left = ms; left > 0; left -= 1000) {
      ctx.engine.emit('data');
      await ctx.wait(Math.min(1000, left));
    }
  }

  it('a failed pick leaves a long stall to the check at its end: the lowering follows at once', async () => {
    const ctx = await setup({ replanKinds: { 1: 'refused' } });
    let release = () => {};
    ctx.hold.next = new Promise<void>((resolve) => (release = resolve));
    const pick = ctx.controller.qualityChange('720p');
    await ctx.wait(1);
    ctx.controller.onWaiting();
    await feed(ctx, 7000);
    expect(ops(ctx)).toEqual(['quality_change']);
    release();
    await pick;
    await ctx.wait(1);
    expect(ops(ctx)).toEqual(['quality_change', 'quality_change']);
    expect(ctx.log.replan[1]).toMatchObject({
      quality_preference: 'auto',
      bandwidth_estimate_kbps: 7000,
    });
  });

  it('a trigger during another replan is held, and the history is still there afterwards', async () => {
    const ctx = await setup();
    let release = () => {};
    ctx.hold.next = new Promise<void>((resolve) => (release = resolve));
    const change = ctx.controller.trackChange(track, 'audio');
    await ctx.wait(1);
    await ctx.twoStalls();
    expect(ops(ctx)).toEqual(['track_change']);
    release();
    await change;
    // The replan's plan started over: its frame, its grace, and then a fresh pair of stalls.
    ctx.controller.onPlaying();
    await ctx.wait(10_001);
    await ctx.twoStalls();
    expect(ops(ctx)).toEqual(['track_change', 'quality_change']);
  });

  it('stalls during a reconnect do not count, and do not pair with one after it', async () => {
    const ctx = await setup({ replanKinds: { 1: 'transient' } });
    let release = () => {};
    // The reconnect's first retry (after 1 s) is held: the reconnect runs meanwhile.
    ctx.hold.next = new Promise<void>((resolve) => (release = resolve));
    void ctx.controller.onMediaError({ code: 2, message: 'network' });
    await ctx.wait(1500);
    await ctx.twoStalls();
    release();
    await ctx.wait(10_000);
    // The retry was transient, the next one applies: the reconnect is over.
    await ctx.stall(1500);
    expect(ops(ctx).filter((o) => o === 'quality_change')).toHaveLength(0);
  });

  it('stalls in the pause between two retries of a reconnect are not counted', async () => {
    const ctx = await setup({ replanKinds: { 1: 'transient', 2: 'transient' } });
    void ctx.controller.onMediaError({ code: 2, message: 'network' });
    // Retries at 1 s and 3 s answer transient; the next is at 7 s. Three stalls fit between:
    // the media error's interruption absorbs the first, so two more are a pair.
    await ctx.wait(3100);
    for (let i = 0; i < 3; i += 1) {
      await ctx.stall(1000);
      await ctx.wait(200);
    }
    expect(ops(ctx).filter((o) => o === 'quality_change')).toHaveLength(0);
  });

  it('a lost connection in the middle of a stall does not leave the stall to be counted', async () => {
    const ctx = await setup({
      replanKinds: { 1: 'transient', 2: 'transient', 3: 'transient' },
    });
    ctx.controller.onWaiting();
    await feed(ctx, 500);
    void ctx.controller.onMediaError({ code: 2, message: 'network' });
    // Retries at 1, 3 and 7 s fail; a frame plays after 7 s of waiting.
    await feed(ctx, 7000);
    ctx.controller.onPlaying();
    await ctx.wait(1);
    await ctx.stall(1500);
    await ctx.wait(30_000);
    expect(ops(ctx).filter((o) => o === 'quality_change')).toHaveLength(0);
  });

  it('a lowering that finishes after stop() shows nothing', async () => {
    const ctx = await setup();
    let release = () => {};
    ctx.hold.next = new Promise<void>((resolve) => (release = resolve));
    await ctx.twoStalls();
    const shown = ctx.views.length;
    void ctx.controller.stop();
    release();
    await ctx.wait(1000);
    expect(ctx.views).toHaveLength(shown);
  });

  it('an answer after dispose tells the screen nothing', async () => {
    const ctx = await setup({ mode: 'ask' });
    await ctx.twoStalls();
    expect(ctx.view().offer?.kind).toBe('prompt');
    const shown = ctx.views.length;
    ctx.controller.dispose();
    ctx.controller.bufferingAnswer('keep');
    expect(ctx.views).toHaveLength(shown);
  });
});

describe('a seek and a Restore asked while a failure recovery is in flight', () => {
  /** On a stream that is not seekable, a seek needs a replan of its own (and with it a load). */
  const fixed: Partial<S['PlaybackPlan']> = {
    timeline: { ...playbackPlan().timeline, can_seek_anywhere: false },
  };

  /**
   * The lowered stream (load 2) plays at 77 s and its decoder fails. The failure recovery is in
   * flight when the viewer asks for `asked`, and then ends as `kind`. With `failsAgain`, the
   * same load reports a second error before that.
   */
  async function recovering(
    kind: 'transient' | 'refused' | 'terminal' | 'gone' | 'applied',
    asked: { seek?: number; restore?: boolean; failsAgain?: boolean },
    extra: Partial<S['PlaybackPlan']> = {},
    later: Options['replanKinds'] = {},
  ) {
    const ctx = await setup({
      replans: [2, 3, 4, 5, 6].map((n) => plan(n, 6000, extra)),
      replanKinds: kind === 'applied' ? later : { ...later, 2: kind },
    });
    await ctx.twoStalls();
    ctx.engine.autoAdvance = false;
    ctx.engine.duration = 5400;
    /** The current load shows its metadata: a new element at its own 0. */
    const metadata = async () => {
      ctx.engine.currentTime = 0;
      ctx.engine.seeks.length = 0;
      ctx.controller.onLoadedMetadata();
      await ctx.wait(0);
    };
    await metadata();
    ctx.engine.currentTime = 77;
    ctx.controller.onPlaying();
    let release = () => {};
    ctx.hold.next = new Promise<void>((resolve) => (release = resolve));
    void ctx.controller.onMediaError({ code: 3, message: 'decode' });
    await ctx.wait(0);
    if (asked.failsAgain) void ctx.controller.onMediaError({ code: 4, message: 'again' });
    if (asked.seek !== undefined) void ctx.controller.seekTo(asked.seek);
    if (asked.restore) ctx.controller.bufferingAnswer('restore');
    release();
    await ctx.wait(2000);
    return {
      ...ctx,
      metadata,
      /** What was sent after the lowering, a Restore by its name. */
      sent: () =>
        ctx.log.replan.slice(1).map((b) => (b.learned_limit === 'clear' ? 'restore' : b.operation)),
      /** The loads after the lowered one. */
      loads: () =>
        new Set(ctx.states.flatMap((s) => (s.kind === 'ready' && s.loadId > 2 ? [s.loadId] : [])))
          .size,
    };
  }

  it('transient: the Restore waits for the load of the reconnect', async () => {
    const t = await recovering('transient', { restore: true });
    expect(t.sent()).toEqual(['failure_recovery', 'track_change']);
    expect(t.loads()).toBe(1);
    await t.metadata();
    expect(t.sent()).toEqual(['failure_recovery', 'track_change', 'restore']);
    expect(t.log.replan.at(-1)).toMatchObject({ position_seconds: 77 });
  });

  it('transient: the Restore also waits when the dead load reported a second error', async () => {
    const t = await recovering('transient', { restore: true, failsAgain: true });
    expect(t.sent()).toEqual(['failure_recovery', 'track_change']);
    expect(t.loads()).toBe(1);
    await t.metadata();
    expect(t.sent()).toEqual(['failure_recovery', 'track_change', 'restore']);
    expect(t.log.replan.at(-1)).toMatchObject({ position_seconds: 77 });
  });

  it.each([
    ['on a seekable stream', {}],
    ['on a stream that needs the server to seek', fixed],
  ])('transient: the reconnect asks for the target of the seek, %s', async (_name, extra) => {
    const t = await recovering('transient', { seek: 300 }, extra);
    expect(t.engine.seeks).toEqual([]);
    expect(t.sent()).toEqual(['failure_recovery', 'track_change']);
    expect(t.log.replan.at(-1)).toMatchObject({ position_seconds: 300 });
    expect(t.loads()).toBe(1);
    await t.metadata();
    expect(t.engine.seeks).toEqual(extra === fixed ? [] : [300]);
    // Nor is the server asked a second time.
    expect(t.sent()).toEqual(['failure_recovery', 'track_change']);
  });

  it('transient: with both, the reconnect and then the Restore ask for the target of the seek', async () => {
    const t = await recovering('transient', { seek: 300, restore: true });
    expect(t.engine.seeks).toEqual([]);
    expect(t.sent()).toEqual(['failure_recovery', 'track_change']);
    expect(t.log.replan.at(-1)).toMatchObject({ position_seconds: 300 });
    expect(t.loads()).toBe(1);
    await t.metadata();
    expect(t.engine.seeks).toEqual([300]);
    expect(t.sent()).toEqual(['failure_recovery', 'track_change', 'restore']);
    expect(t.log.replan.at(-1)).toMatchObject({ position_seconds: 300 });
  });

  it('transient: after a seek past the end, the reconnect and the Restore ask for the end', async () => {
    const t = await recovering('transient', { seek: 99_999, restore: true });
    expect(t.log.replan.at(-1)).toMatchObject({ position_seconds: 5400 });
    await t.metadata();
    expect(t.sent()).toEqual(['failure_recovery', 'track_change', 'restore']);
    expect(t.log.replan.at(-1)).toMatchObject({ position_seconds: 5400 });
  });

  it.each(['transient', 'refused'] as const)(
    'the Restore also waits when the way back from a lowering that did not play is %s',
    async (kind) => {
      const ctx = await setup({
        replans: [2, 3, 4, 5].map((n) => plan(n, 6000)),
        replanKinds: { 2: kind },
      });
      await ctx.twoStalls();
      let release = () => {};
      ctx.hold.next = new Promise<void>((resolve) => (release = resolve));
      // The lowered load fails before its first frame: back to the quality before it.
      void ctx.controller.onMediaError({ code: 3, message: 'decode' });
      await ctx.wait(0);
      ctx.controller.bufferingAnswer('restore');
      release();
      await ctx.wait(0);
      const operations = () => ctx.log.replan.map((b) => b.operation);
      // Sent earlier, it would take the place of the failure recovery.
      expect(operations()).toEqual(['quality_change', 'quality_change', 'failure_recovery']);
      ctx.controller.onLoadedMetadata();
      await ctx.wait(0);
      expect(operations().slice(3)).toEqual(['quality_change']);
      expect(ctx.log.replan[3]).toMatchObject({ learned_limit: 'clear' });
    },
  );

  it('gone: the session starts anew once, at the target of the seek and without the Restore', async () => {
    const t = await recovering('gone', { seek: 300, restore: true });
    expect(t.log.start).toHaveLength(2);
    expect(t.log.start[1]).toMatchObject({ start_position: 300 });
    await t.metadata();
    expect(t.engine.seeks).toEqual([]);
    expect(t.sent()).toEqual(['failure_recovery']);
    expect(t.loads()).toBe(1);
    // Nor do they come back behind a later replan.
    await t.controller.trackChange({ audio: { id: 'file:1:audio:0', index: 0 } }, 'audio');
    await t.metadata();
    expect(t.engine.seeks).toEqual([]);
    expect(t.sent()).toEqual(['failure_recovery', 'track_change']);
  });

  it('applied: both wait for the load the recovery brought', async () => {
    const t = await recovering('applied', { seek: 300, restore: true });
    expect(t.sent()).toEqual(['failure_recovery']);
    await t.metadata();
    expect(t.engine.seeks).toEqual([300]);
    expect(t.sent()).toEqual(['failure_recovery', 'restore']);
    expect(t.log.replan.at(-1)).toMatchObject({ position_seconds: 300 });
  });

  it('applied: a Restore alone waits for the load the recovery brought', async () => {
    const t = await recovering('applied', { restore: true });
    expect(t.sent()).toEqual(['failure_recovery']);
    expect(t.loads()).toBe(1);
    await t.metadata();
    expect(t.sent()).toEqual(['failure_recovery', 'restore']);
  });

  it.each([
    ['the recovery', 'applied', 'applied', {}],
    ['the recovery', 'applied', 'refused', { 3: 'refused' }],
    ['the reconnect', 'transient', 'applied', {}],
    ['the reconnect', 'transient', 'refused', { 4: 'refused' }],
  ] as const)(
    'on the load of %s (%s), a track change that is %s before the metadata does not release the Restore',
    async (_name, kind, _answer, later) => {
      const t = await recovering(kind, { restore: true }, {}, later);
      const before = t.sent();
      await t.controller.trackChange({ audio: { id: 'file:1:audio:0', index: 0 } }, 'audio');
      await t.wait(0);
      expect(t.sent()).toEqual([...before, 'track_change']);
      await t.metadata();
      expect(t.sent()).toEqual([...before, 'track_change', 'restore']);
      expect(t.log.replan.at(-1)).toMatchObject({ position_seconds: 77 });
    },
  );

  it.each([
    ['refused', 'a Restore', { restore: true }, {}],
    ['refused', 'a seek', { seek: 300 }, {}],
    ['refused', 'a seek that needs the server', { seek: 300 }, fixed],
    ['refused', 'both', { seek: 300, restore: true }, {}],
    ['terminal', 'both', { seek: 300, restore: true }, {}],
  ] as const)('%s: the error stays and %s is dropped', async (kind, _name, asked, extra) => {
    const t = await recovering(kind, asked, extra);
    expect(t.engine.seeks).toEqual([]);
    expect(t.sent()).toEqual(['failure_recovery']);
    expect(t.states.at(-1)?.kind).toBe('error');
    // The element is still there until the screen took it away: a late event of it sends nothing.
    await t.metadata();
    expect(t.sent()).toEqual(['failure_recovery']);
    expect(t.loads()).toBe(0);
  });
});

describe('a seek that waits for the metadata of a load', () => {
  const track = { audio: { id: 'file:1:audio:0', index: 0 } };
  /** On a stream that is not seekable, a seek needs a replan of its own (and with it a load). */
  const fixed: Partial<S['PlaybackPlan']> = {
    timeline: { ...playbackPlan().timeline, can_seek_anywhere: false },
  };
  const DECODE = { code: 3, message: 'decode' };
  const NETWORK = { code: 2, message: 'net' };

  /**
   * Playing at 77 s, a track change (or, with `lowered`, the lowering) brings load 2, and the
   * viewer seeks to 300 before it shows its metadata. `kinds` are the answers to the replans after
   * that change; the ones it does not name are applied.
   */
  async function owing(
    kinds: Options['replanKinds'] = {},
    options: { extra?: Partial<S['PlaybackPlan']>; lowered?: boolean; seek?: number } = {},
  ) {
    const ctx = await setup({
      replans: [2, 3, 4, 5, 6].map((n) => plan(n, 6000, options.extra)),
      replanKinds: Object.fromEntries(Object.entries(kinds).map(([n, kind]) => [+n + 1, kind])),
    });
    ctx.engine.duration = 5400;
    ctx.engine.autoAdvance = false;
    ctx.engine.currentTime = 77;
    if (options.lowered) await ctx.twoStalls();
    else await ctx.controller.trackChange(track, 'audio');
    await ctx.controller.seekTo(options.seek ?? 300);
    return {
      ...ctx,
      /** The current load shows its metadata: a new element at its own 0. */
      metadata: async () => {
        ctx.engine.currentTime = 0;
        ctx.engine.seeks.length = 0;
        ctx.controller.onLoadedMetadata();
        await ctx.wait(0);
      },
      /** What was sent after the change that brought load 2, with the position it named. */
      sent: () => ctx.log.replan.slice(1).map((b) => [b.operation, b.position_seconds]),
      loadId: () => ctx.states.reduce((id, s) => (s.kind === 'ready' ? s.loadId : id), 0),
    };
  }

  describe('and the load fails before that', () => {
    it.each([
      ['a decoder failure', DECODE, {}, [['failure_recovery', 300]]],
      [
        'a decoder failure, recovered by the reconnect',
        DECODE,
        { 1: 'transient', 2: 'transient' },
        [
          ['failure_recovery', 300],
          ['track_change', 300],
          ['track_change', 300],
        ],
      ],
      ['a network failure', NETWORK, {}, [['failure_recovery', 300]]],
      [
        'a network failure, recovered by the reconnect',
        NETWORK,
        { 1: 'transient' },
        [
          ['failure_recovery', 300],
          ['track_change', 300],
        ],
      ],
      ['no metadata in time', null, {}, [['failure_recovery', 300]]],
    ] as const)(
      '%s: every request asks for the target, and the seek is taken on their load',
      async (...row) => {
        const [, failure, kinds, sent] = row;
        const t = await owing(kinds);
        if (failure) void t.controller.onMediaError(failure);
        else await t.wait(METADATA_TIMEOUT_MS);
        await t.wait(4000);
        expect(t.sent()).toEqual(sent);
        expect(t.loadId()).toBe(3);
        expect(t.engine.seeks).toEqual([]);
        await t.metadata();
        expect(t.engine.seeks).toEqual([300]);
        expect(t.sent()).toEqual(sent);
      },
    );

    it.each([
      ['applied', {}, [['quality_change', 300]]],
      [
        'refused',
        { 1: 'refused' },
        [
          ['quality_change', 300],
          ['failure_recovery', 300],
        ],
      ],
    ] as const)(
      'the way back from a lowering that did not play is %s: it asks for the target, and the seek is taken on its load',
      async (_name, kinds, sent) => {
        const t = await owing(kinds, { lowered: true });
        void t.controller.onMediaError(DECODE);
        await t.wait(0);
        expect(t.sent()).toEqual(sent);
        await t.metadata();
        expect(t.engine.seeks).toEqual([300]);
      },
    );

    it('goes on to the next load when the recovered one fails too', async () => {
      const t = await owing();
      void t.controller.onMediaError(DECODE);
      await t.wait(0);
      void t.controller.onMediaError(DECODE);
      await t.wait(0);
      expect(t.loadId()).toBe(4);
      await t.metadata();
      expect(t.engine.seeks).toEqual([300]);
      // Taken once: the load after that starts where its plan says.
      await t.controller.trackChange(track, 'audio');
      await t.metadata();
      expect(t.engine.seeks).toEqual([]);
    });

    it('asks the server once on a stream only it can seek: with the recovery', async () => {
      const t = await owing({}, { extra: fixed });
      void t.controller.onMediaError(DECODE);
      await t.wait(0);
      await t.metadata();
      expect(t.engine.seeks).toEqual([]);
      expect(t.sent()).toEqual([['failure_recovery', 300]]);
    });

    it('a later seek during the recovery replaces it', async () => {
      const t = await owing();
      void t.controller.onMediaError(DECODE);
      void t.controller.seekTo(400);
      await t.wait(0);
      await t.metadata();
      expect(t.engine.seeks).toEqual([400]);
    });

    it.each(['track', 'quality'] as const)(
      'a %s change the viewer asks for between two retries starts there',
      async (kind) => {
        const t = await owing({ 1: 'transient' });
        void t.controller.onMediaError(DECODE);
        await t.wait(10);
        if (kind === 'track') await t.controller.trackChange(track, 'audio');
        else await t.controller.qualityChange('720p');
        // And so does the reconnect that goes on.
        await t.wait(1000);
        expect(t.sent()).toEqual([
          ['failure_recovery', 300],
          [`${kind}_change`, 300],
          ['track_change', 300],
        ]);
        expect(t.loadId()).toBe(4);
        await t.metadata();
        expect(t.engine.seeks).toEqual([300]);
      },
    );

    it.each([
      ['while the recovery is asked for', 0],
      ['between two retries', 1000],
    ])('late metadata of the lost load %s does not use it up', async (_name, after) => {
      const t = await owing({ 1: 'transient', 2: 'transient' });
      let release = () => {};
      t.hold.next = new Promise<void>((resolve) => (release = resolve));
      await t.wait(METADATA_TIMEOUT_MS);
      if (after > 0) release();
      await t.wait(after);
      await t.metadata();
      release();
      await t.wait(4000);
      expect(t.engine.seeks).toEqual([]);
      expect(t.loadId()).toBe(3);
      await t.metadata();
      expect(t.engine.seeks).toEqual([300]);
    });

    it('a session that starts anew starts there', async () => {
      const t = await owing({ 1: 'gone' });
      void t.controller.onMediaError(DECODE);
      await t.wait(0);
      expect(t.log.start[1]).toMatchObject({ start_position: 300 });
      await t.metadata();
      expect(t.engine.seeks).toEqual([]);
    });

    it.each(['refused', 'terminal'] as const)('%s: the error stays and drops it', async (kind) => {
      const t = await owing({ 1: kind });
      void t.controller.onMediaError(DECODE);
      await t.wait(0);
      expect(t.states.at(-1)?.kind).toBe('error');
      await t.metadata();
      expect(t.engine.seeks).toEqual([]);
    });
  });

  it('is a start seek all the same while the server is asked for the position', async () => {
    const timeline = { ...fixed.timeline!, player_start_seconds: 77 };
    const t = await owing({}, { extra: { timeline } });
    await t.metadata();
    expect(t.engine.seeks).toEqual([77]);
    expect(t.sent()).toEqual([['seek_reanchor', 300]]);
  });

  it('goes to the end of the player when the media is longer than the source says', async () => {
    const t = await owing({}, { seek: 99_999 });
    t.engine.duration = 5400.5;
    await t.metadata();
    expect(t.engine.seeks).toEqual([5400.5]);
    // The server is told a position the source has.
    await t.controller.trackChange(track, 'audio');
    expect(t.sent()).toEqual([['track_change', 5400]]);
  });

  describe('and Restore is pressed after it, on the lowered load', () => {
    it('the Restore goes out at once, at the target', async () => {
      const t = await owing({}, { lowered: true });
      t.controller.bufferingAnswer('restore');
      await t.wait(0);
      expect(t.sent()).toEqual([['quality_change', 300]]);
      expect(t.log.replan.at(-1)).toMatchObject({ learned_limit: 'clear' });
      await t.metadata();
      expect(t.engine.seeks).toEqual([300]);
      expect(t.sent()).toHaveLength(1);
    });

    it('a failure of the lowered load while the Restore is out changes nothing', async () => {
      const t = await owing({}, { lowered: true });
      t.controller.bufferingAnswer('restore');
      void t.controller.onMediaError(DECODE);
      await t.wait(0);
      await t.metadata();
      expect(t.engine.seeks).toEqual([300]);
      expect(t.sent()).toEqual([['quality_change', 300]]);
      expect(t.log.replan.at(-1)).toMatchObject({ learned_limit: 'clear' });
    });

    it('the Restore is the one request on a stream only the server can seek', async () => {
      const t = await owing({}, { lowered: true, extra: fixed });
      t.controller.bufferingAnswer('restore');
      await t.metadata();
      expect(t.engine.seeks).toEqual([]);
      expect(t.sent()).toEqual([['quality_change', 300]]);
    });

    it('a refused Restore leaves the seek to the load that is there', async () => {
      const t = await owing({ 1: 'refused' }, { lowered: true });
      t.controller.bufferingAnswer('restore');
      await t.metadata();
      expect(t.engine.seeks).toEqual([300]);
    });
  });

  describe('is the position from then on, before a frame has played', () => {
    async function taken(...args: Parameters<typeof owing>) {
      const t = await owing(...args);
      await t.metadata();
      return t;
    }

    it('for a failure recovery, and the reconnect it leads to', async () => {
      const t = await taken({ 1: 'transient' });
      expect(t.engine.seeks).toEqual([300]);
      void t.controller.onMediaError(DECODE);
      await t.wait(1000);
      expect(t.sent()).toEqual([
        ['failure_recovery', 300],
        ['track_change', 300],
      ]);
    });

    it('for the way back from a lowering that did not play', async () => {
      const t = await taken({}, { lowered: true });
      void t.controller.onMediaError(DECODE);
      await t.wait(0);
      expect(t.sent()).toEqual([['quality_change', 300]]);
    });

    it('for a track change, a quality change and a new session', async () => {
      const a = await taken();
      await a.controller.trackChange(track, 'audio');
      expect(a.sent()).toEqual([['track_change', 300]]);
      const b = await taken();
      await b.controller.qualityChange('720p');
      expect(b.sent()).toEqual([['quality_change', 300]]);
      const c = await taken({ 1: 'gone' });
      await c.controller.trackChange(track, 'audio');
      expect(c.log.start[1]).toMatchObject({ start_position: 300 });
    });

    it('for a progress report', async () => {
      const t = await taken();
      t.controller.onPause();
      expect(t.log.progress.at(-1)).toMatchObject({ position: 300, is_paused: true });
    });

    it('inside the source when the seek went past its end', async () => {
      const t = await taken({}, { seek: 99_999 });
      await t.controller.trackChange(track, 'audio');
      expect(t.sent()).toEqual([['track_change', 5400]]);
    });

    it('or the target of the next seek the player takes', async () => {
      const t = await taken();
      await t.controller.seekTo(400);
      expect(t.engine.seeks).toEqual([300, 400]);
      await t.controller.trackChange(track, 'audio');
      expect(t.sent()).toEqual([['track_change', 400]]);
    });

    it('on the source timeline, where the player can go', async () => {
      const timeline = { ...playbackPlan().timeline, timeline_offset_seconds: 60 };
      const t = await taken({}, { extra: { timeline } });
      await t.controller.seekTo(400);
      expect(t.engine.seeks).toEqual([240, 340]);
      await t.controller.trackChange(track, 'audio');
      // This player's own times run from 7 to 5000: the source up to 5053.
      t.engine.currentTime = 7;
      t.controller.onLoadedMetadata();
      t.engine.duration = 5000;
      await t.controller.seekTo(5300);
      await t.controller.trackChange(track, 'audio');
      expect(t.sent()).toEqual([
        ['track_change', 400],
        ['track_change', 5053],
      ]);
    });

    it('for a seek inside the range the player has, on a stream the server seeks', async () => {
      const t = await taken({}, { extra: fixed, seek: 10 });
      await t.metadata();
      t.engine.seekable = [{ start: 0, end: 600 }];
      await t.controller.seekTo(400);
      await t.controller.trackChange(track, 'audio');
      expect(t.sent()).toEqual([
        ['seek_reanchor', 10],
        ['track_change', 400],
      ]);
    });

    it('until a frame plays: then the player says where it is', async () => {
      const t = await taken();
      t.engine.currentTime = 310;
      t.controller.onPlaying();
      await t.controller.trackChange(track, 'audio');
      expect(t.sent()).toEqual([['track_change', 310]]);
    });

    describe('when the server has to seek', () => {
      /** The metadata sent the seek_reanchor, and its answer is still out. */
      async function reanchoring(kinds: Options['replanKinds'] = {}) {
        const t = await owing(kinds, { extra: fixed });
        let release = () => {};
        t.hold.next = new Promise<void>((resolve) => (release = resolve));
        await t.metadata();
        expect(t.sent()).toEqual([['seek_reanchor', 300]]);
        return { ...t, release };
      }

      it('but not for a progress report while the server is asked', async () => {
        const t = await reanchoring();
        t.controller.onPause();
        expect(t.log.progress.at(-1)).toMatchObject({ position: 77 });
      });

      it('for the recovery of a load that failed while the server was asked', async () => {
        const t = await reanchoring({ 1: 'transient' });
        void t.controller.onMediaError(DECODE);
        t.release();
        await t.wait(0);
        expect(t.sent().slice(1)).toEqual([['failure_recovery', 300]]);
      });

      it.each([
        ['applied', {}, 300],
        ['refused', { 1: 'refused' }, 77],
        ['transient', { 1: 'transient' }, 77],
      ] as const)(
        'for a track change only when the server moved there: %s',
        async (_kind, kinds, position) => {
          const t = await reanchoring(kinds);
          t.release();
          await t.wait(0);
          await t.controller.trackChange(track, 'audio');
          expect(t.sent().slice(1)).toEqual([['track_change', position]]);
        },
      );

      it('for the reconnect too, when the recovery of a load that failed meanwhile is transient', async () => {
        const t = await reanchoring({ 1: 'transient', 2: 'transient' });
        void t.controller.onMediaError(DECODE);
        t.release();
        await t.wait(1000);
        expect(t.sent().slice(1)).toEqual([
          ['failure_recovery', 300],
          ['track_change', 300],
        ]);
      });

      it('unless a later seek, asked meanwhile, was one the player could take', async () => {
        const t = await reanchoring({ 1: 'refused' });
        t.engine.seekable = [{ start: 0, end: 600 }];
        void t.controller.seekTo(400);
        t.release();
        await t.wait(0);
        expect(t.engine.seeks).toEqual([400]);
        await t.controller.trackChange(track, 'audio');
        expect(t.sent().slice(1)).toEqual([['track_change', 400]]);
      });
    });
  });
});

describe('a track the viewer picks between two retries of a reconnect', () => {
  const DECODE = { code: 3, message: 'decode' };
  const NETWORK = { code: 2, message: 'net' };
  const audio = (index: number) => ({ audio: { id: `file:1:audio:${index}`, index } });
  const OLD = audio(0);
  const PICK = audio(1);

  /**
   * Playing at 77 s, the stream is lost; the first retry fails and the viewer picks another audio
   * track, which is applied: load `picked`. The next retry is due in 2 s. The dead player may have
   * played on from its buffer until then, to `pickedAt`. With `asked`, the failure
   * was a decoder's, and the viewer asked for that while its recovery (one replan more) was out;
   * the reconnect that follows has not sent a retry yet.
   */
  async function picking(
    later: Options['replanKinds'] = {},
    asked?: { seek?: number; restore?: boolean },
    pickedAt = 77,
  ) {
    const first = asked?.restore ? 1 : 0;
    const ctx = await setup({
      start: plan(1, 10_000, { selected_tracks: OLD }),
      replans: [1, 2, 3, 4, 5, 6, 7].map((n) =>
        plan(n + 1, 6000, { selected_tracks: n <= first ? OLD : PICK }),
      ),
      replanKinds: Object.fromEntries([
        [first + 1, 'transient'],
        ...Object.entries(later).map(([n, kind]) => [+n + first, kind]),
      ]),
    });
    ctx.engine.duration = 5400;
    ctx.engine.autoAdvance = false;
    if (asked?.restore) {
      await ctx.twoStalls();
      ctx.controller.onLoadedMetadata();
      ctx.controller.onPlaying();
    }
    ctx.engine.currentTime = 77;
    if (asked) {
      let release = () => {};
      ctx.hold.next = new Promise<void>((resolve) => (release = resolve));
      void ctx.controller.onMediaError(DECODE);
      await ctx.wait(0);
      if (asked.seek !== undefined) void ctx.controller.seekTo(asked.seek);
      if (asked.restore) ctx.controller.bufferingAnswer('restore');
      release();
      await ctx.wait(10);
    } else {
      void ctx.controller.onMediaError(NETWORK);
      await ctx.wait(1000);
    }
    ctx.engine.currentTime = pickedAt;
    expect(await ctx.controller.trackChange(PICK, 'audio')).toEqual({ kind: 'applied' });
    return {
      ...ctx,
      picked: first + 2,
      metadata: async () => {
        ctx.engine.currentTime = 0;
        ctx.engine.seeks.length = 0;
        ctx.controller.onLoadedMetadata();
        await ctx.wait(0);
      },
      /** What was sent after the failure and the pick. */
      sent: () => ctx.log.replan.slice(first + 2),
      loadId: () => ctx.states.reduce((id, s) => (s.kind === 'ready' ? s.loadId : id), 0),
    };
  }

  it('ends the reconnect once its load has shown its metadata', async () => {
    const t = await picking();
    expect(t.log.replan.map((b) => b.operation)).toEqual(['track_change', 'track_change']);
    await t.metadata();
    await t.wait(10_000);
    expect(t.sent()).toEqual([]);
    expect(t.loadId()).toBe(t.picked);
  });

  it('is what the next retry asks for while its load has shown nothing', async () => {
    const t = await picking();
    await t.wait(2000);
    expect(t.sent()).toMatchObject([{ operation: 'track_change', selected_tracks: PICK }]);
  });

  it('keeps the position its load starts at when a retry does not get through', async () => {
    const t = await picking({ 3: 'transient' }, undefined, 80);
    let release = () => {};
    t.hold.next = new Promise<void>((resolve) => (release = resolve));
    await t.wait(2000);
    // The retry asks for where the stream was lost; the load that is there starts at the pick.
    expect(t.sent()).toMatchObject([{ position_seconds: 77 }]);
    expect(t.controller.reading()?.position).toBe(80);
    release();
    await t.wait(0);
    expect(t.controller.reading()?.position).toBe(80);
  });

  it('gives its load a recovery of its own when it fails after its metadata', async () => {
    const t = await picking();
    await t.metadata();
    void t.controller.onMediaError(DECODE);
    await t.wait(10_000);
    expect(t.sent()).toMatchObject([{ operation: 'failure_recovery', selected_tracks: PICK }]);
  });

  it('leaves a seek asked during the recovery to its load', async () => {
    const t = await picking({}, { seek: 300 });
    await t.metadata();
    expect(t.engine.seeks).toEqual([300]);
    await t.controller.seekTo(400);
    expect(t.engine.seeks).toEqual([300, 400]);
    await t.wait(10_000);
    expect(t.sent()).toEqual([]);
  });

  it('leaves a Restore pressed during the recovery to its load', async () => {
    const t = await picking({}, { restore: true });
    expect(t.sent()).toEqual([]);
    await t.metadata();
    expect(t.sent()).toMatchObject([{ operation: 'quality_change', learned_limit: 'clear' }]);
    await t.wait(10_000);
    expect(t.sent()).toHaveLength(1);
  });

  describe('and its load shows its metadata while a retry is out', () => {
    async function retrying(kind: 'transient' | 'refused' | 'gone', later = {}) {
      const t = await picking({ 3: kind, ...later });
      let release = () => {};
      t.hold.next = new Promise<void>((resolve) => (release = resolve));
      await t.wait(2000);
      expect(t.sent()).toHaveLength(1);
      await t.metadata();
      return { ...t, release };
    }

    it.each(['transient', 'refused'] as const)('%s: the load plays on', async (kind) => {
      const t = await retrying(kind);
      t.release();
      await t.wait(10_000);
      expect(t.sent()).toHaveLength(1);
      expect(t.log.start).toHaveLength(1);
      expect(t.loadId()).toBe(t.picked);
    });

    it('gone: the session still starts anew', async () => {
      const t = await retrying('gone');
      t.release();
      await t.wait(10_000);
      expect(t.log.start).toHaveLength(2);
    });

    it('a connection lost again meanwhile has a reconnect of its own', async () => {
      const t = await retrying('transient');
      t.controller.onPlaying();
      void t.controller.onMediaError(NETWORK);
      t.release();
      await t.wait(10);
      // The player is dead: a seek is not for it.
      await t.controller.seekTo(500);
      expect(t.engine.seeks).toEqual([]);
      await t.wait(10_000);
      expect(t.sent()).toHaveLength(2);
      expect(t.loadId()).toBe(t.picked + 1);
    });

    it('a decoder that fails meanwhile has a recovery of its own', async () => {
      const t = await retrying('transient', { 4: 'transient' });
      t.controller.onPlaying();
      void t.controller.onMediaError(DECODE);
      t.release();
      let answer = () => {};
      t.hold.next = new Promise<void>((resolve) => (answer = resolve));
      await t.wait(10);
      void t.controller.seekTo(500);
      answer();
      await t.wait(10);
      expect(t.engine.seeks).toEqual([]);
      await t.wait(1000);
      expect(t.sent().map((b) => b.operation)).toEqual([
        'track_change',
        'failure_recovery',
        'track_change',
      ]);
      await t.metadata();
      expect(t.engine.seeks).toEqual([500]);
    });
  });
});

describe('a retry of a reconnect that comes due while a change the viewer asked for is in flight', () => {
  const audio = (index: number) => ({ audio: { id: `file:1:audio:${index}`, index } });
  const OLD = audio(0);
  const PICK = audio(1);

  /**
   * Playing at 77 s, the stream is lost; the retry after 1 s fails. The viewer picks another audio
   * track, and the next retry comes due 2 s later, while the server still thinks about the pick.
   * `answer` lets it answer with `kind`; every later replan brings a load of its own, or is
   * transient too with `down`.
   */
  async function meeting(
    kind?: NonNullable<Options['replanKinds']>[number],
    { sameStream = false, down = false } = {},
  ) {
    const lost = plan(1, 10_000, { selected_tracks: OLD });
    const numbers = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
    const ctx = await setup({
      start: lost,
      replans: [
        lost,
        plan(2, 6000, { selected_tracks: PICK, ...(sameStream ? { stream: lost.stream } : {}) }),
        plan(3, 6000, { selected_tracks: kind || !sameStream ? OLD : PICK }),
      ],
      replanKinds: {
        1: 'transient',
        ...Object.fromEntries(kind ? [[2, kind]] : []),
        ...Object.fromEntries(down ? numbers.map((n) => [n, 'transient']) : []),
      },
    });
    ctx.engine.autoAdvance = false;
    ctx.engine.currentTime = 77;
    void ctx.controller.onMediaError({ code: 2, message: 'net' });
    await ctx.wait(1000);
    let release = () => {};
    ctx.hold.next = new Promise<void>((resolve) => (release = resolve));
    const change = ctx.controller.trackChange(PICK, 'audio');
    await ctx.wait(2500);
    expect(ctx.log.replan).toHaveLength(2);
    return {
      ...ctx,
      answer: async () => {
        release();
        const result = await change;
        await ctx.wait(0);
        return result;
      },
      /** What was sent after the pick. */
      sent: () => ctx.log.replan.slice(2),
    };
  }

  it.each(['refused', 'transient'] as const)(
    '%s: the retries go on with the tracks that played',
    async (kind) => {
      const t = await meeting(kind);
      expect(await t.answer()).toEqual({ kind });
      await t.wait(4000);
      expect(t.sent()).toMatchObject([
        { operation: 'track_change', position_seconds: 77, selected_tracks: OLD },
      ]);
      expect(t.states.at(-1)).toMatchObject({ kind: 'ready', loadId: 2 });
    },
  );

  it('applied on the lost stream: the retries go on with the picked track', async () => {
    const t = await meeting(undefined, { sameStream: true });
    expect(await t.answer()).toEqual({ kind: 'applied' });
    expect(t.states.at(-1)).toMatchObject({ kind: 'ready', loadId: 1 });
    await t.wait(4000);
    expect(t.sent()).toMatchObject([{ operation: 'track_change', selected_tracks: PICK }]);
    expect(t.states.at(-1)).toMatchObject({ kind: 'ready', loadId: 2 });
  });

  it('applied with a load that shows its metadata: the reconnect is over', async () => {
    const t = await meeting();
    expect(await t.answer()).toEqual({ kind: 'applied' });
    t.controller.onLoadedMetadata();
    await t.wait(150_000);
    expect(t.sent()).toEqual([]);
    expect(t.states.at(-1)).toMatchObject({ kind: 'ready', loadId: 2 });
  });

  it('applied with a load that shows nothing: the retries go on with the picked track', async () => {
    const t = await meeting();
    await t.answer();
    await t.wait(4000);
    expect(t.sent()).toMatchObject([{ operation: 'track_change', selected_tracks: PICK }]);
  });

  it('gives up after the same two minutes when no retry gets through either', async () => {
    const t = await meeting('transient', { down: true });
    await t.answer();
    await t.wait(116_000);
    expect(t.states.at(-1)?.kind).toBe('ready');
    await t.wait(1000);
    // 1 s and the pick's 3 s have passed; the retries were due at 7, 15, 30, ... and 120 s.
    expect(t.sent()).toHaveLength(9);
    expect(t.states.at(-1)).toMatchObject({ kind: 'error', reason: 'failed' });
    await t.wait(60_000);
    expect(t.sent()).toHaveLength(9);
  });

  it.each([
    ['terminal', { kind: 'error', reason: 'terminal' }],
    ['ended', { kind: 'error', reason: 'sessionEnded' }],
    ['pausedTimeout', { kind: 'pausedTimeout', position: 77 }],
  ] as const)('%s: that is the end, and no retry brings the playback back', async (kind, end) => {
    const t = await meeting(kind);
    await t.answer();
    expect(t.states.at(-1)).toMatchObject(end);
    await t.wait(150_000);
    expect(t.sent()).toEqual([]);
    expect(t.states.at(-1)).toMatchObject(end);
  });

  it('gone: the session starts anew once, and no retry goes to it', async () => {
    const t = await meeting('gone');
    await t.answer();
    expect(t.log.start).toHaveLength(2);
    expect(t.log.start[1]).toMatchObject({ start_position: 77 });
    await t.wait(18_000);
    expect(t.log.start).toHaveLength(2);
    expect(t.sent()).toEqual([]);
    expect(t.states.at(-1)).toMatchObject({ kind: 'ready', loadId: 2 });
  });

  it('gone: the new session has a recovery of its own when it fails', async () => {
    const t = await meeting('gone');
    await t.answer();
    t.controller.onLoadedMetadata();
    void t.controller.onMediaError({ code: 3, message: 'decode' });
    await t.wait(0);
    expect(t.sent()).toMatchObject([{ operation: 'failure_recovery' }]);
  });

  it('stopped: nothing more is sent', async () => {
    const t = await meeting('refused');
    void t.controller.stop();
    await t.answer();
    await t.wait(10_000);
    expect(t.sent()).toEqual([]);
  });
});
