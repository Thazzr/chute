// Keeping in step, against a player that behaves as the test TV was measured (2027-01-01, webOS 26)
// and a room that answers as the server does. The TV's clock is a minute and a half fast on purpose.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { components } from '../../../api/generated/schema';
import { partyMember, partyRoom } from '../../../test/partyFixtures';
import { keepInStep, type PartyPlayer } from './keepInStep';
import type { PlayerFrame, TransportCommand } from './roomConnection';

type Snapshot = components['schemas']['WatchTogetherRoomSnapshot'];

const SERVER_AHEAD_MS = -90_000;
const LEAD_MS = 500;

/** A TV's player. Its clock is read in steps of 0.2 s, and a seek says it is over before the picture runs. */
class SimulatedTv implements PartyPlayer {
  duration = 7200;
  /** How far before the target each seek lands, and how long until the picture runs; the last one stays. */
  lands: { early: number; after: number }[];
  prepared = false;
  begin() {
    this.prepared = false;
  }
  /** What can be reached without a new stream, which takes 2.4 s. */
  reach: (position: number) => boolean = () => true;
  seeks: { at: number; to: number }[] = [];
  private stands = true;
  private from = 0;
  private runsAt = Infinity;
  /** The seek that has not landed yet. A new stream leaves the old one running at first. */
  private landing?: { target: number; at: number; flagUntil: number; old?: () => number };
  /** The title has not run since the last seek that was sent while paused. */
  private cold = true;
  private dryUntil = 0;
  /** How long the picture still stands after each of the next starts, in a player that calls itself ready. */
  slow: number[] = [];

  constructor(readonly delivery: 'direct' | 'hls') {
    this.lands =
      delivery === 'direct'
        ? [
            { early: 3, after: 1100 },
            { early: 5, after: 1800 },
            { early: 0.4, after: 700 },
            { early: 4.1, after: 1500 },
          ]
        : [
            { early: 0, after: 700 },
            { early: 0, after: 300 },
          ];
  }

  /** Where the picture really is. */
  get real() {
    this.land();
    return Math.min(this.duration, this.from + Math.max(0, Date.now() - this.runsAt) / 1000);
  }
  get runs() {
    return !this.stands && Date.now() > this.runsAt;
  }
  /** A player pauses itself at its end. */
  get paused() {
    if (this.real >= this.duration) this.pause();
    return this.stands;
  }
  get ended() {
    return this.paused && !this.landing && this.from >= this.duration;
  }
  get position() {
    this.land();
    if (this.landing) return this.landing.old?.() ?? this.landing.target;
    return this.paused ? this.from : this.from + Math.floor((this.real - this.from) / 0.2) * 0.2;
  }
  get seeking() {
    return this.landing !== undefined && Date.now() < this.landing.flagUntil;
  }
  get hasMedia() {
    return Date.now() >= this.dryUntil && !(this.landing?.old && this.seeking);
  }
  canReach(position: number) {
    return this.reach(position);
  }
  play() {
    if (!this.paused) return;
    // A player at its end starts over.
    if (this.real >= this.duration) this.from = 0;
    this.stands = false;
    const late = this.cold && this.delivery === 'direct' ? 2700 : 0;
    this.runsAt =
      Math.max(Date.now(), this.landing?.at ?? 0, this.dryUntil) + late + (this.slow.shift() ?? 0);
    this.cold = false;
  }
  pause() {
    if (this.stands) return;
    if (this.landing) this.cold = true;
    this.from = this.landing ? this.from : this.real;
    this.stands = true;
    this.runsAt = Infinity;
  }
  seek(to: number) {
    const { early, after } = this.lands.length > 1 ? this.lands.shift()! : this.lands[0]!;
    const load = !this.reach(to);
    const wait = after + (load ? 2400 : 0);
    const sought = Date.now();
    const old = this.real;
    this.seeks.push({ at: sought, to });
    this.from = Math.max(0, to - early);
    this.landing = {
      target: to,
      at: Date.now() + wait,
      flagUntil: Date.now() + wait * 0.6,
      old: load
        ? () => (this.seeking ? old + (Date.now() - sought) / 1000 : this.landing!.target)
        : undefined,
    };
    if (this.stands) this.cold = true;
    else this.runsAt = this.landing.at;
  }
  /** The media runs out for a while. */
  stall(ms: number) {
    this.from = this.real;
    this.dryUntil = Date.now() + ms;
    if (!this.stands) this.runsAt = this.dryUntil;
  }
  /** Puts the picture elsewhere, as if it had drifted there. */
  slip(seconds: number) {
    this.from = this.real + seconds;
    if (!this.stands) this.runsAt = Date.now();
  }
  private land() {
    if (this.landing && Date.now() >= this.landing.at) this.landing = undefined;
  }
}

