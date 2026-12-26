// Replans on a stub client and a small fake deps object, without the controller. What needs the
// whole controller to be meaningful (the recovery chain's callers, the reload after adopt) stays
// with the controller tests.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SiloClient } from '../../api/client';
import type { components } from '../../api/generated/schema';
import { problem } from '../../test/apiFixtures';
import { playableDecision, playbackPlan, terminalDecision } from '../../test/playbackFixtures';
import type { ClientCapabilities, PlaybackContext } from '../deviceProfile';
import type { PlayerEngine } from '../engine/PlayerEngine';
import { CLIENT_FEATURES } from '../deviceProfile';
import { MAX_RECOVERIES, Replanner, classifyRefusal, type ReplanState } from './replan';
import { Load, type Plan, type PlayerReading } from './types';

type Decision = components['schemas']['PlaybackDecision'];
type Json = Record<string, unknown>;
type AdoptOptions = { forceReload?: boolean; autoplay?: boolean };

/** What the stub answers: a decision, a refusal by status and code, or a thrown network error. */
type Answer = Decision | { status: number; code?: string } | 'throw';

const capabilities = { marker: 'caps' } as unknown as ClientCapabilities;
const context = { marker: 'context' } as unknown as PlaybackContext;

const planN = (n: number): Plan =>
  playbackPlan({ plan_id: `plan:${n}`, plan_attempt_key: `k${n}` });

function setup(answers: Answer[] = [], overrides: { engine?: PlayerEngine | null } = {}) {
  const queue = [...answers];
  const bodies: Json[] = [];
  const paths: string[] = [];
  const post = vi.fn(async (_path: string, init: { body: Json; params: { path: Json } }) => {
    bodies.push(init.body);
    paths.push(JSON.stringify(init.params.path));
    const next = queue.shift() ?? playableDecision(planN(bodies.length + 1));
    if (next === 'throw') throw new TypeError('network');
    if ('status' in next) {
      return {
        data: undefined,
        error: problem(next.code ?? 'bad', next.status),
        response: new Response(null, { status: next.status }),
      };
    }
    return { data: next, error: undefined, response: new Response(null, { status: 200 }) };
  });

  const world = {
    stopped: false,
    plan: planN(1) as Plan | null,
    recoveryOwnsLoad: false,
    /** Whether adopting a plan starts a new load (a new record). */
    adoptReloads: false,
    capabilities: capabilities as ClientCapabilities | null,
    context: context as PlaybackContext | null,
    load: Object.assign(new Load(1), { hasPlayed: true, metadataShown: true }),
    cap: null as number | null,
    reading: { position: 100, paused: false } as PlayerReading | null,
    state: {
      sessionId: 'session-1',
      installationId: 'install-1',
      attemptId: 'attempt-1',
      planAttemptId: 'pa-1',
      quality: null,
      startPosition: 30,
    } as ReplanState,
  };
  const calls = {
    replanEnded: vi.fn(),
    fail: vi.fn(),
    sessionGone: vi.fn(),
    seekAsked: vi.fn<(position: number) => void>(),
    restart: vi.fn(async () => undefined),
    setStartPosition: vi.fn(),
    setQuality: vi.fn(),
    refreshProfile: vi.fn(async () => ({ capabilities, context })),
  };
  const adopt = vi.fn<(plan: Plan, session: string, options: AdoptOptions) => boolean>(() => {
    if (world.adoptReloads) world.load = new Load(world.load.id + 1);
    return world.adoptReloads;
  });
  const replanner = new Replanner({
    client: { POST: post } as unknown as SiloClient,
    isStopped: () => world.stopped,
    epoch: () => 1,
    plan: () => world.plan,
    capabilities: () => world.capabilities,
    context: () => world.context,
    state: () => world.state,
    load: () => world.load,
    reading: () => world.reading,
    bandwidthCap: () => world.cap,
    refreshProfile: calls.refreshProfile,
    setStartPosition: calls.setStartPosition,
    setQuality: (quality) => {
      calls.setQuality(quality);
      world.state = { ...world.state, quality };
    },
    adopt,
    engine: () => (overrides.engine === undefined ? null : overrides.engine),
    recovery: () => ({
      ownsLoad: world.recoveryOwnsLoad,
      replanEnded: calls.replanEnded,
      seekAsked: calls.seekAsked,
      restart: calls.restart,
    }),
    fail: calls.fail,
    sessionGone: calls.sessionGone,
  });
  return { replanner, world, post, bodies, paths, adopt, ...calls };
}

/** The current load shows its metadata, as the controller reports it. */
function showMetadata(t: ReturnType<typeof setup>) {
  t.world.load.metadataShown = true;
  t.replanner.settlePending();
}

beforeEach(() => vi.clearAllMocks());

describe('classifyRefusal', () => {
  it.each([
    [410, 'anything', 'ended'],
    [410, 'not_found', 'ended'],
    [410, 'playback_session_ended', 'ended'],
    [404, 'session_not_found', 'gone'],
    [404, '', 'gone'],
    [404, 'not_found', 'refused'],
    [500, '', 'transient'],
    [503, 'unavailable', 'transient'],
    [408, '', 'transient'],
    [429, '', 'transient'],
    [409, 'replan_in_progress', 'transient'],
    [400, 'replan_in_progress', 'transient'],
    [400, 'bad_request', 'refused'],
    [403, '', 'refused'],
    [422, 'invalid', 'refused'],
  ])('maps %i %s to %s', (status, code, kind) => {
    expect(classifyRefusal(status, code)).toEqual(
      kind === 'ended' ? { kind, pausedTimeout: false } : { kind },
    );
  });

  it('names a 410 for a paused timeout', () => {
    expect(classifyRefusal(410, 'playback_session_paused_timeout')).toEqual({
      kind: 'ended',
      pausedTimeout: true,
    });
  });
});

