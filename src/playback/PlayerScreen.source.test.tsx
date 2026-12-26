import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Session } from '../api/session';
import { BASE_URL, account } from '../test/apiFixtures';
import { fakeVideo, installFakeMedia } from '../test/fakeVideo';
import {
  ACCESS_TOKEN,
  allStopped,
  playableDecision,
  playbackPlan,
  servePlayback,
} from '../test/playbackFixtures';
import { memoryStorage, renderWithSilo } from '../test/renderFlow';
import { serveSettings } from '../test/settingsFixtures';
import { HtmlVideoEngine } from './engine/HtmlVideoEngine';
import { PlayerScreen } from './PlayerScreen';
import { PlaybackController } from './session/PlaybackController';
import { clearInstallationCache } from './session/startSession';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterAll(() => server.close());

let restoreMedia: () => void;
beforeEach(() => {
  window.localStorage.clear();
  clearInstallationCache();
  restoreMedia = installFakeMedia();
});
afterEach(async () => {
  restoreMedia();
  cleanup();
  await allStopped();
  server.resetHandlers();
  vi.restoreAllMocks();
});

/** Plays a plan and returns the options the screen gave the engine with the source. */
async function sourceOptionsFor(stream: Partial<ReturnType<typeof playbackPlan>['stream']>) {
  return (await sourceFor(stream)).options;
}