/** A room with one player of ours, which says what the server would. */
function party(delivery: 'direct' | 'hls' = 'direct', changes: Partial<Snapshot> = {}) {
  const tv = new SimulatedTv(delivery);
  const sent: { at: number; frame: PlayerFrame; onTheWay: boolean }[] = [];
  const statuses: string[] = [];
  let ids = 0;
  let open = true;
  let self = partyMember('Alex', { is_host: true, is_self: true });
  let snapshot = partyRoom({
    phase: 'playing',
    playback_state: 'waiting',
    selection_revision: 3,
    ...changes,
  });
  let command: TransportCommand | undefined;
  /** What a stall does: the room waits, or plays on without this player. */
  const room = { onStall: 'waits' as 'waits' | 'plays on', answers: true };

  const serverNow = () => Date.now() + SERVER_AHEAD_MS;
  const at = () =>
    command!.position_seconds +
    (command!.playback_state === 'playing'
      ? Math.max(0, serverNow() - Date.parse(command!.execute_at)) / 1000
      : 0);

  function tell(next: Partial<Snapshot> = {}, me: Partial<typeof self> = {}) {
    self = { ...self, ...me };
    snapshot = { ...snapshot, ...next, members: [self] };
    step.onSnapshot(snapshot);
  }
  function order(
    action: TransportCommand['action'],
    state: TransportCommand['playback_state'],
    position: number,
    other: Partial<TransportCommand> = {},
  ) {
    const next: TransportCommand = {
      command_id: `c${++ids}`,
      session_id: 's1',
      selection_revision: 3,
      action,
      position_seconds: position,
      execute_at: new Date(serverNow() + LEAD_MS).toISOString(),
      playback_state: state,
      ...other,
    };
    if (Object.keys(other).length === 0) {
      command = next;
      tell(
        { playback_state: state, is_paused: state !== 'playing' },
        state === 'waiting' ? { is_ready: false } : {},
      );
    }
    step.onCommand(next);
    return next;
  }
  const inAMoment = () => at() + (command!.playback_state === 'playing' ? LEAD_MS / 1000 : 0);

  function send(frame: PlayerFrame) {
    if (!open) return false;
    sent.push({ at: Date.now(), frame, onTheWay: step.status.gettingIntoStep });
    if (!room.answers) return true;
    if (frame.type === 'attach_session') {
      tell({ attached_session_id: frame.session_id });
      if (!command) order('pause', 'waiting', 0);
      // The server repeats the command a room waits on, and syncs to a playing one.
      else if (command.playback_state === 'waiting')
        step.onCommand({ ...command, session_id: frame.session_id });
      else
        order(
          command.playback_state === 'playing' ? 'play' : 'pause',
          command.playback_state,
          inAMoment(),
        );
    }
    if (frame.type === 'buffering') {
      if (room.onStall === 'waits') order('pause', 'waiting', frame.position_seconds);
      else tell({ self_ignore_wait: true }, { is_ready: false, is_buffering: true });
    }
    if (frame.type === 'ready') {
      if (command!.playback_state === 'waiting') {
        const off = Math.abs(frame.position_seconds - command!.position_seconds);
        if (frame.command_id !== command!.command_id || off > 1) return true;
      }
      tell({ self_ignore_wait: false }, { is_ready: true, is_buffering: false });
      order('play', 'playing', inAMoment());
    }
    return true;
  }

  const step = keepInStep({ send }, tv, ({ attached, gettingIntoStep }) =>
    statuses.push(`${attached ? 'attached' : 'apart'}${gettingIntoStep ? ', on the way' : ''}`),
  );
  stop = step.stop;
  const frames = (type?: PlayerFrame['type']) =>
    sent.map(({ frame }) => frame).filter((frame) => !type || frame.type === type);
  return {
    tv,
    step,
    room,
    sent,
    statuses,
    frames,
    tell,
    order,
    at,
    connect() {
      open = true;
      step.onState('connected');
      step.onSnapshot(snapshot);
      step.onClock(SERVER_AHEAD_MS);
    },
    /** The connection is gone, and the player has not been told yet. */
    cut: () => void (open = false),
    lose() {
      open = false;
      step.onState('disconnected');
    },
    /** How far the picture is before the room. */
    off: () => tv.real - at(),
    /** How far ahead of the room the first seek aimed. */
    lead: () => tv.seeks[0]!.to - (at() - (Date.now() - tv.seeks[0]!.at) / 1000),
  };
}

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/** A party that has started and plays in step. */
async function playing(delivery: 'direct' | 'hls' = 'direct', changes: Partial<Snapshot> = {}) {
  const all = party(delivery, changes);
  all.step.attach('s1');
  all.connect();
  await advance(8000);
  expect(all.tv.paused).toBe(false);
  expect(Math.abs(all.off())).toBeLessThan(0.1);
  all.sent.length = 0;
  all.tv.seeks.length = 0;
  return all;
}