describe('Replanner.replan', () => {
  it('sends nothing and answers busy without a plan, while stopped, and while another replan runs', async () => {
    const noPlan = setup();
    noPlan.world.plan = null;
    expect(await noPlan.replanner.replan('track_change')).toEqual({ kind: 'busy' });
    expect(noPlan.post).not.toHaveBeenCalled();

    const stopped = setup();
    stopped.world.stopped = true;
    expect(await stopped.replanner.replan('track_change')).toEqual({ kind: 'busy' });
    expect(stopped.post).not.toHaveBeenCalled();

    const running = setup();
    const first = running.replanner.replan('track_change');
    expect(running.replanner.isReplanning).toBe(true);
    expect(await running.replanner.replan('quality_change', { quality: '720p' })).toEqual({
      kind: 'busy',
    });
    await first;
    expect(running.post).toHaveBeenCalledTimes(1);
    expect(running.replanner.isReplanning).toBe(false);
  });

  it('builds the request from the plan, the state and the device profile', async () => {
    const t = setup();
    await t.replanner.replan('track_change', { tracks: { audio: { id: 'a2', index: 1 } } });
    expect(t.bodies[0]).toMatchObject({
      installation_id: 'install-1',
      protocol_version: 3,
      operation: 'track_change',
      playback_attempt_id: 'attempt-1',
      failed_plan_id: 'plan:1',
      plan_attempt_id: 'pa-1',
      plan_attempt_key: 'k1',
      attempted_plan_keys: [],
      attempt_count: 1,
      quality_preference: 'auto',
      position_seconds: 100,
      selected_tracks: { audio: { id: 'a2', index: 1 } },
      client_capabilities: capabilities,
      client_playback_context: context,
    });
    expect(t.bodies[0]).not.toHaveProperty('failure');
  });

  it.each([
    'quality_change',
    'track_change',
    'seek_reanchor',
    'failure_recovery',
    'output_change',
  ] as const)(
    'sends bandwidth_cap_kbps with %s only when the profile has a cap',
    async (operation) => {
      const capped = setup();
      capped.world.cap = 12000;
      await capped.replanner.replan(operation);
      expect(capped.bodies[0]).toMatchObject({ operation, bandwidth_cap_kbps: 12000 });

      const uncapped = setup();
      await uncapped.replanner.replan(operation);
      expect(uncapped.bodies[0]).not.toHaveProperty('bandwidth_cap_kbps');
    },
  );

  it('reads the cap anew for every replan, so a changed setting applies to the next one', async () => {
    const t = setup();
    t.world.cap = 5000;
    await t.replanner.replan('track_change');
    t.world.cap = null;
    await t.replanner.replan('track_change');
    expect(t.bodies[0]).toHaveProperty('bandwidth_cap_kbps', 5000);
    expect(t.bodies[1]).not.toHaveProperty('bandwidth_cap_kbps');
  });

  it('uses a fresh request id for every replan', async () => {
    const t = setup();
    await t.replanner.replan('track_change');
    await t.replanner.replan('track_change');
    expect(t.bodies[0]!.replan_request_id).toBeTruthy();
    expect(t.bodies[0]!.replan_request_id).not.toBe(t.bodies[1]!.replan_request_id);
  });

  it('reports the start position before the first frame, the reading after it, an explicit position first', async () => {
    const before = setup();
    before.world.load.hasPlayed = false;
    await before.replanner.replan('track_change');
    expect(before.bodies[0]!.position_seconds).toBe(30);

    const played = setup();
    played.world.reading = null;
    await played.replanner.replan('track_change');
    expect(played.bodies[0]!.position_seconds).toBe(30);

    const explicit = setup();
    await explicit.replanner.replan('seek_reanchor', { position: 0 });
    expect(explicit.bodies[0]!.position_seconds).toBe(0);
    expect(explicit.setStartPosition).toHaveBeenCalledWith(0);
  });

  it('sends the failure and the quality preference the options name', async () => {
    const t = setup();
    t.world.state = { ...t.world.state, quality: '1080p' };
    await t.replanner.replan('failure_recovery', {
      failure: { classification: 'media_error', message: 'boom' },
    });
    expect(t.bodies[0]).toMatchObject({
      failure: { classification: 'media_error', message: 'boom' },
      quality_preference: '1080p',
    });
    await t.replanner.replan('quality_change', { quality: '480p' });
    expect(t.bodies[1]!.quality_preference).toBe('480p');
  });

  it('reads the device profile again on an output change and sends the new one', async () => {
    const t = setup();
    const fresh = { capabilities: { marker: 'new' }, context: { marker: 'newctx' } };
    t.refreshProfile.mockResolvedValueOnce(fresh as never);
    await t.replanner.replan('output_change');
    expect(t.refreshProfile).toHaveBeenCalledTimes(1);
    expect(t.bodies[0]).toMatchObject({
      client_capabilities: fresh.capabilities,
      client_playback_context: fresh.context,
    });
    await t.replanner.replan('track_change');
    expect(t.refreshProfile).toHaveBeenCalledTimes(1);
  });

  it('adopts a playable plan with the session id from the answer and reports applied', async () => {
    const t = setup([{ ...playableDecision(planN(2), 'session-2') }]);
    expect(await t.replanner.replan('track_change')).toEqual({ kind: 'applied' });
    expect(t.adopt).toHaveBeenCalledWith(
      planN(2),
      'session-2',
      expect.objectContaining({ forceReload: false }),
    );
  });

  it('forces the reload after a failure recovery, not after other operations', async () => {
    const t = setup();
    await t.replanner.replan('failure_recovery');
    await t.replanner.replan('track_change');
    expect(t.adopt.mock.calls[0]![2]).toMatchObject({ forceReload: true });
    expect(t.adopt.mock.calls[1]![2]).toMatchObject({ forceReload: false });
  });

  it('hands back a terminal answer with its message and reason, and adopts nothing', async () => {
    const t = setup([terminalDecision('Nothing fits.')]);
    expect(await t.replanner.replan('track_change')).toEqual({
      kind: 'terminal',
      message: 'Nothing fits.',
      reason: 'adaptation_exhausted',
    });
    expect(t.adopt).not.toHaveBeenCalled();
  });

  describe('a subtitle no route shows', () => {
    const subtitleTerminal = (reason: string): Decision => ({
      ...terminalDecision('No route shows it.'),
      terminal: { message: 'No route shows it.', reason, retryable: false },
    });

    it('is a refused track_change, not a terminal: the plan that plays goes on', async () => {
      const t = setup([subtitleTerminal('subtitle_codec_unsupported')]);
      expect(await t.replanner.trackChange({ subtitle: { id: 'sub:1', index: 1 } })).toEqual({
        kind: 'refused',
      });
      expect(t.fail).not.toHaveBeenCalled();
      expect(t.adopt).not.toHaveBeenCalled();
    });

    it.each(['subtitle_burn_in_unavailable', 'subtitle_anything'])(
      'maps any reason that starts with subtitle_ (%s)',
      async (reason) => {
        const t = setup([subtitleTerminal(reason)]);
        expect(await t.replanner.replan('track_change')).toEqual({ kind: 'refused' });
      },
    );

    it('still ends playback for a terminal answer that names no reason', async () => {
      const decision = terminalDecision('No route shows it.');
      const bare: Decision = {
        ...decision,
        terminal: { message: 'No route shows it.', retryable: false } as NonNullable<
          Decision['terminal']
        >,
      };
      const t = setup([bare]);
      expect(await t.replanner.trackChange({ audio: { id: 'a', index: 0 } })).toMatchObject({
        kind: 'terminal',
      });
      expect(t.fail).toHaveBeenCalled();
    });

    it('still ends playback for another terminal reason of a track change', async () => {
      const t = setup([subtitleTerminal('adaptation_exhausted')]);
      expect(await t.replanner.trackChange({ audio: { id: 'a', index: 0 } })).toEqual({
        kind: 'terminal',
        message: 'No route shows it.',
        reason: 'adaptation_exhausted',
      });
      expect(t.fail).toHaveBeenCalledWith('terminal', 'No route shows it.', 'adaptation_exhausted');
    });

    it('is a terminal for any other operation, as before', async () => {
      const t = setup([subtitleTerminal('subtitle_codec_unsupported')]);
      expect(await t.replanner.replan('quality_change', { quality: '720p' })).toMatchObject({
        kind: 'terminal',
        reason: 'subtitle_codec_unsupported',
      });
    });
  });

  it('maps a refused request through classifyRefusal, and a thrown error to transient', async () => {
    const t = setup([{ status: 410 }, { status: 503 }, 'throw', { status: 400 }]);
    expect(await t.replanner.replan('track_change')).toEqual({
      kind: 'ended',
      pausedTimeout: false,
    });
    expect(await t.replanner.replan('track_change')).toEqual({ kind: 'transient' });
    expect(await t.replanner.replan('track_change')).toEqual({ kind: 'transient' });
    expect(await t.replanner.replan('track_change')).toEqual({ kind: 'refused' });
    // the replanning flag is released every time
    expect(t.replanner.isReplanning).toBe(false);
  });

  it('sends no replan if the session stops during a profile refresh', async () => {
    const t = setup();
    const pending = t.replanner.replan('output_change');
    t.world.stopped = true;
    expect(await pending).toEqual({ kind: 'busy' });
    expect(t.post).not.toHaveBeenCalled();
  });

  it('answers busy, not transient, when the session stopped while the request was out', async () => {
    const t = setup(['throw']);
    const pending = t.replanner.replan('track_change');
    t.world.stopped = true;
    expect(await pending).toEqual({ kind: 'busy' });

    const ok = setup();
    const done = ok.replanner.replan('track_change');
    ok.world.stopped = true;
    expect(await done).toEqual({ kind: 'busy' });
    expect(ok.adopt).not.toHaveBeenCalled();
  });
});

