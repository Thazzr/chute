// The control channel against a fake socket and fake timers: connecting, hello, the answers to
// commands and every way a connection ends.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeSocket } from '../../test/fakeSocket';
import {
  ControlChannel,
  MAX_RETRY_AFTER_MS,
  RECONNECT_DELAYS_MS,
  type MintResult,
} from './ControlChannel';
import type { ControlCommand } from './protocol';

const TICKET = 'A'.repeat(43);

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.instances = [];
});
afterEach(() => vi.useRealTimers());

function setup(options: { mints?: MintResult[]; createSocket?: () => FakeSocket } = {}) {
  const mints = [...(options.mints ?? [])];
  const mint = vi.fn(
    async (): Promise<MintResult> => mints.shift() ?? { kind: 'ticket', ticket: TICKET },
  );
  const executed: ControlCommand[] = [];
  const run = vi.fn((command: ControlCommand) => {
    executed.push(command);
    return Promise.resolve();
  });
  const onPausedTimeout = vi.fn();
  const channel = new ControlChannel({
    sessionId: 's1',
    url: 'wss://silo.example/api/v2/playback/sessions/s1/control/ws',
    client: { name: 'chute', version: '9.9.9' },
    mint,
    createSocket: options.createSocket ?? ((url, protocols) => new FakeSocket(url, protocols)),
    run,
    onPausedTimeout,
  });
  return { channel, mint, run, executed, onPausedTimeout };
}

/** Lets the mint's promise settle. */
const settle = () => vi.advanceTimersByTimeAsync(0);

async function connected(options: Parameters<typeof setup>[0] = {}) {
  const ctx = setup(options);
  ctx.channel.start();
  await settle();
  const socket = FakeSocket.last();
  socket.open();
  return { ...ctx, socket };
}

const commandText = (id: string, name = 'pause', extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    type: 'command',
    command_id: id,
    session_id: 's1',
    name,
    payload: {},
    ...extra,
  });

describe('connecting', () => {
  it('opens the socket with the protocol and the ticket and says hello once open', async () => {
    const { channel, socket } = await connected();
    expect(socket.url).toBe('wss://silo.example/api/v2/playback/sessions/s1/control/ws');
    expect(socket.protocols).toEqual(['silo.playback-control.v2', `silo.ticket.${TICKET}`]);
    expect(socket.frames()).toEqual([
      {
        type: 'hello',
        session_id: 's1',
        client: { name: 'chute', version: '9.9.9' },
        capabilities: { commands: expect.arrayContaining(['pause', 'stop', 'display_message']) },
      },
    ]);
    channel.close();
  });

  it('sends nothing before the socket is open', async () => {
    const { channel } = setup();
    channel.start();
    await settle();
    expect(FakeSocket.last().sent).toEqual([]);
    channel.close();
  });
});