let stop: () => void;
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  stop();
  vi.useRealTimers();
});

describe.each(['direct', 'hls'] as const)('with %s', (delivery) => {
  it('is in step after everything a room does, and never tells a pause of its own', async () => {
    const all = party(delivery);
    const { tv, step, order, at, off, sent } = all;
    const inStep = () => {
      expect(tv.paused).toBe(false);
      expect(Math.abs(off())).toBeLessThan(0.1);
    };
    // The room's own word at every report: a host that says otherwise decides for everyone. It holds
    // from the command on, before its time has come.
    let roomPaused = true;
    let checked = 0;
    const check = () => {
      for (const { frame, onTheWay } of sent.splice(0))
        if (frame.type === 'state_report') {
          expect(onTheWay).toBe(false);
          expect(frame.is_paused).toBe(roomPaused);
          expect(Math.abs(frame.position_seconds - at())).toBeLessThanOrEqual(1);
          checked += 1;
        }
    };
    const pass = async (ms: number) => {
      for (let passed = 0; passed < ms; passed += 50) {
        await advance(50);
        check();
      }
    };

    step.attach('s1');
    all.connect();
    roomPaused = false;
    await pass(8000);
    inStep();

    for (const ms of [5000, 5500, 6000]) {
      order('pause', 'paused', at() + 0.5);
      roomPaused = true;
      await pass(ms);
      expect(tv.paused).toBe(true);
      expect(Math.abs(off())).toBeLessThan(0.3);
      order('play', 'playing', at());
      roomPaused = false;
      await pass(3000);
      inStep();
    }

    // A seek of the viewer: the room waits for him and plays on from there.
    expect(step.seek(1800)).toBeUndefined();
    order('seek', 'waiting', 1800);
    await pass(12_000);
    inStep();
    expect(at()).toBeGreaterThan(1800);

    for (const [index, seconds] of [-3, 2.5, -40, 300, -2, -2].entries()) {
      tv.slip(seconds);
      await pass(15_000 + index * 500);
      inStep();
    }
    for (const onStall of ['waits', 'plays on'] as const) {
      all.room.onStall = onStall;
      tv.stall(6000);
      await pass(20_000);
      inStep();
    }
    tv.stall(1500);
    await pass(12_000);
    inStep();

    all.lose();
    await pass(4000);
    expect(tv.paused).toBe(false);
    all.connect();
    await pass(12_000);
    inStep();
    expect(checked).toBeGreaterThan(20);
  });

  it('is ready only where the title has run and reached the room’s place', async () => {
    const { tv, order, room, frames, sent, tell } = await playing(delivery);
    room.answers = false;
    const { command_id } = order('seek', 'waiting', 1800);
    while (!tv.paused) await advance(10);
    // At once: everyone waits for it.
    expect(frames('ready')).toHaveLength(1);
    await advance(3000);
    expect(tv.paused).toBe(true);
    expect(tv.real).toBeGreaterThanOrEqual(1800);
    expect(tv.real).toBeLessThan(1801);
    const told = frames('ready');
    expect(told.length).toBeGreaterThan(2);
    for (const frame of told)
      expect(frame).toEqual({
        type: 'ready',
        session_id: 's1',
        command_id,
        position_seconds: tv.real,
        is_paused: true,
      });
    // Until the room has heard it; it can still wait for others.
    sent.length = 0;
    tell({}, { is_ready: true });
    await advance(2000);
    expect(frames('ready')).toEqual([]);
    order('play', 'playing', 1800);
    await advance(3000);
    expect(frames('ready')).toEqual([]);
    expect(Math.abs(tv.real - 1802.5)).toBeLessThan(0.1);
  });
});