async function sourceFor(stream: Partial<ReturnType<typeof playbackPlan>['stream']>) {
  const setSource = vi.spyOn(HtmlVideoEngine.prototype, 'setSource').mockImplementation(() => {});
  const base = playbackPlan();
  servePlayback(server, {
    start: [playableDecision(playbackPlan({ stream: { ...base.stream, ...stream } }))],
  });
  serveSettings(server, {});
  const session = new Session(memoryStorage());
  session.set({
    accessToken: ACCESS_TOKEN,
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  renderWithSilo(
    <PlayerScreen contentId="m1" title="First Title" onExit={vi.fn()} onEpisode={vi.fn()} />,
    {
      session,
    },
  );
  await screen.findByTestId('player');
  expect(setSource).toHaveBeenCalledTimes(1);
  return { options: setSource.mock.calls[0]![1], session };
}

describe('PlayerScreen tells the engine whether the source is HLS', () => {
  it('flags a plan with protocol hls', async () => {
    expect(await sourceOptionsFor({ protocol: 'hls', url: '/api/v2/stream/x?st=1' })).toMatchObject(
      {
        hls: true,
      },
    );
  });

  it('reads the token again on every headers call, so a refreshed token applies', async () => {
    const { options, session } = await sourceFor({ protocol: 'hls', url: '/api/v2/stream/x?st=1' });
    const url = `${BASE_URL}/api/v2/stream/x/seg.ts`;
    expect(options.headers?.(url)?.Authorization).toBe(`Bearer ${ACCESS_TOKEN}`);
    session.update({ accessToken: 'new-fake' });
    expect(options.headers?.(url)?.Authorization).toBe('Bearer new-fake');
    expect(options.nativeUrl?.()).toContain('token=new-fake');
  });

  it('gives an HLS source its token as headers, and the token URL only for the native fallback', async () => {
    const options = await sourceOptionsFor({ protocol: 'hls', url: '/api/v2/stream/x?st=1' });
    expect(options.headers?.(`${BASE_URL}/api/v2/stream/x/seg.ts`)).toEqual({
      Authorization: `Bearer ${ACCESS_TOKEN}`,
      'X-Profile-Id': 'p1',
    });
    expect(options.headers?.('https://node.example/seg.ts')).toEqual({});
    expect(options.nativeUrl?.()).toBe(`${BASE_URL}/api/v2/stream/x?st=1&token=${ACCESS_TOKEN}`);
  });

  it('does not flag a progressive plan', async () => {
    // Direct play keeps the token in the URL and gives the engine no headers.
    expect(await sourceOptionsFor({ protocol: 'http', mime_type: 'video/mp4' })).toEqual({
      hls: false,
    });
  });

  it('flags an HLS MIME type on a URL that does not end in .m3u8', async () => {
    expect(
      await sourceOptionsFor({
        protocol: 'http',
        mime_type: 'application/vnd.apple.mpegurl',
        url: '/api/v2/stream/x/playlist?st=1',
      }),
    ).toMatchObject({ hls: true });
  });
});

describe('PlayerScreen tells the engine where an HLS source starts', () => {
  const hlsPlan = (n: number, start: number) => {
    const base = playbackPlan();
    return playbackPlan({
      plan_id: `plan:${n}`,
      plan_attempt_key: `v3:key-${n}`,
      stream: { ...base.stream, protocol: 'hls', url: `/api/v2/stream/x/index.m3u8?st=${n}` },
      timeline: { ...base.timeline, player_start_seconds: start },
    });
  };

  it('starts at the position of a quality change and seeks no more', async () => {
    const attach = vi.spyOn(PlaybackController.prototype, 'attachEngine');
    // The engine's part: hls.js asks for the start and has the element there at the metadata.
    const starts: (number | undefined)[] = [];
    const setSource = await sourceFor({ protocol: 'hls', url: '/api/v2/stream/x?st=1' }).then(() =>
      vi.mocked(HtmlVideoEngine.prototype.setSource),
    );
    setSource.mockImplementation((_url, options) => void starts.push(options.startAt?.()));
    servePlayback(server, { replan: [playableDecision(hlsPlan(2, 53))] });
    const controller = attach.mock.contexts[0] as PlaybackController;
    await act(async () => {
      expect(await controller.qualityChange('720p')).toEqual({ kind: 'applied' });
    });
    expect(starts).toEqual([53]);
    const video = screen.getByTestId('player').querySelector('video')!;
    const state = fakeVideo(video);
    state.currentTime = 53;
    fireEvent.loadedMetadata(video);
    fireEvent.playing(video);
    expect(state.seeks).toEqual([]);
    expect(controller.reading()?.position).toBe(53);
  });
});

describe('PlayerScreen sets the source once per load', () => {
  const PLAY = 415;
  const PAUSE = 19;
  const press = (keyCode: number) => {
    fireEvent.keyDown(window, { keyCode });
    fireEvent.keyUp(window, { keyCode });
  };

  /** Playing, with the controller at hand: its replans are what the screen has to live with. */
  async function playingScreen() {
    const attach = vi.spyOn(PlaybackController.prototype, 'attachEngine');
    await sourceFor({});
    const setSource = vi.mocked(HtmlVideoEngine.prototype.setSource);
    const controller = attach.mock.contexts[0] as PlaybackController;
    const video = () => screen.getByTestId('player').querySelector('video')!;
    const plays = () => {
      fakeVideo(video()).paused = false;
      fireEvent.playing(video());
    };
    const replan = (forceReload: boolean) =>
      act(async () => {
        expect(await controller.replan('track_change', { forceReload })).toEqual({
          kind: 'applied',
        });
      });
    plays();
    return { setSource, video, plays, replan };
  }

  it('keeps the source when a replan stays on the stream while the viewer has paused', async () => {
    const { setSource, video, replan } = await playingScreen();
    expect(video().autoplay).toBe(true);
    press(PAUSE);
    await replan(false);
    // The plan arrived: the screen knows that a load from now on starts paused.
    expect(video().autoplay).toBe(false);
    expect(setSource).toHaveBeenCalledTimes(1);
  });

  it('keeps the source when a load that started paused plays and a replan stays on the stream', async () => {
    const { setSource, video, plays, replan } = await playingScreen();
    press(PAUSE);
    await replan(true);
    expect(video().autoplay).toBe(false);
    expect(setSource).toHaveBeenCalledTimes(2);
    press(PLAY);
    plays();
    await replan(false);
    expect(video().autoplay).toBe(true);
    expect(setSource).toHaveBeenCalledTimes(2);
  });

  it('takes the decoded frame as shown when the viewer paused a load before it had one', async () => {
    const { video, replan } = await playingScreen();
    await replan(true);
    expect(video().autoplay).toBe(true);
    fakeVideo(video()).paused = false;
    press(PAUSE);
    await replan(false);
    expect(video().autoplay).toBe(false);
    expect(screen.getByTestId('player-cue')).toBeInTheDocument();
    fireEvent.loadedData(video());
    await waitFor(() => expect(screen.queryByTestId('player-cue')).not.toBeInTheDocument());
  });
});