describe('Replanner and the failure that waits for a replan', () => {
  const answers: [string, Answer, number][] = [
    ['applied', playableDecision(planN(2)), 1],
    ['refused', { status: 400 }, 1],
    ['transient', { status: 503 }, 1],
    ['terminal', terminalDecision('Nothing fits.'), 0],
    ['ended', { status: 410 }, 0],
    ['gone', { status: 404, code: 'session_not_found' }, 0],
  ];
  it.each(answers)('after a replan that ended %s', async (kind, answer, told) => {
    const t = setup([answer]);
    t.replanEnded.mockImplementation(() => expect(t.replanner.isReplanning).toBe(false));
    expect((await t.replanner.replan('quality_change', { quality: '720p' })).kind).toBe(kind);
    // An answer that ends the session is settled by the caller: there is no player to recover.
    expect(t.replanEnded).toHaveBeenCalledTimes(told);
  });
});

describe('Replanner recovery budget', () => {
  it('allows MAX_RECOVERIES failure recoveries, then answers loop without sending', async () => {
    const t = setup();
    for (let i = 1; i <= MAX_RECOVERIES; i += 1) {
      // every answer brings a plan not tried before
      expect(await t.replanner.replan('failure_recovery')).toEqual({ kind: 'applied' });
      expect(t.bodies[i - 1]!.attempt_count).toBe(i);
    }
    expect(await t.replanner.replan('failure_recovery')).toEqual({ kind: 'loop' });
    expect(t.post).toHaveBeenCalledTimes(MAX_RECOVERIES);
  });

  it('counts a recovery that came back refused', async () => {
    const t = setup([{ status: 503 }]);
    await t.replanner.replan('failure_recovery');
    await t.replanner.replan('failure_recovery');
    expect(t.bodies[1]!.attempt_count).toBe(2);
  });

  it('does not count track, quality or seek replans against the budget', async () => {
    const t = setup();
    for (let i = 0; i < MAX_RECOVERIES + 2; i += 1) {
      expect(await t.replanner.replan('track_change')).toEqual({ kind: 'applied' });
    }
    expect(t.bodies.every((body) => body.attempt_count === 1)).toBe(true);
    expect(await t.replanner.replan('failure_recovery')).toEqual({ kind: 'applied' });
  });

  it('starts over once another session has taken the place of this one', async () => {
    const t = setup();
    for (let i = 0; i < MAX_RECOVERIES; i += 1) {
      await t.replanner.replan('failure_recovery');
    }
    t.replanner.resetFailures();
    t.world.plan = planN(50);
    expect(await t.replanner.replan('failure_recovery')).toEqual({ kind: 'applied' });
    expect(t.bodies.at(-1)).toMatchObject({ attempt_count: 1, attempted_plan_keys: ['k50'] });
  });

  it('calls a recovery plan that was already tried a loop, but not a track change', async () => {
    const t = setup([playableDecision(planN(1)), playableDecision(planN(1))]);
    expect(await t.replanner.replan('failure_recovery')).toEqual({ kind: 'loop' });
    expect(t.adopt).not.toHaveBeenCalled();
    expect(await t.replanner.replan('track_change')).toEqual({ kind: 'applied' });
    expect(t.adopt).toHaveBeenCalledTimes(1);
  });
});

