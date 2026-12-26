// What the session does with a subtitle that was downloaded while it plays: the replan that lists
// it, and the pick. The requests run against MSW.
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSiloClient } from '../api/client';
import { Session } from '../api/session';
import { currentTransport } from '../api/transport';
import { BASE_URL, account, problemResponse } from '../test/apiFixtures';
import { FakeEngine } from '../test/fakeEngine';
import {
  ACCESS_TOKEN,
  allStopped,
  playableDecision,
  playbackPlan,
  servePlayback,
  terminalDecision,
  until,
  watchDetail,
  watchVersion,
} from '../test/playbackFixtures';
import { memoryStorage, testDevice } from '../test/renderFlow';
import type { InventoryItem } from './menus/trackMenus';
import { PlaybackController } from './session/PlaybackController';
import { clearInstallationCache } from './session/startSession';
import type { SelectedTracks, SessionState } from './session/types';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
let controller: PlaybackController;
beforeEach(() => {
  window.localStorage.clear();
  clearInstallationCache();
});
afterEach(async () => {
  controller.dispose();
  await allStopped();
  server.resetHandlers();
});
afterAll(() => server.close());

const AUDIO = { id: 'file:1:audio:1', index: 1 };
const track = (index: number, storedId?: number): InventoryItem => ({
  track_id: `file:1:subtitle:${index}`,
  combined_index: index,
  source: storedId === undefined ? 'embedded' : 'downloaded',
  delivery: 'sidecar',
  default: false,
  forced: false,
  hearing_impaired: false,
  language: 'en',
  ...(storedId === undefined ? {} : { stored_subtitle_id: storedId }),
});
const identity = (index: number) => ({ id: `file:1:subtitle:${index}`, index });

/**
 * A title that plays its second audio track and no subtitle, on a server whose plans play what
 * they are asked for and list what `inventory` holds by then. With `followsAudio` the profile's
 * settings choose the subtitle anew for every audio track, until the viewer picks one.
 */
