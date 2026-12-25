// Answers that arrive for something no longer wanted: a start after the session was stopped or
// started again, a replan after the session it was for was replaced. And seeks that have to wait
// for an answer: one the server fails, one asked during a reconnect or a restart. The controller on
// a stub client whose starts and replans answer when the test says so, on fake timers.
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
  /** What the next progress report is answered with, once `held` is through. */
  const report = { status: 200, code: '', held: Promise.resolve() };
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
        await report.held;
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

  it('is not the session that a viewer who goes on gets: that one is ended, the new one plays', async () => {
    const t = await starting();
    void t.controller.stop();
    void t.controller.continueAt(77);
    await t.wait(0);
    expect(t.starts).toHaveLength(2);
    await t.starts[0]!.answer(playable('s1'));
    expect(t.state()?.kind).toBe('starting');
    await t.starts[1]!.answer(playable('s2'));
    await t.wait(5_000);
    expect(t.stopped).toEqual(['s1']);
    expect(t.states.filter((s) => s.kind === 'ready')).toMatchObject([{ sessionId: 's2' }]);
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

const NETWORK = { code: 2, message: 'net' };
const DECODE = { code: 3, message: 'decode' };
const TRANSIENT: Answer = { code: 'unavailable', status: 503 };
const REFUSED: Answer = { code: 'bad_request', status: 400 };
const GONE: Answer = { code: 'playback_session_not_found', status: 404 };
const PICK = { audio: { id: 'file:1:audio:1', index: 1 } };

/** A stream only the server can seek, whose own zero is `offset` of the source. */
const serverSeeks = (offset = 0): Partial<S['PlaybackPlan']> => ({
  timeline: {
    ...planOf('s1').timeline,
    can_seek_anywhere: false,
    timeline_offset_seconds: offset,
  },
});

/** Session s1 plays at 77 s; `sent` lists the replans with the position they name. */
async function playingAt77(extra: Partial<S['PlaybackPlan']> = {}) {
  const t = setup();
  void t.controller.begin();
  await t.wait(0);
  await t.starts[0]!.answer(playable('s1', 1, extra));
  return {
    ...t,
    engine: t.play(77),
    sent: () => t.replans.map((call) => [call.body.operation, call.body.position_seconds]),
  };
}

describe('a recovery whose session was replaced before its answer', () => {
  it('leaves the new session alone after a paused timeout: a seek there is taken at once', async () => {
    const t = await playingAt77();
    void t.controller.onMediaError(DECODE);
    Object.assign(t.report, { status: 410, code: 'playback_session_paused_timeout' });
    await t.wait(10_000);
    expect(t.state()?.kind).toBe('pausedTimeout');
    t.report.status = 200;
    void t.controller.continueAt(77);
    await t.wait(0);
    await t.starts[1]!.answer(playable('s2'));
    const engine = t.play(77);
    void t.controller.seekTo(300);
    expect(engine.seeks).toEqual([300]);
    await t.replans[0]!.answer(playable('s1', 2));
    await t.wait(5000);
    expect(t.sent()).toHaveLength(1);
    expect(t.state()).toMatchObject({ kind: 'ready', sessionId: 's2' });
  });

  it.each([
    ['decoder', DECODE],
    ['connection', NETWORK],
  ])(
    'the way back from a quality whose %s failed asks nothing of the new session',
    async (_name, failure) => {
      const t = await playingAt77();
      let release = () => {};
      t.report.held = new Promise((resolve) => (release = resolve));
      await t.wait(10_000);
      void t.controller.qualityChange('480p');
      await t.replans[0]!.answer(playable('s1', 2));
      t.controller.attachEngine(new FakeEngine());
      void t.controller.onMediaError(failure);
      expect(t.replans[1]?.body).toMatchObject({ quality_preference: 'auto' });
      // The report from before the pick finds the session unknown.
      Object.assign(t.report, { status: 404, code: 'playback_session_not_found' });
      release();
      await t.wait(0);
      t.report.status = 200;
      await t.starts[1]!.answer(playable('s2'));
      t.play(87);
      await t.replans[1]!.answer(REFUSED);
      await t.wait(5000);
      expect(t.replans).toHaveLength(2);
      expect(t.state()).toMatchObject({ kind: 'ready', sessionId: 's2' });
    },
  );
});

describe('a seek the server was asked for, and that fails', () => {
  /** The seek to 900 s is out, on a stream only the server can seek. */
  async function seeking() {
    const t = await playingAt77(serverSeeks());
    void t.controller.seekTo(900);
    expect(t.sent()).toEqual([['seek_reanchor', 900]]);
    return t;
  }

  it.each([
    ['refused', REFUSED],
    ['transient', TRANSIENT],
    ['not answered', 'offline'],
  ] as [string, Answer][])(
    'the player lost its connection meanwhile, %s: the reconnect goes to the target',
    async (_name, answer) => {
      const t = await seeking();
      void t.controller.onMediaError(NETWORK);
      await t.replans[0]!.answer(answer);
      await t.wait(1000);
      await t.replans[1]!.answer(TRANSIENT);
      await t.wait(2000);
      await t.replans[2]!.answer(playable('s1', 2, serverSeeks(900)));
      // The new stream starts there: the server is not asked for the same seek again.
      expect(t.play(0).seeks).toEqual([]);
      await t.wait(5000);
      expect(t.sent().slice(1)).toEqual([
        ['track_change', 900],
        ['track_change', 900],
      ]);
      expect(t.engine.seeks).toEqual([]);
    },
  );

  it('the decoder failed meanwhile: its recovery goes to the target, and so does a new session', async () => {
    const t = await seeking();
    void t.controller.onMediaError(DECODE);
    await t.replans[0]!.answer(REFUSED);
    expect(t.sent().slice(1)).toEqual([['failure_recovery', 900]]);
    await t.replans[1]!.answer(GONE);
    expect(t.starts[1]?.body).toMatchObject({ start_position: 900 });
  });

  it('a later seek replaced it: the reconnect goes to that one', async () => {
    const t = await seeking();
    void t.controller.onMediaError(NETWORK);
    void t.controller.seekTo(1200);
    await t.replans[0]!.answer(REFUSED);
    await t.wait(1000);
    expect(t.sent().slice(1)).toEqual([['track_change', 1200]]);
  });

  it.each([
    ['at once', 0],
    ['after it played on', 3],
  ])(
    'the player lives and loses its connection %s: the reconnect goes to where it was',
    async (_name, seconds) => {
      const t = await seeking();
      const shown = t.states.length;
      await t.replans[0]!.answer(REFUSED);
      await t.wait(seconds * 1000);
      expect(t.states).toHaveLength(shown);
      expect(t.engine.seeks).toEqual([]);
      t.engine.autoAdvance = false;
      void t.controller.onMediaError(NETWORK);
      await t.wait(1000);
      expect(t.sent().slice(1)).toEqual([['track_change', 77 + seconds]]);
    },
  );
});

describe('a seek that waits when the reconnect begins', () => {
  it('is where its retries go, also after the load of a change took it', async () => {
    const t = await playingAt77(serverSeeks());
    void t.controller.seekTo(900);
    void t.controller.onMediaError(NETWORK);
    await t.replans[0]!.answer(REFUSED);
    void t.controller.trackChange(PICK, 'audio');
    await t.replans[1]!.answer(playable('s1', 2, serverSeeks(900)));
    await t.wait(1000);
    expect(t.sent().slice(1)).toEqual([
      ['track_change', 900],
      ['track_change', 900],
    ]);
  });
});

describe('a seek asked during a reconnect', () => {
  /** The connection is lost at 77 s; the first retry is due in 1 s. */
  async function reconnecting(extra: Partial<S['PlaybackPlan']> = {}) {
    const t = await playingAt77(extra);
    t.engine.autoAdvance = false;
    void t.controller.onMediaError(NETWORK);
    return t;
  }

  it('is what the next retry asks for, and is taken at the metadata of its load', async () => {
    const t = await reconnecting();
    void t.controller.seekTo(300);
    expect(t.sent()).toEqual([]);
    await t.wait(1000);
    expect(t.sent()).toEqual([['track_change', 300]]);
    await t.replans[0]!.answer(playable('s1', 2));
    expect(t.play(300).seeks).toEqual([300]);
    expect(t.engine.seeks).toEqual([]);
    // Once: the load after that starts where its plan says.
    void t.controller.trackChange(PICK, 'audio');
    await t.replans[1]!.answer(playable('s1', 3));
    expect(t.play(300).seeks).toEqual([]);
  });

  it.each([
    [300, 300],
    [99_999, 5400],
  ])(
    'to %i is not asked for twice on a stream only the server can seek',
    async (seconds, position) => {
      const t = await reconnecting(serverSeeks());
      void t.controller.seekTo(seconds);
      await t.wait(1000);
      await t.replans[0]!.answer(playable('s1', 2, serverSeeks(position)));
      t.play(0);
      await t.wait(5000);
      expect(t.sent()).toEqual([['track_change', position]]);
    },
  );

  it('gives way to a later one, and never leaves the source', async () => {
    const t = await reconnecting();
    void t.controller.seekTo(300);
    void t.controller.seekTo(99_999);
    await t.wait(1000);
    expect(t.sent()).toEqual([['track_change', 5400]]);
  });

  it('while a retry is out, is what the next one asks for', async () => {
    const t = await reconnecting();
    await t.wait(1000);
    void t.controller.seekTo(300);
    await t.replans[0]!.answer(TRANSIENT);
    await t.wait(2000);
    expect(t.sent()).toEqual([
      ['track_change', 77],
      ['track_change', 300],
    ]);
  });

  it.each([
    ['by the player', {}, [300], []],
    ['by the server', serverSeeks(), [], [['seek_reanchor', 300]]],
  ] as const)(
    'while a retry is out that gets through, is taken on its load %s',
    async (_name, extra, seeks, sent) => {
      const t = await reconnecting(extra);
      await t.wait(1000);
      void t.controller.seekTo(300);
      await t.replans[0]!.answer(playable('s1', 2, extra));
      expect(t.play(0).seeks).toEqual(seeks);
      expect(t.sent().slice(1)).toEqual(sent);
    },
  );

  it('replaces the seek the lost load still owed', async () => {
    const t = await playingAt77(serverSeeks());
    void t.controller.trackChange(PICK, 'audio');
    await t.replans[0]!.answer(playable('s1', 2, serverSeeks()));
    void t.controller.seekTo(200);
    t.controller.attachEngine(null);
    t.controller.attachEngine(new FakeEngine());
    void t.controller.onMediaError(DECODE);
    await t.replans[1]!.answer(TRANSIENT);
    void t.controller.seekTo(300);
    await t.wait(1000);
    await t.replans[2]!.answer(playable('s1', 3, serverSeeks(300)));
    t.play(0);
    expect(t.sent().at(-1)).toEqual(['track_change', 300]);
  });

  it.each([
    [300, 300],
    [99_999, 5400],
  ])(
    'to %i is where a new session starts when a retry finds the old one unknown',
    async (seconds, position) => {
      const t = await reconnecting();
      void t.controller.seekTo(seconds);
      await t.wait(1000);
      await t.replans[0]!.answer(GONE);
      expect(t.starts[1]?.body).toMatchObject({ start_position: position });
      await t.starts[1]!.answer(playable('s2'));
      expect(t.play(0).seeks).toEqual([]);
    },
  );

  it('is where a new session starts when a progress report finds the old one unknown', async () => {
    const t = await reconnecting();
    void t.controller.seekTo(300);
    Object.assign(t.report, { status: 404, code: 'playback_session_not_found' });
    await t.wait(10_000);
    expect(t.starts[1]?.body).toMatchObject({ start_position: 300 });
  });

  describe("is not the position the session names meanwhile: that stays the player's", () => {
    const position = (call: unknown[] | undefined) =>
      (call?.[1] as { body: Json } | undefined)?.body.position;
    const reported = (t: Awaited<ReturnType<typeof reconnecting>>) =>
      position(
        vi
          .mocked(t.client.POST)
          .mock.calls.filter((call: unknown[]) => String(call[0]).endsWith('/progress'))
          .at(-1),
      );

    it('to the heartbeat, and to the stop when the viewer leaves', async () => {
      const t = await reconnecting();
      expect(reported(t)).toBe(77);
      void t.controller.seekTo(300);
      const reports = t.progress.length;
      await t.wait(10_000);
      expect(t.progress.length).toBeGreaterThan(reports);
      expect(reported(t)).toBe(77);
      void t.controller.stop();
      await t.wait(5000);
      expect(position(vi.mocked(t.client.DELETE).mock.calls[0])).toBe(77);
    });

    it('to the notice of a paused timeout, where the viewer goes on from', async () => {
      const t = await reconnecting();
      void t.controller.seekTo(300);
      Object.assign(t.report, { status: 410, code: 'playback_session_paused_timeout' });
      await t.wait(10_000);
      expect(t.state()).toEqual({ kind: 'pausedTimeout', position: 77 });
      t.report.status = 200;
      void t.controller.continueAt(77);
      await t.wait(0);
      // The viewer's own start, 7 s back by the resume setting: the seek is not kept for it.
      expect(t.starts[1]?.body).toMatchObject({ start_position: 70 });
      await t.starts[1]!.answer(playable('s2'));
      expect(t.play(0).seeks).toEqual([]);
    });

    it.each([
      ['a change', {}],
      ['the seek itself', serverSeeks()],
    ])('to the stop while %s is out, also with a failure held', async (_name, extra) => {
      const t = await playingAt77(extra);
      t.engine.autoAdvance = false;
      if (!('timeline' in extra)) void t.controller.trackChange(PICK, 'audio');
      void t.controller.seekTo(300);
      expect(t.controller.reading()?.position).toBe(77);
      void t.controller.onMediaError(NETWORK);
      expect(t.controller.reading()?.position).toBe(77);
      void t.controller.stop();
      await t.wait(5000);
      expect(position(vi.mocked(t.client.DELETE).mock.calls[0])).toBe(77);
    });
  });

  describe('and the viewer picks another track between two retries', () => {
    it('is where the load of the pick starts', async () => {
      const t = await reconnecting();
      void t.controller.seekTo(300);
      void t.controller.trackChange(PICK, 'audio');
      expect(t.sent()).toEqual([['track_change', 300]]);
      await t.replans[0]!.answer(playable('s1', 2));
      expect(t.play(300).seeks).toEqual([300]);
    });

    /** The pick's load is there and has shown nothing yet; it starts at 77 s. */
    async function picked() {
      const t = await reconnecting();
      void t.controller.trackChange(PICK, 'audio');
      const timeline = { ...planOf('s1').timeline, player_start_seconds: 77 };
      await t.replans[0]!.answer(playable('s1', 2, { timeline }));
      return t;
    }

    it('is taken by that load when it was asked after the answer', async () => {
      const t = await picked();
      void t.controller.seekTo(300);
      const engine = t.play(300);
      expect(engine.seeks).toEqual([300]);
      await t.wait(5000);
      expect(t.sent()).toHaveLength(1);
      // Once: the next change starts where the player is by then.
      void t.controller.trackChange(PICK, 'audio');
      expect(t.sent().at(-1)).toEqual(['track_change', 305]);
    });

    /** The seeks to `seconds` came first; the pick's load starts at the last, and has shown nothing. */
    async function startedAt(position: number, ...seconds: number[]) {
      const t = await reconnecting(serverSeeks());
      for (const to of seconds) void t.controller.seekTo(to);
      void t.controller.trackChange(PICK, 'audio');
      await t.replans[0]!.answer(playable('s1', 2, serverSeeks(position)));
      return t;
    }

    it.each([
      ['a seek', 900, [900]],
      ['the later of two', 900, [300, 900]],
      ['the end, for a seek past it', 5400, [99_999]],
    ])('is where every later retry goes: %s', async (_name, position, seconds) => {
      const t = await startedAt(position, ...seconds);
      await t.wait(1000);
      await t.replans[1]!.answer(TRANSIENT);
      await t.wait(2000);
      expect(t.sent().slice(1)).toEqual([
        ['track_change', position],
        ['track_change', position],
      ]);
    });

    it('gives way to one that the load of a second pick started at', async () => {
      const t = await startedAt(900, 900);
      void t.controller.seekTo(1200);
      void t.controller.trackChange(PICK, 'audio');
      await t.replans[1]!.answer(playable('s1', 3, serverSeeks(1200)));
      await t.wait(1000);
      expect(t.sent().at(-1)).toEqual(['track_change', 1200]);
      expect(t.sent()).toHaveLength(3);
    });

    it('is where a new session starts when a retry finds the old one unknown', async () => {
      const t = await startedAt(900, 900);
      await t.wait(1000);
      await t.replans[1]!.answer(GONE);
      expect(t.starts[1]?.body).toMatchObject({ start_position: 900 });
    });

    it('waits for a retry that is still out when that load shows its metadata', async () => {
      const t = await picked();
      await t.wait(1000);
      void t.controller.seekTo(300);
      const engine = t.play(77);
      expect(engine.seeks).toEqual([77]);
      await t.replans[1]!.answer(TRANSIENT);
      expect(engine.seeks).toEqual([77, 300]);
    });
  });
});

describe('a session found unknown by an answer that comes late', () => {
  /** A progress report is out that names 87 s; the function answers it. */
  async function reporting(extra: Partial<S['PlaybackPlan']> = {}) {
    const t = await playingAt77(extra);
    let release = () => {};
    t.report.held = new Promise((resolve) => (release = resolve));
    await t.wait(10_000);
    expect(t.progress).toEqual(['s1']);
    const unknown = async () => {
      Object.assign(t.report, { status: 404, code: 'playback_session_not_found' });
      release();
      await t.wait(0);
      return t.starts[1]?.body.start_position;
    };
    return { ...t, unknown };
  }

  it('a report: the new one starts at the seek the player took meanwhile', async () => {
    const t = await reporting();
    void t.controller.seekTo(900);
    expect(t.engine.seeks).toEqual([900]);
    expect(await t.unknown()).toBe(900);
  });

  it('a report: the new one starts at the seek the server was asked for meanwhile', async () => {
    const t = await reporting(serverSeeks());
    void t.controller.seekTo(900);
    expect(t.sent()).toEqual([['seek_reanchor', 900]]);
    expect(await t.unknown()).toBe(900);
  });

  it('a report: without a seek the new one starts where the player is by then', async () => {
    const t = await reporting();
    await t.wait(3000);
    expect(await t.unknown()).toBe(90);
  });

  it('a change: the new one starts where the player is by then', async () => {
    const t = await playingAt77();
    void t.controller.trackChange(PICK, 'audio');
    await t.wait(3000);
    await t.replans[0]!.answer(GONE);
    expect(t.starts[1]?.body).toMatchObject({ start_position: 80 });
  });

  it('a retry: the new one starts where the lost player got to with what it had', async () => {
    const t = await playingAt77();
    void t.controller.onMediaError(NETWORK);
    await t.wait(3000);
    expect(t.sent()).toEqual([['track_change', 77]]);
    await t.replans[0]!.answer(GONE);
    expect(t.starts[1]?.body).toMatchObject({ start_position: 80 });
  });

  it('a retry: the new one starts where the load that ended the reconnect is by then', async () => {
    const t = await playingAt77();
    void t.controller.onMediaError(NETWORK);
    void t.controller.trackChange(PICK, 'audio');
    await t.replans[0]!.answer(playable('s1', 2));
    await t.wait(1000);
    t.play(500);
    await t.wait(3000);
    await t.replans[1]!.answer(GONE);
    expect(t.starts[1]?.body).toMatchObject({ start_position: 503 });
  });
});

describe('the load before a session that starts anew', () => {
  /** The server does not know session s1 any more; the start of the next one, at 300 s, is out. */
  async function restarting() {
    const t = await playingAt77();
    void t.controller.onMediaError(NETWORK);
    void t.controller.seekTo(300);
    await t.wait(1000);
    await t.replans[0]!.answer(GONE);
    expect(t.starts[1]?.body).toMatchObject({ start_position: 300 });
    return t;
  }

  it('says no longer where the viewer is: that is where the new session starts', async () => {
    const t = await restarting();
    expect(t.controller.reading()?.position).toBe(300);
  });

  it('still takes a pause, and the new session then waits for the viewer', async () => {
    const t = await restarting();
    t.controller.onPause();
    await t.starts[1]!.answer(playable('s2'));
    expect(t.state()).toMatchObject({ kind: 'ready', sessionId: 's2', autoplay: false });
  });

  it('takes the way back of its quality pick along: the new one has a recovery instead', async () => {
    const t = await playingAt77();
    void t.controller.qualityChange('480p');
    await t.replans[0]!.answer(playable('s1', 2));
    void t.controller.trackChange(PICK, 'audio');
    await t.replans[1]!.answer(GONE);
    await t.starts[1]!.answer(playable('s2'));
    t.controller.attachEngine(new FakeEngine());
    void t.controller.onMediaError(DECODE);
    expect(t.replans[2]?.body).toMatchObject({ operation: 'failure_recovery' });
  });
});

describe('a seek asked while the session starts anew', () => {
  it.each([
    ['the player', {}, [300], []],
    ['the server', serverSeeks(), [], [['seek_reanchor', 300]]],
  ] as const)('is taken by %s on the new session', async (_name, extra, seeks, sent) => {
    const t = await playingAt77();
    void t.controller.trackChange(PICK, 'audio');
    await t.replans[0]!.answer(GONE);
    expect(t.starts[1]?.body).toMatchObject({ start_position: 77 });
    void t.controller.seekTo(300);
    await t.starts[1]!.answer(playable('s2', 1, extra));
    expect(t.play(0).seeks).toEqual(seeks);
    expect(t.sent().slice(1)).toEqual(sent);
  });
});

describe('a seek asked while a change the viewer made is out', () => {
  async function changing(answer: Answer) {
    const t = await playingAt77();
    void t.controller.trackChange(PICK, 'audio');
    void t.controller.seekTo(300);
    await t.replans[0]!.answer(answer);
    return t;
  }

  it('is where a new session starts when the old one is unknown', async () => {
    const t = await changing(GONE);
    expect(t.starts[1]?.body).toMatchObject({ start_position: 300 });
    await t.starts[1]!.answer(playable('s2'));
    expect(t.play(0).seeks).toEqual([]);
  });

  it('also when the server was replaced and the start is sent again', async () => {
    const t = await playingAt77();
    void t.controller.trackChange(PICK, 'audio');
    await t.replans[0]!.answer(GONE);
    void t.controller.seekTo(300);
    await t.starts[1]!.answer({ code: 'installation_changed', status: 409 });
    expect(t.starts.map((call) => call.body.start_position)).toEqual([0, 77, 300]);
  });

  it('is dropped by the error screen', async () => {
    const t = await changing(terminalDecision());
    expect(t.state()?.kind).toBe('error');
    t.controller.onLoadedMetadata();
    await t.wait(5000);
    expect(t.engine.seeks).toEqual([]);
    expect(t.replans).toHaveLength(1);
  });

  it('stays with the new session when the server answers the same seek of the old one late', async () => {
    const t = await playingAt77(serverSeeks());
    void t.controller.seekTo(300);
    Object.assign(t.report, { status: 410, code: 'playback_session_paused_timeout' });
    await t.wait(10_000);
    void t.controller.continueAt(77);
    await t.wait(0);
    await t.starts[1]!.answer(playable('s2'));
    void t.controller.seekTo(300);
    await t.replans[0]!.answer(REFUSED);
    expect(t.play(0).seeks).toEqual([300]);
  });
});

describe('a disposal while an answer is being handled', () => {
  // The answer passes through several promises before it reaches the screen's state: whichever of
  // them the disposal comes after, the screen that is gone hears nothing.
  it.each(Array.from({ length: 12 }, (_, steps) => steps))(
    'tells the screen nothing, %i steps after a terminal answer',
    async (steps) => {
      const t = await playingAt77();
      void t.controller.trackChange(PICK, 'audio');
      const handled = t.replans[0]!.answer(terminalDecision());
      for (let step = 0; step < steps; step += 1) await Promise.resolve();
      t.controller.dispose();
      const shown = t.states.length;
      await handled;
      expect(t.states).toHaveLength(shown);
    },
  );
});