describe('a command', () => {
  it('is carried out at its time by the server’s clock, and only the newest of those that wait', async () => {
    const { tv, order, at } = await playing();
    order('pause', 'paused', at() + 0.5);
    await advance(300);
    order('pause', 'paused', at() + 0.5);
    await advance(300);
    expect(tv.paused).toBe(false);
    await advance(250);
    expect(tv.paused).toBe(true);
    const before = tv.real;
    order('play', 'playing', before);
    await advance(450);
    expect(tv.real).toBe(before);
    await advance(1050);
    expect(tv.real).toBeCloseTo(before + 1, 1);
  });

  it('does nothing when it is for another player or title, or was carried out before', async () => {
    const { tv, order, at, step, off } = await playing();
    const paused = order('pause', 'paused', at() + 0.5);
    await advance(1000);
    order('play', 'playing', at());
    await advance(2000);
    tv.seeks.length = 0;
    for (const command of [
      paused,
      { ...paused, command_id: 'x1', session_id: 's0' },
      { ...paused, command_id: 'x2', selection_revision: 2 },
    ]) {
      step.onCommand(command);
      await advance(2000);
      expect(tv.seeks).toEqual([]);
      expect(Math.abs(off())).toBeLessThan(0.1);
    }
  });

  it('waits until the server’s clock is known', async () => {
    const all = party();
    all.step.attach('s1');
    all.step.onState('connected');
    await advance(5000);
    expect(all.tv.paused).toBe(true);
    expect(all.frames('ready')).toEqual([]);
    all.step.onClock(SERVER_AHEAD_MS);
    await advance(8000);
    expect(Math.abs(all.off())).toBeLessThan(0.1);
  });

  it('takes a paused player that is elsewhere to the room’s place, without being ready', async () => {
    const { tv, order, frames } = await playing();
    order('pause', 'paused', 600);
    await advance(9000);
    expect(tv.paused).toBe(true);
    expect(tv.real).toBeGreaterThanOrEqual(600);
    expect(tv.real).toBeLessThan(601);
    expect(frames('ready')).toEqual([]);
    // And it stays there, whoever starts the player.
    tv.play();
    await advance(600);
    expect(tv.paused).toBe(true);
  });

  it('to play brings a player that is behind into step with one seek', async () => {
    const { tv, order, at, off } = await playing();
    order('pause', 'paused', at() + 0.5);
    await advance(3000);
    tv.lands = [{ early: 5, after: 1800 }];
    order('play', 'playing', at() + 30);
    await advance(8000);
    expect(tv.seeks).toHaveLength(1);
    expect(Math.abs(off())).toBeLessThan(0.1);
  });

  it('that comes before a seek has run does not spoil it', async () => {
    const { tv, order, at, off, room } = await playing();
    tv.lands = [{ early: 0.4, after: 1800 }];
    /** In the time in which the player says the seek is over and the picture still stands. */
    const midway = async () => {
      while (tv.seeks.length === 0) await advance(50);
      await advance(900);
    };
    tv.slip(-20);
    await midway();
    order('play', 'playing', at() + 0.5);
    await advance(8000);
    expect(tv.seeks).toHaveLength(1);
    expect(Math.abs(off())).toBeLessThan(0.1);

    tv.seeks.length = 0;
    room.answers = false;
    order('seek', 'waiting', 1800);
    await midway();
    order('pause', 'paused', 1800);
    await advance(6000);
    order('play', 'playing', 1800);
    await advance(1500);
    expect(Math.abs(off())).toBeLessThan(0.1);
  });

  it('to play on another line turns a player that stands or seeks on the old one', async () => {
    const { tv, order, at, off, frames, sent } = await playing();
    order('play', 'playing', 1000);
    await advance(10_000);
    for (const jump of [-300, 300]) {
      // It stands for 15 seconds of the room.
      tv.slip(15);
      await advance(3000);
      expect(tv.paused).toBe(true);
      order('play', 'playing', at() + jump);
      await advance(10_000);
      expect(Math.abs(off())).toBeLessThan(0.1);

      tv.seeks.length = 0;
      tv.slip(-20);
      while (tv.seeks.length === 0) await advance(50);
      const { command_id } = order('play', 'playing', at() + jump);
      await advance(12_000);
      expect(Math.abs(off())).toBeLessThan(0.1);
      sent.length = 0;
      await advance(3000);
      expect(frames('state_report')).toHaveLength(2);
      for (const frame of frames()) expect(frame).toMatchObject({ command_id });
    }
  });

  it('is carried out also when it comes before the room shows the player', async () => {
    const { step, tv, room, connect, order, off, tell, frames } = party();
    room.answers = false;
    step.attach('s1');
    connect();
    order('play', 'playing', 30);
    await advance(1000);
    expect(tv.seeks).toHaveLength(1);
    tell({ attached_session_id: 's1' });
    await advance(9000);
    expect(tv.paused).toBe(false);
    expect(Math.abs(off())).toBeLessThan(0.1);
    expect(frames('state_report').length).toBeGreaterThan(0);
  });

  it('to wait where the player is already needs no seek', async () => {
    const { tv, order, at, off, frames } = await playing();
    order('pause', 'waiting', at() + 0.5);
    await advance(3000);
    expect(frames('ready')).toHaveLength(1);
    expect(tv.seeks).toEqual([]);
    expect(Math.abs(off())).toBeLessThan(0.1);
  });
});

