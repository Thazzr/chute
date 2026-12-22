// The loading cue of the real PlayerScreen: it stays up from the loading view to the first frame of
// every load, and a stall after a frame still waits for its delay.
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Session } from '../api/session';
import type { components } from '../api/generated/schema';
import { account } from '../test/apiFixtures';
import { fakeVideo, installFakeMedia } from '../test/fakeVideo';
import { KEY, pressKey } from '../test/keys';
import {
  ACCESS_TOKEN,
  SESSION_ID,
  playableDecision,
  playbackPlan,
  servePlayback,
} from '../test/playbackFixtures';
import { memoryStorage, renderWithSilo } from '../test/renderFlow';
import { serveSettings } from '../test/settingsFixtures';
import { PlayerScreen } from './PlayerScreen';
import { clearInstallationCache } from './session/startSession';

type S = components['schemas'];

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
  vi.useRealTimers();
  restoreMedia();
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 30));
  server.resetHandlers();
});

const RUNGS: S['AvailableQualityV3'][] = [
  { label: '1080p', preserves_source: false, display_name: '1080p (8 Mbps)', bitrate_kbps: 8000 },
  { label: '720p', preserves_source: false, bitrate_kbps: 3500 },
];

const planOnStream = (n: number) =>
  playbackPlan({
    plan_id: `plan:${n}`,
    plan_attempt_key: `v3:key-${n}`,
    stream: {
      container: 'mp4',
      header_refresh: 'none',
      headers: {},
      protocol: 'http',
      url: `/api/v2/stream/${SESSION_ID}?st=signed-${n}`,
    },
    available_qualities: RUNGS,
  });

const key = (keyCode: number) => fireEvent.keyDown(window, { keyCode });
const focusKey = () => document.activeElement?.getAttribute('data-focus-key');
const osdFocused = (name: string) =>
  document.querySelector(`[data-focus-key="${name}"]`)?.getAttribute('data-focused') === 'true';
const cue = () => screen.queryByTestId('player-cue');

