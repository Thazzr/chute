import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import Hls from 'hls.js';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSiloClient } from '../api/client';
import { Session } from '../api/session';
import { currentTransport } from '../api/transport';
import { getPlatform, setPlatformForTests } from '../platform';
import { BASE_URL, account } from '../test/apiFixtures';
import { fakeVideo, installFakeMedia } from '../test/fakeVideo';
import {
  ACCESS_TOKEN,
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
  type PlaybackServerOptions,
} from '../test/playbackFixtures';
import { KEY, pressKey } from '../test/keys';
import { tvRows } from '../test/profileFixtures';
import { memoryStorage, renderWithSilo, testDevice } from '../test/renderFlow';
import { serveSettings, type SettingsServe } from '../test/settingsFixtures';
import { HtmlVideoEngine } from './engine/HtmlVideoEngine';
import { PlayerScreen } from './PlayerScreen';
import { setResumeRewind } from './resumeRewind';
import type { StartIntent } from './resume';
import { PlaybackController } from './session/PlaybackController';
import { clearInstallationCache } from './session/startSession';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterAll(() => server.close());

let restoreMedia: () => void;
beforeEach(() => {
  // The rewind setting lives in the device storage; every test starts on its default (7 s).
  window.localStorage.clear();
  clearInstallationCache();
  restoreMedia = installFakeMedia();
});
afterEach(async () => {
  restoreMedia();
  // Unmounting stops the session; a stop still under way would land in the next test's calls.
  cleanup();
  await allStopped();
  server.resetHandlers();
});

const OK = 13;
const PLAY_PAUSE = 179;
const PLAY = 415;
const PAUSE = 19;
const LEFT = 37;
const RIGHT = 39;
const BACK = 461;
const BLUE = 406;
const UP = 38;

function key(keyCode: number) {
  fireEvent.keyDown(window, { keyCode });
}

/** A press: key down and up (a held key sends no keyup before its repeats). */
function tap(keyCode: number) {
  fireEvent.keyDown(window, { keyCode });
  fireEvent.keyUp(window, { keyCode });
}

/** Lets real time pass inside act: the skip commit waits 200 ms after the last press. */
async function wait(ms: number) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

/** Opens the overlay (the first key only shows it) and presses `keyCode` once, then lets the seek commit. */
async function skipWith(keyCode: number) {
  tap(keyCode);
  await wait(260);
}

