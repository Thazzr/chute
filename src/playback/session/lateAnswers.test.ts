// Answers that arrive for something no longer wanted: a start after the session was stopped or
// started again, a replan after the session it was for was replaced. The controller on a stub
// client whose starts and replans answer when the test says so, on fake timers.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SiloClient } from '../../api/client';
import type { components } from '../../api/generated/schema';
import { Session } from '../../api/session';
import { BASE_URL, account, problem } from '../../test/apiFixtures';
import { FakeEngine } from '../../test/fakeEngine';
import {
  ACCESS_TOKEN,
  controlTicket,
  playableDecision,
  playbackCapabilities,
  playbackPlan,
  terminalDecision,
  watchDetail,
} from '../../test/playbackFixtures';
import { memoryStorage } from '../../test/renderFlow';
import { PlaybackController, type ControllerDeps } from './PlaybackController';
import { clearInstallationCache } from './startSession';
import type { SessionState } from './types';

type S = components['schemas'];
type Json = Record<string, unknown>;

beforeEach(() => {
  vi.useFakeTimers();
  clearInstallationCache();
});
afterEach(() => {
  vi.useRealTimers();
});

const ok = (status = 200) => new Response(null, { status });

/** Session `id`'s plan number `n`, on a stream of its own. */
const planOf = (id: string, n = 1, extra: Partial<S['PlaybackPlan']> = {}) =>
  playbackPlan({
    session_id: id,
    plan_id: `plan:${id}:${n}`,
    plan_attempt_key: `v3:${id}-${n}`,
    stream: {
      container: 'mp4',
      header_refresh: 'none',
      headers: {},
      protocol: 'http',
      url: `/api/v2/stream/${id}?st=signed-${n}`,
    },
    ...extra,
  });
const playable = (id: string, n = 1, extra: Partial<S['PlaybackPlan']> = {}) =>
  playableDecision(planOf(id, n, extra), id);

/** What a start or a replan answers: a decision, a problem, or no answer at all. */
type Answer = S['PlaybackDecision'] | { code: string; status: number } | 'offline';

/** A request that waits for its answer. */
interface Call {
  sessionId?: string;
  body: Json;
  answer(answer: Answer): Promise<void>;
}

function setup(over: Partial<ControllerDeps> = {}) {
  const starts: Call[] = [];
  const replans: Call[] = [];
  const progress: string[] = [];
  const stopped: string[] = [];
  /** What the next progress report is answered with. */
  const report = { status: 200, code: '' };
  const pending = (list: Call[], body: Json, sessionId?: string) =>
    new Promise<unknown>((resolve, reject) => {
      list.push({
        body,
        ...(sessionId ? { sessionId } : {}),
        answer: async (answer) => {
          if (answer === 'offline') reject(new TypeError('network'));
          else if ('status' in answer) {
            resolve({ error: problem(answer.code, answer.status), response: ok(answer.status) });
          } else resolve({ data: answer, response: ok() });
          await vi.advanceTimersByTimeAsync(0);
        },
      });
    });
  const client = {
    GET: vi.fn(async (path: string) => ({
      data: path.includes('capabilities') ? playbackCapabilities() : watchDetail(),
      response: ok(),
    })),
    POST: vi.fn(
      async (path: string, init: { body: Json; params?: { path: { session_id: string } } }) => {
        const id = init.params?.path.session_id;
        if (path.endsWith('/ws-ticket')) return { data: controlTicket(), response: ok() };
        if (path.endsWith('/start')) return pending(starts, init.body);
        if (path.endsWith('/replan')) return pending(replans, init.body, id);
        progress.push(id!);
        return report.status === 200
          ? { response: ok() }
          : { error: problem(report.code, report.status), response: ok(report.status) };
      },
    ),
    DELETE: vi.fn(async (_path: string, init: { params: { path: { session_id: string } } }) => {
      stopped.push(init.params.path.session_id);
      return { response: ok(204) };
    }),
  } as unknown as SiloClient;
  const session = new Session(memoryStorage());
  session.set({
    accessToken: ACCESS_TOKEN,
    refreshToken: 'r',
    expiresAt: Date.now() + 3_600_000,
    user: account,
    profileId: 'p1',
  });
  const states: SessionState[] = [];
  const sockets: string[] = [];
  const controller = new PlaybackController({
    client,
    baseUrl: BASE_URL,
    session,
    contentId: 'm1',
    intent: { kind: 'beginning' },
    controlSocket: (url) => {
      sockets.push(url);
      return { readyState: 0, close: () => undefined, send: () => undefined } as never;
    },
    onState: (state) => states.push(state),
    onMediaError: () => undefined,
    onEnded: () => undefined,
    ...over,
  });
  return {
    controller,
    client,
    starts,
    replans,
    progress,
    stopped,
    sockets,
    states,
    report,
    state: () => states.at(-1),
    /** The screen mounts an element for the current load, and it plays from `position`. */
    play(position: number) {
      controller.attachEngine(null);
      const engine = new FakeEngine();
      controller.attachEngine(engine);
      controller.onLoadedMetadata();
      engine.autoAdvance = true;
      engine.currentTime = position;
      engine.paused = false;
      controller.onPlaying();
      return engine;
    },
    wait: (ms: number) => vi.advanceTimersByTimeAsync(ms),
  };
}