/** The fake clock also follows real time, so the spatial navigation's waits still pass. */
async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** Renders the player on a title; the video has not played a frame yet. */
async function opened() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true });
  servePlayback(server, {
    start: [playableDecision(planOnStream(1))],
    replan: [2, 3].map((n) => playableDecision(planOnStream(n))),
  });
  serveSettings(server);
  const session = new Session(memoryStorage());
  session.set({
    accessToken: ACCESS_TOKEN,
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  const view = renderWithSilo(
    <PlayerScreen contentId="m1" title="First Title" onExit={vi.fn()} onEpisode={vi.fn()} />,
    { session },
  );
  await screen.findByTestId('player');
  const video = () => view.container.querySelector('video')!;
  fakeVideo(video()).duration = 5400;
  return { video };
}

/** Opens the gear's menu from the overlay's buttons, with the focus on its first quality row. */
async function openMenu() {
  await screen.findByLabelText('10 seconds back');
  key(KEY.up);
  key(KEY.down);
  for (let i = 0; i < 7 && !osdFocused('settings'); i += 1) key(KEY.right);
  key(KEY.enter);
  await screen.findByTestId('player-menu-settings');
  await waitFor(() => expect(focusKey()).toBe('player-menu-quality-auto'));
}

/** Picks 720p in the open menu: the video is replaced by a new element, which loads again. */
async function pickQuality(video: () => HTMLVideoElement) {
  await pressKey(KEY.down);
  await pressKey(KEY.down);
  await waitFor(() => expect(focusKey()).toBe('player-menu-quality-720p'));
  const before = video();
  await pressKey(KEY.enter);
  await waitFor(() => expect(video()).not.toBe(before));
  fakeVideo(video()).duration = 5400;
}

describe('the loading cue', () => {
  it('is on screen in the first render of the playing view, before any frame', async () => {
    await opened();
    // No delay: the loading view showed the cue already, so nothing may be missing in between.
    expect(cue()).toBeInTheDocument();
  });

  it('goes with the first frame, and a stall after it waits for the delay', async () => {
    const { video } = await opened();
    fireEvent.playing(video());
    await advance(0);
    expect(cue()).not.toBeInTheDocument();
    fireEvent.waiting(video());
    await advance(300);
    expect(cue()).not.toBeInTheDocument();
    await advance(300);
    expect(cue()).toBeInTheDocument();
  });

  it('shows nothing for a stall shorter than the delay', async () => {
    const { video } = await opened();
    fireEvent.playing(video());
    await advance(0);
    fireEvent.waiting(video());
    await advance(300);
    fireEvent.playing(video());
    await advance(1000);
    expect(cue()).not.toBeInTheDocument();
  });

  // The exact delay and minimum are pinned by the hook's tests; here the clock follows real time.
  it('stays at least the minimum time once a stall showed it', async () => {
    const { video } = await opened();
    fireEvent.playing(video());
    await advance(0);
    fireEvent.waiting(video());
    await advance(500);
    expect(cue()).toBeInTheDocument();
    fireEvent.playing(video());
    await advance(300);
    expect(cue()).toBeInTheDocument();
    await advance(300);
    expect(cue()).not.toBeInTheDocument();
  });

  it('is on screen at once in a reload, whose new video element is black until its frame', async () => {
    const { video } = await opened();
    fireEvent.playing(video());
    await openMenu();
    await pickQuality(video);
    expect(cue()).toBeInTheDocument();
    fireEvent.playing(video());
    await advance(0);
    expect(cue()).not.toBeInTheDocument();
  });

  it('stays up in a paused reload until the first decoded frame, with no frame played', async () => {
    const { video } = await opened();
    fireEvent.playing(video());
    await openMenu();
    fireEvent.pause(video());
    await pickQuality(video);
    expect(video()).not.toHaveAttribute('autoplay');
    expect(cue()).toBeInTheDocument();
    await advance(1000);
    expect(cue()).toBeInTheDocument();
    fireEvent.loadedData(video());
    await advance(0);
    expect(cue()).not.toBeInTheDocument();
  });
});

// The TV fires `playing` once while the start position is still being sought (no frame of it
// exists), then the real one 1.4 to 1.7 s later. The cue and everything that waits for the first
// frame hold until the real one.
describe('the loading cue on a start that seeks', () => {
  /** An element that plays from a resume position: a seek is under way. */
  async function resuming() {
    const opening = await opened();
    const state = fakeVideo(opening.video());
    state.seeking = true;
    state.paused = false;
    state.currentTime = 1826;
    return { ...opening, state };
  }
  const overlayVisible = () => screen.getByTestId('player-osd').getAttribute('data-visible');

  it("keeps the cue through the TV's order of events up to the second playing (run B)", async () => {
    const { video, state } = await resuming();
    fireEvent.loadedMetadata(video());
    fireEvent.loadedData(video());
    fireEvent.canPlay(video());
    fireEvent.playing(video());
    fireEvent.seeking(video());
    await advance(1000);
    expect(cue()).toBeInTheDocument();
    state.seeking = false;
    fireEvent.timeUpdate(video());
    fireEvent.seeked(video());
    fireEvent.timeUpdate(video());
    fireEvent.waiting(video());
    await advance(1000);
    expect(cue()).toBeInTheDocument();
    fireEvent.canPlay(video());
    await advance(0);
    expect(cue()).toBeInTheDocument();
    fireEvent.playing(video());
    await advance(0);
    expect(cue()).not.toBeInTheDocument();
  });

  it("keeps the cue through run A's order, where the wait comes inside the seek", async () => {
    const { video, state } = await resuming();
    fireEvent.playing(video());
    fireEvent.seeking(video());
    fireEvent.waiting(video());
    await advance(1000);
    expect(cue()).toBeInTheDocument();
    state.seeking = false;
    fireEvent.seeked(video());
    await advance(1000);
    expect(cue()).toBeInTheDocument();
    fireEvent.playing(video());
    await advance(0);
    expect(cue()).not.toBeInTheDocument();
  });

  it('does not start the controls at the premature playing', async () => {
    const { video, state } = await resuming();
    fireEvent.playing(video());
    await advance(0);
    key(KEY.up);
    await advance(0);
    expect(overlayVisible()).toBe('false');
    state.seeking = false;
    fireEvent.playing(video());
    await advance(0);
    key(KEY.up);
    await waitFor(() => expect(overlayVisible()).toBe('true'));
  });

  it('ends the cue at the first moved clock when the seek ends without another playing', async () => {
    const { video, state } = await resuming();
    fireEvent.playing(video());
    state.seeking = false;
    fireEvent.timeUpdate(video());
    fireEvent.seeked(video());
    fireEvent.timeUpdate(video());
    await advance(1000);
    expect(cue()).toBeInTheDocument();
    state.currentTime = 1826.2;
    fireEvent.timeUpdate(video());
    await advance(0);
    expect(cue()).not.toBeInTheDocument();
  });

  it('does not take a moved clock inside a seek, or a paused one, for a frame', async () => {
    const { video, state } = await resuming();
    fireEvent.playing(video());
    state.seeking = false;
    fireEvent.seeked(video());
    state.currentTime = 1826.2;
    state.seeking = true;
    fireEvent.timeUpdate(video());
    state.seeking = false;
    state.paused = true;
    fireEvent.timeUpdate(video());
    await advance(0);
    expect(cue()).toBeInTheDocument();
  });

  it('does not take a clock that has not moved from the seek end for a frame', async () => {
    const { video, state } = await resuming();
    fireEvent.playing(video());
    state.seeking = false;
    fireEvent.seeked(video());
    fireEvent.timeUpdate(video());
    await advance(0);
    expect(cue()).toBeInTheDocument();
  });

  it('counts a playing outside a seek at once', async () => {
    const { video, state } = await resuming();
    state.seeking = false;
    fireEvent.playing(video());
    await advance(0);
    expect(cue()).not.toBeInTheDocument();
  });

  const playPauseLabel = () =>
    screen
      .getByTestId('player-osd')
      .querySelector('[data-focus-key="playPause"]')
      ?.getAttribute('aria-label');

  // `frame()` runs `setPaused(false)`; a second run after a viewer's pause would show Pause again
  // while the viewer paused (the fake element's own `paused` stays false, as the TV's is during a
  // seek), so the label proves that no second frame ran.
  it.each([
    [
      'the second playing',
      (video: () => HTMLVideoElement, state: ReturnType<typeof fakeVideo>) => {
        state.seeking = false;
        fireEvent.playing(video());
      },
    ],
    [
      'the moved clock',
      (video: () => HTMLVideoElement, state: ReturnType<typeof fakeVideo>) => {
        state.seeking = false;
        fireEvent.seeked(video());
        state.currentTime = 1826.2;
        fireEvent.timeUpdate(video());
      },
    ],
  ])(
    'runs the frame once when it came through %s, not again after a later seek',
    async (_name, frame) => {
      const { video, state } = await resuming();
      fireEvent.playing(video());
      frame(video, state);
      await advance(0);
      expect(cue()).not.toBeInTheDocument();
      fireEvent.pause(video());
      await advance(0);
      expect(playPauseLabel()).toBe('Play');
      state.seeking = true;
      fireEvent.seeking(video());
      state.seeking = false;
      state.currentTime = 1900;
      fireEvent.seeked(video());
      state.currentTime = 1900.2;
      fireEvent.timeUpdate(video());
      await advance(0);
      expect(playPauseLabel()).toBe('Play');
    },
  );

  it('takes a moved clock after a seek for no frame when no playing was held back', async () => {
    const { video, state } = await resuming();
    state.seeking = false;
    fireEvent.seeked(video());
    state.currentTime = 1826.2;
    fireEvent.timeUpdate(video());
    await advance(0);
    expect(cue()).toBeInTheDocument();
    key(KEY.up);
    await advance(0);
    expect(overlayVisible()).toBe('false');
  });
});
