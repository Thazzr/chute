import { act, renderHook, waitFor } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import type { ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Session } from '../api/session';
import { SiloProvider } from '../app/SiloContext';
import { BASE_URL, account } from '../test/apiFixtures';
import {
  ACCESS_TOKEN,
  INSTALLATION_ID,
  LOWER_UUID,
  SESSION_ID,
  allStopped,
  playableDecision,
  playbackCapabilities,
  playbackPlan,
  servePlayback,
  terminalDecision,
  until,
  watchDetail,
  watchUserData,
  watchVersion,
} from '../test/playbackFixtures';
import { FakeEngine } from '../test/fakeEngine';
import { memoryStorage, testDevice } from '../test/renderFlow';
import { setResumeRewind } from './resumeRewind';
import type { StartIntent } from './resume';
import { PROGRESS_INTERVAL_MS } from './session/ProgressReporter';
import { clearInstallationCache } from './session/startSession';
import { usePlaybackSession, type ProfileQuality } from './usePlaybackSession';
import type { PlayerReading } from './session/types';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
const hooks: { unmount(): void }[] = [];
afterEach(async () => {
  vi.useRealTimers();
  // Leaving a screen stops its session; let that request finish before the next test.
  for (const hook of hooks.splice(0)) hook.unmount();
  await allStopped();
  server.resetHandlers();
});
afterAll(() => server.close());
beforeEach(() => {
  // The rewind setting lives in the device storage; every test starts on its default (7 s).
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

function setup(intent?: StartIntent, profile?: ProfileQuality) {
  const session = signedIn();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <SiloProvider baseUrl={BASE_URL} session={session} device={testDevice}>
      {children}
    </SiloProvider>
  );
  const hook = renderHook(
    (props: { profile?: ProfileQuality }) =>
      usePlaybackSession('m1', intent, undefined, props.profile),
    { wrapper, initialProps: { profile } },
  );
  hooks.push(hook);
  return hook;
}

async function ready(hook: ReturnType<typeof setup>) {
  await waitFor(() => expect(hook.result.current.state.kind).toBe('ready'));
}

/** What the screen does for each load: its own element, whose position the test can set. */
function mountPlayer(hook: ReturnType<typeof setup>, read: () => PlayerReading) {
  hook.result.current.attachEngine(new FakeEngine());
  hook.result.current.bindPlayer(read);
}

/** A player that reports a settable position. */
function player(position = 42) {
  const reading: PlayerReading = { position, paused: false };
  return { reading, read: () => ({ ...reading }) };
}

describe('capabilities gate', () => {
  it.each([
    ['protocol 3 is missing', playbackCapabilities({ protocol_versions: [2] })],
    ['sequenced progress is missing', playbackCapabilities({ features: ['playback_plan_v3'] })],
    ['playback is not allowed', playbackCapabilities({ allowed: false })],
    ['the state is not available', playbackCapabilities({ state: 'not_configured' })],
  ])('refuses the server when %s, and starts nothing', async (_name, capabilities) => {
    const calls = servePlayback(server, { capabilities });
    const hook = setup();
    await waitFor(() => expect(hook.result.current.state.kind).toBe('error'));
    expect(hook.result.current.state).toMatchObject({ reason: 'unsupported' });
    expect(calls.start).toHaveLength(0);
  });

  it('reads the capabilities once per server and keeps the installation id', async () => {
    const calls = servePlayback(server);
    const first = setup();
    await ready(first);
    first.unmount();
    const second = setup();
    await ready(second);
    expect(calls.capabilities).toBe(1);
    expect(calls.start[1]?.body.installation_id).toBe(INSTALLATION_ID);
  });
});

describe('start', () => {
  it('sends the v3 start request with the chosen file, defaults and the device profile', async () => {
    const calls = servePlayback(server, {
      watch: watchDetail({
        versions: [
          { ...watchDetail().versions[0]!, file_id: 'file-a' },
          { ...watchDetail().versions[0]!, file_id: 'file-b' },
        ],
        user_data: watchUserData({ last_file_id: 'file-b' }),
      }),
    });
    const hook = setup();
    await ready(hook);
    expect(calls.start).toHaveLength(1);
    const { body, headers } = calls.start[0]!;
    expect(body).toMatchObject({
      installation_id: INSTALLATION_ID,
      protocol_version: 3,
      client_features: ['playback_plan_v3', 'paused_timeout_v1'],
      file_id: 'file-b',
      profile_id: 'p1',
      quality_preference: 'auto',
      subtitle_fidelity_preference: 'compatible',
      start_position: 0,
    });
    expect(body.playback_attempt_id).toMatch(LOWER_UUID);
    expect(body.client_capabilities).toMatchObject({
      video_evidence: 'declared',
      audio_evidence: 'declared',
    });
    expect(body.client_playback_context).toMatchObject({ protocol_version: 3, form_factor: 'tv' });
    expect(headers.get('X-Profile-Id')).toBe('p1');
    expect(headers.get('Authorization')).toBe(`Bearer ${ACCESS_TOKEN}`);
  });

  it('sends the preferred quality of the profile as it is when the intent names none', async () => {
    const calls = servePlayback(server);
    const hook = setup(undefined, { known: true, quality: 'original' });
    await ready(hook);
    expect(calls.start[0]?.body.quality_preference).toBe('original');
    expect(hook.result.current.state).toMatchObject({ quality: 'original' });
  });

  it('lets the quality of the intent win over the profile quality', async () => {
    const calls = servePlayback(server);
    const hook = setup({ kind: 'beginning', quality: '480p' }, { known: true, quality: '1080p' });
    await ready(hook);
    expect(calls.start[0]?.body.quality_preference).toBe('480p');
  });

  it('starts the first file within the quality of the start, not the sharpest', async () => {
    const file = (resolution: string) => watchVersion({ file_id: resolution, resolution });
    const calls = servePlayback(server, {
      watch: watchDetail({ versions: [file('2160p'), file('1080p'), file('720p')] }),
    });
    await ready(setup(undefined, { known: true, quality: '1080p' }));
    await ready(setup({ kind: 'beginning', quality: '720p' }, { known: true, quality: '1080p' }));
    expect(calls.start.map(({ body }) => body.file_id)).toEqual(['1080p', '720p']);
  });

  it('waits for the profile settings before it starts, and asks for nothing itself', async () => {
    const calls = servePlayback(server);
    const hook = setup(undefined, { known: false, quality: 'auto' });
    await until(() => calls.watch === 1);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(calls.start).toHaveLength(0);
    expect(hook.result.current.state.kind).toBe('starting');
    hook.rerender({ profile: { known: true, quality: '720p' } });
    await ready(hook);
    expect(calls.start).toHaveLength(1);
    expect(calls.start[0]?.body.quality_preference).toBe('720p');
  });

  it("starts on the subtitle the profile's settings pick, read once they are settled", async () => {
    const inventory = [
      {
        track_id: 'sub:0',
        combined_index: 0,
        source: 'embedded',
        forced: false,
        default: false,
        hearing_impaired: false,
        delivery: 'sidecar',
        language: 'fr',
      },
    ];
    const answer = playableDecision(
      playbackPlan({
        plan_id: 'plan:2',
        plan_attempt_key: 'v3:key-2',
        selected_tracks: { audio: { id: 'file:1:audio:0', index: 0 }, subtitle: { id: 'sub:0' } },
        subtitle: { mode: 'sidecar', inventory },
      }),
    );
    const calls = servePlayback(server, {
      start: [playableDecision(playbackPlan({ subtitle: { mode: 'none', inventory } }))],
      replan: [answer],
    });
    const hook = setup(undefined, { known: false, quality: 'auto' });
    await until(() => calls.watch === 1);
    expect(calls.start).toHaveLength(0);
    hook.rerender({
      profile: {
        known: true,
        quality: 'auto',
        subtitle: { mode: 'always', language: 'fr', showForced: true },
      },
    });
    await ready(hook);
    expect(calls.replan).toHaveLength(1);
    expect(calls.replan[0]?.body.selected_tracks).toMatchObject({ subtitle: { id: 'sub:0' } });
    expect(hook.result.current.state).toMatchObject({
      plan: { plan_id: 'plan:2' },
    });
  });

  it('sends the profile bitrate cap on the start and on a replan', async () => {
    const calls = servePlayback(server);
    const hook = setup(undefined, { known: true, quality: 'auto', bandwidthCapKbps: 6000 });
    await ready(hook);
    expect(calls.start[0]?.body.bandwidth_cap_kbps).toBe(6000);
    await act(async () => {
      await hook.result.current.qualityChange('480p');
    });
    expect(calls.replan[0]?.body.bandwidth_cap_kbps).toBe(6000);
  });

  it('reads the cap anew for a replan after it changed, without restarting the session', async () => {
    const calls = servePlayback(server);
    const hook = setup(undefined, { known: true, quality: 'auto', bandwidthCapKbps: 6000 });
    await ready(hook);
    expect(calls.start[0]?.body.bandwidth_cap_kbps).toBe(6000);
    hook.rerender({ profile: { known: true, quality: 'auto', bandwidthCapKbps: 2500 } });
    await act(async () => {
      await hook.result.current.qualityChange('480p');
    });
    expect(calls.replan[0]?.body.bandwidth_cap_kbps).toBe(2500);
    expect(calls.start).toHaveLength(1);
  });

  it('sends no bitrate cap when the profile has none', async () => {
    const calls = servePlayback(server);
    const hook = setup(undefined, { known: true, quality: 'auto', bandwidthCapKbps: null });
    await ready(hook);
    await act(async () => {
      await hook.result.current.qualityChange('480p');
    });
    expect(calls.start[0]?.body).not.toHaveProperty('bandwidth_cap_kbps');
    expect(calls.replan[0]?.body).not.toHaveProperty('bandwidth_cap_kbps');
  });

  it('waits for the settled profile, so the first start already carries the cap', async () => {
    const calls = servePlayback(server);
    const hook = setup(undefined, { known: false, quality: 'auto', bandwidthCapKbps: null });
    await until(() => calls.watch === 1);
    expect(calls.start).toHaveLength(0);
    hook.rerender({ profile: { known: true, quality: 'auto', bandwidthCapKbps: 3000 } });
    await ready(hook);
    expect(calls.start[0]?.body.bandwidth_cap_kbps).toBe(3000);
  });

  it('hands the buffering setting to the session: never ignores the learned limit, none means always without the feature', async () => {
    const never = servePlayback(server);
    await ready(
      setup(undefined, {
        known: true,
        quality: 'auto',
        bufferingMode: 'never',
        bufferingKnown: true,
      }),
    );
    expect(never.start[0]?.body).toMatchObject({
      learned_limit: 'ignore',
      client_features: ['playback_plan_v3', 'paused_timeout_v1', 'buffering_quality_v1'],
    });
    server.resetHandlers();
    clearInstallationCache();
    const unset = servePlayback(server);
    await ready(setup(undefined, { known: true, quality: 'auto' }));
    expect(unset.start[0]?.body.client_features).toEqual(['playback_plan_v3', 'paused_timeout_v1']);
    expect(unset.start[0]?.body).not.toHaveProperty('learned_limit');
    server.resetHandlers();
    clearInstallationCache();
    const known = servePlayback(server);
    await ready(setup(undefined, { known: true, quality: 'auto', bufferingKnown: true }));
    // Known but no mode: `always`, which sends no learned-limit control.
    expect(known.start[0]?.body.client_features).toEqual([
      'playback_plan_v3',
      'paused_timeout_v1',
      'buffering_quality_v1',
    ]);
    expect(known.start[0]?.body).not.toHaveProperty('learned_limit');
  });

  it('without a profile mode, repeated stalls on Auto lower the quality at once and ask nothing', async () => {
    const withRate = (n: number, kbps: number) =>
      playableDecision(
        playbackPlan({
          plan_id: `plan:${n}`,
          plan_attempt_key: `v3:key-${n}`,
          effective_recipe: { video_codec: 'h264', audio_codec: 'aac', bitrate_kbps: kbps },
        }),
      );
    const calls = servePlayback(server, {
      start: [withRate(1, 10_000)],
      replan: [withRate(2, 5000)],
    });
    const hook = setup(undefined, { known: true, quality: 'auto' });
    await ready(hook);
    const engine = new FakeEngine();
    engine.paused = false;
    act(() => {
      hook.result.current.attachEngine(engine);
      hook.result.current.onLoadedMetadata();
      hook.result.current.onPlaying();
    });
    vi.useFakeTimers({
      toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    });
    const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
    const stall = () => {
      engine.emit('data');
      act(() => hook.result.current.onWaiting());
      advance(1500);
      act(() => hook.result.current.onPlaying());
    };
    advance(10_001);
    stall();
    advance(1000);
    stall();
    vi.useRealTimers();
    await until(() => calls.replan.length === 1);
    expect(calls.replan[0]?.body).toMatchObject({
      operation: 'quality_change',
      bandwidth_estimate_kbps: 7000,
    });
    expect(hook.result.current.buffering.offer?.kind).not.toBe('prompt');
  });

  it('starts at once with `auto` when no profile settings are handed in', async () => {
    const calls = servePlayback(server);
    await ready(setup());
    expect(calls.start[0]?.body.quality_preference).toBe('auto');
  });

  it('exposes the preference, and follows an applied quality change', async () => {
    servePlayback(server, {
      capabilities: playbackCapabilities({
        features: ['playback_plan_v3', 'sequenced_progress_v1', 'plan_active_quality_v1'],
      }),
    });
    const hook = setup(undefined, { known: true, quality: '1080p' });
    await ready(hook);
    expect(hook.result.current.state).toMatchObject({
      quality: '1080p',
      activeQualityFeature: true,
    });
    await act(async () => {
      expect(await hook.result.current.qualityChange('480p')).toEqual({ kind: 'applied' });
    });
    expect(hook.result.current.state).toMatchObject({ quality: '480p' });
  });

  it('keeps the tracks and facts of the played version, and the series, for the options panel', async () => {
    servePlayback(server, {
      watch: watchDetail({
        type: 'episode',
        series_id: 'series-1',
        year: 2021,
        versions: [
          watchVersion({
            file_id: 'file-1',
            resolution: '2160p',
            hdr: true,
            container: 'mkv',
            file_size: 4_500_000_000,
            bitrate: 9500,
            edition_raw: "Director's Cut",
            // A path and a name are never part of the facts the panel gets.
            file_path: '/media/secret/Movie.mkv',
            file_name: 'Movie.mkv',
            audio_tracks: [{ default: true, language: 'en', codec: 'eac3', channels: 6 }],
            subtitle_tracks: [
              { default: false, external: false, forced: false, hearing_impaired: false, index: 3 },
            ],
          }),
          watchVersion({
            file_id: 'file-2',
            audio_tracks: [{ default: true, language: 'de', codec: 'aac', channels: 2 }],
          }),
        ],
      }),
    });
    const hook = setup();
    await ready(hook);
    const state = hook.result.current.state;
    expect(state.kind === 'ready' && state.media).toEqual({
      fileId: 'file-1',
      isEpisode: true,
      seriesId: 'series-1',
      year: 2021,
      videoCodec: 'h264',
      resolution: '2160p',
      hdr: true,
      container: 'mkv',
      fileSize: 4_500_000_000,
      bitrateKbps: 9500,
      versionCount: 2,
      edition: "Director's Cut",
      audioTracks: [{ default: true, language: 'en', codec: 'eac3', channels: 6 }],
      subtitleTracks: [
        { default: false, external: false, forced: false, hearing_impaired: false, index: 3 },
      ],
    });
  });

  it('takes the tracks and facts from the version the plan plays, not the picked one', async () => {
    servePlayback(server, {
      start: [
        playableDecision(
          playbackPlan({ effective_media_file_id: 'file-2', requested_media_file_id: 'file-1' }),
        ),
      ],
      watch: watchDetail({
        versions: [
          watchVersion({
            file_id: 'file-1',
            codec_video: 'h264',
            audio_tracks: [{ default: true, language: 'en', codec: 'eac3', channels: 6 }],
          }),
          watchVersion({
            file_id: 'file-2',
            codec_video: 'hevc',
            resolution: '720p',
            audio_tracks: [{ default: true, language: 'de', codec: 'aac', channels: 2 }],
          }),
        ],
      }),
    });
    const hook = setup();
    await ready(hook);
    const state = hook.result.current.state;
    expect(state.kind === 'ready' && state.media).toMatchObject({
      fileId: 'file-2',
      videoCodec: 'hevc',
      resolution: '720p',
      audioTracks: [{ language: 'de', codec: 'aac', channels: 2 }],
    });
  });

  it('does not trust the active quality of a server without plan_active_quality_v1', async () => {
    servePlayback(server);
    const hook = setup();
    await ready(hook);
    expect(hook.result.current.state).toMatchObject({ activeQualityFeature: false });
  });

  it('uses a fresh attempt id for every start', async () => {
    const calls = servePlayback(server);
    const first = setup();
    await ready(first);
    first.unmount();
    const second = setup();
    await ready(second);
    expect(calls.start[0]?.body.playback_attempt_id).not.toBe(
      calls.start[1]?.body.playback_attempt_id,
    );
  });

  it('starts from the beginning without a prompt when there is nothing to resume', async () => {
    for (const userData of [
      undefined,
      watchUserData({ position_seconds: 0 }),
      watchUserData({ position_seconds: 20 }),
      watchUserData({ position_seconds: 3511, duration_seconds: 3514 }),
    ]) {
      const calls = servePlayback(server, { watch: watchDetail({ user_data: userData }) });
      const hook = setup();
      await ready(hook);
      expect(calls.start.at(-1)?.body.start_position).toBe(0);
      hook.unmount();
    }
  });

  describe('one resume rule', () => {
    // The TV finding: the server keeps position and duration of an episode that counts as played.
    const rewatch = {
      watch: watchDetail({
        user_data: watchUserData({
          position_seconds: 362.464,
          played: true,
          duration_seconds: 3514,
        }),
      }),
    };

    it('asks for a played rewatch with a position, then resumes rewound', async () => {
      setResumeRewind(15);
      const calls = servePlayback(server, rewatch);
      const hook = setup();
      await waitFor(() => expect(hook.result.current.state.kind).toBe('prompt'));
      expect(hook.result.current.state).toMatchObject({ positionSeconds: 362 });
      expect(calls.start).toHaveLength(0);
      act(() => hook.result.current.resume());
      await ready(hook);
      expect(calls.start[0]?.body.start_position).toBe(347);
    });

    it('the prompt resumes at the saved point when the rewind is off, and starts over at 0', async () => {
      setResumeRewind(0);
      const calls = servePlayback(server, rewatch);
      const hook = setup();
      await waitFor(() => expect(hook.result.current.state.kind).toBe('prompt'));
      act(() => hook.result.current.resume());
      await ready(hook);
      expect(calls.start[0]?.body.start_position).toBe(362);
      hook.unmount();
      const again = setup();
      await waitFor(() => expect(again.result.current.state.kind).toBe('prompt'));
      act(() => again.result.current.choose(0));
      await waitFor(() => expect(calls.start).toHaveLength(2));
      expect(calls.start[1]?.body.start_position).toBe(0);
    });

    it('the intent resume starts rewound without a prompt', async () => {
      setResumeRewind(15);
      const calls = servePlayback(server, rewatch);
      const hook = setup({ kind: 'resume' });
      await ready(hook);
      expect(calls.start).toHaveLength(1);
      expect(calls.start[0]?.body.start_position).toBe(347);
    });

    it('the intent resume applies the default rewind of 7 s, never going below 0', async () => {
      const calls = servePlayback(server, rewatch);
      const hook = setup({ kind: 'resume' });
      await ready(hook);
      expect(calls.start[0]?.body.start_position).toBe(355);
    });

    it('the intent beginning starts at 0 without a prompt', async () => {
      const calls = servePlayback(server, rewatch);
      const hook = setup({ kind: 'beginning' });
      await ready(hook);
      expect(calls.start[0]?.body.start_position).toBe(0);
    });

    it.each([
      ['a position of 20 s', watchUserData({ position_seconds: 20 })],
      [
        'a position within 5 s of the end',
        watchUserData({ position_seconds: 3511, duration_seconds: 3514 }),
      ],
    ])('the intent resume starts at 0 for %s', async (_name, userData) => {
      const calls = servePlayback(server, { watch: watchDetail({ user_data: userData }) });
      const hook = setup({ kind: 'resume' });
      await ready(hook);
      expect(calls.start[0]?.body.start_position).toBe(0);
    });

    it('measures the end by the file duration when the watch state has none', async () => {
      const calls = servePlayback(server, {
        watch: watchDetail({ user_data: watchUserData({ position_seconds: 5398 }) }),
      });
      const hook = setup({ kind: 'resume' });
      await ready(hook);
      expect(calls.start[0]?.body.start_position).toBe(0);
    });
  });

  it('asks before resuming, and starts at the chosen position', async () => {
    const calls = servePlayback(server, {
      watch: watchDetail({ user_data: watchUserData({ position_seconds: 1234.5 }) }),
    });
    const hook = setup();
    await waitFor(() => expect(hook.result.current.state.kind).toBe('prompt'));
    expect(hook.result.current.state).toMatchObject({ positionSeconds: 1234 });
    expect(calls.start).toHaveLength(0);
    act(() => hook.result.current.choose(1234.5));
    await ready(hook);
    expect(calls.start[0]?.body.start_position).toBe(1234.5);
  });

  it('turns the plan URL into a media URL: the token only on the server origin', async () => {
    servePlayback(server);
    const own = setup();
    await ready(own);
    const state = own.result.current.state;
    expect(state.kind === 'ready' && state.mediaUrl).toBe(
      `${BASE_URL}/api/v2/stream/${SESSION_ID}?st=signed-1&token=${ACCESS_TOKEN}`,
    );
    own.unmount();

    const proxy = 'https://proxy.example.test/stream/v3/s1/master.m3u8';
    servePlayback(server, {
      start: [
        playableDecision(
          playbackPlan({
            stream: { header_refresh: 'none', headers: {}, protocol: 'hls', url: proxy },
          }),
        ),
      ],
    });
    const other = setup();
    await ready(other);
    const otherState = other.result.current.state;
    expect(otherState.kind === 'ready' && otherState.mediaUrl).toBe(proxy);
  });

  it('shows the terminal message of a refused plan, with no media', async () => {
    servePlayback(server, { start: [terminalDecision('No route fits.')] });
    const hook = setup();
    await waitFor(() => expect(hook.result.current.state.kind).toBe('error'));
    expect(hook.result.current.state).toMatchObject({
      reason: 'terminal',
      message: 'No route fits.',
      code: 'adaptation_exhausted',
    });
  });

  it('reads the capabilities again and retries once after installation_changed', async () => {
    const calls = servePlayback(server);
    let starts = 0;
    server.use(
      http.post(`${BASE_URL}/api/v2/playback/start`, async () => {
        starts += 1;
        if (starts === 1) {
          return HttpResponse.json(
            { type: 'x/installation_changed', title: 'installation_changed', status: 409 },
            { status: 409 },
          );
        }
        return HttpResponse.json(playableDecision(), { status: 201 });
      }),
    );
    const hook = setup();
    await ready(hook);
    expect(starts).toBe(2);
    expect(calls.capabilities).toBe(2);
  });

  it('stops a session that was created after the screen was left', async () => {
    const calls = servePlayback(server, { startDelayMs: 50 });
    const hook = setup();
    await until(() => calls.start.length === 1);
    hook.unmount();
    await until(() => calls.stop.length === 1);
    expect(calls.stop[0]?.sessionId).toBe(SESSION_ID);
    expect(calls.stop[0]?.body.stop_id).toMatch(LOWER_UUID);
    expect(calls.stop[0]?.body).not.toHaveProperty('sequence');
  });
});

describe('progress', () => {
  it('reports every 10 s while playing with a strictly increasing sequence', async () => {
    const calls = servePlayback(server);
    const hook = setup();
    await ready(hook);
    const p = player(42);
    mountPlayer(hook, p.read);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    act(() => hook.result.current.onPlaying());

    const quiet = () => new Promise((resolve) => setTimeout(resolve, 30));
    expect(PROGRESS_INTERVAL_MS).toBe(10_000);
    vi.advanceTimersByTime(9_999);
    await quiet();
    expect(calls.progress).toHaveLength(0);
    vi.advanceTimersByTime(1);
    await until(() => calls.progress.length === 1);
    await quiet();
    expect(calls.progress).toHaveLength(1);
    p.reading.position = 52;
    vi.advanceTimersByTime(10_000);
    await until(() => calls.progress.length === 2);
    await quiet();
    expect(calls.progress).toHaveLength(2);
    vi.advanceTimersByTime(10_000);
    await until(() => calls.progress.length === 3);

    expect(calls.progress.map((c) => c.body.sequence)).toEqual([1, 2, 3]);
    expect(calls.progress[0]?.sessionId).toBe(SESSION_ID);
    expect(calls.progress[0]?.body).toMatchObject({
      installation_id: INSTALLATION_ID,
      position: 42,
      is_paused: false,
    });
    expect(calls.progress[1]?.body.position).toBe(52);
  });

  it('reports at once on pause and on resume, and every 10 s while paused', async () => {
    const calls = servePlayback(server);
    const hook = setup();
    await ready(hook);
    const p = player(30);
    mountPlayer(hook, p.read);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    act(() => hook.result.current.onPlaying());
    expect(calls.progress).toHaveLength(0);

    p.reading.position = 31;
    p.reading.paused = true;
    act(() => hook.result.current.onPause());
    await until(() => calls.progress.length === 1);
    expect(calls.progress[0]?.body).toMatchObject({ position: 31, is_paused: true, sequence: 1 });

    // The server ends a quiet session: a paused one keeps reporting, still paused.
    vi.advanceTimersByTime(PROGRESS_INTERVAL_MS);
    await until(() => calls.progress.length === 2);
    vi.advanceTimersByTime(PROGRESS_INTERVAL_MS);
    await until(() => calls.progress.length === 3);
    expect(calls.progress.map((c) => c.body.sequence)).toEqual([1, 2, 3]);
    expect(calls.progress[2]?.body).toMatchObject({ position: 31, is_paused: true });

    p.reading.paused = false;
    act(() => hook.result.current.onPlaying());
    await until(() => calls.progress.length === 4);
    expect(calls.progress[3]?.body).toMatchObject({ is_paused: false, sequence: 4 });
  });
});

describe('continuing after a paused timeout', () => {
  it('starts one new session for repeated calls, and none while the session lives', async () => {
    const calls = servePlayback(server, {
      start: [playableDecision(), playableDecision(playbackPlan(), 'session-2')],
    });
    server.use(
      http.post(`${BASE_URL}/api/v2/playback/:sessionId/progress`, () =>
        HttpResponse.json(
          {
            type: 'x/playback_session_paused_timeout',
            title: 'ended',
            status: 410,
            code: 'playback_session_paused_timeout',
            instance: 'urn:silo:request:1',
          },
          { status: 410, headers: { 'content-type': 'application/problem+json' } },
        ),
      ),
    );
    const hook = setup();
    await ready(hook);
    mountPlayer(hook, player(754).read);
    // A live session has nothing to continue.
    act(() => hook.result.current.continueAt(10));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(calls.start).toHaveLength(1);

    act(() => hook.result.current.onPlaying());
    act(() => hook.result.current.onPause());
    await waitFor(() =>
      expect(hook.result.current.state).toMatchObject({
        kind: 'pausedTimeout',
        position: 754,
      }),
    );
    act(() => {
      hook.result.current.continueAt(754);
      hook.result.current.continueAt(754);
    });
    await until(() => calls.start.length === 2);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(calls.start).toHaveLength(2);
    expect(calls.start[1]?.body).toMatchObject({ start_position: 747 });
    expect(calls.stop).toHaveLength(0);
  });
});

describe('where a paused timeout continues', () => {
  const timedOut = () =>
    HttpResponse.json(
      {
        type: 'x/playback_session_paused_timeout',
        title: 'ended',
        status: 410,
        code: 'playback_session_paused_timeout',
        instance: 'urn:silo:request:1',
      },
      { status: 410, headers: { 'content-type': 'application/problem+json' } },
    );

  it('is the start position when no player reading exists', async () => {
    servePlayback(server, {
      watch: watchDetail({
        user_data: watchUserData({ position_seconds: 362, played: true, duration_seconds: 3514 }),
      }),
    });
    server.use(http.post(`${BASE_URL}/api/v2/playback/:sessionId/replan`, timedOut));
    const hook = setup();
    await waitFor(() => expect(hook.result.current.state.kind).toBe('prompt'));
    act(() => hook.result.current.choose(300));
    await ready(hook);
    // No player is bound and no engine is attached: nothing can be read.
    await act(async () => {
      await hook.result.current.qualityChange('720p');
    });
    expect(hook.result.current.state).toEqual({ kind: 'pausedTimeout', position: 300 });
  });

  it('keeps the first end when a second one follows', async () => {
    servePlayback(server);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.post(`${BASE_URL}/api/v2/playback/:sessionId/replan`, timedOut),
      http.post(`${BASE_URL}/api/v2/playback/:sessionId/progress`, async () => {
        await gate;
        return timedOut();
      }),
    );
    const hook = setup();
    await ready(hook);
    const p = player(754);
    mountPlayer(hook, p.read);
    act(() => hook.result.current.onPlaying());
    // The progress report waits for its answer while a replan ends the session first.
    act(() => hook.result.current.onPause());
    await act(async () => {
      await hook.result.current.qualityChange('720p');
    });
    expect(hook.result.current.state).toEqual({ kind: 'pausedTimeout', position: 754 });
    p.reading.position = 900;
    release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(hook.result.current.state).toEqual({ kind: 'pausedTimeout', position: 754 });
  });
});

