// The control channel through the real PlaybackController: when it opens and closes with the
// session, and what each server command does to the player (a FakeEngine) and how it is answered.
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSiloClient } from '../api/client';
import { Session } from '../api/session';
import { currentTransport } from '../api/transport';
import { BASE_URL, account } from '../test/apiFixtures';
import { FakeEngine } from '../test/fakeEngine';
import { FakeSocket } from '../test/fakeSocket';
import {
  ACCESS_TOKEN,
  CONTROL_TICKET,
  INSTALLATION_ID,
  SESSION_ID,
  playableDecision,
  playbackPlan,
  servePlayback,
  terminalDecision,
  until,
} from '../test/playbackFixtures';
import { memoryStorage, testDevice } from '../test/renderFlow';
import type { ServerNotice } from './control/commands';
import { PlaybackController } from './session/PlaybackController';
import { clearInstallationCache } from './session/startSession';
import type { SessionState } from './session/types';

type Json = Record<string, unknown>;

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
const controllers: PlaybackController[] = [];
afterEach(async () => {
  for (const controller of controllers.splice(0)) {
    // As the screen does when its video goes away. A controller whose session timed out while
    // paused stops nothing when it is disposed: its freeze check would run on past the file.
    controller.attachEngine(null);
    controller.dispose();
  }
  await new Promise((resolve) => setTimeout(resolve, 20));
  server.resetHandlers();
});
afterAll(() => server.close());
beforeEach(() => {
  window.localStorage.clear();
  clearInstallationCache();
});