describe('commands', () => {
  it('acks before the action runs and answers completed after it', async () => {
    let finish!: () => void;
    const { channel, socket, run } = await connected();
    run.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    socket.receive(commandText('c1', 'pause'));
    expect(run).toHaveBeenCalledTimes(1);
    expect(socket.frames().slice(1)).toEqual([
      { type: 'ack', command_id: 'c1', session_id: 's1', status: 'accepted' },
    ]);
    finish();
    await settle();
    expect(socket.frames().slice(1)).toEqual([
      { type: 'ack', command_id: 'c1', session_id: 's1', status: 'accepted' },
      { type: 'result', command_id: 'c1', session_id: 's1', status: 'completed' },
    ]);
    channel.close();
  });

  it('answers rejected with the error message as the code', async () => {
    const { channel, socket, run } = await connected();
    run.mockRejectedValueOnce(new Error('player_not_ready'));
    socket.receive(commandText('c1', 'seek'));
    await settle();
    expect(socket.frames().at(-1)).toEqual({
      type: 'result',
      command_id: 'c1',
      session_id: 's1',
      status: 'rejected',
      error: 'player_not_ready',
    });
    channel.close();
  });

  it('answers command_failed when the failure has no message', async () => {
    const { channel, socket, run } = await connected();
    run.mockRejectedValueOnce(new Error(''));
    run.mockRejectedValueOnce('boom');
    socket.receive(commandText('c1'));
    socket.receive(commandText('c2'));
    await settle();
    const results = socket.frames().filter((frame) => frame.type === 'result');
    expect(results.map((frame) => frame.error)).toEqual(['command_failed', 'command_failed']);
    channel.close();
  });

  it('does not wait for one command to finish before running the next', async () => {
    const { channel, socket, run } = await connected();
    run.mockImplementationOnce(() => new Promise<void>(() => undefined));
    socket.receive(commandText('c1'));
    socket.receive(commandText('c2'));
    expect(run).toHaveBeenCalledTimes(2);
    channel.close();
  });

  it.each([
    ['text that is no JSON', 'nope'],
    ['an event', JSON.stringify({ type: 'event', name: 'x' })],
    ['another session', commandText('c1', 'pause', { session_id: 'other' })],
    ['an unknown name', commandText('c1', 'reboot')],
    ['a frame without a command id', commandText('c1', 'pause', { command_id: undefined })],
  ])('ignores %s without any answer', async (_label, text) => {
    const { channel, socket, run } = await connected();
    socket.receive(text);
    await settle();
    expect(run).not.toHaveBeenCalled();
    expect(socket.frames()).toHaveLength(1);
    channel.close();
  });

  it('runs a command id once per connection and again on a new connection', async () => {
    const { channel, socket, run } = await connected();
    socket.receive(commandText('c1'));
    socket.receive(commandText('c1'));
    await settle();
    expect(run).toHaveBeenCalledTimes(1);
    expect(socket.frames().filter((frame) => frame.type === 'ack')).toHaveLength(1);

    socket.drop();
    await vi.advanceTimersByTimeAsync(RECONNECT_DELAYS_MS[0]!);
    const next = FakeSocket.last();
    next.open();
    next.receive(commandText('c1'));
    await settle();
    expect(run).toHaveBeenCalledTimes(2);
    channel.close();
  });

  it('drops a result that comes after the socket closed', async () => {
    const { channel, socket, run } = await connected();
    let finish!: () => void;
    run.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    socket.receive(commandText('c1'));
    const sentBefore = socket.sent.length;
    socket.drop();
    finish();
    await settle();
    expect(socket.sent).toHaveLength(sentBefore);
    channel.close();
  });
});