describe('stop', () => {
  it('sends the final position with the next sequence and a lowercase stop_id', async () => {
    const calls = servePlayback(server);
    const hook = setup();
    await ready(hook);
    const p = player(77);
    mountPlayer(hook, p.read);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    act(() => hook.result.current.onPlaying());
    vi.advanceTimersByTime(PROGRESS_INTERVAL_MS);
    await until(() => calls.progress.length === 1);

    p.reading.position = 88.5;
    p.reading.paused = true;
    await act(() => hook.result.current.stop());
    expect(calls.stop).toHaveLength(1);
    expect(calls.stop[0]?.sessionId).toBe(SESSION_ID);
    expect(calls.stop[0]?.body).toMatchObject({
      installation_id: INSTALLATION_ID,
      sequence: 2,
      position: 88.5,
      is_paused: true,
    });
    expect(calls.stop[0]?.body.stop_id).toMatch(LOWER_UUID);

    // A second stop, and the unmount that follows, send nothing more.
    await act(() => hook.result.current.stop());
    hook.unmount();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(calls.stop).toHaveLength(1);
  });

  it('mints a stop_id that is not the attempt id and differs between sessions', async () => {
    const calls = servePlayback(server);
    const first = setup();
    await ready(first);
    await act(() => first.result.current.stop());
    const second = setup();
    await ready(second);
    await act(() => second.result.current.stop());
    expect(calls.stop).toHaveLength(2);
    const [a, b] = calls.stop.map((c) => c.body.stop_id);
    expect(a).toMatch(LOWER_UUID);
    expect(b).toMatch(LOWER_UUID);
    expect(a).not.toBe(b);
    expect(a).not.toBe(calls.start[0]?.body.playback_attempt_id);
    expect(b).not.toBe(calls.start[1]?.body.playback_attempt_id);
  });

  it('stops on unmount with the last known position', async () => {
    const calls = servePlayback(server);
    const hook = setup();
    await ready(hook);
    mountPlayer(hook, player(61).read);
    act(() => hook.result.current.onPlaying());
    hook.unmount();
    await until(() => calls.stop.length === 1);
    expect(calls.stop[0]?.body).toMatchObject({ position: 61, sequence: 1 });
    expect(calls.stop[0]?.body.stop_id).toMatch(LOWER_UUID);
  });

  it('stops no more progress after the stop', async () => {
    const calls = servePlayback(server);
    const hook = setup();
    await ready(hook);
    mountPlayer(hook, player().read);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    act(() => hook.result.current.onPlaying());
    await act(() => hook.result.current.stop());
    vi.advanceTimersByTime(PROGRESS_INTERVAL_MS * 3);
    act(() => hook.result.current.onPause());
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(calls.progress).toHaveLength(0);
  });
});