function signedIn(token = ACCESS_TOKEN) {
  const session = new Session(memoryStorage());
  session.set({
    accessToken: token,
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  return session;
}

function render(
  options: PlaybackServerOptions = {},
  token = ACCESS_TOKEN,
  intent?: StartIntent,
  settings: SettingsServe = {},
) {
  const calls = servePlayback(server, options);
  serveSettings(server, settings);
  const onExit = vi.fn();
  const view = renderWithSilo(
    <PlayerScreen
      contentId="m1"
      title="First Title"
      intent={intent}
      onExit={onExit}
      onEpisode={vi.fn()}
    />,
    { session: signedIn(token) },
  );
  const currentVideo = () => view.container.querySelector('video');
  return { calls, onExit, view, currentVideo };
}

async function playing(
  options: PlaybackServerOptions = {},
  firstFrame = true,
  settings: SettingsServe = {},
) {
  const ctx = render(options, ACCESS_TOKEN, undefined, settings);
  await screen.findByTestId('player');
  const video = ctx.currentVideo()!;
  // Progress and stop report the element's position only after a frame has played.
  if (firstFrame) {
    fireEvent.loadedMetadata(video);
    fireEvent.playing(video);
  }
  return { ...ctx, video, state: fakeVideo(video) };
}

describe('PlayerScreen loading view', () => {
  it('shows the centred cue on the black player layer, with no heading or title', () => {
    render();
    const loading = screen.getByTestId('player-loading');
    expect(loading).toHaveClass('player');
    const cue = loading.querySelector('.player-cue');
    expect(cue).not.toBeNull();
    expect(cue).toHaveAttribute('role', 'status');
    expect(cue).toHaveTextContent('Loading');
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    expect(loading).not.toHaveTextContent('First Title');
  });

  it('is left with Back, like any screen', () => {
    const { onExit } = render();
    screen.getByTestId('player-loading');
    key(BACK);
    expect(onExit).toHaveBeenCalledTimes(1);
  });
});

describe('native audio selection', () => {
  const claim = 'client_selected_audio_track_v1';
  const claimsPath = 'client_playback_context.deliveries.original_http.validated_claims';
  const full = ['eng', 'eng', 'de', 'fr'];
  const omitted = { languages: ['eng', 'de', 'fr'], ids: ['2', '3', '4'] };
  const fileTracks = [
    { default: true, language: 'en', codec: 'truehd', channels: 8 },
    { default: false, language: 'en', codec: 'ac3', channels: 6 },
    { default: false, language: 'de', codec: 'ac3', channels: 2 },
    { default: false, language: 'fr', codec: 'ac3', channels: 2 },
  ];
  const audio = (index: number) => ({ id: `file:file-2:audio:${index}`, index });

  function withTrack(index: number, change: Partial<(typeof fileTracks)[number]>) {
    return fileTracks.map((track, i) => (i === index ? { ...track, ...change } : track));
  }

  function watch(tracks = fileTracks, container = 'mkv') {
    return watchDetail({
      versions: [
        watchVersion({ audio_tracks: [{ default: true }] }),
        watchVersion({
          file_id: 'file-2',
          container,
          codec_audio: tracks[0]!.codec,
          audio_tracks: tracks,
        }),
      ],
    });
  }

  function direct(track: { id: string; index?: number } = audio(2), container = 'mkv') {
    const base = playbackPlan();
    return playbackPlan({
      effective_media_file_id: 'file-2',
      source: { ...base.source, media_file_id: 'file-2', container, audio_codec: 'ac3' },
      effective_recipe: { ...base.effective_recipe, audio_codec: 'ac3' },
      stream: { ...base.stream, container },
      selected_tracks: { audio: track },
    });
  }

  function remux(position = 0) {
    const plan = direct();
    return playableDecision({
      ...plan,
      plan_id: 'plan:remux',
      plan_attempt_key: 'v3:remux',
      delivery: 'server_remux_hls',
      stream: { ...plan.stream, container: 'hls', protocol: 'hls', url: '/remux/index.m3u8' },
      timeline: {
        ...plan.timeline,
        player_start_seconds: position,
        source_start_seconds: position,
      },
    });
  }

  function native(mode = 'writable', allowOmission = true) {
    server.use(
      http.get(
        `${BASE_URL}/api/v2/subtitles/providers/status`,
        () => new HttpResponse(null, { status: 404 }),
      ),
    );
    setPlatformForTests({
      ...getPlatform(),
      nativeAudioSelection: mode !== 'browser',
      canOmitTrueHd: () => allowOmission,
      probeMedia: () => tvRows,
    });
    const write = vi.fn();
    class Track {
      constructor(
        readonly id: string,
        readonly language: string,
        private active: boolean,
      ) {}
      get enabled() {
        return this.active;
      }
      set enabled(value: boolean) {
        write();
        if (mode === 'throws') throw new Error('Decoder refused the switch');
        if (mode === 'ignores disable' && !value) return;
        if (mode === 'ignores enable' && value) return;
        this.active = value;
      }
    }
    vi.stubGlobal('AudioTrack', mode === 'no setter' ? class {} : Track);
    const media = HTMLMediaElement.prototype as HTMLMediaElement & { audioTracks: EventTarget };
    if (mode !== 'plain array') {
      vi.spyOn(media, 'audioTracks', 'get').mockReturnValue(
        Object.assign(new EventTarget(), { length: 0 }),
      );
    }
    // The list is empty until metadata.
    function metadata(video: HTMLVideoElement, languages = full, active = [0], ids?: string[]) {
      const tracks = languages.map(
        (lang, i) => new Track(ids?.[i] ?? String(i + 1), lang, active.includes(i)),
      );
      const list = Object.assign(new EventTarget(), tracks, { length: tracks.length });
      Object.defineProperty(video, 'audioTracks', { value: list });
      fakeVideo(video).readyState = 1;
      fireEvent.loadedMetadata(video);
      return () => tracks.map((track) => track.enabled);
    }
    return { metadata, write };
  }

  // A response can unmount the old video and clear its source even if recovery started too soon.
  let stopObserving: (() => void) | undefined;
  function sourceAtReplan(video: HTMLVideoElement) {
    expect(video).toHaveAttribute('src');
    const attached: boolean[] = [];
    const capture = ({ request }: { request: Request }) => {
      if (request.url.endsWith('/replan')) attached.push(video.hasAttribute('src'));
    };
    server.events.on('request:start', capture);
    stopObserving = () => server.events.removeListener('request:start', capture);
    return attached;
  }

  afterEach(() => {
    stopObserving?.();
    stopObserving = undefined;
    setPlatformForTests(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each(['browser', 'plain array', 'no setter'])(
    'neither advertises nor attempts native audio selection with %s',
    async (mode) => {
      const { metadata, write } = native(mode);
      const { calls, video } = await playing(
        { watch: watch(), start: [playableDecision(direct())] },
        false,
      );
      expect(JSON.stringify(calls.start[0]!.body)).not.toContain(claim);
      metadata(video);
      fireEvent.playing(video);
      await waitFor(() => expect(screen.queryByTestId('player-cue')).not.toBeInTheDocument());
      expect(write).not.toHaveBeenCalled();
      expect(calls.replan).toHaveLength(0);
    },
  );

  it.each([
    { delivery: 'server_remux_hls', hls: true },
    { delivery: 'original_http', hls: true },
    { delivery: 'server_remux_progressive', hls: false },
  ])('leaves $delivery audio alone with native HLS=$hls', async ({ delivery, hls }) => {
    const { metadata, write } = native();
    const plan = hls ? remux().playback_plan! : direct();
    const start = [playableDecision({ ...plan, delivery })];
    const { calls, video } = await playing({ watch: watch(), start }, false);
    expect(video.src).toContain(plan.stream.url);
    metadata(video);
    fireEvent.playing(video);
    await waitFor(() => expect(screen.queryByTestId('player-cue')).not.toBeInTheDocument());
    expect(write).not.toHaveBeenCalled();
    expect(calls.replan).toHaveLength(0);
  });

  it.each([{ active: [0] }, { active: [0, 1], ids: ['2', '3', '4', '5'] }])(
    'plays only the second English track on the effective file with $active initially enabled',
    async ({ active, ids }) => {
      const { metadata } = native('writable', false);
      const { currentVideo, calls } = render(
        { watch: watch(), start: [playableDecision(direct(audio(1)))] },
        ACCESS_TOKEN,
        { kind: 'beginning', audio: { index: 0 } },
      );
      await screen.findByTestId('player');
      expect(calls.start[0]!.body).toMatchObject({ file_id: 'file-1', audio_track_index: 0 });
      const enabled = metadata(currentVideo()!, full, active, ids);
      expect(enabled()).toEqual([false, true, false, false]);
      expect(currentVideo()!.muted).toBe(false);
      expect(calls.replan).toHaveLength(0);
    },
  );

  it('enables the only track when the decoder starts with none active', async () => {
    const { metadata } = native();
    const version = watchVersion({
      file_id: 'file-2',
      audio_tracks: [{ default: true, language: 'en', codec: 'ac3' }],
    });
    const { video } = await playing(
      { watch: watchDetail({ versions: [version] }), start: [playableDecision(direct(audio(0)))] },
      false,
    );
    const enabled = metadata(video, ['eng'], []);
    expect(enabled()).toEqual([true]);
  });

  it('plays Auto on the first AC-3 track when the player omits TrueHD from an all-English MKV', async () => {
    const { metadata } = native();
    const english = fileTracks.map((track) => ({ ...track, language: 'en' }));
    const { video, calls } = await playing(
      { watch: watch(english), start: [playableDecision(direct(audio(1)))] },
      false,
    );
    expect(calls.start[0]!.body).not.toHaveProperty('audio_track_index');
    vi.spyOn(getPlatform(), 'canOmitTrueHd').mockImplementation((env) => env === video);
    const enabled = metadata(video, ['eng', 'eng', 'eng'], [2], omitted.ids);
    expect(enabled()).toEqual([true, false, false]);
    fireEvent.playing(video);
    await waitFor(() => expect(screen.queryByTestId('player-cue')).not.toBeInTheDocument());
    expect(video).toHaveAttribute('src');
    expect(calls.replan).toHaveLength(0);
  });

  async function pausedSwitch(mode: string) {
    const { metadata, write } = native(mode);
    // With no initial selection the first native switch comes from the menu, independently of Auto.
    const short = mode === 'omitted TrueHD';
    const initial = short ? { ...direct(), selected_tracks: {} } : direct(audio(1));
    server.use(
      http.put(`${BASE_URL}/api/v2/audio-prefs/:id`, () => new HttpResponse(null, { status: 204 })),
    );
    const { calls, currentVideo, video, state } = await playing(
      {
        watch: short ? watch(withTrack(0, { language: 'ja', channels: 6 })) : watch(),
        start: [playableDecision(initial)],
        replan: [
          playableDecision({
            ...direct({ id: audio(2).id }),
            plan_id: 'plan:2',
            plan_attempt_key: 'v3:key-2',
          }),
          remux(73),
        ],
      },
      false,
    );
    const enabled = short
      ? metadata(video, omitted.languages, [0], ['a', 'b', 'c'])
      : metadata(video, full, [1]);
    expect(write).not.toHaveBeenCalled();
    state.paused = false;
    state.readyState = 4;
    fireEvent.playing(video);
    state.currentTime = 73;
    key(PAUSE);
    const attached = sourceAtReplan(video);
    // Even assigning the same URL again resets the decoder on TV.
    const setSource = vi.spyOn(video, 'src', 'set');
    const button = await screen.findByRole('button', { name: 'Audio', expanded: false });
    fireEvent.mouseMove(button);
    await waitFor(() => expect(button).toHaveFocus());
    fireEvent.click(button);
    await waitFor(() => {
      const row = short
        ? screen.getAllByRole('menuitemradio')[0]
        : screen.getByRole('menuitemradio', { checked: true });
      expect(row).toHaveFocus();
    });
    fireEvent.click(screen.getAllByRole('menuitemradio')[2]!);
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    return { calls, currentVideo, video, enabled, metadata, setSource, attached };
  }

  it.each([
    { mode: 'writable', expected: [false, false, true, false] },
    { mode: 'omitted TrueHD', expected: [false, true, false] },
  ])('switches paused original HTTP by id: $mode', async ({ mode, expected }) => {
    const { calls, currentVideo, video, enabled, setSource, attached } = await pausedSwitch(mode);
    expect(enabled()).toEqual(expected);
    expect(calls.replan).toHaveLength(1);
    expect(attached).toEqual([true]);
    expect(calls.replan[0]!.body).toMatchObject({
      operation: 'track_change',
      selected_tracks: { audio: audio(2) },
    });
    for (const { body } of [calls.start[0]!, calls.replan[0]!]) {
      expect.soft(body).toHaveProperty(claimsPath, expect.arrayContaining([claim]));
      expect.soft(JSON.stringify(body).match(new RegExp(claim, 'g'))).toEqual([claim]);
    }
    expect(currentVideo()).toBe(video);
    expect(setSource).not.toHaveBeenCalled();
    expect(video.paused).toBe(true);
    expect(video.currentTime).toBe(73);
  });

  it('recovers a refused same-stream switch with the new selection and paused position', async () => {
    const { calls, currentVideo, video, metadata, attached } = await pausedSwitch('ignores enable');
    await vi.waitFor(() => expect(calls.replan).toHaveLength(2), { timeout: 3000 });
    expect(attached).toEqual([true, false]);
    const { body } = calls.replan[1]!;
    expect(body).toMatchObject({
      operation: 'failure_recovery',
      failure: { classification: 'audio_track_mismatch' },
      selected_tracks: { audio: { id: audio(2).id } },
      position_seconds: 73,
    });
    expect(JSON.stringify(body)).not.toContain(claim);
    await waitFor(() => expect(currentVideo()?.src).toContain('/remux/index.m3u8'));
    const fallback = currentVideo()!;
    fireEvent.loadedMetadata(video);
    fireEvent.playing(video);
    fireEvent.error(video);
    metadata(fallback, ['de']);
    fireEvent.loadedData(fallback);
    await waitFor(() => expect(screen.queryByTestId('player-cue')).not.toBeInTheDocument());
    expect(fallback.autoplay).toBe(false);
    expect(fallback.paused).toBe(true);
    expect(fallback.currentTime).toBe(73);
    expect(calls.replan).toHaveLength(2);
  });

  async function playingSwitch(
    route: 'refused' | 'same' | 'slow' | 'replacement',
    failure: 'network' | 'network with seek' | 'held' | null = 'network',
  ) {
    const { metadata } = native(route === 'refused' ? 'ignores enable' : 'writable');
    server.use(
      http.put(`${BASE_URL}/api/v2/audio-prefs/:id`, () => new HttpResponse(null, { status: 204 })),
    );
    const switched = playableDecision({
      ...direct(),
      plan_id: 'plan:2',
      plan_attempt_key: 'v3:key-2',
    });
    const { calls, currentVideo, video, state } = await playing(
      {
        watch: watch(),
        start: [playableDecision(direct(audio(1)))],
        replan: [
          route === 'replacement' ? remux(73) : switched,
          route === 'refused' ? remux(failure ? 73 : 81) : switched,
        ],
      },
      false,
    );
    const enabled = metadata(video, full, [1]);
    const originalUrl = video.src;
    state.paused = false;
    fireEvent.playing(video);
    state.currentTime = 73;
    key(UP);
    const audioButton = await screen.findByRole('button', { name: 'Audio' });
    const attached = sourceAtReplan(video);
    if (route === 'slow') {
      // Hold only the first request before the normal fixture answers it.
      server.use(
        http.post(
          `${BASE_URL}/api/v2/playback/:sessionId/replan`,
          async () => {
            await new Promise((resolve) => setTimeout(resolve, 1200));
          },
          { once: true },
        ),
      );
    }

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      if (failure === 'network' || failure === 'network with seek') {
        state.error = { code: 2, message: 'network' };
        fireEvent.error(video);
      }
      if (failure === 'network with seek') {
        tap(RIGHT);
        await act(async () => vi.advanceTimersByTimeAsync(260));
        expect(state.seeks).toEqual([]);
      }
      fireEvent.click(audioButton);
      // The menu accepts a pick on the next task, after it takes focus.
      await act(async () => vi.advanceTimersByTimeAsync(0));
      fireEvent.click(screen.getAllByRole('menuitemradio')[2]!);
      if (failure === 'held') {
        // The old decoder fails while the pick is in flight, before the switch itself fails.
        state.error = { code: 3, message: 'decode' };
        fireEvent.error(video);
      }
      // Playback advances while Silo decides, without a timeupdate to refresh the last reading.
      if (!failure) state.currentTime = 81;
      // The slow pick is still pending when the first retry comes due at one second.
      await act(async () => vi.advanceTimersByTimeAsync(route === 'slow' ? 1100 : 100));
      const afterPick = currentVideo()!;
      if (route === 'slow') {
        expect(attached).toEqual([true]);
        expect(enabled()).toEqual([false, true, false, false]);
        await act(async () => vi.advanceTimersByTimeAsync(3000));
      }
      expect(calls.replan[0]?.body).toMatchObject({
        operation: 'track_change',
        selected_tracks: { audio: audio(2) },
        position_seconds: failure === 'network with seek' ? 103 : 73,
      });
      if (route === 'same' || route === 'slow') {
        expect(afterPick).toBe(video);
        expect(enabled()).toEqual([false, false, true, false]);
      } else {
        expect.soft(video.hasAttribute('src')).toBe(false);
      }
      if (route === 'replacement') {
        expect(afterPick.src).toContain('/remux/index.m3u8');
        metadata(afterPick, ['de']);
        fireEvent.playing(afterPick);
      }
      await act(async () => vi.advanceTimersByTimeAsync(1000));
      return { calls, currentVideo, metadata, attached, afterPick, originalUrl };
    } finally {
      vi.useRealTimers();
    }
  }

  it.each(['same', 'slow'] as const)(
    'reconnects the same URL with the newly selected audio and reloads the dead stream: %s',
    async (route) => {
      const { calls, currentVideo, afterPick, originalUrl } = await playingSwitch(route);
      expect(calls.replan).toHaveLength(2);
      expect(calls.replan[1]!.body).toMatchObject({
        operation: 'track_change',
        selected_tracks: { audio: audio(2) },
        position_seconds: 73,
      });
      expect(currentVideo()).not.toBe(afterPick);
      expect(currentVideo()?.src).toBe(originalUrl);
    },
  );

  it('drops the pending reconnect when an audio pick replaces the stream', async () => {
    const { calls, currentVideo, afterPick } = await playingSwitch('replacement');
    expect(calls.replan).toHaveLength(1);
    expect(currentVideo()).toBe(afterPick);
  });

  it.each([
    {
      scenario: 'during reconnect without retrying the old track',
      failure: 'network',
      position: 73,
    },
    { scenario: 'at a seek queued during reconnect', failure: 'network with seek', position: 103 },
    { scenario: 'once instead of a held decoder failure', failure: 'held', position: 73 },
    { scenario: 'at the latest playing position', failure: null, position: 81 },
  ] as const)('recovers a refused audio switch $scenario', async ({ failure, position }) => {
    const { calls, currentVideo, metadata, attached } = await playingSwitch('refused', failure);
    expect(calls.replan[1]?.body).toMatchObject({
      operation: 'failure_recovery',
      failure: { classification: 'audio_track_mismatch' },
      selected_tracks: { audio: audio(2) },
      position_seconds: position,
    });
    expect(attached).toEqual([true, false]);
    expect(JSON.stringify(calls.replan[1]!.body)).not.toContain(claim);
    await waitFor(() => expect(currentVideo()?.src).toContain('/remux/index.m3u8'));
    const fallback = currentVideo()!;
    metadata(fallback, ['de']);
    expect(fallback.currentTime).toBe(position);
    expect(fallback.autoplay).toBe(true);
  });

  it('starts HLS at the queued seek after an audio mismatch without seeking again at metadata', async () => {
    // Keep the real source configuration, but leave MediaSource and segment requests to the TV.
    vi.spyOn(Hls, 'isSupported').mockReturnValue(true);
    vi.spyOn(Hls.prototype, 'attachMedia').mockImplementation(() => {});
    let start: number | undefined;
    vi.spyOn(Hls.prototype, 'loadSource').mockImplementation(function (this: Hls) {
      start = this.config.startPosition;
    });
    const { calls, currentVideo, metadata } = await playingSwitch('refused', 'network with seek');
    expect(calls.replan[1]?.body).toMatchObject({
      failure: { classification: 'audio_track_mismatch' },
      selected_tracks: { audio: audio(2) },
    });
    expect.soft(start).toBe(103);
    const fallback = currentVideo()!;
    fakeVideo(fallback).currentTime = Math.max(0, start ?? 0);
    metadata(fallback, ['de']);
    expect(fakeVideo(fallback).seeks).toEqual([]);
  });

  const mismatches: {
    mode: string;
    languages?: string[];
    ids?: string[];
    allowOmission?: boolean;
    container?: string;
    tracks?: typeof fileTracks;
    track?: ReturnType<typeof audio>;
  }[] = [
    { mode: 'platform rules out a TrueHD omission', ...omitted, allowOmission: false },
    { mode: 'non-MKV file', ...omitted, container: 'mp4' },
    { mode: 'non-default TrueHD', ...omitted, tracks: withTrack(0, { default: false }) },
    { mode: 'omitted DTS', ...omitted, tracks: withTrack(0, { codec: 'dts' }) },
    { mode: 'non-AC-3 neighbor', ...omitted, tracks: withTrack(3, { codec: 'eac3' }) },
    { mode: 'selected omitted track', ...omitted, track: audio(0) },
    { mode: 'two omissions', languages: ['eng', 'de'], ids: ['2', '3'] },
    { mode: 'two omissions with matching suffix', languages: ['de', 'fr'], ids: ['2', '3'] },
    { mode: 'reordered retained neighbors', ...omitted, languages: ['fr', 'de', 'eng'] },
    ...['', 'und', 'mul'].map((language) => ({
      mode: `unknown retained language "${language}"`,
      ids: omitted.ids,
      languages: ['eng', 'de', language],
      tracks: withTrack(3, { language }),
    })),
    { mode: 'matching prefix only', languages: ['eng', 'eng', 'de'] },
    { mode: 'extra native track', languages: [...full, 'it'] },
    { mode: 'reordered languages', languages: ['eng', 'eng', 'fr', 'de'] },
    { mode: 'reordered neighbors', languages: ['fr', 'eng', 'de', 'eng'] },
    { mode: 'missing known language', languages: ['eng', 'eng', '', 'fr'] },
    { mode: 'foreign file', track: { id: 'file:file-1:audio:2', index: 2 } },
    { mode: 'conflicting id and index', track: { id: audio(1).id, index: 2 } },
    { mode: 'bad ordinal', track: audio(4) },
    { mode: 'ignores disable' },
  ];
  it.each(mismatches)(
    'stops wrong audio and withdraws the claim: $mode',
    async ({ mode, languages, ids, allowOmission, container, tracks, track = audio(2) }) => {
      const { metadata, write } = native(mode, allowOmission);
      const { calls, video, state } = await playing(
        {
          watch: watch(tracks, container),
          start: [playableDecision(direct(track, container))],
          replan: [terminalDecision()],
        },
        false,
      );
      const attached = sourceAtReplan(video);
      state.paused = false;
      metadata(video, languages, [0], ids);
      expect(video.paused || video.muted || !video.hasAttribute('src')).toBe(true);
      if (mode !== 'ignores disable') expect(write).not.toHaveBeenCalled();
      await screen.findByTestId('player-error');
      expect(calls.replan).toHaveLength(1);
      expect(attached).toEqual([false]);
      const { body } = calls.replan[0]!;
      expect(body).toMatchObject({
        operation: 'failure_recovery',
        failure: { classification: 'audio_track_mismatch' },
        selected_tracks: { audio: track },
      });
      expect(JSON.stringify(body)).not.toContain(claim);
    },
  );

  it('ends after one mismatch recovery even if Silo returns a fresh direct plan key', async () => {
    const { metadata } = native('writable', false);
    const { calls, video, currentVideo } = await playing(
      {
        watch: watch(),
        start: [playableDecision(direct())],
        replan: [
          playableDecision({ ...direct(), plan_id: 'plan:2', plan_attempt_key: 'v3:key-2' }),
        ],
      },
      false,
    );
    const attached = sourceAtReplan(video);
    metadata(video, ['eng', 'de', 'fr']);
    await vi.waitFor(() => expect(calls.replan).toHaveLength(1), { timeout: 3000 });
    expect(attached).toEqual([false]);
    await until(() => currentVideo() !== video);
    const retry = currentVideo();
    if (retry) metadata(retry, ['eng', 'de', 'fr']);
    await screen.findByTestId('player-error');
    expect(currentVideo()).toBeNull();
    expect(calls.replan).toHaveLength(1);
  });

  it('keeps the chosen quality and the claim withdrawn across an output change', async () => {
    const { metadata } = native('throws');
    const initial = playbackPlan({
      plan_id: 'plan:first',
      plan_attempt_key: 'v3:first',
      available_qualities: [{ label: '1080p', preserves_source: true }],
      stream: { ...playbackPlan().stream, url: '/first.mp4' },
    });
    const calls = servePlayback(server, {
      watch: watch(),
      start: [playableDecision(initial)],
      replan: [playableDecision(direct()), remux()],
    });
    // Output changes are a controller operation with no menu button.
    const session = signedIn();
    const client = createSiloClient({
      baseUrl: BASE_URL,
      transport: currentTransport,
      session,
      device: testDevice,
    });
    let recovered = false;
    const controller = new PlaybackController({
      client,
      baseUrl: BASE_URL,
      session,
      contentId: 'm1',
      onEnded: vi.fn(),
      onMediaError: vi.fn(),
      onState: (state) => {
        recovered = state.kind === 'ready' && state.plan.delivery === 'server_remux_hls';
      },
    });
    try {
      await controller.begin();
      await controller.qualityChange('1080p');
      const video = document.createElement('video');
      controller.attachEngine(new HtmlVideoEngine(video));
      metadata(video);
      controller.onLoadedMetadata();
      await vi.waitFor(() => expect(recovered).toBe(true), { timeout: 3000 });
      expect(calls.replan[1]!.body).toMatchObject({
        operation: 'failure_recovery',
        failure: { classification: 'audio_track_mismatch' },
        quality_preference: '1080p',
      });
      await controller.replan('output_change');
      expect(calls.replan[2]!.body.operation).toBe('output_change');
      expect(JSON.stringify(calls.replan[2]!.body)).not.toContain(claim);
    } finally {
      controller.dispose();
    }
  });
});

describe('PlayerScreen playback', () => {
  it('shows a loading cue until the video plays', async () => {
    const { video } = await playing({}, false);
    // The loading view showed the cue, and the playing view keeps it with no gap.
    expect(screen.getByTestId('player-cue')).toBeInTheDocument();
    expect(video).toHaveAttribute('autoplay');
    fireEvent.playing(video);
    await waitFor(() => expect(screen.queryByTestId('player-cue')).not.toBeInTheDocument());
    // A stall brings the cue back, after the delay.
    fireEvent.waiting(video);
    expect(screen.queryByTestId('player-cue')).not.toBeInTheDocument();
    expect(await screen.findByTestId('player-cue')).toBeInTheDocument();
  });

  it('loads the media URL with the token for the server origin, and never renders it', async () => {
    const { video } = await playing();
    expect(video.getAttribute('src')).toBe(
      `${BASE_URL}/api/v2/stream/${SESSION_ID}?st=signed-1&token=${ACCESS_TOKEN}`,
    );
    expect(document.body.textContent).not.toContain(ACCESS_TOKEN);
    expect(document.body.textContent).not.toContain('signed-1');
  });

  it('leaves the wheel alone: the player has its own keys', async () => {
    await playing();
    const wheel = new WheelEvent('wheel', { deltaY: 100, cancelable: true });
    window.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(false);
  });

  it('toggles play and pause with OK and with the Play/Pause key', async () => {
    const { video, state } = await playing();
    // OK with the overlay hidden acts at once; with the focus on Play/Pause it toggles again.
    key(OK);
    expect(state.play).toHaveBeenCalledTimes(1);
    expect(state.paused).toBe(false);
    key(OK);
    expect(state.pause).toHaveBeenCalledTimes(1);
    expect(state.paused).toBe(true);
    key(PLAY_PAUSE);
    expect(state.play).toHaveBeenCalledTimes(2);
    key(PLAY_PAUSE);
    expect(state.pause).toHaveBeenCalledTimes(2);
    expect(video).toBeInTheDocument();
  });

  it('plays only on Play and pauses only on Pause', async () => {
    const { state } = await playing();
    key(PAUSE);
    expect(state.pause).not.toHaveBeenCalled();
    key(PLAY);
    expect(state.play).toHaveBeenCalledTimes(1);
    key(PLAY);
    expect(state.play).toHaveBeenCalledTimes(1);
    key(PAUSE);
    expect(state.pause).toHaveBeenCalledTimes(1);
  });

  it('toggles with a pointer click on the video while the overlay is hidden', async () => {
    const { video, state } = await playing();
    fireEvent.click(video);
    expect(state.play).toHaveBeenCalledTimes(1);
    fireEvent.click(video);
    expect(state.pause).toHaveBeenCalledTimes(1);
  });

  it('toggles with a pointer click on the video while the overlay is open', async () => {
    const { video, state } = await playing();
    key(UP);
    fireEvent.click(video);
    expect(state.play).toHaveBeenCalledTimes(1);
    fireEvent.click(video);
    expect(state.pause).toHaveBeenCalledTimes(1);
  });

  it('toggles with a click on an overlay area that has no control, and not on a control', async () => {
    const { state } = await playing();
    key(UP);
    fireEvent.click(screen.getByTestId('player-osd'));
    expect(state.play).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('heading', { level: 1 }));
    expect(state.pause).toHaveBeenCalledTimes(1);
    // A control does what it does and is not also a toggle.
    fireEvent.click(screen.getByRole('button', { name: '30 seconds forward' }));
    fireEvent.click(screen.getByTestId('player-scrubber'));
    expect(state.play).toHaveBeenCalledTimes(1);
    expect(state.pause).toHaveBeenCalledTimes(1);
  });

  it('seeks by the profile defaults (10 s back, 30 s forward) and never past the ends', async () => {
    const { state } = await playing();
    state.duration = 100;
    state.currentTime = 5;
    key(UP);
    await skipWith(LEFT);
    expect(state.currentTime).toBe(0);
    await skipWith(RIGHT);
    expect(state.currentTime).toBe(30);
    await skipWith(RIGHT);
    expect(state.currentTime).toBe(60);
    await skipWith(RIGHT);
    expect(state.currentTime).toBe(90);
    await skipWith(RIGHT);
    expect(state.currentTime).toBe(100);
    await skipWith(RIGHT);
    expect(state.currentTime).toBe(100);
  });

  it('skips by the profile setting, not by a fixed amount', async () => {
    const { state } = await playing({}, true, {
      values: {
        'player.video_skip_back_seconds': 15,
        'player.video_skip_forward_seconds': 45,
      },
    });
    state.duration = 500;
    state.currentTime = 100;
    // The overlay names the amounts once the setting is known.
    await screen.findByLabelText('15 seconds back');
    await screen.findByLabelText('45 seconds forward');
    key(UP);
    await skipWith(RIGHT);
    expect(state.currentTime).toBe(145);
    await skipWith(LEFT);
    expect(state.currentTime).toBe(130);
  });

  it('bounds the seek by the source runtime while the engine knows no duration', async () => {
    const { state } = await playing({
      start: [
        playableDecision(
          playbackPlan({ source: { ...playbackPlan().source, duration_seconds: 60 } }),
        ),
      ],
    });
    state.currentTime = 55;
    key(UP);
    await skipWith(RIGHT);
    expect(state.currentTime).toBe(60);
  });

  it('seeks to the plan start after load, and keeps the container origin as the lower bound', async () => {
    const { video, state } = await playing(
      {
        start: [
          playableDecision(
            playbackPlan({
              timeline: {
                can_seek_anywhere: true,
                player_start_seconds: 12.5,
                seek_restoration: 'player_position',
                source_start_seconds: 12.5,
                stream_origin_seconds: 0,
                timeline_offset_seconds: 0,
              },
            }),
          ),
        ],
      },
      false,
    );
    // Matroska in Chromium reports its first timestamp as currentTime.
    state.currentTime = 7;
    fireEvent.loadedMetadata(video);
    fireEvent.playing(video);
    expect(state.seeks.at(-1)).toBe(19.5);
    state.duration = 100;
    state.currentTime = 8;
    key(UP);
    await skipWith(LEFT);
    expect(state.currentTime).toBe(7);
  });

  it('shows the elapsed time and the total time', async () => {
    const { video, state } = await playing();
    state.currentTime = 75;
    fireEvent.timeUpdate(video);
    expect(screen.getByTestId('player-time')).toHaveTextContent('1:15');
    expect(screen.getByTestId('player-total')).toHaveTextContent('1:30:00');
  });

  it('lets the video load its metadata even when it does not autoplay', async () => {
    const { currentVideo } = await playing();
    expect(currentVideo()).toHaveAttribute('preload', 'auto');
  });

  it('keeps the last time when the TV reports an unknown one (INT64_MAX nanoseconds)', async () => {
    const { video, state } = await playing();
    state.currentTime = 75;
    fireEvent.timeUpdate(video);
    state.currentTime = 9223372036.854;
    fireEvent.timeUpdate(video);
    expect(screen.getByTestId('player-time')).toHaveTextContent('1:15');
    expect(screen.getByTestId('player-time')).not.toHaveTextContent('2562048');
  });

  it('names an episode with its series and numbers, a movie with its title only', async () => {
    await playing({
      watch: watchDetail({
        title: 'The Pilot',
        type: 'episode',
        series_title: 'Some Show',
        season_number: 1,
        episode_number: 2,
      }),
    });
    expect(screen.getByRole('heading', { hidden: true, name: 'Some Show' })).toBeInTheDocument();
    expect(screen.getByTestId('player-meta')).toHaveTextContent('S1 · E2 — THE PILOT');
  });
});

describe('PlayerScreen leaving', () => {
  it('stops with the final position on Back and returns to the list', async () => {
    const { calls, onExit, state } = await playing();
    state.currentTime = 33;
    key(BACK);
    expect(onExit).toHaveBeenCalledTimes(1);
    await until(() => calls.stop.length === 1);
    expect(calls.stop[0]?.sessionId).toBe(SESSION_ID);
    expect(calls.stop[0]?.body).toMatchObject({ position: 33, is_paused: true });
  });

  it('stops when the video ends, and the pause before it is not reported', async () => {
    const { calls, onExit, video, state } = await playing();
    state.currentTime = 5400;
    state.ended = true;
    fireEvent.pause(video);
    fireEvent.ended(video);
    expect(onExit).toHaveBeenCalledTimes(1);
    await until(() => calls.stop.length === 1);
    expect(calls.stop[0]?.body).toMatchObject({ position: 5400 });
    expect(calls.progress).toHaveLength(0);
  });

  it('hands the end of the stream to onEnded instead of leaving when the screen has one', async () => {
    const calls = servePlayback(server);
    const onExit = vi.fn();
    const onEnded = vi.fn();
    const view = renderWithSilo(
      <PlayerScreen
        contentId="m1"
        title="First Title"
        onExit={onExit}
        onEpisode={vi.fn()}
        onEnded={onEnded}
      />,
      { session: signedIn() },
    );
    await screen.findByTestId('player');
    const video = view.container.querySelector('video')!;
    const state = fakeVideo(video);
    fireEvent.playing(video);
    state.currentTime = 5400;
    state.ended = true;
    fireEvent.ended(video);
    expect(onEnded).toHaveBeenCalledTimes(1);
    expect(onExit).not.toHaveBeenCalled();
    await until(() => calls.stop.length === 1);
    expect(calls.stop[0]?.body).toMatchObject({ position: 5400 });
  });

  it('reports a pause the viewer made at once', async () => {
    const { calls, video, state } = await playing();
    fireEvent.playing(video);
    state.currentTime = 12;
    state.paused = true;
    fireEvent.pause(video);
    await until(() => calls.progress.length === 1);
    expect(calls.progress[0]?.body).toMatchObject({ position: 12, is_paused: true });
    // A pause opens the overlay, and its play button offers to continue.
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
  });

  it('adds the plan timeline offset to every reported position', async () => {
    const { calls, video, state } = await playing({
      start: [
        playableDecision(
          playbackPlan({
            timeline: {
              can_seek_anywhere: false,
              player_start_seconds: 0,
              seek_restoration: 'source_position',
              source_start_seconds: 600,
              stream_origin_seconds: 600,
              timeline_offset_seconds: 600,
            },
          }),
        ),
      ],
    });
    state.currentTime = 20;
    state.paused = true;
    fireEvent.pause(video);
    await until(() => calls.progress.length === 1);
    expect(calls.progress[0]?.body.position).toBe(620);
  });

  it('stops the session when the screen goes away', async () => {
    const { calls, view, state } = await playing();
    state.currentTime = 9;
    view.unmount();
    await until(() => calls.stop.length === 1);
    expect(calls.stop[0]?.body).toMatchObject({ position: 9 });
  });
});

describe('PlayerScreen on a plan the server cannot seek', () => {
  const stuck = {
    start: [
      playableDecision(
        playbackPlan({
          timeline: {
            can_seek_anywhere: false,
            player_start_seconds: 0,
            seek_restoration: 'source_position',
            source_start_seconds: 0,
            stream_origin_seconds: 0,
            timeline_offset_seconds: 0,
          },
        }),
      ),
    ],
  };

  it('seeks by itself inside the seekable ranges', async () => {
    const { calls, state } = await playing(stuck);
    state.duration = 5400;
    state.seekable = [[0, 30]];
    state.currentTime = 25;
    key(UP);
    await skipWith(LEFT);
    expect(state.currentTime).toBe(15);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(calls.replan).toHaveLength(0);
  });

  it('seeks by itself inside a later seekable range', async () => {
    const { calls, state } = await playing(stuck);
    state.duration = 5400;
    state.seekable = [[100, 200]];
    state.currentTime = 160;
    key(UP);
    await skipWith(RIGHT);
    expect(state.currentTime).toBe(190);
    await skipWith(LEFT);
    expect(state.currentTime).toBe(180);
    expect(calls.replan).toHaveLength(0);
  });

  it('asks the server to move the timeline when the target is outside the seekable ranges', async () => {
    const { calls, state, video, currentVideo } = await playing(stuck);
    state.duration = 5400;
    state.seekable = [[0, 30]];
    state.currentTime = 25;
    key(UP);
    tap(RIGHT);
    await until(() => calls.replan.length === 1);
    expect(calls.replan[0]?.body).toMatchObject({
      operation: 'seek_reanchor',
      position_seconds: 55,
    });
    // The player did not seek on its own, and the new plan on the same stream keeps the video.
    expect(state.currentTime).toBe(25);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(currentVideo()).toBe(video);
  });

  it('does not move without a seekable range', async () => {
    const { state } = await playing(stuck);
    state.duration = 5400;
    state.currentTime = 25;
    key(UP);
    await skipWith(RIGHT);
    expect(state.currentTime).toBe(25);
  });

  it('a plan that can seek anywhere ignores the seekable ranges', async () => {
    const { state } = await playing();
    state.duration = 5400;
    state.seekable = [[0, 30]];
    state.currentTime = 25;
    key(UP);
    await skipWith(RIGHT);
    expect(state.currentTime).toBe(55);
  });
});

describe('PlayerScreen bitrate cap of the profile', () => {
  it('sends it on the start and shows it in the Info panel', async () => {
    const { calls } = await playing({}, true, { values: { 'playback.max_bitrate_kbps': 8000 } });
    expect(calls.start[0]?.body.bandwidth_cap_kbps).toBe(8000);
    key(BLUE);
    const panel = await screen.findByTestId('player-info');
    expect(panel).toHaveTextContent('Maximum bitrate');
    expect(panel).toHaveTextContent('8 Mbit/s');
  });

  it('sends nothing and shows no line without a cap', async () => {
    const { calls } = await playing();
    expect(calls.start[0]?.body).not.toHaveProperty('bandwidth_cap_kbps');
    key(BLUE);
    const panel = await screen.findByTestId('player-info');
    expect(panel).not.toHaveTextContent('Maximum bitrate');
  });
});

describe('PlayerScreen Info on the blue key', () => {
  const osdVisible = () => screen.getByTestId('player-osd').getAttribute('data-visible') === 'true';
  const infoButton = () => screen.getByRole('button', { name: 'Info' });

  it('shows the overlay and opens Info with the focus on its button, and a second press closes it', async () => {
    await playing();
    expect(osdVisible()).toBe(false);
    expect(screen.queryByTestId('player-info')).not.toBeInTheDocument();
    key(BLUE);
    expect(osdVisible()).toBe(true);
    expect(await screen.findByTestId('player-info')).toBeInTheDocument();
    expect(infoButton()).toHaveFocus();
    expect(infoButton()).toHaveAttribute('aria-pressed', 'true');
    key(BLUE);
    expect(screen.queryByTestId('player-info')).not.toBeInTheDocument();
    // The overlay stays, with the focus on the button.
    expect(osdVisible()).toBe(true);
    expect(infoButton()).toHaveFocus();
  });

  it('opens Info too while the overlay is up on another button', async () => {
    await playing();
    key(UP);
    expect(osdVisible()).toBe(true);
    key(BLUE);
    expect(await screen.findByTestId('player-info')).toBeInTheDocument();
    expect(infoButton()).toHaveFocus();
  });

  it('has no separate diagnostics window any more: the blue key shows the Info and nothing else', async () => {
    const { state } = await playing();
    state.videoWidth = 1920;
    state.videoHeight = 1080;
    key(BLUE);
    const panel = await screen.findByTestId('player-info');
    expect(screen.queryByTestId('player-diagnostics')).not.toBeInTheDocument();
    expect(document.querySelector('.player-diag')).toBeNull();
    // What the engine reports: the element's size, the plan's route and the file's codecs.
    expect(panel).toHaveTextContent('1920×1080');
    expect(panel).toHaveTextContent('Direct play');
    expect(panel).toHaveTextContent('H.264');
    expect(panel).toHaveTextContent('AAC');
    expect(panel.textContent).not.toContain(SESSION_ID);
  });

  it('renders no diagnostics element in the playing view, also with a media error', async () => {
    const { video, state } = await playing();
    state.error = { code: 3, message: 'decode' };
    fireEvent.error(video);
    await waitFor(() => expect(document.querySelector('video')).not.toBe(video));
    expect(screen.queryByTestId('player-diagnostics')).toBeNull();
    expect(document.querySelector('.player-diag')).toBeNull();
    key(BLUE);
    await screen.findByTestId('player-info');
    expect(screen.queryByTestId('player-diagnostics')).toBeNull();
    expect(document.querySelector('.player-diag')).toBeNull();
  });

  it('works before the first frame, so a load that hangs can be looked at', async () => {
    await playing({}, false);
    key(BLUE);
    expect(await screen.findByTestId('player-info')).toBeInTheDocument();
    key(BLUE);
    expect(screen.queryByTestId('player-info')).not.toBeInTheDocument();
  });

  it('shows the last media error with its code, and never the token or the media URL', async () => {
    const { video, state } = await playing();
    const src = video.getAttribute('src')!;
    state.error = { code: 3, message: `PIPELINE_ERROR_DECODE for ${src} (${ACCESS_TOKEN})` };
    fireEvent.error(video);
    // The failure is recovered with a new plan; Info on the new load names the error.
    await waitFor(() => expect(document.querySelector('video')).not.toBe(video));
    key(BLUE);
    const panel = await screen.findByTestId('player-info');
    await waitFor(() => expect(panel).toHaveTextContent('3 · PIPELINE_ERROR_DECODE'));
    const shown = document.body.textContent ?? '';
    expect(shown).not.toContain(ACCESS_TOKEN);
    expect(shown).not.toContain('signed-1');
    expect(shown).not.toContain('/api/v2/stream/');
    expect(shown).not.toContain(src);
  });
});

describe('PlayerScreen failure', () => {
  it('shows the terminal reason when the server ends a viewer-requested replan (a seek)', async () => {
    const stuckPlan = playbackPlan({
      timeline: {
        can_seek_anywhere: false,
        player_start_seconds: 0,
        seek_restoration: 'source_position',
        source_start_seconds: 0,
        stream_origin_seconds: 0,
        timeline_offset_seconds: 0,
      },
    });
    const { state } = await playing({
      start: [playableDecision(stuckPlan)],
      replan: [terminalDecision('No route fits.')],
    });
    state.duration = 5400;
    state.seekable = [[0, 30]];
    state.currentTime = 25;
    key(UP);
    tap(RIGHT);
    const error = await screen.findByTestId('player-error');
    // No media error is behind this one: the server's reason is the code.
    expect(within(error).getByTestId('player-error-details').textContent).toBe(
      `Direct play · adaptation_exhausted · ${SESSION_ID.slice(0, 8)}`,
    );
  });

  it('replans and loads the new plan; a plan already tried shows the error with Back', async () => {
    const { calls, onExit, view, video, currentVideo } = await playing();
    const first = video.getAttribute('src');
    fakeVideo(video).error = { code: 3, message: 'decode' };
    fireEvent.error(video);
    await waitFor(() => expect(currentVideo()).not.toBe(video));
    const second = currentVideo()!;
    expect(calls.replan).toHaveLength(1);
    expect(second.getAttribute('src')).toBeTruthy();
    expect(second).not.toBe(video);
    expect(first).toBeTruthy();

    fakeVideo(second).error = { code: 4, message: 'unsupported' };
    fireEvent.error(second);
    const error = await screen.findByTestId('player-error');
    expect(error).toHaveTextContent('Playback failed.');
    // The second recovery came back with the plan already tried: a loop, so it ends here.
    expect(calls.replan).toHaveLength(2);
    expect(calls.replan[1]?.body).toMatchObject({
      attempt_count: 2,
      attempted_plan_keys: ['v3:key-1', 'v3:key-2'],
    });
    expect(currentVideo()).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onExit).toHaveBeenCalledTimes(1);
    // The list unmounts the player; that ends the session.
    view.unmount();
    await until(() => calls.stop.length === 1);
  });

  it('hides the token and its URL-encoded form on the error screen', async () => {
    const token = 'tok/en+x y';
    const message = `failed ${token} and ${encodeURIComponent(token)}`;
    const ctx = render({ replan: [terminalDecision(message)] }, token);
    await screen.findByTestId('player');
    const video = ctx.currentVideo()!;
    fakeVideo(video).error = { code: 3, message };
    fireEvent.error(video);
    const error = await screen.findByTestId('player-error');
    await waitFor(() => expect(error).toHaveTextContent('[hidden]'));
    expect(error.textContent).not.toContain(token);
    expect(error.textContent).not.toContain(encodeURIComponent(token));
  });

  it('shows one small line under the message: the route, the error code and a short session id', async () => {
    const { video } = await playing();
    fakeVideo(video).error = { code: 3, message: 'decode' };
    fireEvent.error(video);
    await waitFor(() => expect(document.querySelector('video')).not.toBe(video));
    // The second failure meets the loop guard and ends the playback.
    const second = document.querySelector('video')!;
    fakeVideo(second).error = { code: 4, message: 'unsupported' };
    fireEvent.error(second);
    const error = await screen.findByTestId('player-error');
    const details = within(error).getByTestId('player-error-details');
    expect(details).toHaveTextContent(`Direct play · 4 · ${SESSION_ID.slice(0, 8)}`);
    expect(details.textContent).not.toContain(SESSION_ID);
    // No block of diagnostics, no URL and no token.
    expect(within(error).queryByTestId('player-diagnostics')).toBeNull();
    expect(error.querySelector('dl')).toBeNull();
    expect(error.textContent).not.toContain(ACCESS_TOKEN);
    expect(error.textContent).not.toContain('/api/v2/stream/');
    expect(error.textContent).not.toContain('signed-');
  });

  it('shows exactly the first 8 characters of a 36-character session id', async () => {
    const uuid = 'a1b2c3d4-e5f6-4789-abcd-0123456789ab';
    const retry = playbackPlan({
      plan_id: 'plan:2',
      plan_attempt_key: 'v3:key-2',
      session_id: uuid,
    });
    const { video } = await playing({
      start: [playableDecision(playbackPlan({ session_id: uuid }), uuid)],
      replan: [playableDecision(retry, uuid)],
    });
    fakeVideo(video).error = { code: 3, message: 'decode' };
    fireEvent.error(video);
    await waitFor(() => expect(document.querySelector('video')).not.toBe(video));
    const second = document.querySelector('video')!;
    fakeVideo(second).error = { code: 4, message: 'unsupported' };
    fireEvent.error(second);
    const error = await screen.findByTestId('player-error');
    expect(within(error).getByTestId('player-error-details').textContent).toBe(
      'Direct play · 4 · a1b2c3d4',
    );
  });

  it('puts the media error code first when there is one, and the terminal reason otherwise', async () => {
    const { video } = await playing({ replan: [terminalDecision('No route fits.')] });
    fakeVideo(video).error = { code: 3, message: 'decode' };
    fireEvent.error(video);
    const error = await screen.findByTestId('player-error');
    expect(within(error).getByTestId('player-error-details')).toHaveTextContent(
      `Direct play · 3 · ${SESSION_ID.slice(0, 8)}`,
    );
  });

  it('shows the terminal reason when the start itself is refused, with dashes for what is not known', async () => {
    render({ start: [terminalDecision('No route fits.')] });
    const error = await screen.findByTestId('player-error');
    expect(within(error).getByTestId('player-error-details')).toHaveTextContent(
      '- · adaptation_exhausted · -',
    );
  });

  it('says so when the server does not support the protocol, with Back', async () => {
    const { calls, onExit } = render({
      capabilities: playbackCapabilities({ protocol_versions: [2] }),
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This server does not support this playback protocol.',
    );
    expect(calls.start).toHaveLength(0);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Back' })).toHaveFocus());
    key(BACK);
    expect(onExit).toHaveBeenCalledTimes(1);
  });
});

describe('PlayerScreen resume prompt', () => {
  const resumable = { watch: watchDetail({ user_data: watchUserData({ position_seconds: 90 }) }) };

  it('is shown when there is a position and the title is not played, with Resume focused', async () => {
    const { calls } = render(resumable);
    const prompt = await screen.findByTestId('resume-prompt');
    expect(prompt).toHaveTextContent('Resume from 1:30');
    expect(prompt).toHaveTextContent('Start over');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Resume from 1:30' })).toHaveFocus(),
    );
    expect(calls.start).toHaveLength(0);
  });

  it.each([
    ['no user data', undefined],
    ['position zero', watchUserData({ position_seconds: 0 })],
    ['a position of 30 s or less', watchUserData({ position_seconds: 30 })],
    ['a position at the very end', watchUserData({ position_seconds: 5398 })],
  ])('is not shown for %s', async (_name, userData) => {
    const { calls } = render({ watch: watchDetail({ user_data: userData }) });
    await screen.findByTestId('player');
    expect(screen.queryByTestId('resume-prompt')).not.toBeInTheDocument();
    expect(calls.start[0]?.body.start_position).toBe(0);
  });

  it('is shown for a played title that has a saved position (a rewatch)', async () => {
    render({
      watch: watchDetail({ user_data: watchUserData({ position_seconds: 362.464, played: true }) }),
    });
    expect(await screen.findByTestId('resume-prompt')).toHaveTextContent('Resume from 6:02');
  });

  it('Resume starts at the saved position rewound by the setting (7 s by default)', async () => {
    const { calls } = render(resumable);
    fireEvent.click(await screen.findByRole('button', { name: 'Resume from 1:30' }));
    await screen.findByTestId('player');
    expect(calls.start[0]?.body.start_position).toBe(83);
  });

  it('Resume starts exactly at the saved position when the rewind is off', async () => {
    setResumeRewind(0);
    const { calls } = render(resumable);
    fireEvent.click(await screen.findByRole('button', { name: 'Resume from 1:30' }));
    await screen.findByTestId('player');
    expect(calls.start[0]?.body.start_position).toBe(90);
  });

  it('Start over starts at zero, explicitly', async () => {
    const { calls } = render(resumable);
    await screen.findByTestId('resume-prompt');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Resume from 1:30' })).toHaveFocus(),
    );
    await pressKey(KEY.down);
    expect(screen.getByRole('button', { name: 'Start over' })).toHaveFocus();
    await pressKey(KEY.enter);
    await screen.findByTestId('player');
    expect(calls.start[0]?.body.start_position).toBe(0);
  });

  it('resumes rewound without asking for the intent resume', async () => {
    setResumeRewind(15);
    const { calls } = render(
      { watch: watchDetail({ user_data: watchUserData({ position_seconds: 754 }) }) },
      ACCESS_TOKEN,
      { kind: 'resume' },
    );
    await screen.findByTestId('player');
    expect(screen.queryByTestId('resume-prompt')).not.toBeInTheDocument();
    expect(calls.start).toHaveLength(1);
    expect(calls.start[0]?.body.start_position).toBe(739);
  });

  it('starts from the beginning without asking for the intent beginning', async () => {
    const { calls } = render(resumable, ACCESS_TOKEN, { kind: 'beginning' });
    await screen.findByTestId('player');
    expect(screen.queryByTestId('resume-prompt')).not.toBeInTheDocument();
    expect(calls.start[0]?.body.start_position).toBe(0);
  });

  it('Back leaves without starting anything', async () => {
    const { calls, onExit } = render(resumable);
    await screen.findByTestId('resume-prompt');
    key(BACK);
    expect(onExit).toHaveBeenCalledTimes(1);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(calls.start).toHaveLength(0);
    expect(calls.stop).toHaveLength(0);
  });
});