describe('reconnecting', () => {
  it('waits 0.5, 1, 2, 5, 10, 30 s and then 30 s again after failed tickets', async () => {
    const failed: MintResult = { kind: 'failed' };
    const { channel, mint } = setup({ mints: Array(8).fill(failed) });
    channel.start();
    await settle();
    expect(mint).toHaveBeenCalledTimes(1);
    const waits = [500, 1_000, 2_000, 5_000, 10_000, 30_000, 30_000];
    for (const [index, wait] of waits.entries()) {
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(mint).toHaveBeenCalledTimes(index + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(mint).toHaveBeenCalledTimes(index + 2);
    }
    channel.close();
  });

  it('reconnects after a close, whatever its code, and the next wait is the first again', async () => {
    const failed: MintResult = { kind: 'failed' };
    const { channel, mint } = setup({ mints: [failed, failed] });
    channel.start();
    await settle();
    await vi.advanceTimersByTimeAsync(500);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(mint).toHaveBeenCalledTimes(3);
    const socket = FakeSocket.last();
    socket.open();
    socket.drop();
    // The counter was reset by the open: 0.5 s, not 2 s.
    await vi.advanceTimersByTimeAsync(499);
    expect(mint).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(mint).toHaveBeenCalledTimes(4);
    channel.close();
  });

  it('mints a fresh ticket for every attempt', async () => {
    const { channel, mint } = setup({
      mints: [
        { kind: 'ticket', ticket: 'B'.repeat(43) },
        { kind: 'ticket', ticket: 'C'.repeat(43) },
      ],
    });
    channel.start();
    await settle();
    FakeSocket.last().drop();
    await vi.advanceTimersByTimeAsync(500);
    expect(mint).toHaveBeenCalledTimes(2);
    expect(FakeSocket.instances.map((socket) => socket.protocols[1])).toEqual([
      `silo.ticket.${'B'.repeat(43)}`,
      `silo.ticket.${'C'.repeat(43)}`,
    ]);
    channel.close();
  });

  it('closes the socket on an error, and the close reconnects', async () => {
    const { channel, mint, socket } = await connected();
    socket.fail();
    expect(socket.closeCalls).toBe(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(mint).toHaveBeenCalledTimes(2);
    channel.close();
  });

  it('tries again after a constructor that throws', async () => {
    let attempts = 0;
    const { channel } = setup({
      createSocket: () => {
        attempts += 1;
        if (attempts === 1) throw new Error('SecurityError');
        return new FakeSocket('u', []);
      },
    });
    channel.start();
    await settle();
    expect(attempts).toBe(1);
    await vi.advanceTimersByTimeAsync(499);
    expect(attempts).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(attempts).toBe(2);
    channel.close();
  });

  it('lets a Retry-After of 3 s raise the first 0.5 s step', async () => {
    const { channel, mint } = setup({ mints: [{ kind: 'failed', retryAfter: 3 }] });
    channel.start();
    await settle();
    await vi.advanceTimersByTimeAsync(2_999);
    expect(mint).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(mint).toHaveBeenCalledTimes(2);
    channel.close();
  });

  it('keeps the step when it is longer than the Retry-After', async () => {
    const failed: MintResult = { kind: 'failed' };
    const { channel, mint } = setup({
      mints: [failed, failed, failed, failed, failed, failed, { kind: 'failed', retryAfter: 3 }],
    });
    channel.start();
    await settle();
    for (const wait of [500, 1_000, 2_000, 5_000, 10_000, 30_000]) {
      await vi.advanceTimersByTimeAsync(wait);
    }
    expect(mint).toHaveBeenCalledTimes(7);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(mint).toHaveBeenCalledTimes(7);
    await vi.advanceTimersByTimeAsync(1);
    expect(mint).toHaveBeenCalledTimes(8);
    channel.close();
  });

  it('waits a Retry-After of 45 s as it is', async () => {
    const { channel, mint } = setup({ mints: [{ kind: 'failed', retryAfter: 45 }] });
    channel.start();
    await settle();
    await vi.advanceTimersByTimeAsync(44_999);
    expect(mint).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(mint).toHaveBeenCalledTimes(2);
    channel.close();
  });

  it('caps a Retry-After of 120 s at 60 s', async () => {
    const { channel, mint } = setup({ mints: [{ kind: 'failed', retryAfter: 120 }] });
    channel.start();
    await settle();
    await vi.advanceTimersByTimeAsync(MAX_RETRY_AFTER_MS - 1);
    expect(mint).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(mint).toHaveBeenCalledTimes(2);
    channel.close();
  });
});

describe('the end of the channel', () => {
  it('ends for good on a 410 and tells the paused timeout', async () => {
    const { channel, mint, onPausedTimeout } = setup({
      mints: [{ kind: 'gone', pausedTimeout: true }],
    });
    channel.start();
    await settle();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(onPausedTimeout).toHaveBeenCalledTimes(1);
    expect(mint).toHaveBeenCalledTimes(1);
    expect(FakeSocket.instances).toHaveLength(0);
  });

  it('ends for good on any other 410, without a word', async () => {
    const { channel, mint, onPausedTimeout } = setup({
      mints: [{ kind: 'gone', pausedTimeout: false }],
    });
    channel.start();
    await settle();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(onPausedTimeout).not.toHaveBeenCalled();
    expect(mint).toHaveBeenCalledTimes(1);
  });

  it('closes the socket and does not reconnect when the app closes it', async () => {
    const { channel, mint, socket } = await connected();
    channel.close();
    expect(socket.closeCalls).toBe(1);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(mint).toHaveBeenCalledTimes(1);
  });

  it('asks for no further ticket when it is closed while a reconnect waits', async () => {
    const { channel, mint } = setup({ mints: [{ kind: 'failed' }, { kind: 'failed' }] });
    channel.start();
    await settle();
    // Left alone, it tries again by itself; the second failure then waits for the next attempt.
    await vi.advanceTimersByTimeAsync(RECONNECT_DELAYS_MS[0]!);
    expect(mint).toHaveBeenCalledTimes(2);
    channel.close();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(mint).toHaveBeenCalledTimes(2);
  });

  it('opens no socket when it is closed while a ticket is being minted', async () => {
    let answer!: (result: MintResult) => void;
    const mint = vi.fn(() => new Promise<MintResult>((resolve) => (answer = resolve)));
    const createSocket = vi.fn(() => new FakeSocket('u', []));
    const channel = new ControlChannel({
      sessionId: 's1',
      url: 'wss://x/ws',
      client: { name: 'chute', version: '1' },
      mint,
      createSocket,
      run: vi.fn(() => Promise.resolve()),
      onPausedTimeout: vi.fn(),
    });
    channel.start();
    channel.close();
    answer({ kind: 'ticket', ticket: TICKET });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(createSocket).not.toHaveBeenCalled();
    expect(mint).toHaveBeenCalledTimes(1);
  });

  it('does not act on a failed mint after it was closed', async () => {
    let answer!: (result: MintResult) => void;
    const mint = vi.fn(() => new Promise<MintResult>((resolve) => (answer = resolve)));
    const channel = new ControlChannel({
      sessionId: 's1',
      url: 'wss://x/ws',
      client: { name: 'chute', version: '1' },
      mint,
      createSocket: () => new FakeSocket('u', []),
      run: vi.fn(() => Promise.resolve()),
      onPausedTimeout: vi.fn(),
    });
    channel.start();
    channel.close();
    answer({ kind: 'failed' });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(mint).toHaveBeenCalledTimes(1);
  });

  it('closes after the result of a stop, and not before it', async () => {
    const { channel, socket, run } = await connected();
    let finish!: () => void;
    run.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    socket.receive(commandText('c1', 'stop'));
    // The owner closes the channel while the stop is still running (the viewer left).
    channel.close();
    expect(socket.closeCalls).toBe(0);
    finish();
    await settle();
    expect(socket.frames().at(-1)).toEqual({
      type: 'result',
      command_id: 'c1',
      session_id: 's1',
      status: 'completed',
    });
    expect(socket.closeCalls).toBe(1);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(FakeSocket.instances).toHaveLength(1);
  });

  it.each(['stop', 'terminate'])('closes by itself after a completed %s', async (name) => {
    const { mint, socket } = await connected();
    socket.receive(commandText('c1', name));
    await settle();
    expect(socket.frames().at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    expect(socket.closeCalls).toBe(1);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(mint).toHaveBeenCalledTimes(1);
    expect(FakeSocket.instances).toHaveLength(1);
  });

  it('stays up after a stop that was rejected', async () => {
    const { channel, socket, run } = await connected();
    run.mockRejectedValueOnce(new Error('unsupported'));
    socket.receive(commandText('c1', 'stop'));
    await settle();
    expect(socket.frames().at(-1)).toMatchObject({ status: 'rejected' });
    expect(socket.closeCalls).toBe(0);
    channel.close();
  });

  it('closes after a rejected stop when the owner closed it meanwhile', async () => {
    const { channel, socket, run } = await connected();
    let fail!: (error: Error) => void;
    run.mockImplementationOnce(() => new Promise<void>((_, reject) => (fail = reject)));
    socket.receive(commandText('c1', 'stop'));
    channel.close();
    fail(new Error('unsupported'));
    await settle();
    expect(socket.closeCalls).toBe(1);
  });

  it('does not reconnect when the socket closes by itself while a stop runs after close()', async () => {
    const { channel, socket, run, mint } = await connected();
    let fail!: (error: Error) => void;
    run.mockImplementationOnce(() => new Promise<void>((_, reject) => (fail = reject)));
    socket.receive(commandText('c1', 'stop'));
    channel.close();
    socket.drop();
    fail(new Error('unsupported'));
    await settle();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mint).toHaveBeenCalledTimes(1);
    expect(FakeSocket.instances).toHaveLength(1);
  });

  it('keeps the socket for the second of two ending commands when the first is rejected', async () => {
    const { channel, socket, run } = await connected();
    let failFirst!: (error: Error) => void;
    let finishSecond!: () => void;
    run.mockImplementationOnce(() => new Promise<void>((_, reject) => (failFirst = reject)));
    run.mockImplementationOnce(() => new Promise<void>((resolve) => (finishSecond = resolve)));
    socket.receive(commandText('c1', 'stop'));
    socket.receive(commandText('c2', 'terminate'));
    channel.close();
    failFirst(new Error('unsupported'));
    await settle();
    expect(socket.closeCalls).toBe(0);
    finishSecond();
    await settle();
    const results = socket.frames().filter((frame) => frame.type === 'result');
    expect(results.map((frame) => [frame.command_id, frame.status])).toEqual([
      ['c1', 'rejected'],
      ['c2', 'completed'],
    ]);
    expect(socket.closeCalls).toBe(1);
  });

  it('runs no command that arrives after it was closed', async () => {
    const { channel, socket, run } = await connected();
    let finish!: () => void;
    run.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    socket.receive(commandText('c1', 'stop'));
    channel.close();
    socket.receive(commandText('c2', 'pause'));
    expect(run).toHaveBeenCalledTimes(1);
    finish();
    await settle();
  });
});
