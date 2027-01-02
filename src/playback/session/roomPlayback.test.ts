// A title played in a Watch Party's room: the real controller on a stub client, with a screen that
// gives every load an engine of its own. First alone, led by the test, then led by `keepInStep`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SiloClient } from '../../api/client';
import type { components } from '../../api/generated/schema';
import { Session } from '../../api/session';
import { keepInStep } from '../../features/watchParty/room/keepInStep';
import type { PlayerFrame, TransportCommand } from '../../features/watchParty/room/roomConnection';
import { BASE_URL, account, problem } from '../../test/apiFixtures';
import { FakeEngine } from '../../test/fakeEngine';
import { partyMember, partyRoom } from '../../test/partyFixtures';
import {
  ACCESS_TOKEN,
  controlTicket,
  playableDecision,
  playbackCapabilities,
  playbackPlan,
  terminalDecision,
  watchDetail,
  watchUserData,
  watchVersion,
} from '../../test/playbackFixtures';
import { memoryStorage } from '../../test/renderFlow';
import type { PlayerRoom, RoomLead, RoomPlayer } from '../room';
import { PlaybackController } from './PlaybackController';
import { clearInstallationCache } from './startSession';
import type { SessionState } from './types';

type S = components['schemas'];
type Json = Record<string, unknown>;