async function playing(inventory = [track(0)], followsAudio = false) {
  servePlayback(server, {
    watch: watchDetail({
      versions: [
        watchVersion({
          audio_tracks: ['fr', 'en'].map((language) => ({
            language,
            default: false,
            codec: 'aac',
            channels: 2,
          })),
        }),
      ],
    }),
  });
  const world = {
    inventory,
    /** What each replan asked for: the operation, the tracks and the quality. */
    asked: [] as [string, SelectedTracks, string][],
    /** Answers the next replans in place of a plan; null leaves one its plan. */
    refusal: null as (() => Response | null) | null,
    /** The replans wait for it before they answer. */
    held: Promise.resolve(),
  };
  const planFor = (selected: SelectedTracks) =>
    playableDecision(
      playbackPlan({
        selected_tracks: selected,
        subtitle: { mode: 'off', inventory: world.inventory },
        // Only the server can seek.
        timeline: { ...playbackPlan().timeline, can_seek_anywhere: false },
      }),
    );
  server.use(
    http.post(`${BASE_URL}/api/v2/playback/start`, () =>
      HttpResponse.json(planFor({ audio: AUDIO }), { status: 201 }),
    ),
    http.post(`${BASE_URL}/api/v2/playback/:id/replan`, async ({ request }) => {
      const body = (await request.json()) as {
        operation: string;
        selected_tracks: SelectedTracks;
        quality_preference: string;
      };
      world.asked.push([body.operation, body.selected_tracks, body.quality_preference]);
      const answer = world.refusal?.() ?? HttpResponse.json(planFor(body.selected_tracks));
      await world.held;
      return answer;
    }),
  );
  const session = new Session(memoryStorage());
  session.set({
    accessToken: ACCESS_TOKEN,
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  let state: SessionState = { kind: 'loading' };
  controller = new PlaybackController({
    client: createSiloClient({
      baseUrl: BASE_URL,
      transport: currentTransport,
      session,
      device: testDevice,
    }),
    baseUrl: BASE_URL,
    session,
    contentId: 'm1',
    intent: { kind: 'beginning', quality: '720p' },
    // English subtitles for any audio that is not English.
    ...(followsAudio
      ? {
          subtitleDefaults: () =>
            Promise.resolve({ mode: 'auto', language: 'en', showForced: false }),
        }
      : {}),
    onState: (next) => (state = next),
    onMediaError: () => undefined,
    onEnded: () => undefined,
  });
  await controller.begin();
  const engine = new FakeEngine();
  controller.attachEngine(engine);
  controller.onLoadedMetadata();
  engine.paused = false;
  controller.onPlaying();
  const selected = () => (state.kind === 'ready' ? state.plan.selected_tracks : state.kind);
  return { world, selected };
}

/** Holds the replans' answers until the returned function is called. */
function hold(world: { held: Promise<void> }): () => void {
  let release = () => undefined as void;
  world.held = new Promise((resolve) => (release = resolve));
  return () => {
    world.held = Promise.resolve();
    release();
  };
}

describe('a subtitle downloaded while the title plays', () => {
  it('is listed by one replan that changes nothing, and then picked by its place in the new plan', async () => {
    const { world, selected } = await playing();
    const play = controller.subtitleDownload();
    // Another stored subtitle came before it, so its number is not its place.
    world.inventory = [track(0), track(1, 41), track(2, 7)];
    expect(await play('7')).toMatchObject({ stored_subtitle_id: 7 });
    expect(world.asked).toEqual([
      ['track_change', { audio: AUDIO }, '720p'],
      ['track_change', { audio: AUDIO, subtitle: identity(2) }, '720p'],
    ]);
    expect(selected()).toEqual({ audio: AUDIO, subtitle: identity(2) });
  });

  it('leaves the tracks alone when the new plan does not list it', async () => {
    const { world, selected } = await playing();
    expect(await controller.subtitleDownload()('7')).toBeNull();
    expect(world.asked).toEqual([['track_change', { audio: AUDIO }, '720p']]);
    expect(selected()).toEqual({ audio: AUDIO });
  });

  it('picks nothing from the old plan when the server gives no new one', async () => {
    // A second download of a subtitle is answered with the stored one, which is listed already.
    const { world, selected } = await playing([track(0), track(1, 7)]);
    world.refusal = () => problemResponse('internal_error', 500);
    expect(await controller.subtitleDownload()('7')).toBeNull();
    expect(world.asked).toHaveLength(1);
    expect(selected()).toEqual({ audio: AUDIO });
  });

  const picked = { audio: AUDIO, subtitle: identity(0) };
  it.each([
    ['picked', null, picked],
    ['picked in vain', () => problemResponse('validation_failed', 422), { audio: AUDIO }],
  ])(
    'does not take the place of a subtitle the viewer %s since the download began',
    async (_, refusal, plays) => {
      const { world, selected } = await playing();
      const play = controller.subtitleDownload();
      world.refusal = refusal;
      await controller.trackChange(picked, 'subtitle');
      world.refusal = null;
      world.inventory = [track(0), track(1, 7)];
      expect(await play('7')).toBeNull();
      expect(world.asked.map(([, tracks]) => tracks)).toEqual([picked, plays]);
      expect(selected()).toEqual(plays);
    },
  );

  it.each([
    ['played', null, { stored_subtitle_id: 7 }, { subtitle: identity(1) }],
    ['refused', () => problemResponse('validation_failed', 422), null, {}],
  ])(
    'is the viewer’s own pick: %s, it ends the choice by the settings',
    async (_, refusal, result, subtitle) => {
      const { world, selected } = await playing([track(0), track(1, 7)], true);
      world.refusal = () => (world.asked.length === 2 && refusal ? refusal() : null);
      const played = await controller.subtitleDownload()('7');
      if (result) expect(played).toMatchObject(result);
      else expect(played).toBeNull();
      // The settings would put the embedded English subtitle to the French audio.
      const french = { audio: { id: 'file:1:audio:0', index: 0 }, ...subtitle };
      await controller.trackChange(french, 'audio');
      expect(selected()).toEqual(french);
    },
  );

  it('waits for a change that is under way and a seek behind it, and keeps what they brought', async () => {
    const { world, selected } = await playing();
    const release = hold(world);
    const other = { id: 'file:1:audio:0', index: 0 };
    const change = controller.trackChange({ audio: other }, 'audio');
    await until(() => world.asked.length === 1);
    const played = controller.subtitleDownload()('7');
    void controller.seekTo(900);
    world.inventory = [track(0), track(1, 7)];
    release();
    expect(await change).toEqual({ kind: 'applied' });
    expect(await played).toMatchObject({ stored_subtitle_id: 7 });
    expect(world.asked.map(([operation, tracks]) => [operation, tracks])).toEqual([
      ['track_change', { audio: other }],
      ['seek_reanchor', { audio: other }],
      ['track_change', { audio: other }],
      ['track_change', { audio: other, subtitle: identity(1) }],
    ]);
    expect(selected()).toEqual({ audio: other, subtitle: identity(1) });
  });

  it('lets a seek go first that is asked for between its two requests', async () => {
    const { world } = await playing([track(0), track(1, 7)]);
    const release = hold(world);
    const played = controller.subtitleDownload()('7');
    await until(() => world.asked.length === 1);
    void controller.seekTo(900);
    release();
    expect(await played).toMatchObject({ stored_subtitle_id: 7 });
    expect(world.asked.map(([operation]) => operation)).toEqual([
      'track_change',
      'seek_reanchor',
      'track_change',
    ]);
  });

  it.each([
    ['the notice of a paused timeout is up', true],
    ['the session after a paused timeout starts', false],
  ])('waits for that session when it is through while %s', async (_, early) => {
    const { world, selected } = await playing([track(0), track(1, 7)]);
    const play = controller.subtitleDownload();
    world.refusal = () => problemResponse('playback_session_paused_timeout', 410);
    await controller.trackChange({ audio: AUDIO }, 'audio');
    world.refusal = null;
    let played = early ? play('7') : null;
    const started = controller.continueAt(60);
    played ??= play('7');
    await started;
    controller.attachEngine(new FakeEngine());
    controller.onLoadedMetadata();
    expect(await played).toMatchObject({ stored_subtitle_id: 7 });
    expect(selected()).toEqual({ audio: AUDIO, subtitle: identity(1) });
  });

  it('brings no playback back that has failed meanwhile', async () => {
    const { world, selected } = await playing();
    const play = controller.subtitleDownload();
    world.refusal = () => HttpResponse.json(terminalDecision());
    await controller.trackChange({ audio: AUDIO }, 'audio');
    world.refusal = null;
    expect(await play('7')).toBeNull();
    expect(world.asked).toHaveLength(1);
    expect(selected()).toBe('error');
  });
});