describe('getting back into step', () => {
  it('leaves up to a second alone', async () => {
    const { tv, off, statuses } = await playing();
    const before = statuses.length;
    for (const seconds of [0.8, -1.6]) {
      tv.slip(seconds);
      await advance(5000);
    }
    expect(off()).toBeCloseTo(-0.8, 1);
    expect(tv.seeks).toEqual([]);
    expect(statuses).toHaveLength(before);
  });

  it('looks again a second after a command', async () => {
    const { tv, order, at } = await playing();
    order('play', 'playing', at() + 0.5);
    await advance(LEAD_MS);
    tv.slip(-3);
    await advance(900);
    expect(tv.seeks).toEqual([]);
    await advance(600);
    expect(tv.seeks).toHaveLength(1);
  });

  it('seeks less and less often while it does not help, further each time, and starts afresh after', async () => {
    const { tv, off, lead, order } = await playing();
    tv.lands = [{ early: 30, after: 1000 }];
    tv.slip(-5);
    await advance(70_000);
    const starts = tv.seeks.map(({ at }) => at);
    const gaps = starts.slice(1).map((at, index) => at - starts[index]!);
    // A seek takes a bit more than a second itself.
    for (const [index, wait] of [1000, 2000, 4000, 8000, 16_000, 16_000].entries()) {
      expect(gaps[index]).toBeGreaterThanOrEqual(wait + 1000);
      expect(gaps[index]).toBeLessThan(wait + 2500);
    }
    // One that lands twelve seconds early is caught by aiming further.
    tv.lands = [{ early: 12, after: 1000 }];
    await advance(40_000);
    expect(Math.abs(off())).toBeLessThan(0.1);
    tv.lands = [{ early: 30, after: 1000 }];
    tv.seeks.length = 0;
    tv.slip(-5);
    await advance(5500);
    expect(tv.seeks.length).toBeGreaterThanOrEqual(2);
    expect(lead()).toBeCloseTo(7, 1);
    // What those missed says nothing about the way back to a room that is far behind.
    tv.lands = [{ early: 0, after: 1000 }];
    tv.seeks.length = 0;
    order('play', 'playing', 5);
    await advance(30_000);
    expect(tv.seeks).toHaveLength(1);
    expect(Math.abs(off())).toBeLessThan(0.1);
  });

  it('is not hurried by a room that repeats itself, but starts afresh with a new connection', async () => {
    const { tv, order, at, off, lead, lose, connect } = await playing();
    tv.lands = [{ early: 30, after: 1000 }];
    tv.slip(-5);
    for (let count = 0; count < 15; count += 1) {
      order('play', 'playing', at() + 0.5);
      await advance(3000);
    }
    // After 0, 1, 2, 4, 8 and 16 seconds, and what a seek takes.
    expect(tv.seeks.length).toBeLessThanOrEqual(6);
    lose();
    tv.seeks.length = 0;
    connect();
    await advance(5500);
    expect(tv.seeks.length).toBeGreaterThanOrEqual(2);
    expect(tv.seeks[1]!.at - tv.seeks[0]!.at).toBeLessThan(3500);
    expect(lead()).toBeCloseTo(7, 1);
    tv.lands = [{ early: 0, after: 1000 }];
    await advance(30_000);
    expect(Math.abs(off())).toBeLessThan(0.1);
  });

  it('aims further by what a seek missed, and not by how far the room has gone since', async () => {
    const { tv, order, at, lead } = await playing();
    order('play', 'playing', 1000);
    await advance(10_000);
    for (const jump of [-300, 300])
      for (const { early, aims } of [
        // Three seconds too early for the seven it aims ahead, with the one it takes.
        { early: 9, aims: 10.2 },
        { early: 0, aims: 7 },
      ]) {
        tv.lands = [
          { early, after: 1000 },
          { early: 0, after: 1000 },
        ];
        tv.seeks.length = 0;
        tv.slip(-5);
        while (tv.seeks.length === 0) await advance(10);
        tv.seeks.length = 0;
        order('play', 'playing', at() + jump);
        while (tv.seeks.length === 0) await advance(10);
        expect(Math.abs(lead() - aims)).toBeLessThan(0.3);
        await advance(20_000);
      }
  });

  it('loads a new stream only from five seconds on, and not again within ten', async () => {
    const { tv, off, frames, sent, order, at, lose, connect } = await playing('hls');
    tv.reach = () => false;
    sent.length = 0;
    tv.slip(-4);
    await advance(20_000);
    expect(tv.seeks).toEqual([]);
    expect(off()).toBeCloseTo(-4, 1);
    expect(frames()).toEqual([]);
    // It plays all the same when the room does.
    order('pause', 'paused', at() - 4);
    await advance(3000);
    order('play', 'playing', at() + 3);
    await advance(3000);
    expect(tv.paused).toBe(false);
    expect(tv.seeks).toEqual([]);

    tv.slip(-4);
    await advance(8000);
    expect(tv.seeks).toHaveLength(1);
    expect(Math.abs(off())).toBeLessThan(0.1);

    // Also after one that helped.
    tv.lands = [{ early: 60, after: 0 }];
    tv.slip(-8);
    await advance(10_000 - (Date.now() - tv.seeks[0]!.at));
    expect(tv.seeks).toHaveLength(1);
    await advance(5000);
    expect(tv.seeks).toHaveLength(2);
    tv.seeks.length = 0;
    await advance(150_000);
    const starts = tv.seeks.map(({ at }) => at);
    const gaps = starts.slice(1).map((at, index) => at - starts[index]!);
    for (const [index, wait] of [20_000, 40_000, 60_000].entries()) {
      expect(gaps[index]).toBeGreaterThanOrEqual(wait + 2400);
      expect(gaps[index]).toBeLessThan(wait + 5000);
    }
    tv.lands = [{ early: 0, after: 500 }];
    await advance(80_000);
    expect(Math.abs(off())).toBeLessThan(0.1);
    await advance(60_000);
    tv.seeks.length = 0;
    tv.lands = [{ early: 60, after: 0 }];
    tv.slip(-8);
    await advance(20_000);
    expect(tv.seeks).toHaveLength(2);
    // A new connection need not wait for what was tried before it.
    lose();
    connect();
    await advance(2000);
    expect(tv.seeks).toHaveLength(3);
  });

  it('never goes past the end of the title, nor starts it over there', async () => {
    const { tv, order, frames, sent, lose, connect, off } = await playing();
    order('seek', 'waiting', tv.duration);
    await advance(12_000);
    expect(frames('ready').length).toBeGreaterThan(0);
    order('play', 'playing', tv.duration - 6);
    sent.length = 0;
    await advance(25_000);
    for (const { to } of tv.seeks) expect(to).toBeLessThan(tv.duration);
    expect(tv.real).toBe(tv.duration);
    // The player pauses itself there, which nobody decided.
    expect(tv.paused).toBe(true);
    expect(frames().filter((frame) => 'is_paused' in frame && frame.is_paused)).toEqual([]);

    lose();
    await advance(3000);
    connect();
    await advance(5000);
    expect(tv.real).toBe(tv.duration);
    expect(tv.paused).toBe(true);
    // Unless the room goes back.
    order('play', 'playing', tv.duration - 15);
    await advance(8000);
    expect(tv.paused).toBe(false);
    expect(Math.abs(off())).toBeLessThan(0.1);
  });

  it('says so, and when it is there', async () => {
    const { tv, statuses, step } = await playing();
    statuses.length = 0;
    tv.slip(-3);
    await advance(1500);
    expect(step.status).toEqual({ attached: true, gettingIntoStep: true });
    await advance(9000);
    expect(step.status).toEqual({ attached: true, gettingIntoStep: false });
    expect(statuses).toEqual(['attached, on the way', 'attached']);
  });
});