function setup(serve: Parameters<typeof servePlayback>[1] = {}) {
  const calls = servePlayback(server, serve);
  const session = new Session(memoryStorage());
  session.set({
    accessToken: ACCESS_TOKEN,
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  const client = createSiloClient({
    baseUrl: BASE_URL,
    transport: currentTransport,
    session,
    device: testDevice,
  });
  const states: SessionState[] = [];
  const notices: ServerNotice[] = [];
  const controller = new PlaybackController({
    client,
    baseUrl: BASE_URL,
    session,
    contentId: 'm1',
    onState: (state) => states.push(state),
    onMediaError: () => undefined,
    onNotice: (notice) => notices.push(notice),
    onEnded: () => undefined,
  });
  controllers.push(controller);
  return { calls, controller, states, notices, engine: new FakeEngine() };
}

/** Started and, unless told otherwise, attached to the fake engine and playing. */
async function playing(options: { engine?: boolean; serve?: Parameters<typeof setup>[0] } = {}) {
  const ctx = setup(options.serve);
  await ctx.controller.begin();
  if (options.engine !== false) {
    ctx.controller.attachEngine(ctx.engine);
    ctx.engine.paused = false;
    ctx.controller.onPlaying();
  }
  return ctx;
}

/** The socket of the first connection, open and with its hello read. */
async function connected(ctx: Awaited<ReturnType<typeof playing>>) {
  await until(() => FakeSocket.instances.length > 0);
  const socket = FakeSocket.last();
  socket.open();
  return { ...ctx, socket };
}

const command = (id: string, name: string, extra: Json = {}) => ({
  type: 'command',
  command_id: id,
  session_id: SESSION_ID,
  name,
  payload: {},
  ...extra,
});

/** The results the client sent so far, by command id. */
const results = (socket: FakeSocket) =>
  socket
    .frames()
    .filter((frame) => frame.type === 'result')
    .map((frame) => ({ id: frame.command_id, status: frame.status, error: frame.error }));

const answered = (socket: FakeSocket, count: number) =>
  until(() => results(socket).length >= count);

describe('the channel and the session', () => {
  it('opens with the session id: ticket request, address, protocols and hello', async () => {
    const ctx = await playing();
    const { socket } = await connected(ctx);
    expect(ctx.calls.tickets).toHaveLength(1);
    expect(ctx.calls.tickets[0]).toMatchObject({
      sessionId: SESSION_ID,
      body: { installation_id: INSTALLATION_ID },
    });
    expect(ctx.calls.tickets[0]!.headers.get('authorization')).toBe(`Bearer ${ACCESS_TOKEN}`);
    expect(socket.url).toBe(
      `wss://silo.example.test/api/v2/playback/sessions/${SESSION_ID}/control/ws`,
    );
    expect(socket.protocols).toEqual(['silo.playback-control.v2', `silo.ticket.${CONTROL_TICKET}`]);
    expect(socket.frames()[0]).toMatchObject({
      type: 'hello',
      session_id: SESSION_ID,
      client: { name: 'chute', version: __APP_VERSION__ },
    });
  });

  it('is replaced when the session id changes, and the old socket is closed', async () => {
    const second = playableDecision(
      playbackPlan({ plan_id: 'plan:9', session_id: 'session-2' }),
      'session-2',
    );
    const ctx = await playing({ serve: { start: [playableDecision(), second] } });
    const { socket } = await connected(ctx);
    server.use(
      http.post(`${BASE_URL}/api/v2/playback/:sessionId/progress`, () =>
        HttpResponse.json({ type: 'x/playback_session_not_found', status: 404 }, { status: 404 }),
      ),
    );
    ctx.engine.currentTime = 80;
    ctx.controller.onPause();
    await until(() => FakeSocket.instances.length === 2);
    expect(socket.closeCalls).toBe(1);
    expect(FakeSocket.last().url).toContain('/sessions/session-2/control/ws');
    expect(ctx.calls.tickets.map((ticket) => ticket.sessionId)).toEqual([SESSION_ID, 'session-2']);
  });

  it('is untouched by a replan that keeps the id', async () => {
    const ctx = await playing();
    const { socket } = await connected(ctx);
    await ctx.controller.trackChange({ audio: { id: 'file:1:audio:0', index: 0 } }, 'audio');
    expect(ctx.calls.replan).toHaveLength(1);
    expect(FakeSocket.instances).toHaveLength(1);
    expect(socket.closeCalls).toBe(0);
    expect(ctx.calls.tickets).toHaveLength(1);
  });

  it('is replaced when a replan moves the session to another id', async () => {
    const moved = playableDecision(
      playbackPlan({ plan_id: 'plan:2', plan_attempt_key: 'v3:key-2', session_id: 'session-2' }),
      'session-2',
    );
    const ctx = await playing({ serve: { replan: [moved] } });
    const { socket } = await connected(ctx);
    await ctx.controller.trackChange({ audio: { id: 'file:1:audio:0', index: 0 } }, 'audio');
    await until(() => FakeSocket.instances.length === 2);
    expect(socket.closeCalls).toBe(1);
    expect(FakeSocket.last().url).toContain('/sessions/session-2/control/ws');
  });

  it('closes on stop, with no new connection', async () => {
    const ctx = await playing();
    const { socket } = await connected(ctx);
    await ctx.controller.stop();
    expect(socket.closeCalls).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(FakeSocket.instances).toHaveLength(1);
    expect(ctx.calls.tickets).toHaveLength(1);
  });

  it('closes when the session fails for good', async () => {
    const ctx = await playing();
    const { socket } = await connected(ctx);
    server.use(
      http.post(`${BASE_URL}/api/v2/playback/:sessionId/progress`, () =>
        HttpResponse.json({ type: 'x/playback_session_ended', status: 410 }, { status: 410 }),
      ),
    );
    ctx.controller.onPause();
    await until(() => ctx.states.at(-1)?.kind === 'error');
    expect(socket.closeCalls).toBe(1);
  });

  it('closes when the server ended the session after a paused timeout', async () => {
    const ctx = await playing();
    const { socket } = await connected(ctx);
    server.use(
      http.post(`${BASE_URL}/api/v2/playback/:sessionId/progress`, () =>
        HttpResponse.json(
          { type: 'x/playback_session_paused_timeout', status: 410 },
          { status: 410 },
        ),
      ),
    );
    ctx.controller.onPause();
    await until(() => ctx.states.at(-1)?.kind === 'pausedTimeout');
    expect(socket.closeCalls).toBe(1);
  });

  it('ends in the paused-timeout notice when the ticket request finds the session so ended', async () => {
    const ctx = setup();
    server.use(
      http.post(`${BASE_URL}/api/v2/playback/sessions/:sessionId/control/ws-ticket`, () =>
        HttpResponse.json(
          { type: 'x/playback_session_paused_timeout', status: 410 },
          { status: 410 },
        ),
      ),
    );
    await ctx.controller.begin();
    ctx.controller.attachEngine(ctx.engine);
    await until(() => ctx.states.at(-1)?.kind === 'pausedTimeout');
    expect(FakeSocket.instances).toHaveLength(0);
  });

  it('does not touch the player for any other 410 of the ticket request', async () => {
    const ctx = setup();
    server.use(
      http.post(`${BASE_URL}/api/v2/playback/sessions/:sessionId/control/ws-ticket`, () =>
        HttpResponse.json({ type: 'x/playback_session_ended', status: 410 }, { status: 410 }),
      ),
    );
    await ctx.controller.begin();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(ctx.states.at(-1)?.kind).toBe('ready');
    expect(FakeSocket.instances).toHaveLength(0);
  });
});

describe('the channel through restarts and failures', () => {
  const progressAnswers = (status: number, code: string) =>
    http.post(`${BASE_URL}/api/v2/playback/:sessionId/progress`, () =>
      HttpResponse.json({ type: `x/${code}`, status }, { status }),
    );
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it('closes on a failure that ends the session in an error, and mints nothing afterwards', async () => {
    const ctx = await playing({ serve: { replan: [terminalDecision()] } });
    const { socket } = await connected(ctx);
    await ctx.controller.trackChange({ audio: { id: 'x', index: 9 } }, 'audio');
    expect(ctx.states.at(-1)).toMatchObject({ kind: 'error', reason: 'terminal' });
    expect(socket.closeCalls).toBe(1);
    await wait(700);
    expect(ctx.calls.tickets).toHaveLength(1);
    expect(FakeSocket.instances).toHaveLength(1);
  });

  it('closes the old socket as the session is given up, before the new one has started', async () => {
    const ctx = await playing();
    const { socket } = await connected(ctx);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.post(`${BASE_URL}/api/v2/playback/start`, async () => {
        await gate;
        return HttpResponse.json(
          playableDecision(
            playbackPlan({ plan_id: 'plan:9', session_id: 'session-2' }),
            'session-2',
          ),
          { status: 201 },
        );
      }),
      progressAnswers(404, 'playback_session_not_found'),
    );
    ctx.controller.onPause();
    await until(() => socket.closeCalls === 1);
    expect(FakeSocket.instances).toHaveLength(1);
    release();
    await until(() => FakeSocket.instances.length === 2);
    expect(FakeSocket.last().url).toContain('/sessions/session-2/');
  });

  it('opens a new channel when the session continues after a paused timeout, with the same id', async () => {
    const ctx = await playing();
    const { socket } = await connected(ctx);
    server.use(progressAnswers(410, 'playback_session_paused_timeout'));
    ctx.controller.onPause();
    await until(() => ctx.states.at(-1)?.kind === 'pausedTimeout');
    expect(socket.closeCalls).toBe(1);
    server.resetHandlers();
    servePlayback(server);
    await ctx.controller.continueAt(10);
    await until(() => FakeSocket.instances.length === 2);
    expect(FakeSocket.last().url).toBe(socket.url);
    expect(FakeSocket.last()).not.toBe(socket);
  });
});

describe('server commands', () => {
  it('pauses the engine and completes', async () => {
    const ctx = await connected(await playing());
    ctx.socket.receive(command('c1', 'pause'));
    await answered(ctx.socket, 1);
    expect(ctx.engine.pause).toHaveBeenCalledTimes(1);
    expect(results(ctx.socket)).toEqual([{ id: 'c1', status: 'completed', error: undefined }]);
  });

  it('completes a pause without an engine', async () => {
    const ctx = await connected(await playing({ engine: false }));
    ctx.socket.receive(command('c1', 'pause'));
    await answered(ctx.socket, 1);
    expect(results(ctx.socket)[0]).toMatchObject({ status: 'completed' });
  });

  it('plays on unpause, and rejects with the engine message when play() refuses', async () => {
    const ctx = await connected(await playing());
    ctx.engine.paused = true;
    ctx.socket.receive(command('c1', 'unpause'));
    await answered(ctx.socket, 1);
    expect(ctx.engine.play).toHaveBeenCalledTimes(1);
    expect(results(ctx.socket)[0]).toMatchObject({ id: 'c1', status: 'completed' });

    ctx.engine.play.mockRejectedValueOnce(new DOMException('Not allowed', 'NotAllowedError'));
    ctx.socket.receive(command('c2', 'unpause'));
    await answered(ctx.socket, 2);
    expect(results(ctx.socket)[1]).toMatchObject({
      id: 'c2',
      status: 'rejected',
      error: 'Not allowed',
    });

    ctx.engine.play.mockRejectedValueOnce(new Error(''));
    ctx.socket.receive(command('c3', 'unpause'));
    await answered(ctx.socket, 3);
    expect(results(ctx.socket)[2]).toMatchObject({ status: 'rejected', error: 'command_failed' });
  });

  it('toggles on play_pause: a playing video pauses, a paused one plays', async () => {
    const ctx = await connected(await playing());
    ctx.socket.receive(command('c1', 'play_pause'));
    await answered(ctx.socket, 1);
    expect(ctx.engine.pause).toHaveBeenCalledTimes(1);
    expect(ctx.engine.play).not.toHaveBeenCalled();
    ctx.engine.paused = true;
    ctx.socket.receive(command('c2', 'play_pause'));
    await answered(ctx.socket, 2);
    expect(ctx.engine.play).toHaveBeenCalledTimes(1);
  });

  it.each(['position', 'position_seconds', 'seconds'])(
    'seeks to an absolute position given as %s',
    async (field) => {
      const ctx = await connected(await playing());
      ctx.socket.receive(command('c1', 'seek', { payload: { [field]: 1234 } }));
      await answered(ctx.socket, 1);
      expect(ctx.engine.seeks.at(-1)).toBe(1234);
      expect(results(ctx.socket)[0]).toMatchObject({ status: 'completed' });
    },
  );

  it('rejects a seek without a position', async () => {
    const ctx = await connected(await playing());
    ctx.socket.receive(command('c1', 'seek', { payload: {} }));
    await answered(ctx.socket, 1);
    expect(ctx.engine.seeks).toHaveLength(0);
    expect(results(ctx.socket)[0]).toMatchObject({
      status: 'rejected',
      error: 'missing_seek_position',
    });
  });

  it('rejects a play_pause on a paused engine whose play() refuses, with its message', async () => {
    const ctx = await connected(await playing());
    ctx.engine.paused = true;
    ctx.engine.play.mockRejectedValueOnce(new Error('Not allowed'));
    ctx.socket.receive(command('c1', 'play_pause'));
    await answered(ctx.socket, 1);
    expect(results(ctx.socket)[0]).toMatchObject({ status: 'rejected', error: 'Not allowed' });
  });

  it('answers a seek only when the seek is through, and rejects one that fails', async () => {
    const ctx = await connected(await playing());
    let finish!: () => void;
    const seek = vi
      .spyOn(ctx.controller, 'seekTo')
      .mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)))
      .mockRejectedValueOnce(new Error('seek failed'));
    ctx.socket.receive(command('c1', 'seek', { payload: { position: 5 } }));
    await until(() => seek.mock.calls.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(results(ctx.socket)).toHaveLength(0);
    finish();
    await answered(ctx.socket, 1);
    expect(results(ctx.socket)[0]).toMatchObject({ id: 'c1', status: 'completed' });

    ctx.socket.receive(command('c2', 'seek', { payload: { position: 6 } }));
    await answered(ctx.socket, 2);
    expect(results(ctx.socket)[1]).toMatchObject({
      id: 'c2',
      status: 'rejected',
      error: 'seek failed',
    });
  });

  it.each(['unpause', 'play_pause', 'seek'])(
    'rejects %s without an engine as player_not_ready',
    async (name) => {
      const ctx = await connected(await playing({ engine: false }));
      ctx.socket.receive(command('c1', name, { payload: { position: 5 } }));
      await answered(ctx.socket, 1);
      expect(results(ctx.socket)[0]).toMatchObject({
        status: 'rejected',
        error: 'player_not_ready',
      });
    },
  );

  it.each([
    ['set_volume', 'unsupported'],
    ['play_media', 'unsupported'],
    ['set_audio_track', 'unsupported'],
    ['set_subtitle_track', 'unsupported'],
    ['plan_invalidated', 'plan_invalidation_unsupported'],
  ])('rejects %s as %s', async (name, code) => {
    const ctx = await connected(await playing());
    ctx.socket.receive(command('c1', name));
    await answered(ctx.socket, 1);
    expect(results(ctx.socket)[0]).toMatchObject({ status: 'rejected', error: code });
  });

  it('hands notices to the screen with a rising id', async () => {
    const ctx = await connected(await playing());
    ctx.socket.receive(
      command('c1', 'display_message', { payload: { title: 'Hi', message: 'Dinner is ready' } }),
    );
    ctx.socket.receive(command('c2', 'server_restarting'));
    await answered(ctx.socket, 2);
    expect(ctx.notices).toEqual([
      { id: 1, tone: 'info', kind: 'message', title: 'Hi', message: 'Dinner is ready' },
      { id: 2, tone: 'warning', kind: 'restarting', title: null, message: null },
    ]);
    expect(results(ctx.socket).map((result) => result.status)).toEqual(['completed', 'completed']);
  });
});