describe('progress in single flight', () => {
  it('sends a report that waited for a slow one, and drops it when the session stops first', async () => {
    const calls = servePlayback(server);
    const sequences: number[] = [];
    server.use(
      http.post(`${BASE_URL}/api/v2/playback/:sessionId/progress`, async ({ request }) => {
        const body = (await request.json()) as { sequence: number };
        sequences.push(body.sequence);
        await new Promise((resolve) => setTimeout(resolve, 120));
        return HttpResponse.json({ outcome: 'applied' });
      }),
    );
    const hook = setup();
    await ready(hook);
    mountPlayer(hook, player(50).read);
    act(() => hook.result.current.onPlaying());

    // The pause report is slow; the resume report has to wait behind it.
    act(() => hook.result.current.onPause());
    await until(() => sequences.length === 1);
    act(() => hook.result.current.onPlaying());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sequences).toEqual([1]);

    // The stop ends the session: the waiting report must never be sent.
    await act(() => hook.result.current.stop());
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(sequences).toEqual([1]);
    expect(calls.stop).toHaveLength(1);
    // The stop continues the count after the one report that went out.
    expect(calls.stop[0]?.body.sequence).toBe(2);
  });

  it('sends the waiting report once the slow one answers while the session lives on', async () => {
    servePlayback(server);
    const sequences: { sequence: number; is_paused: boolean }[] = [];
    server.use(
      http.post(`${BASE_URL}/api/v2/playback/:sessionId/progress`, async ({ request }) => {
        sequences.push((await request.json()) as { sequence: number; is_paused: boolean });
        await new Promise((resolve) => setTimeout(resolve, 80));
        return HttpResponse.json({ outcome: 'applied' });
      }),
    );
    const hook = setup();
    await ready(hook);
    mountPlayer(hook, player(50).read);
    act(() => hook.result.current.onPlaying());
    act(() => hook.result.current.onPause());
    await until(() => sequences.length === 1);
    act(() => hook.result.current.onPlaying());
    await until(() => sequences.length === 2);
    expect(sequences.map((s) => s.sequence)).toEqual([1, 2]);
    expect(sequences[1]!.is_paused).toBe(false);
  });
});