describe('Replanner failed plan keys', () => {
  /** One plan failed and its recovery was applied: `k1` is on the list, `k2` plays. */
  async function recovered(answers: Answer[] = []) {
    const t = setup([playableDecision(planN(2)), ...answers]);
    await t.replanner.replan('failure_recovery');
    t.world.plan = planN(2);
    return t;
  }

  /** The next failure, of plan `n`: what its recovery sends. */
  async function failPlan(t: ReturnType<typeof setup>, n: number) {
    t.world.plan = planN(n);
    await t.replanner.replan('failure_recovery');
    return t.bodies.at(-1);
  }

  it('records the plan a failure recovery reports, even when the request does not get through', async () => {
    const t = setup([{ status: 503 }]);
    expect(await t.replanner.replan('failure_recovery')).toEqual({ kind: 'transient' });
    expect(t.bodies[0]!.attempted_plan_keys).toEqual(['k1']);
    expect(await failPlan(t, 2)).toMatchObject({
      attempted_plan_keys: ['k1', 'k2'],
      attempt_count: 2,
    });
  });

  it('sends the failed keys with an operation that is no recovery too, without its own plan', async () => {
    const t = await recovered();
    await t.replanner.replan('track_change');
    expect(t.bodies[1]!.attempted_plan_keys).toEqual(['k1']);
  });

  it('names a plan that failed twice once, as the newest', async () => {
    const t = await recovered();
    await failPlan(t, 2);
    expect(await failPlan(t, 1)).toMatchObject({ attempted_plan_keys: ['k2', 'k1'] });
  });

  it.each([
    ['quality_change', { quality: '480p' }],
    ['quality_change', { quality: 'auto', lowering: { estimateKbps: 4000, observedKbps: 3000 } }],
    ['quality_change', { quality: 'auto', restore: true }],
    ['track_change', {}],
    ['seek_reanchor', { position: 900 }],
    ['output_change', {}],
  ] as const)('starts a new chain after an applied %s (%o)', async (operation, options) => {
    const t = await recovered();
    expect(await t.replanner.replan(operation, options)).toEqual({ kind: 'applied' });
    expect(await failPlan(t, 9)).toMatchObject({ attempted_plan_keys: ['k9'], attempt_count: 1 });
  });

  it.each([
    ['refused', { status: 400 }],
    ['transient', { status: 503 }],
    ['terminal', terminalDecision('No.')],
  ] as const)('goes on with the chain after a %s change', async (kind, answer) => {
    const t = await recovered([answer]);
    expect(await t.replanner.replan('quality_change', { quality: '480p' })).toMatchObject({ kind });
    expect(await failPlan(t, 9)).toMatchObject({
      attempted_plan_keys: ['k1', 'k9'],
      attempt_count: 2,
    });
  });

  it('goes on with the chain after an applied reconnect, which records nothing', async () => {
    const t = await recovered();
    expect(await t.replanner.replan('track_change', { reconnect: true })).toEqual({
      kind: 'applied',
    });
    expect(await failPlan(t, 9)).toMatchObject({
      attempted_plan_keys: ['k1', 'k9'],
      attempt_count: 2,
    });
  });

  it('records the quality that did not play and goes on with the chain after the way back', async () => {
    const t = await recovered();
    await t.replanner.replan('quality_change', { quality: 'auto', fallback: true });
    expect(t.bodies[1]!.attempted_plan_keys).toEqual(['k1', 'k2']);
    expect(await failPlan(t, 9)).toMatchObject({
      attempted_plan_keys: ['k1', 'k2', 'k9'],
      attempt_count: 2,
    });
  });
});

describe('Replanner quality changes', () => {
  it('takes the pick as the preference and remembers the one before for a new load', async () => {
    const t = setup();
    t.world.adoptReloads = true;
    t.world.state = { ...t.world.state, quality: '1080p' };
    expect(await t.replanner.qualityChange('480p')).toEqual({ kind: 'applied' });
    expect(t.setQuality).toHaveBeenCalledWith('480p');
    expect(t.world.load).toMatchObject({ id: 2, qualityBefore: '1080p' });
  });

  it('names auto as the previous quality when none was decided', async () => {
    const t = setup();
    t.world.adoptReloads = true;
    await t.replanner.qualityChange('720p');
    expect(t.world.load.qualityBefore).toBe('auto');
  });

  it('has no way back when the new plan did not start a new load', async () => {
    const t = setup();
    await t.replanner.qualityChange('720p');
    expect(t.setQuality).toHaveBeenCalledWith('720p');
    expect(t.world.load.qualityBefore).toBeNull();
  });

  it('counts a fallback, and the way back itself has no way back', async () => {
    const t = setup();
    t.world.adoptReloads = true;
    expect(t.replanner.qualityFallbacks).toBe(0);
    await t.replanner.replan('quality_change', { quality: '1080p', fallback: true });
    expect(t.replanner.qualityFallbacks).toBe(1);
    expect(t.world.load.qualityBefore).toBeNull();
    await t.replanner.replan('quality_change', { quality: 'auto', fallback: true });
    expect(t.replanner.qualityFallbacks).toBe(2);
  });

  it('does not count a fallback flag on another operation, and clears a stale load on a non-pick', async () => {
    const t = setup();
    t.world.adoptReloads = true;
    await t.replanner.qualityChange('480p');
    // The stream plays on: the load of the pick is still the current one.
    t.world.adoptReloads = false;
    await t.replanner.replan('track_change', { fallback: true });
    expect(t.replanner.qualityFallbacks).toBe(0);
    expect(t.world.load.qualityBefore).toBeNull();
  });

  it('leaves the preference alone when the answer is refused', async () => {
    const t = setup([{ status: 400 }]);
    t.world.adoptReloads = true;
    expect(await t.replanner.qualityChange('480p')).toEqual({ kind: 'refused' });
    expect(t.setQuality).not.toHaveBeenCalled();
    expect(t.world.load.qualityBefore).toBeNull();
  });
});