describe('a start that is stopped before its answer', () => {
  /** The start request is out. */
  async function starting(over: Partial<ControllerDeps> = {}) {
    const t = setup(over);
    void t.controller.begin();
    await t.wait(0);
    expect(t.starts).toHaveLength(1);
    return t;
  }

  it('loads and reports nothing, and ends the session the server made once', async () => {
    const t = await starting();
    void t.controller.stop();
    await t.starts[0]!.answer(playable('s1'));
    await t.wait(60_000);
    expect(t.states.map((s) => s.kind)).toEqual(['starting']);
    expect(t.replans).toEqual([]);
    expect(t.progress).toEqual([]);
    expect(t.sockets).toEqual([]);
    expect(t.stopped).toEqual(['s1']);
    t.controller.dispose();
    await t.wait(60_000);
    expect(t.stopped).toEqual(['s1']);
  });

  it('ends the session also when only the plan names it', async () => {
    const t = await starting();
    void t.controller.stop();
    await t.starts[0]!.answer({ ...playable('s1'), session_id: undefined });
    await t.wait(10_000);
    expect(t.stopped).toEqual(['s1']);
  });

  it.each([
    ['a refusal', { code: 'internal_error', status: 500 }],
    ['a terminal', terminalDecision()],
    ['no answer', 'offline'],
    ['another installation', { code: 'installation_changed', status: 409 }],
  ] as [string, Answer][])('says nothing about %s', async (_name, answer) => {
    const t = await starting();
    void t.controller.stop();
    await t.starts[0]!.answer(answer);
    await t.wait(10_000);
    expect(t.states.map((s) => s.kind)).toEqual(['starting']);
    expect(t.starts).toHaveLength(1);
    expect(t.stopped).toEqual([]);
  });

  it('is not sent when the stop came while the profile was still read', async () => {
    let settle: (quality: string) => void = () => {};
    const t = setup({ profileQuality: () => new Promise<string>((r) => (settle = r)) });
    void t.controller.begin();
    await t.wait(0);
    void t.controller.stop();
    settle('auto');
    await t.wait(0);
    expect(t.starts).toEqual([]);
  });

  it.each([{ kind: 'beginning' }, { kind: 'ask' }] as const)(
    'does not begin when the stop came while the title was still read ($kind)',
    async (intent) => {
      const t = setup({ intent: intent as ControllerDeps['intent'] });
      void t.controller.begin();
      void t.controller.stop();
      await t.wait(0);
      expect(t.starts).toEqual([]);
      expect(t.states).toEqual([]);
    },
  );

  it('shows no error when the title cannot be read after the stop', async () => {
    const t = setup();
    vi.mocked(t.client.GET).mockRejectedValue(new TypeError('network'));
    void t.controller.begin();
    void t.controller.stop();
    await t.wait(0);
    expect(t.states).toEqual([]);
  });
});