describe('stop and terminate', () => {
  it.each(['stop', 'terminate'])(
    'a %s by an administrator runs the stop sequence, shows the notice, answers, then closes',
    async (name) => {
      const ctx = await playing();
      const order: string[] = [];
      const stops: Json[] = [];
      server.use(
        http.delete(`${BASE_URL}/api/v2/playback/:sessionId`, async ({ request }) => {
          stops.push((await request.json()) as Json);
          order.push('delete');
          return HttpResponse.json({ outcome: 'stopped' });
        }),
      );
      const { socket } = await connected(ctx);
      const send = socket.send.bind(socket);
      socket.send = (data) => {
        const frame = JSON.parse(data) as Json;
        if (frame.type === 'result') order.push('result');
        send(data);
      };
      const close = socket.close.bind(socket);
      socket.close = () => {
        order.push('close');
        close();
      };
      ctx.engine.currentTime = 321;

      socket.receive(
        command('c1', name, {
          issued_by: { kind: 'admin' },
          reason: 'maintenance',
          payload: { title: 'Goodbye' },
        }),
      );
      await until(() => order.includes('close'));
      expect(order).toEqual(['delete', 'result', 'close']);
      expect(results(socket)[0]).toMatchObject({ status: 'completed' });
      expect(ctx.engine.released).toBe(true);
      expect(ctx.states.at(-1)).toEqual({
        kind: 'endedByServer',
        admin: true,
        title: 'Goodbye',
        message: 'maintenance',
      });
      expect(stops).toHaveLength(1);
      expect(stops[0]!.position).toBe(321);
      await new Promise((resolve) => setTimeout(resolve, 700));
      expect(FakeSocket.instances).toHaveLength(1);
    },
  );

  it('shows the notice before the stop request is through', async () => {
    const ctx = await playing();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.delete(`${BASE_URL}/api/v2/playback/:sessionId`, async () => {
        await gate;
        return HttpResponse.json({ outcome: 'stopped' });
      }),
    );
    const { socket } = await connected(ctx);
    socket.receive(command('c1', 'stop', { payload: { message: 'Bye' } }));
    await until(() => ctx.states.at(-1)?.kind === 'endedByServer');
    expect(ctx.states.at(-1)).toEqual({
      kind: 'endedByServer',
      admin: false,
      title: null,
      message: 'Bye',
    });
    expect(results(socket)).toHaveLength(0);
    expect(socket.closeCalls).toBe(0);
    release();
    await answered(socket, 1);
  });

  it('still answers when the viewer leaves while the stop is under way', async () => {
    const ctx = await playing();
    const { socket } = await connected(ctx);
    socket.receive(command('c1', 'stop'));
    await until(() => ctx.states.at(-1)?.kind === 'endedByServer');
    ctx.controller.dispose();
    await answered(socket, 1);
    expect(results(socket)[0]).toMatchObject({ status: 'completed' });
    await until(() => socket.closeCalls === 1);
  });

  it('answers a second stop completed without running the sequence again', async () => {
    const ctx = await playing();
    const { socket } = await connected(ctx);
    socket.receive(command('c1', 'stop'));
    socket.receive(command('c2', 'terminate'));
    await answered(socket, 2);
    expect(ctx.calls.stop).toHaveLength(1);
  });

  it('ignores a stop that arrives after the viewer stopped', async () => {
    const ctx = await playing();
    const { socket } = await connected(ctx);
    // The viewer's own stop closes the channel at once; the server's late command finds it so.
    await ctx.controller.stop();
    socket.receive(command('c1', 'stop'));
    expect(results(socket)).toHaveLength(0);
    expect(ctx.states.some((state) => state.kind === 'endedByServer')).toBe(false);
  });
});