describe('Replanner settle (viewer-asked replans)', () => {
  it('fails the session on a terminal answer, with the reason as the code', async () => {
    const t = setup([terminalDecision('Nothing fits.')]);
    await t.replanner.trackChange({});
    expect(t.fail).toHaveBeenCalledWith('terminal', 'Nothing fits.', 'adaptation_exhausted');
  });

  it('reports the session gone on a 410', async () => {
    const t = setup([{ status: 410 }]);
    await t.replanner.qualityChange('480p');
    expect(t.sessionGone).toHaveBeenCalledTimes(1);
    expect(t.sessionGone).toHaveBeenCalledWith(false);
  });

  it('reports a paused timeout on a 410 with its problem code', async () => {
    const t = setup([{ status: 410, code: 'playback_session_paused_timeout' }]);
    await t.replanner.seekTo(10);
    await t.replanner.trackChange({});
    expect(t.sessionGone).toHaveBeenCalledTimes(1);
    expect(t.sessionGone).toHaveBeenCalledWith(true);
  });

  it('restarts when the server does not know the session', async () => {
    const t = setup([{ status: 404, code: 'session_not_found' }]);
    expect(await t.replanner.trackChange({})).toEqual({ kind: 'gone' });
    expect(t.restart).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['transient', { status: 503 }],
    ['refused', { status: 400 }],
  ] as const)('drops the request after a %s result and does nothing else', async (kind, answer) => {
    const t = setup([answer]);
    expect(await t.replanner.trackChange({})).toEqual({ kind });
    expect(t.fail).not.toHaveBeenCalled();
    expect(t.sessionGone).not.toHaveBeenCalled();
    expect(t.restart).not.toHaveBeenCalled();
  });

  it('does nothing after an applied replan', async () => {
    const t = setup();
    await t.replanner.trackChange({});
    expect(t.fail).not.toHaveBeenCalled();
    expect(t.sessionGone).not.toHaveBeenCalled();
    expect(t.restart).not.toHaveBeenCalled();
  });

  it('sends the track change with the selected tracks the viewer picked', async () => {
    const t = setup();
    await t.replanner.trackChange({ audio: { id: 'a2', index: 1 } });
    expect(t.bodies[0]).toMatchObject({
      operation: 'track_change',
      selected_tracks: { audio: { id: 'a2', index: 1 } },
    });
  });
});

describe('Replanner.seekTo', () => {
  function engine(seekable: { start: number; end: number }[], duration = 5400) {
    return { seek: vi.fn(), duration, seekable } as unknown as PlayerEngine & {
      seek: ReturnType<typeof vi.fn>;
    };
  }
  const plan = (anywhere: boolean, offset = 0) =>
    playbackPlan({
      timeline: {
        can_seek_anywhere: anywhere,
        player_start_seconds: 0,
        seek_restoration: 'player_position',
        source_start_seconds: 0,
        stream_origin_seconds: 0,
        timeline_offset_seconds: offset,
      },
    });

  it('seeks the player directly where the plan lets it, clamped to the ends', async () => {
    const e = engine([]);
    const t = setup([], { engine: e });
    t.world.plan = plan(true, 10);
    await t.replanner.seekTo(100);
    expect(e.seek).toHaveBeenLastCalledWith(90);
    await t.replanner.seekTo(-50);
    expect(e.seek).toHaveBeenLastCalledWith(0);
    await t.replanner.seekTo(99_999);
    expect(e.seek).toHaveBeenLastCalledWith(5400);
    expect(t.post).not.toHaveBeenCalled();
  });

  it('seeks the player inside the seekable range and asks the server outside it', async () => {
    const e = engine([{ start: 0, end: 600 }]);
    const t = setup([], { engine: e });
    t.world.plan = plan(false);
    await t.replanner.seekTo(300);
    expect(e.seek).toHaveBeenCalledWith(300);
    expect(t.post).not.toHaveBeenCalled();
    await t.replanner.seekTo(2000);
    expect(t.post).toHaveBeenCalledTimes(1);
    expect(t.bodies[0]).toMatchObject({ operation: 'seek_reanchor', position_seconds: 2000 });
  });

  it('clamps a reanchor position to the source runtime, and restarts there when the session is gone', async () => {
    const e = engine([]);
    const t = setup([{ status: 404, code: 'session_not_found' }], { engine: e });
    t.world.plan = plan(false);
    await t.replanner.seekTo(99_999);
    expect(t.bodies[0]!.position_seconds).toBe(5400);
    expect(t.restart).toHaveBeenCalledTimes(1);
    expect(t.replanner.seekTarget()).toBe(5400);
  });

  it('keeps the seek for the load a reconnect brings, and never sends it to the dead player', async () => {
    const e = engine([]);
    const t = setup([], { engine: e });
    t.world.plan = plan(true);
    t.world.recoveryOwnsLoad = true;
    await t.replanner.seekTo(10);
    expect(e.seek).not.toHaveBeenCalled();
    expect(t.post).not.toHaveBeenCalled();
    expect(t.replanner.seekTarget()).toBe(10);
    t.replanner.settlePending();
    expect(e.seek).not.toHaveBeenCalled();
    t.world.recoveryOwnsLoad = false;
    t.replanner.settlePending();
    expect(e.seek).toHaveBeenCalledWith(10);
  });

  it('drops the seek while stopped, and without a plan or engine', async () => {
    const e = engine([]);
    const stopped = setup([], { engine: e });
    stopped.world.plan = plan(true);
    stopped.world.stopped = true;
    await stopped.replanner.seekTo(10);

    const noEngine = setup([], { engine: null });
    noEngine.world.plan = plan(true);
    await noEngine.replanner.seekTo(10);

    const noPlan = setup([], { engine: e });
    noPlan.world.plan = null;
    await noPlan.replanner.seekTo(10);

    expect(e.seek).not.toHaveBeenCalled();
    stopped.world.stopped = false;
    for (const t of [stopped, noEngine, noPlan]) {
      expect(t.post).not.toHaveBeenCalled();
      expect(t.replanner.seekTarget()).toBeNull();
      expect(t.replanner.dueSeek()).toBeNull();
    }
  });
});