describe('a start that another one replaced before its answer', () => {
  /** Both requests are out; the second starts at 300 s. */
  async function twice() {
    const t = setup();
    void t.controller.begin();
    await t.wait(0);
    void t.controller.start(300);
    await t.wait(0);
    expect(t.starts).toHaveLength(2);
    return t;
  }

  it.each([
    ['first', [0, 1]],
    ['last', [1, 0]],
  ] as const)('is ended when it answers %s, and the newer one plays', async (_name, order) => {
    const t = await twice();
    for (const at of order) await t.starts[at]!.answer(playable(`s${at + 1}`));
    await t.wait(5_000);
    expect(t.stopped).toEqual(['s1']);
    expect(t.states.filter((s) => s.kind === 'ready')).toMatchObject([{ sessionId: 's2' }]);
    const engine = t.play(300);
    await t.wait(25_000);
    expect(engine.released).toBe(false);
    expect(new Set(t.progress)).toEqual(new Set(['s2']));
  });

  it.each([
    ['its refusal', { code: 'internal_error', status: 500 }],
    ['no answer', 'offline'],
    ['another installation', { code: 'installation_changed', status: 409 }],
  ] as [string, Answer][])('does not disturb the newer one with %s', async (_name, answer) => {
    const t = await twice();
    await t.starts[1]!.answer(playable('s2'));
    await t.starts[0]!.answer(answer);
    await t.wait(5_000);
    expect(t.starts).toHaveLength(2);
    expect(t.state()).toMatchObject({ kind: 'ready', sessionId: 's2' });
  });

  it('is not sent again when it was replaced while it read the new installation', async () => {
    const t = setup();
    void t.controller.begin();
    await t.wait(0);
    let read = () => {};
    vi.mocked(t.client.GET).mockImplementationOnce(
      (() =>
        new Promise((resolve) => {
          read = () => resolve({ data: playbackCapabilities(), response: ok() });
        })) as never,
    );
    await t.starts[0]!.answer({ code: 'installation_changed', status: 409 });
    void t.controller.start(300);
    await t.wait(0);
    read();
    await t.wait(0);
    expect(t.starts.map((call) => call.body.start_position)).toEqual([0, 300]);
    await t.starts[1]!.answer(playable('s2'));
    expect(t.state()).toMatchObject({ kind: 'ready', sessionId: 's2' });
  });

  it('sends one request when both waited for the profile', async () => {
    const settle: ((quality: string) => void)[] = [];
    const t = setup({ profileQuality: () => new Promise((resolve) => settle.push(resolve)) });
    void t.controller.begin();
    await t.wait(0);
    void t.controller.start(300);
    for (const resolve of settle) resolve('auto');
    await t.wait(0);
    expect(t.starts.map((call) => call.body.start_position)).toEqual([300]);
  });
});