describe('what the room hears', () => {
  it('hears where the player is every 1.5 s, with the command it carries out', async () => {
    const { sent, order, at } = await playing();
    const { command_id } = order('play', 'playing', at() + 0.5);
    await advance(LEAD_MS);
    sent.length = 0;
    await advance(6000);
    expect(sent).toHaveLength(4);
    expect(sent[3]!.at - sent[0]!.at).toBe(4500);
    expect(sent[0]!.frame).toMatchObject({ type: 'state_report', session_id: 's1', command_id });
  });

  it('hears nothing of a player that is off right after a command', async () => {
    const { tv, sent, frames, order, at } = await playing();
    // Each round ends on another beat of the three between two reports.
    for (const seconds of [3, 3, 3, -3, -3, -3]) {
      order('play', 'playing', at() + 0.5);
      await advance(LEAD_MS);
      sent.length = 0;
      tv.slip(seconds);
      await advance(950);
      expect(frames()).toEqual([]);
      await advance(10_050);
    }
  });

  it('hears of a stall after two seconds and once, and that it is over before the player moves', async () => {
    const { tv, room, sent, frames, off, order, at, lose, connect } = await playing();
    room.onStall = 'plays on';
    tv.stall(1800);
    await advance(10_000);
    expect(frames('buffering')).toEqual([]);

    sent.length = 0;
    tv.seeks.length = 0;
    const from = Date.now();
    tv.stall(7000);
    await advance(4000);
    order('play', 'playing', at() + 0.5);
    await advance(2900);
    expect(frames()).toEqual([
      { type: 'buffering', session_id: 's1', position_seconds: tv.real, is_paused: false },
    ]);
    expect(sent[0]!.at - from).toBeGreaterThanOrEqual(2000);
    expect(sent[0]!.at - from).toBeLessThanOrEqual(2600);
    await advance(1000);
    expect(frames()[1]).toMatchObject({ type: 'ready', is_paused: false });
    expect(tv.seeks.every(({ at }) => at > sent[1]!.at)).toBe(true);
    await advance(10_000);
    expect(Math.abs(off())).toBeLessThan(0.1);

    // Of a room that does not play it hears nothing, and after a new connection it is told again.
    sent.length = 0;
    order('pause', 'paused', at() + 0.5);
    await advance(600);
    tv.stall(12_000);
    await advance(5000);
    expect(frames('buffering')).toEqual([]);
    order('play', 'playing', at());
    await advance(3100);
    expect(frames('buffering')).toHaveLength(1);
    lose();
    connect();
    await advance(3100);
    expect(frames('buffering')).toHaveLength(2);
  });

  it('hears of no stall while the player is on its way by itself', async () => {
    const { tv, room, step, sent, frames, order, at } = await playing();
    // A new stream without media for 3.8 s.
    tv.reach = () => false;
    tv.lands = [{ early: 0, after: 4000 }];
    tv.slip(-8);
    await advance(9000);
    expect(tv.seeks).toHaveLength(1);
    expect(frames('buffering')).toEqual([]);

    // One that begins while it stands for the room counts from when it should play.
    await advance(20_000);
    tv.slip(6);
    await advance(3000);
    expect(step.status.gettingIntoStep).toBe(true);
    tv.stall(20_000);
    while (step.status.gettingIntoStep) await advance(50);
    const from = Date.now();
    sent.length = 0;
    await advance(3000);
    expect(frames('buffering')).toHaveLength(1);
    expect(sent[0]!.at - from).toBeGreaterThanOrEqual(1950);

    // The room waits for it now, which is a way as well, and then no longer: it knows already.
    expect(room.onStall).toBe('waits');
    await advance(1500);
    order('play', 'playing', at());
    await advance(5000);
    expect(tv.hasMedia).toBe(false);
    expect(frames('buffering')).toHaveLength(1);
  });

  it('lets the player finish a seek of its own, and hears nothing meanwhile', async () => {
    const { tv, sent, at, order, off } = await playing();
    tv.lands = [{ early: 0, after: 4000 }];
    sent.length = 0;
    tv.seek(at() + 1);
    await advance(2000);
    expect(sent).toEqual([]);
    await advance(20_000);
    tv.seeks.length = 0;
    tv.lands = [{ early: 0, after: 1000 }];
    tv.seek(at() + 6);
    order('play', 'playing', at() + 0.5);
    await advance(8000);
    expect(tv.seeks).toHaveLength(1);
    expect(Math.abs(off())).toBeLessThan(0.1);
  });

  it('is told of the player after every connect and for every session, before anything else', async () => {
    const all = await playing();
    const introduced = (session_id: string) => [{ type: 'attach_session', session_id }];
    all.order('pause', 'paused', 900);
    all.lose();
    await advance(3000);
    all.sent.length = 0;
    all.room.answers = false;
    all.connect();
    await advance(1000);
    expect(all.frames()).toEqual(introduced('s1'));
    // What was waiting for its time is gone with the connection.
    expect(all.tv.paused).toBe(false);
    expect(all.tv.seeks).toEqual([]);
    all.sent.length = 0;
    all.step.attach('s2');
    await advance(3000);
    expect(all.frames()).toEqual(introduced('s2'));
    expect(all.step.status.attached).toBe(false);
  });

  it('says that a prepared title has started once its picture moves for the room, and not before', async () => {
    const all = party();
    const { tv, step, room, frames, order } = all;
    tv.prepared = true;
    step.attach('s1');
    all.connect();
    room.answers = false;
    // It has run to be ready, which nobody has watched.
    await advance(10_000);
    expect(frames('ready').length).toBeGreaterThan(0);
    expect(tv.position).toBeGreaterThan(0);
    // The picture stands at first, and again once it has jumped to where the room is by then.
    tv.slow = [1600, 1600];
    order('play', 'playing', 0);
    for (let i = 0; i < 400 && tv.prepared; i += 1) await advance(50);
    expect(tv.slow).toEqual([]);
    expect(tv.runs).toBe(true);
    expect(frames('party_started')).toEqual([{ type: 'party_started', session_id: 's1' }]);
    expect(tv.prepared).toBe(false);
    await advance(5000);
    expect(frames('party_started')).toHaveLength(1);

    // What could not be said is said later.
    tv.prepared = true;
    all.cut();
    await advance(2000);
    expect(tv.prepared).toBe(true);
    all.connect();
    room.answers = true;
    step.attach('s1');
    await advance(6000);
    expect(tv.prepared).toBe(false);
  });

  it('loses a player on its way, and has it back in step', async () => {
    const { tv, order, off, lose, connect, step } = await playing();
    tv.slip(4);
    await advance(600);
    expect(tv.paused).toBe(true);
    lose();
    expect(tv.paused).toBe(false);
    connect();
    await advance(8000);
    expect(Math.abs(off())).toBeLessThan(0.1);

    order('seek', 'waiting', 1800);
    await advance(2000);
    lose();
    expect(tv.paused).toBe(true);
    await advance(2000);
    // The room still waits, with the same command.
    connect();
    await advance(10_000);
    expect(step.status).toEqual({ attached: true, gettingIntoStep: false });
    expect(tv.paused).toBe(false);
    expect(Math.abs(off())).toBeLessThan(0.1);
  });

  it('lets go of the player when its title changes', async () => {
    const { tv, order, tell, step, sent, statuses } = await playing();
    order('pause', 'paused', 900);
    sent.length = 0;
    tell({ selection_revision: 4, attached_session_id: undefined });
    await advance(5000);
    expect(statuses.pop()).toBe('apart');
    expect(step.pause()).toBe('unattached');
    expect(tv.paused).toBe(false);
    expect(sent).toEqual([]);
  });

  it('hears nothing more once it is stopped, and the player is left alone', async () => {
    const all = await playing();
    all.tv.slip(-5);
    while (all.tv.seeks.length === 0) await advance(50);
    all.order('pause', 'paused', 900);
    all.sent.length = 0;
    all.step.stop();
    expect(all.step.pause()).toBe('offline');
    await advance(10_000);
    all.connect();
    all.order('pause', 'paused', 5);
    await advance(10_000);
    expect(all.sent).toEqual([]);
    expect(all.tv.seeks).toHaveLength(1);
    expect(all.tv.paused).toBe(false);
  });
});