describe('Replanner request contract', () => {
  it('allows exactly 8 failure recoveries (protocol section 6)', () => {
    expect(MAX_RECOVERIES).toBe(8);
  });

  it('carries the client features and the session id in the path', async () => {
    const t = setup();
    await t.replanner.replan('track_change');
    expect(t.bodies[0]!.client_features).toEqual(CLIENT_FEATURES);
    expect(t.bodies[0]!.client_features).not.toEqual([]);
    expect(JSON.parse(t.paths[0]!)).toEqual({ session_id: 'session-1' });
  });

  it('answers busy and sends nothing without the capabilities, and without the context', async () => {
    const noCaps = setup();
    noCaps.world.capabilities = null;
    expect(await noCaps.replanner.replan('track_change')).toEqual({ kind: 'busy' });
    expect(noCaps.post).not.toHaveBeenCalled();
    const noContext = setup();
    noContext.world.context = null;
    expect(await noContext.replanner.replan('track_change')).toEqual({ kind: 'busy' });
    expect(noContext.post).not.toHaveBeenCalled();
  });

  it('takes no quality preference from a quality change without one, or from another operation', async () => {
    const t = setup();
    t.world.adoptReloads = true;
    await t.replanner.replan('quality_change', {});
    expect(t.setQuality).not.toHaveBeenCalled();
    expect(t.world.load.qualityBefore).toBeNull();
    await t.replanner.replan('track_change', { quality: 'x' });
    expect(t.setQuality).not.toHaveBeenCalled();
    expect(t.bodies[1]!.quality_preference).toBe('x');
  });

  it('passes the caller forceReload and autoplay on to adopt for a non-recovery operation', async () => {
    const t = setup();
    await t.replanner.replan('track_change', { forceReload: true, autoplay: false });
    expect(t.adopt.mock.calls[0]![2]).toEqual({ forceReload: true, autoplay: false });
  });

  it('keeps no quality load for a track change, even when its adopt starts a new load', async () => {
    const t = setup();
    t.world.adoptReloads = true;
    await t.replanner.replan('track_change');
    expect(t.world.load.qualityBefore).toBeNull();
  });

  it('is terminal, not applied, when a non-playable outcome still carries a plan', async () => {
    const decision = { ...terminalDecision('No.'), playback_plan: planN(2) };
    const t = setup([decision]);
    expect(await t.replanner.replan('track_change')).toEqual({
      kind: 'terminal',
      message: 'No.',
      reason: 'adaptation_exhausted',
    });
    expect(t.adopt).not.toHaveBeenCalled();
  });

  it('restarts after a quality change that ends gone', async () => {
    const t = setup([{ status: 404, code: 'session_not_found' }]);
    expect(await t.replanner.qualityChange('480p')).toEqual({ kind: 'gone' });
    expect(t.restart).toHaveBeenCalledTimes(1);
  });
});