describe('failure-driven replan', () => {
  const failure = { code: 3, message: 'decode failed' };

  it('sends exactly one replan on the first MediaError and loads the new plan', async () => {
    const calls = servePlayback(server, {
      replan: [
        playableDecision(
          playbackPlan({
            plan_id: 'plan:2',
            plan_attempt_key: 'v3:key-2',
            delivery: 'server_remux_hls',
            stream: {
              header_refresh: 'none',
              headers: {},
              protocol: 'hls',
              url: `/api/v2/playback/transcode/${SESSION_ID}/master.m3u8`,
            },
          }),
        ),
      ],
    });
    const hook = setup();
    await ready(hook);
    const first = hook.result.current.state;
    mountPlayer(hook, player(120).read);
    act(() => hook.result.current.onPlaying());

    act(() => hook.result.current.onMediaError(failure));
    await until(() => calls.replan.length === 1);
    await waitFor(() => {
      const state = hook.result.current.state;
      expect(state.kind === 'ready' && state.plan.plan_id).toBe('plan:2');
    });

    const { sessionId, body } = calls.replan[0]!;
    expect(sessionId).toBe(SESSION_ID);
    expect(body).toMatchObject({
      installation_id: INSTALLATION_ID,
      protocol_version: 3,
      operation: 'failure_recovery',
      failure: { classification: 'decoder_failure', message: 'decode failed' },
      failed_plan_id: 'plan:1',
      plan_attempt_key: 'v3:key-1',
      attempted_plan_keys: ['v3:key-1'],
      attempt_count: 1,
      position_seconds: 120,
      quality_preference: 'auto',
      selected_tracks: { audio: { id: 'file:1:audio:0', index: 0 } },
    });
    expect(body.replan_request_id).toMatch(LOWER_UUID);
    expect(body.plan_attempt_id).toMatch(LOWER_UUID);
    expect(body.playback_attempt_id).toBe(calls.start[0]?.body.playback_attempt_id);
    expect(hook.result.current.mediaError).toEqual(failure);

    const next = hook.result.current.state;
    expect(next.kind === 'ready' && first.kind === 'ready' && next.loadId > first.loadId).toBe(
      true,
    );
    expect(next.kind === 'ready' && next.mediaUrl).toContain('/master.m3u8');
  });

  it('ends in the error state when the second recovery brings back a plan already tried', async () => {
    const calls = servePlayback(server);
    const hook = setup();
    await ready(hook);
    hook.result.current.attachEngine(new FakeEngine());
    act(() => hook.result.current.onMediaError(failure));
    await waitFor(() => {
      const state = hook.result.current.state;
      expect(state.kind === 'ready' && state.plan.plan_id).toBe('plan:2');
    });
    hook.result.current.attachEngine(new FakeEngine());
    act(() => hook.result.current.onMediaError({ code: 4, message: 'again' }));
    await waitFor(() => expect(hook.result.current.state.kind).toBe('error'));
    expect(hook.result.current.state).toMatchObject({ reason: 'failed' });
    expect(calls.replan).toHaveLength(2);
    expect(calls.replan[1]?.body).toMatchObject({
      attempt_count: 2,
      attempted_plan_keys: ['v3:key-1', 'v3:key-2'],
    });
  });

  it('counts one failure once, even when the engine reports it twice in a row', async () => {
    const calls = servePlayback(server);
    const hook = setup();
    await ready(hook);
    hook.result.current.attachEngine(new FakeEngine());
    act(() => {
      hook.result.current.onMediaError(failure);
      hook.result.current.onMediaError(failure);
    });
    await waitFor(() => {
      const state = hook.result.current.state;
      expect(state.kind === 'ready' && state.plan.plan_id).toBe('plan:2');
    });
    expect(calls.replan).toHaveLength(1);
  });

  it('classifies a network error as a transport stall', async () => {
    const calls = servePlayback(server);
    const hook = setup();
    await ready(hook);
    hook.result.current.attachEngine(new FakeEngine());
    act(() => hook.result.current.onMediaError({ code: 2, message: 'network' }));
    await until(() => calls.replan.length === 1);
    expect(calls.replan[0]?.body.failure).toMatchObject({ classification: 'transport_stall' });
  });

  it('keeps the terminal reason of an answer to a quality change and to a track change', async () => {
    for (const change of [
      (h: ReturnType<typeof setup>) => h.result.current.qualityChange('480p'),
      (h: ReturnType<typeof setup>) => h.result.current.trackChange({}, 'audio'),
    ]) {
      servePlayback(server, { replan: [terminalDecision('Nothing else works.')] });
      const hook = setup();
      await ready(hook);
      await act(async () => {
        expect(await change(hook)).toMatchObject({
          kind: 'terminal',
          reason: 'adaptation_exhausted',
        });
      });
      expect(hook.result.current.state).toMatchObject({
        kind: 'error',
        reason: 'terminal',
        code: 'adaptation_exhausted',
      });
      hook.unmount();
    }
  });

  it('shows the terminal answer of a replan', async () => {
    servePlayback(server, { replan: [terminalDecision('Nothing else works.')] });
    const hook = setup();
    await ready(hook);
    hook.result.current.attachEngine(new FakeEngine());
    act(() => hook.result.current.onMediaError(failure));
    await waitFor(() => expect(hook.result.current.state.kind).toBe('error'));
    expect(hook.result.current.state).toMatchObject({
      reason: 'terminal',
      message: 'Nothing else works.',
      code: 'adaptation_exhausted',
    });
  });
});