let visibility: DocumentVisibilityState;
let dispose: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  clearInstallationCache();
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
});
afterEach(() => {
  dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const LOAD_MS = 1000;
const SEEK_MS = 500;
/** What a stream of these tests can seek to by itself, from its start on. */
const REACH_S = 600;

/** An element that loads, seeks and plays in time, and plays by itself unless it is paused before. */
class TimedEngine extends FakeEngine {
  override autoAdvance = true;
  override hasFutureData = false;
  override readonly play = vi.fn(async () => {
    if (!this.paused) return;
    this.paused = false;
    if (this.hasFutureData) this.controller.onPlaying();
  });
  override readonly pause = vi.fn(() => {
    this.autoplay = false;
    if (this.paused) return;
    this.paused = true;
    this.controller.onPause();
  });
  constructor(
    private readonly controller: PlaybackController,
    start: number,
    private autoplay: boolean,
  ) {
    super();
    this.waiting = true;
    this.seekable = [{ start, end: start + REACH_S }];
    setTimeout(() => {
      if (this.released) return;
      controller.onLoadedMetadata();
      this.land(() => this.autoplay && void this.play());
    }, LOAD_MS);
  }
  override seek(seconds: number) {
    super.seek(seconds);
    this.seeking = true;
    this.hasFutureData = false;
    this.waiting = true;
    this.land();
  }
  private land(then?: () => void) {
    setTimeout(() => {
      // Its clock has stood until now.
      void this.currentTime;
      this.seeking = false;
      this.hasFutureData = true;
      this.waiting = false;
      if (!this.paused) this.controller.onPlaying();
      then?.();
    }, SEEK_MS);
  }
}

function setup(
  join: (player: RoomPlayer) => RoomLead,
  {
    position = 1000,
    fileId = 'file-2',
    hls = false,
    preparation = () => undefined,
    replace = () => undefined,
  }: {
    position?: number;
    fileId?: string;
    hls?: boolean;
    preparation?: PlayerRoom['preparation'];
    replace?: PlayerRoom['replace'];
  } = {},
) {
  const starts: Json[] = [];
  const replans: Json[] = [];
  const progress: Json[] = [];
  /** What each session was stopped with. */
  const stops: Record<string, Json> = {};
  const states: SessionState[] = [];
  const engines: TimedEngine[] = [];
  /** The session that plays, how replans are answered, and whether the session is known. */
  const silo = {
    session: 's1',
    answer: Promise.resolve(),
    refuses: false,
    /** The server does not start what the room has no use for. */
    conflicts: false,
    lost: undefined as [code: string, status: number] | undefined,
    /** Why it does not play the file here. */
    terminal: undefined as string | undefined,
  };
  const plan = (at: number) =>
    playableDecision(
      playbackPlan({
        session_id: silo.session,
        plan_attempt_key: `v3:${starts.length}-${replans.length}`,
        effective_media_file_id: 'file-2',
        stream: {
          ...playbackPlan().stream,
          protocol: hls ? 'hls' : 'http',
          url: `/api/v2/stream/${starts.length}-${replans.length}`,
        },
        timeline: {
          ...playbackPlan().timeline,
          can_seek_anywhere: false,
          player_start_seconds: at,
        },
      }),
      silo.session,
    );
  const response = (status = 200) => new Response(null, { status });
  const client = {
    GET: async (path: string) => ({
      data: path.includes('capabilities')
        ? playbackCapabilities()
        : watchDetail({
            versions: [watchVersion(), watchVersion({ file_id: 'file-2' })],
            user_data: watchUserData({ position_seconds: 300, last_file_id: 'file-1' }),
          }),
      response: response(),
    }),
    POST: async (path: string, { body }: { body: Json }) => {
      if (path.endsWith('/ws-ticket')) return { data: controlTicket(), response: response() };
      if (path.endsWith('/start')) {
        starts.push(body);
        if (silo.conflicts) return { error: problem('conflict', 409), response: response(409) };
        await silo.answer;
        if (silo.terminal)
          return { data: terminalDecision('No.', silo.terminal), response: response() };
        silo.session = `s${starts.length}`;
        silo.lost = undefined;
        return { data: plan(body.start_position as number), response: response() };
      }
      if (path.endsWith('/replan')) {
        replans.push(body);
        await silo.answer;
        if (silo.lost) return { error: problem(...silo.lost), response: response(silo.lost[1]) };
        if (silo.terminal)
          return { data: terminalDecision('No.', silo.terminal), response: response() };
        return silo.refuses
          ? { error: problem('invalid_request', 400), response: response(400) }
          : { data: plan(body.position_seconds as number), response: response() };
      }
      progress.push(body);
      return silo.lost
        ? { error: problem(...silo.lost), response: response(silo.lost[1]) }
        : { response: response() };
    },
    DELETE: async (_: string, { params, body }: { params: Json; body: Json }) => {
      stops[(params.path as { session_id: string }).session_id] = body;
      return { response: response(204) };
    },
  } as unknown as SiloClient;
  const session = new Session(memoryStorage());
  session.set({
    accessToken: ACCESS_TOKEN,
    refreshToken: 'r',
    expiresAt: Date.now() + 3_600_000,
    user: account,
    profileId: 'p1',
  });
  const controller: PlaybackController = new PlaybackController({
    client,
    baseUrl: BASE_URL,
    session,
    contentId: 'm1',
    intent: { kind: 'room', fileId, position },
    room: { join, preparation, replace },
    controlSocket: () => ({ readyState: 0, close: () => {}, send: () => {} }) as never,
    onState(state) {
      const before = states.at(-1);
      states.push(state);
      const loadId = state.kind === 'ready' ? state.loadId : undefined;
      if (before?.kind === 'ready' && before.loadId !== loadId) {
        controller.attachEngine(null);
        engines.at(-1)!.release();
      }
      if (state.kind !== 'ready' || (before?.kind === 'ready' && before.loadId === loadId)) return;
      const start = state.plan.timeline.player_start_seconds;
      const engine = new TimedEngine(controller, start, state.autoplay);
      engines.push(engine);
      controller.attachEngine(engine);
    },
    onMediaError: () => {},
    onEnded: () => {},
  });
  dispose = () => controller.dispose();
  return {
    controller,
    starts,
    replans,
    progress,
    stops,
    states,
    engines,
    silo,
    engine: () => engines.at(-1)!,
  };
}

describe('the player of a room', () => {
  /** Led by the test itself. */
  function led(options?: Parameters<typeof setup>[1]) {
    const told: string[] = [];
    let player!: RoomPlayer;
    const t = setup((joined) => {
      player = joined;
      told.push('joined');
      return {
        attach: (id) => void told.push(id),
        play: () => void told.push('play?'),
        pause: () => void told.push('pause?'),
        seek: (position) => void told.push(`seek? ${position}`),
        seekTarget: undefined,
        stop: () => void told.push('gone'),
      };
    }, options);
    void t.controller.begin();
    return { ...t, told, player: () => player };
  }
  async function playing() {
    const t = led();
    await wait(0);
    t.player().play();
    await wait(LOAD_MS + SEEK_MS);
    expect(t.engine().paused).toBe(false);
    return t;
  }

  it('starts where the room says, with its file, and waits there', async () => {
    const t = led();
    await wait(0);
    expect(t.starts).toMatchObject([
      { file_id: 'file-2', allow_alternate_versions: false, start_position: 1000 },
    ]);
    expect(t.states.some(({ kind }) => kind === 'prompt')).toBe(false);
    await wait(5000);
    expect(t.engine().paused).toBe(true);
    expect(t.player()).toMatchObject({
      paused: true,
      seeking: false,
      hasMedia: true,
      position: 1000,
      duration: 5400,
      delivery: 'direct',
    });
  });

  it('has not landed before there is a picture', async () => {
    const t = led({ position: 0, hls: true });
    await wait(LOAD_MS + 100);
    expect(t.player()).toMatchObject({ seeking: true, hasMedia: false, delivery: 'hls' });
    await wait(SEEK_MS);
    expect(t.player()).toMatchObject({ seeking: false, hasMedia: true });
  });

  it('plays no other file when the title does not have the one of the room', async () => {
    const t = led({ fileId: 'gone' });
    await wait(0);
    expect(t.starts).toEqual([]);
    expect(t.states.at(-1)).toMatchObject({ kind: 'error', reason: 'noFile' });
  });

  it.each([true, false])(
    'has a load begin as the room last had it (playing: %s)',
    async (plays) => {
      const t = led();
      await wait(0);
      t.player().play();
      expect(t.player().paused).toBe(false);
      if (!plays) t.player().pause();
      expect(t.player().paused).toBe(!plays);
      await wait(5000);
      expect(t.engine().paused).toBe(!plays);
    },
  );

  it('asks the room for what the viewer wants, and changes nothing', async () => {
    const t = await playing();
    t.told.length = 0;
    t.controller.pause();
    void t.controller.seekTo(1300);
    void t.controller.play();
    await wait(1000);
    expect(t.told).toEqual(['pause?', 'seek? 1300', 'play?']);
    expect(t.engine().paused).toBe(false);
    expect(t.engine().seeks).toEqual([1000]);
  });

  it('is on its way from the call of a seek until it has landed, over a new stream as well', async () => {
    const t = await playing();
    const player = t.player();
    expect(player.canReach(1500)).toBe(true);
    player.seek(1500);
    expect(player.seeking).toBe(true);
    await wait(SEEK_MS);
    expect(player).toMatchObject({ seeking: false, hasMedia: true, position: 1500 });
    expect(t.replans).toEqual([]);

    expect(player.canReach(3000)).toBe(false);
    let answer!: () => void;
    t.silo.answer = new Promise((resolve) => (answer = resolve));
    player.seek(3000);
    await wait(700);
    // The old stream runs on meanwhile.
    expect(t.engine().paused).toBe(false);
    expect(player).toMatchObject({ seeking: true, hasMedia: false, paused: false });
    expect(player.position).toBeCloseTo(1500.7, 1);
    player.pause();
    answer();
    for (let passed = 0; passed < LOAD_MS + SEEK_MS; passed += 100) {
      expect(player).toMatchObject({ seeking: true, hasMedia: false, paused: true });
      await wait(100);
    }
    expect(t.engines).toHaveLength(2);
    expect(player).toMatchObject({ seeking: false, hasMedia: true, paused: true, position: 3000 });
    expect(t.engine().paused).toBe(true);

    // One the server refuses is over as well, and the player stays where it was.
    t.silo.refuses = true;
    player.seek(5000);
    await wait(0);
    expect(player).toMatchObject({ seeking: false, hasMedia: true, position: 3000 });
  });

  it('does not play after a lost connection when the room has paused meanwhile', async () => {
    const t = await playing();
    void t.controller.onMediaError({ code: 2, message: 'network' });
    t.player().pause();
    await wait(6000);
    expect(t.engines).toHaveLength(2);
    expect(t.engine().paused).toBe(true);
    expect(t.player()).toMatchObject({ paused: true, seeking: false });
  });

  it('stands while the app is in the background, whatever the room has it do', async () => {
    const t = led();
    const show = (next: DocumentVisibilityState) => {
      visibility = next;
      document.dispatchEvent(new Event('visibilitychange'));
    };
    await wait(0);
    t.player().play();
    // Before the picture is there, and then while it plays.
    show('hidden');
    t.player().play();
    expect(t.player().paused).toBe(true);
    await wait(5000);
    expect(t.engine().paused).toBe(true);
    show('visible');
    t.player().play();
    await wait(100);
    expect(t.engine().paused).toBe(false);
    show('hidden');
    t.player().play();
    expect(t.player().paused).toBe(true);
    expect(t.engine().paused).toBe(true);
  });

  it('tells the room of every session once, and when the player has gone', async () => {
    const t = await playing();
    expect(t.told).toEqual(['joined', 's1']);
    await t.controller.qualityChange('720p');
    expect(t.told).toHaveLength(2);
    t.silo.session = 's1b';
    await t.controller.qualityChange('1080p');
    expect(t.told.splice(0)).toEqual(['joined', 's1', 's1b']);
    t.engine().ended = true;
    expect(t.player().ended).toBe(true);
    t.controller.onEnded();
    t.controller.dispose();
    expect(t.told).toEqual(['gone']);
  });

  it('waits for the room again when the viewer continues a session that was paused too long', async () => {
    const t = await playing();
    t.silo.lost = ['playback_session_paused_timeout', 410];
    await wait(10_000);
    expect(t.states.at(-1)?.kind).toBe('pausedTimeout');
    void t.controller.continueAt(1010);
    await wait(5000);
    expect(t.told).toEqual(['joined', 's1', 'gone', 'joined', 's2']);
    expect(t.engine().paused).toBe(true);
  });

  it('prepares what is only announced: nothing of it is reported until it has begun', async () => {
    const preparation = { room_id: 'room-1', transition_id: 't1' };
    let announced: typeof preparation | undefined = preparation;
    const t = led({ position: 0, preparation: () => announced });
    await wait(0);
    expect(t.starts).toMatchObject([{ watch_party_preparation: preparation }]);
    // It runs a moment to be ready, stands for longer than a report waits, and plays.
    t.player().play();
    await wait(LOAD_MS + SEEK_MS + 200);
    t.player().pause();
    await wait(11_000);
    announced = undefined;
    t.player().play();
    await wait(11_000);
    expect(t.player().prepared).toBe(true);
    expect(t.progress).toEqual([]);
    t.player().begin();
    await wait(10_000);
    expect(t.progress).toMatchObject([{ sequence: 1, is_paused: false }]);

    // The server has lost it, and the title is no news any more.
    t.silo.lost = ['playback_session_not_found', 404];
    await wait(15_000);
    expect(t.starts).toHaveLength(2);
    expect(t.starts[1]).not.toHaveProperty('watch_party_preparation', preparation);

    // Lost before it has begun, it is replaced the same way.
    announced = preparation;
    const early = led({ position: 0, hls: true, preparation: () => announced });
    await wait(LOAD_MS + SEEK_MS);
    expect(early.player().prepared).toBe(true);
    announced = undefined;
    early.silo.lost = ['playback_session_not_found', 404];
    early.player().seek(5000);
    await wait(5000);
    expect(early.starts).toHaveLength(2);
    expect(early.player().prepared).toBe(false);
  });

  it('asks again how to start when the server has no use for what it prepares', async () => {
    let announced = { room_id: 'room-1', transition_id: 't1' } as
      ReturnType<PlayerRoom['preparation']> | undefined;
    const t = led({ preparation: () => announced });
    t.silo.conflicts = true;
    // The session this profile has prepared before is still there.
    await wait(1500);
    expect(t.starts).toHaveLength(2);
    expect(t.states.at(-1)?.kind).toBe('starting');
    // The room has begun meanwhile.
    announced = undefined;
    t.silo.conflicts = false;
    await wait(1000);
    expect(t.starts.map((start) => start.watch_party_preparation)).toEqual([
      { room_id: 'room-1', transition_id: 't1' },
      { room_id: 'room-1', transition_id: 't1' },
      undefined,
    ]);
    expect(t.told).toEqual(['joined', 's3']);

    // Without anything to prepare it is a failure like any other.
    const plain = led();
    plain.silo.conflicts = true;
    await wait(3000);
    expect(plain.starts).toHaveLength(1);
    expect(plain.states.at(-1)?.kind).toBe('error');

    // Nobody waits any more: it is not tried again.
    const left = led({ preparation: () => ({ room_id: 'room-1', transition_id: 't1' }) });
    left.silo.conflicts = true;
    await wait(500);
    left.controller.dispose();
    await wait(5000);
    expect(left.starts).toHaveLength(1);
  });

  it.each(['while it starts', 'once it is there'])(
    'stops what was prepared when the player is left %s, and says nothing of where it was',
    async (when) => {
      const t = led({ preparation: () => ({ room_id: 'room-1', transition_id: 't1' }) });
      let answer!: () => void;
      if (when === 'while it starts') t.silo.answer = new Promise((resolve) => (answer = resolve));
      await wait(when === 'while it starts' ? 100 : 5000);
      t.controller.dispose();
      answer?.();
      await wait(3000);
      expect(Object.keys(t.stops)).toEqual(['s1']);
      expect(t.stops.s1).not.toHaveProperty('position');
      expect(t.progress).toEqual([]);
    },
  );

  it('is gone from the room when the playback has failed', async () => {
    const t = await playing();
    t.silo.refuses = true;
    await t.controller.onMediaError({ code: 3, message: 'decode' });
    expect(t.states.at(-1)?.kind).toBe('error');
    expect(t.told.at(-1)).toBe('gone');
  });

  it.each(['a start', 'a replan'])(
    'loads on while the room looks for another version, which %s was refused for, and fails without one',
    async (refused) => {
      let found!: (another: boolean) => void;
      const replace = vi.fn(() => new Promise<boolean>((resolve) => (found = resolve)));
      const t = led({ replace });
      if (refused === 'a start') t.silo.terminal = 'transcoding_disabled';
      await wait(5000);
      if (refused === 'a replan') {
        expect(replace).not.toHaveBeenCalled();
        t.silo.terminal = 'transcoding_disabled';
        void t.controller.onMediaError({ code: 3, message: 'decode' });
        await wait(5000);
        expect(t.told.at(-1)).toBe('gone');
      }
      expect(replace.mock.calls).toEqual([['transcoding_disabled']]);
      expect(t.states.at(-1)?.kind).toBe('loading');
      found(refused === 'a start');
      await wait(0);
      expect(t.states.at(-1)).toMatchObject(
        refused === 'a start'
          ? { kind: 'loading' }
          : { kind: 'error', reason: 'terminal', code: 'transcoding_disabled' },
      );
    },
  );
});

describe('a player that is kept in step', () => {
  type Snapshot = S['WatchTogetherRoomSnapshot'];

  function party() {
    const frames: PlayerFrame[] = [];
    let snapshot: Snapshot = partyRoom({
      phase: 'playing',
      playback_state: 'waiting',
      members: [partyMember('Alex', { is_host: true, is_self: true })],
    });
    let step!: ReturnType<typeof keepInStep>;
    let player!: RoomPlayer;
    let commands = 0;
    /** Where the room is, and since when. */
    let room = { position: 1000, since: 0, plays: false };
    function order(
      action: TransportCommand['action'],
      playback_state: TransportCommand['playback_state'],
      position_seconds: number,
    ) {
      room = { position: position_seconds, since: Date.now(), plays: playback_state === 'playing' };
      step.onSnapshot((snapshot = { ...snapshot, playback_state }));
      step.onCommand({
        command_id: `c${++commands}`,
        session_id: snapshot.attached_session_id!,
        selection_revision: snapshot.selection_revision,
        action,
        position_seconds,
        execute_at: new Date().toISOString(),
        playback_state,
      });
    }
    const at = () => room.position + (room.plays ? (Date.now() - room.since) / 1000 : 0);
    /** The server: it syncs whoever attaches, and answers a wish with a command for everybody. */
    function send(frame: PlayerFrame) {
      frames.push(frame);
      if (frame.type === 'attach_session') {
        snapshot = { ...snapshot, attached_session_id: frame.session_id };
        const state = room.since === 0 ? 'waiting' : room.plays ? 'playing' : 'paused';
        setTimeout(() => order(room.plays ? 'play' : 'pause', state, at()));
      }
      return true;
    }
    const t = setup((joined) => {
      player = joined;
      step = keepInStep({ send }, joined, () => {});
      step.onState('connected');
      step.onSnapshot(snapshot);
      step.onClock(0);
      const { seek } = step;
      return Object.assign(step, { seek: (to: number) => void seek(to) });
    });
    void t.controller.begin();
    return {
      ...t,
      frames,
      order,
      at,
      player: () => player,
      ready: () => frames.filter(({ type }) => type === 'ready'),
      off: () => player.position - at(),
    };
  }

  it('starts, seeks, loads and comes back from a lost session as the room does', async () => {
    const t = party();
    await wait(6000);
    // It has run a moment to be ready, and stands.
    expect(t.engine().paused).toBe(true);
    expect(t.ready().length).toBeGreaterThan(0);
    expect(Math.abs(t.off())).toBeLessThan(1);

    t.order('play', 'playing', 1000);
    await wait(4000);
    expect(t.engine().paused).toBe(false);
    expect(Math.abs(t.off())).toBeLessThan(1);

    void t.controller.seekTo(1400);
    expect(t.controller.seekTarget()).toBe(1400);
    t.order('seek', 'waiting', 1400);
    await wait(3000);
    expect(t.controller.seekTarget()).toBeNull();
    expect(t.engine().paused).toBe(true);
    expect(Math.abs(t.off())).toBeLessThan(1);
    expect(t.replans).toEqual([]);

    // The room is paused, and goes where only a new stream gets.
    t.order('pause', 'paused', 1400);
    t.order('pause', 'paused', 4000);
    await wait(6000);
    expect(t.replans).toHaveLength(1);
    expect(t.engines).toHaveLength(2);
    expect(t.engine().paused).toBe(true);
    expect(Math.abs(t.off())).toBeLessThan(1);

    t.order('play', 'playing', 4000);
    await wait(3000);
    t.silo.lost = ['playback_session_not_found', 404];
    // The next report hears that the session is gone.
    await wait(25_000);
    expect(t.starts).toHaveLength(2);
    expect(t.frames.filter(({ type }) => type === 'attach_session')).toEqual([
      { type: 'attach_session', session_id: 's1' },
      { type: 'attach_session', session_id: 's2' },
    ]);
    expect(t.engine().paused).toBe(false);
    expect(Math.abs(t.off())).toBeLessThan(1);

    // Lost again, while the room stands.
    t.order('pause', 'paused', t.at());
    await wait(1000);
    t.silo.lost = ['playback_session_not_found', 404];
    await wait(25_000);
    expect(t.starts).toHaveLength(3);
    expect(t.engine().paused).toBe(true);
    expect(Math.abs(t.off())).toBeLessThan(1);
  });
});