describe('Replanner.seekTo arithmetic and guards', () => {
  const timeline = (anywhere: boolean, offset: number) =>
    playbackPlan({
      timeline: {
        can_seek_anywhere: anywhere,
        player_start_seconds: 0,
        seek_restoration: 'player_position',
        source_start_seconds: 0,
        stream_origin_seconds: 0,
        timeline_offset_seconds: offset,
      },
    });
  const engineOf = (duration: number, seekable: { start: number; end: number }[] = []) =>
    ({ seek: vi.fn(), duration, seekable }) as unknown as PlayerEngine & {
      seek: ReturnType<typeof vi.fn>;
    };

  /** A replan whose answer waits for `release()`: the window in which a seek is queued. */
  function slowReplan(t: ReturnType<typeof setup>, run: () => Promise<unknown>) {
    const real = t.post.getMockImplementation()!;
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    t.post.mockImplementationOnce(async (...args: Parameters<typeof real>) => {
      await gate;
      return real(...args);
    });
    return { done: run(), release };
  }

  it('queues a seek that comes during a running replan and applies it once the replan applied', async () => {
    const e = engineOf(5400);
    const t = setup([], { engine: e });
    t.world.plan = timeline(true, 0);
    const slow = slowReplan(t, () => t.replanner.replan('track_change'));
    await t.replanner.seekTo(10);
    expect(e.seek).not.toHaveBeenCalled();
    slow.release();
    await slow.done;
    expect(e.seek).toHaveBeenCalledTimes(1);
    expect(e.seek).toHaveBeenCalledWith(10);
  });

  it('keeps only the newest seek requested during the replan', async () => {
    const e = engineOf(5400);
    const t = setup([], { engine: e });
    t.world.plan = timeline(true, 0);
    const slow = slowReplan(t, () => t.replanner.replan('track_change'));
    await t.replanner.seekTo(10);
    await t.replanner.seekTo(20);
    await t.replanner.seekTo(30);
    slow.release();
    await slow.done;
    expect(e.seek).toHaveBeenCalledTimes(1);
    expect(e.seek).toHaveBeenCalledWith(30);
  });

  it.each([
    ['applied', undefined],
    ['refused', { status: 400, code: 'bad_request' }],
    ['transient', { status: 503, code: 'unavailable' }],
  ] as const)('applies the queued seek after a replan that settled %s', async (_kind, answer) => {
    const e = engineOf(5400);
    const t = setup(answer ? [answer] : [], { engine: e });
    t.world.plan = timeline(true, 0);
    const slow = slowReplan(t, () => t.replanner.replan('track_change'));
    await t.replanner.seekTo(77);
    slow.release();
    await slow.done;
    expect(e.seek).toHaveBeenCalledTimes(1);
    expect(e.seek).toHaveBeenCalledWith(77);
  });

  it('applies the queued seek after a viewer-asked replan settled through its caller too', async () => {
    const e = engineOf(5400);
    const t = setup([], { engine: e });
    t.world.plan = timeline(true, 0);
    const slow = slowReplan(t, () => t.replanner.qualityChange('480p'));
    await t.replanner.seekTo(15);
    slow.release();
    await slow.done;
    expect(e.seek).toHaveBeenCalledWith(15);
  });

  it('keeps the seek for the new load when the replan applied one, and hands it out once', async () => {
    const e = engineOf(5400);
    const t = setup([], { engine: e });
    t.world.plan = timeline(true, 0);
    t.world.adoptReloads = true;
    const slow = slowReplan(t, () => t.replanner.replan('track_change'));
    await t.replanner.seekTo(40);
    slow.release();
    await slow.done;
    // The engine is still the old one: nothing may seek on it.
    expect(e.seek).not.toHaveBeenCalled();
    showMetadata(t);
    t.replanner.settlePending();
    expect(e.seek.mock.calls).toEqual([[40]]);
  });

  it('lets a seek after the applied reload replace the pending one, a new start drop it, and every later request carry it on', async () => {
    const e = engineOf(5400);
    const t = setup([], { engine: e });
    t.world.plan = timeline(true, 0);
    t.world.adoptReloads = true;
    const slow = slowReplan(t, () => t.replanner.replan('track_change'));
    await t.replanner.seekTo(40);
    slow.release();
    await slow.done;
    await t.replanner.seekTo(50);
    expect(e.seek).not.toHaveBeenCalled();
    showMetadata(t);
    expect(e.seek.mock.calls).toEqual([[50]]);

    const stopped = setup([], { engine: e });
    stopped.world.plan = timeline(true, 0);
    stopped.world.adoptReloads = true;
    const s1 = slowReplan(stopped, () => stopped.replanner.replan('track_change'));
    await stopped.replanner.seekTo(40);
    s1.release();
    await s1.done;
    stopped.replanner.dropPending();
    showMetadata(stopped);
    expect(e.seek).toHaveBeenCalledTimes(1);

    for (const operation of ['quality_change', 'failure_recovery'] as const) {
      e.seek.mockClear();
      const carried = setup([], { engine: e });
      carried.world.plan = timeline(true, 0);
      carried.world.adoptReloads = true;
      const s2 = slowReplan(carried, () => carried.replanner.replan('track_change'));
      await carried.replanner.seekTo(40);
      s2.release();
      await s2.done;
      await carried.replanner.replan(operation, { quality: '480p' });
      expect(carried.bodies.map((body) => body.position_seconds)).toEqual([100, 40]);
      showMetadata(carried);
      expect(e.seek.mock.calls).toEqual([[40]]);
    }
  });

  describe('what becomes of a pending seek and a Restore', () => {
    /** A stream the player seeks (or only the server can), on a load that has shown its metadata. */
    function playing(anywhere = true, answers: Answer[] = []) {
      const e = engineOf(5400);
      const t = setup(answers, { engine: e });
      t.world.plan = timeline(anywhere, 0);
      return { ...t, e };
    }
    /** The next plan of a stream only the server can seek. */
    const serverSeeks = { ...timeline(false, 0), plan_attempt_key: 'k2' };
    const sent = (t: ReturnType<typeof setup>) =>
      t.bodies.map((body) => [body.operation, body.position_seconds]);

    it('is nothing after a stop', async () => {
      const t = playing();
      t.world.load.metadataShown = false;
      await t.replanner.seekTo(40);
      t.world.stopped = true;
      t.world.load.metadataShown = true;
      expect(t.replanner.dueSeek()).toBeNull();
      t.world.stopped = false;
      expect(t.replanner.dueSeek()).toBe(40);
    });

    it('sends the next change at a seek that met a refused replan before the metadata', async () => {
      const t = playing(true, [{ status: 400 }]);
      t.world.load.metadataShown = false;
      const slow = slowReplan(t, () => t.replanner.replan('track_change'));
      await t.replanner.seekTo(40);
      slow.release();
      await slow.done;
      await t.replanner.replan('quality_change', { quality: '480p' });
      expect(sent(t).at(-1)).toEqual(['quality_change', 40]);
      showMetadata(t);
      expect(t.e.seek.mock.calls).toEqual([[40]]);
    });

    it('sends the next change at a seek the load of a reconnect has not taken', async () => {
      const t = playing();
      t.world.adoptReloads = true;
      t.world.recoveryOwnsLoad = true;
      await t.replanner.seekTo(40);
      await t.replanner.replan('track_change', { reconnect: true });
      t.world.recoveryOwnsLoad = false;
      await t.replanner.replan('quality_change', { quality: '480p' });
      expect(sent(t)).toEqual([
        ['track_change', 40],
        ['quality_change', 40],
      ]);
      showMetadata(t);
      expect(t.e.seek.mock.calls).toEqual([[40]]);
    });

    it('asks the server for a seek to where the replan was sent when the stream plays on', async () => {
      const t = playing(false, [playableDecision(serverSeeks)]);
      const slow = slowReplan(t, () => t.replanner.replan('track_change'));
      await t.replanner.seekTo(100);
      slow.release();
      await slow.done;
      expect(sent(t)).toEqual([
        ['track_change', 100],
        ['seek_reanchor', 100],
      ]);
    });

    it('does not ask the server again for a seek the recovery of a lost load asked for', async () => {
      const t = playing(false, [playableDecision(serverSeeks)]);
      Object.assign(t.world, { adoptReloads: true, load: new Load(1) });
      await t.replanner.seekTo(30);
      await t.replanner.replan('failure_recovery');
      showMetadata(t);
      expect(sent(t)).toEqual([['failure_recovery', 30]]);
    });

    it('sends a Restore pressed between two retries at once, at the seek asked before it', async () => {
      const t = playing();
      t.world.recoveryOwnsLoad = true;
      await t.replanner.seekTo(40);
      await t.replanner.qualityChange('auto', { restore: true });
      expect(sent(t)).toEqual([['quality_change', 40]]);
    });

    it('drops a Restore with the answer that ends the replan, whatever follows it', async () => {
      const t = playing(true, [terminalDecision('No.')]);
      const slow = slowReplan(t, () => t.replanner.replan('quality_change', { fallback: true }));
      await t.replanner.qualityChange('auto', { restore: true });
      slow.release();
      await slow.done;
      t.replanner.settlePending();
      expect(t.post).toHaveBeenCalledTimes(1);
    });

    it('drops a seek and a Restore that wait for the metadata on an error or a new start', async () => {
      const t = playing();
      t.world.adoptReloads = true;
      const slow = slowReplan(t, () => t.replanner.replan('track_change'));
      await t.replanner.seekTo(40);
      await t.replanner.qualityChange('auto', { restore: true });
      slow.release();
      await slow.done;
      t.replanner.dropPending();
      showMetadata(t);
      expect(t.e.seek).not.toHaveBeenCalled();
      expect(t.post).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['applied', undefined],
      ['refused', { status: 400 }],
    ] as const)(
      'is nothing once the server has answered the seek itself: %s, the stream plays on',
      async (_kind, answer) => {
        const t = playing(false, answer ? [answer] : []);
        await t.replanner.seekTo(40);
        expect(t.replanner.seekTarget()).toBeNull();
        await t.replanner.replan('track_change');
        expect(sent(t)).toEqual([
          ['seek_reanchor', 40],
          ['track_change', 100],
        ]);
      },
    );
  });

  it.each([
    ['terminal', terminalDecision('No.')],
    ['ended', { status: 410 }],
    ['gone', { status: 404, code: 'session_not_found' }],
  ] as const)(
    'leaves the queued seek to the caller when the replan ended %s',
    async (kind, answer) => {
      const e = engineOf(5400);
      const t = setup([answer], { engine: e });
      t.world.plan = timeline(true, 0);
      const slow = slowReplan(t, () => t.replanner.trackChange({}));
      await t.replanner.seekTo(10);
      slow.release();
      await slow.done;
      expect(e.seek).not.toHaveBeenCalled();
      // An error drops it; the notice of an ended session and a new session name it as the position.
      const told = { terminal: t.fail, ended: t.sessionGone, gone: t.restart }[kind];
      expect(told).toHaveBeenCalledTimes(1);
      expect(t.replanner.seekTarget()).toBe(10);
    },
  );

  it('drops the queued seek on a stop, a new start and a stopped session', async () => {
    const e = engineOf(5400);
    const stopped = setup([], { engine: e });
    stopped.world.plan = timeline(true, 0);
    const first = slowReplan(stopped, () => stopped.replanner.replan('track_change'));
    await stopped.replanner.seekTo(10);
    stopped.replanner.dropPending();
    first.release();
    await first.done;
    await stopped.replanner.replan('track_change');
    expect(e.seek).not.toHaveBeenCalled();

    const ended = setup([], { engine: e });
    ended.world.plan = timeline(true, 0);
    const second = slowReplan(ended, () => ended.replanner.replan('track_change'));
    await ended.replanner.seekTo(10);
    ended.world.stopped = true;
    second.release();
    await second.done;
    expect(e.seek).not.toHaveBeenCalled();
  });

  it('does not seek twice for one queued seek', async () => {
    const e = engineOf(5400);
    const t = setup([], { engine: e });
    t.world.plan = timeline(true, 0);
    const slow = slowReplan(t, () => t.replanner.replan('track_change'));
    await t.replanner.seekTo(10);
    slow.release();
    await slow.done;
    await t.replanner.replan('quality_change', { quality: 'auto' });
    await t.replanner.replan('track_change');
    expect(e.seek).toHaveBeenCalledTimes(1);
  });

  it('leaves the queue to the running replan when another replan is refused as busy', async () => {
    const e = engineOf(5400);
    const t = setup([], { engine: e });
    t.world.plan = timeline(true, 0);
    const slow = slowReplan(t, () => t.replanner.replan('track_change'));
    await t.replanner.seekTo(10);
    expect(await t.replanner.replan('quality_change', { quality: '480p' })).toEqual({
      kind: 'busy',
    });
    expect(e.seek).not.toHaveBeenCalled();
    slow.release();
    await slow.done;
    expect(e.seek).toHaveBeenCalledWith(10);
  });

  it('clamps the queued value like any seek, and runs a reanchor when the new plan needs one', async () => {
    const direct = engineOf(5400);
    const a = setup([], { engine: direct });
    a.world.plan = timeline(true, 0);
    const slowA = slowReplan(a, () => a.replanner.replan('track_change'));
    await a.replanner.seekTo(99_999);
    slowA.release();
    await slowA.done;
    expect(direct.seek).toHaveBeenCalledWith(5400);

    const anchored = engineOf(5400, []);
    const b = setup([], { engine: anchored });
    b.world.plan = timeline(false, 0);
    const slowB = slowReplan(b, () => b.replanner.replan('track_change'));
    await b.replanner.seekTo(99_999);
    slowB.release();
    await slowB.done;
    await vi.waitFor(() => expect(b.bodies).toHaveLength(2));
    expect(b.bodies[1]).toMatchObject({ operation: 'seek_reanchor', position_seconds: 5400 });
  });

  it('adds the origin and subtracts the offset for a direct seek, and clamps at the origin and the duration', async () => {
    const e = engineOf(5000);
    const t = setup([], { engine: e });
    t.world.plan = timeline(true, 10);
    t.world.load.origin = 100;
    await t.replanner.seekTo(200);
    expect(e.seek).toHaveBeenLastCalledWith(290);
    await t.replanner.seekTo(0);
    expect(e.seek).toHaveBeenLastCalledWith(100);
    await t.replanner.seekTo(99_999);
    expect(e.seek).toHaveBeenLastCalledWith(5000);
  });

  it('checks the seekable range on the engine timeline (origin and offset applied)', async () => {
    const e = engineOf(5000, [{ start: 150, end: 400 }]);
    const t = setup([], { engine: e });
    t.world.plan = timeline(false, 10);
    t.world.load.origin = 100;
    await t.replanner.seekTo(250);
    expect(e.seek).toHaveBeenCalledWith(340);
    expect(t.post).not.toHaveBeenCalled();
    // 100 + 20 - 10 = 110 is outside the range: the server moves the timeline
    await t.replanner.seekTo(20);
    expect(t.post).toHaveBeenCalledTimes(1);
  });

  it.each([Number.NaN, Infinity])(
    'clamps to the source runtime when the engine duration is %s',
    async (duration) => {
      const e = engineOf(duration);
      const t = setup([], { engine: e });
      t.world.plan = timeline(true, 10);
      t.world.load.origin = 100;
      await t.replanner.seekTo(99_999);
      // origin + runtime (5400) - offset
      expect(e.seek).toHaveBeenCalledWith(5490);
    },
  );

  it('does not clamp at all when neither the engine nor the plan knows a length', async () => {
    const e = engineOf(Infinity);
    const t = setup([], { engine: e });
    const p = timeline(true, 0);
    p.source = { ...p.source, duration_seconds: undefined };
    t.world.plan = p;
    await t.replanner.seekTo(99_999);
    expect(e.seek).toHaveBeenCalledWith(99_999);
  });

  it('sends position 0 for a negative seek that goes through the server', async () => {
    const t = setup([], { engine: engineOf(5400) });
    t.world.plan = timeline(false, 0);
    await t.replanner.seekTo(-5);
    expect(t.bodies[0]).toMatchObject({ operation: 'seek_reanchor', position_seconds: 0 });
  });
});