describe('a wish of the viewer', () => {
  it('goes to the room and changes nothing here', async () => {
    const { tv, step, sent, frames } = await playing();
    expect(step.pause()).toBeUndefined();
    expect(step.seek(1800)).toBeUndefined();
    expect(step.play()).toBeUndefined();
    expect(frames()).toEqual([
      { type: 'transport_request', action: 'pause', is_paused: true },
      { type: 'transport_request', action: 'seek', position_seconds: 1800, is_paused: false },
      { type: 'transport_request', action: 'play', is_paused: false },
    ]);
    expect(sent).toHaveLength(3);
    await advance(3000);
    expect(tv.paused).toBe(false);
    expect(tv.seeks).toEqual([]);
    // A pause of ours is not the room's: it plays on after the seek.
    tv.slip(5);
    await advance(1000);
    expect(tv.paused).toBe(true);
    step.seek(1900);
    expect(frames().pop()).toMatchObject({ position_seconds: 1900, is_paused: false });
  });

  it('is refused with the reason', async () => {
    const all = party('direct', { self_can_seek: false });
    expect(all.step.pause()).toBe('offline');
    all.room.answers = false;
    all.step.attach('s1');
    all.connect();
    expect(all.step.pause()).toBe('unattached');
    all.tell({ attached_session_id: 's1' });
    expect(all.step.seek(5)).toBe('forbidden');
    expect(all.step.seekTarget).toBeUndefined();
    expect(all.step.pause()).toBeUndefined();
    all.tell({ self_can_control_transport: false, self_can_seek: true });
    expect(all.step.play()).toBe('forbidden');
    expect(all.step.seek(5)).toBeUndefined();
    await advance(5000);
    all.cut();
    expect(all.step.seek(5)).toBe('offline');
    expect(all.step.seekTarget).toBeUndefined();
    all.lose();
    expect(all.step.seek(5)).toBe('offline');
  });

  it('shows where it wants to go until the room goes there, or for five seconds', async () => {
    const all = await playing();
    all.step.seek(1800);
    all.order('seek', 'waiting', 1790);
    await advance(LEAD_MS + 50);
    expect(all.step.seekTarget).toBe(1800);
    all.order('seek', 'waiting', 1800.9);
    await advance(LEAD_MS - 50);
    expect(all.step.seekTarget).toBe(1800);
    await advance(100);
    expect(all.step.seekTarget).toBeUndefined();

    all.step.seek(2000);
    await advance(4900);
    expect(all.step.seekTarget).toBe(2000);
    await advance(100);
    expect(all.step.seekTarget).toBeUndefined();

    all.step.seek(2000);
    all.lose();
    expect(all.step.seekTarget).toBeUndefined();
  });
});