describe('a replan whose session was replaced before its answer', () => {
  /**
   * Session s1 plays at 77 s with a track change out; a progress report then finds the session
   * unknown, and s2 starts at that position.
   */
  async function replaced() {
    const t = setup();
    void t.controller.begin();
    await t.wait(0);
    await t.starts[0]!.answer(playable('s1'));
    t.play(77);
    const change = t.controller.trackChange({ audio: { id: 'file:1:audio:1', index: 1 } }, 'audio');
    Object.assign(t.report, { status: 404, code: 'playback_session_not_found' });
    await t.wait(10_000);
    t.report.status = 200;
    expect(t.starts).toHaveLength(2);
    return { ...t, change };
  }

  const answers = [
    ['applied', playable('s1', 2)],
    ['refused', { code: 'bad_request', status: 400 }],
    ['transient', 'offline'],
    ['terminal', terminalDecision()],
    ['ended', { code: 'playback_session_ended', status: 410 }],
    ['gone', { code: 'playback_session_not_found', status: 404 }],
  ] as [string, Answer][];

  it.each(answers)('%s, before the new start has answered', async (_name, answer) => {
    const t = await replaced();
    await t.replans[0]!.answer(answer);
    expect(await t.change).toEqual({ kind: 'busy' });
    expect(t.state()?.kind).toBe('starting');
    await t.starts[1]!.answer(playable('s2'));
    await t.wait(5_000);
    expect(t.starts).toHaveLength(2);
    expect(t.stopped).toEqual([]);
    expect(t.state()).toMatchObject({ kind: 'ready', sessionId: 's2', loadId: 2 });
  });

  it.each(answers)('%s, while the new session plays', async (_name, answer) => {
    const t = await replaced();
    await t.starts[1]!.answer(playable('s2'));
    t.play(87);
    const shown = t.states.length;
    await t.replans[0]!.answer(answer);
    await t.wait(5_000);
    expect(t.states).toHaveLength(shown);
    expect(t.starts).toHaveLength(2);
    expect(t.state()).toMatchObject({ kind: 'ready', sessionId: 's2', loadId: 2 });
  });

  it('does not hold up the new session: its changes go out, and only their answer ends them', async () => {
    const t = await replaced();
    await t.starts[1]!.answer(playable('s2'));
    const engine = t.play(87);
    engine.seeks.length = 0;
    void t.controller.qualityChange('720p');
    expect(t.replans.map((call) => call.sessionId)).toEqual(['s1', 's2']);
    await t.replans[0]!.answer({ code: 'bad_request', status: 400 });
    // The new session's own change is still out: a seek waits for it, a second change is refused.
    void t.controller.seekTo(500);
    expect(engine.seeks).toEqual([]);
    expect(await t.controller.qualityChange('480p')).toEqual({ kind: 'busy' });
    await t.replans[1]!.answer({ code: 'bad_request', status: 400 });
    expect(engine.seeks).toEqual([500]);
  });

  it('a seek the server was asked for leaves the position of the new session alone', async () => {
    const t = setup();
    void t.controller.begin();
    await t.wait(0);
    const timeline = { ...planOf('s1').timeline, can_seek_anywhere: false };
    await t.starts[0]!.answer(playable('s1', 1, { timeline }));
    t.play(77);
    void t.controller.seekTo(900);
    expect(t.replans[0]!.body).toMatchObject({ operation: 'seek_reanchor' });
    Object.assign(t.report, { status: 404, code: 'playback_session_not_found' });
    await t.wait(10_000);
    const at = t.starts[1]!.body.start_position;
    await t.starts[1]!.answer(playable('s2'));
    t.controller.attachEngine(new FakeEngine());
    expect(t.controller.reading()?.position).toBe(at);
    await t.replans[0]!.answer({ code: 'bad_request', status: 400 });
    expect(t.controller.reading()?.position).toBe(at);
  });
});

describe('a change that ends the session while a reconnect waits for its next retry', () => {
  /** Playing at 77 s the stream is lost, and the viewer's pick is answered before the first retry. */
  async function picked(answer: Answer) {
    const t = setup();
    void t.controller.begin();
    await t.wait(0);
    await t.starts[0]!.answer(playable('s1'));
    t.play(77);
    void t.controller.onMediaError({ code: 2, message: 'net' });
    void t.controller.trackChange({ audio: { id: 'file:1:audio:1', index: 1 } }, 'audio');
    await t.replans[0]!.answer(answer);
    return t;
  }

  it('terminal: no retry follows', async () => {
    const t = await picked(terminalDecision());
    expect(t.state()).toMatchObject({ kind: 'error', reason: 'terminal' });
    await t.wait(20_000);
    expect(t.replans).toHaveLength(1);
  });

  it('gone: no retry goes to the new session, which has a recovery of its own', async () => {
    const t = await picked({ code: 'playback_session_not_found', status: 404 });
    await t.starts[1]!.answer(playable('s2'));
    await t.wait(20_000);
    expect(t.replans).toHaveLength(1);
    t.play(77);
    void t.controller.onMediaError({ code: 3, message: 'decode' });
    expect(t.replans[1]?.body).toMatchObject({ operation: 'failure_recovery' });
  });

  it('gone: a seek asked before the metadata of the new session is taken at once', async () => {
    const t = await picked({ code: 'playback_session_not_found', status: 404 });
    await t.starts[1]!.answer(playable('s2'));
    void t.controller.seekTo(300);
    expect(t.play(0).seeks).toEqual([300]);
  });
});
