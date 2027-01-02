// The player's screen for a title that plays in a Watch Party's room: what it shows while it waits,
// where a wish of the viewer goes, and what is left out.
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { http } from 'msw';
import { setupServer } from 'msw/node';
import { useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { components } from '../api/generated/schema';
import { Session } from '../api/session';
import { account, BASE_URL, problemResponse } from '../test/apiFixtures';
import { serveDetail } from '../test/detailFixtures';
import { firstEpisodeWatch, serveEndScreenReads } from '../test/endScreenFixtures';
import { fakeVideo, installFakeMedia } from '../test/fakeVideo';
import { KEY, pressKey } from '../test/keys';
import {
  ACCESS_TOKEN,
  allStopped,
  playableDecision,
  playbackCapabilities,
  playbackPlan,
  servePlayback,
  watchDetail,
  watchVersion,
} from '../test/playbackFixtures';
import { memoryStorage, renderWithSilo } from '../test/renderFlow';
import { serveSettings } from '../test/settingsFixtures';
import { PlayerScreen } from './PlayerScreen';
import type { RoomPlayer } from './room';
import { STARTUP_GRACE_MS } from './session/bufferingQuality';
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
  await allStopped();
  server.resetHandlers();
});

const tap = (keyCode: number) => {
  fireEvent.keyDown(window, { keyCode });
  fireEvent.keyUp(window, { keyCode });
};
const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

const INTRO = { kind: 'intro', start_seconds: 1000, end_seconds: 1060 } as const;
const RECAP = { kind: 'recap', start_seconds: 1100, end_seconds: 1130 } as const;
const CREDITS = { kind: 'credits', start_seconds: 5000, end_seconds: 5300 } as const;
const RUNG: S['AvailableQualityV3'] = {
  label: '720p',
  preserves_source: false,
  bitrate_kbps: 4000,
};

interface Options {
  canSeek?: boolean;
  episode?: boolean;
  qualities?: S['AvailableQualityV3'][];
  segments?: S['MarkerOccurrence'][];
  values?: Record<string, unknown>;
  plays?: boolean;
  paused?: boolean;
  cue?: string;
  /** The room has announced the title, and shows that over the player. */
  covered?: boolean;
}

/** The player of a room that starts at 1000 s, before its video has anything. */
async function mount({
  canSeek = true,
  episode,
  qualities,
  segments,
  values,
  plays,
  paused = false,
  cue,
  covered = false,
}: Options = {}) {
  const calls = servePlayback(server, {
    capabilities: playbackCapabilities({
      features: ['playback_plan_v3', 'sequenced_progress_v1', 'marker_segments_v1'],
    }),
    watch: {
      ...(episode ? firstEpisodeWatch() : watchDetail()),
      versions: [watchVersion({ marker_segments: segments ?? [] })],
    },
    start: [
      playableDecision(
        playbackPlan({
          available_qualities: qualities ?? [],
          effective_recipe: { video_codec: 'h264', audio_codec: 'aac', bitrate_kbps: 10_000 },
          timeline: { ...playbackPlan().timeline, player_start_seconds: 1000 },
        }),
      ),
    ],
  });
  serveSettings(server, { values: { 'player.video_skip_forward_seconds': 30, ...values } });
  if (episode) serveEndScreenReads(server);
  const session = new Session(memoryStorage());
  session.set({
    accessToken: ACCESS_TOKEN,
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  let player!: RoomPlayer;
  const lead = {
    // The room can have it play before the screen has its video.
    attach: () => void (plays && player.play()),
    play: vi.fn(),
    pause: vi.fn(),
    seek: vi.fn(),
    seekTarget: undefined as number | undefined,
    stop: vi.fn(),
  };
  const onExit = vi.fn();
  const screenOf = (covered: boolean) => (
    <PlayerScreen
      contentId="m1"
      title="First Title"
      onExit={onExit}
      onEpisode={vi.fn()}
      room={{
        fileId: 'file-1',
        position: 1000,
        canSeek,
        paused,
        cue,
        notice: undefined,
        covered,
        preparation: () => undefined,
        join: (joined) => ((player = joined), lead),
        replace: () => undefined,
        people: () => null,
      }}
    />
  );
  let uncover!: () => void;
  function Covered() {
    const [now, setNow] = useState(covered);
    uncover = () => setNow(false);
    return screenOf(now);
  }
  const view = renderWithSilo(<Covered />, { session });
  const starting = screen.getByTestId('player-cue').textContent;
  await screen.findByTestId('player');
  const video = view.container.querySelector('video')!;
  const state = fakeVideo(video);
  state.duration = 5400;
  const at = (seconds: number) => {
    state.currentTime = seconds;
    fireEvent.timeUpdate(video);
  };
  return { calls, video, state, player, lead, onExit, at, starting, uncover };
}

async function playing(options?: Options) {
  const t = await mount(options);
  fireEvent.loadedMetadata(t.video);
  t.state.paused = false;
  fireEvent.playing(t.video);
  t.at(1000);
  return t;
}

const shownAt = () => Number(screen.getByTestId('player-scrubber').getAttribute('aria-valuenow'));

it('shows its first frame while it waits, and then the keys ask the room', async () => {
  const { video, state, lead } = await mount({ paused: true });
  expect(video).not.toHaveAttribute('autoplay');
  fireEvent.loadedMetadata(video);
  // The TV decodes a frame before it has gone to the start, which is not the one to show.
  state.seeking = true;
  fireEvent.loadedData(video);
  tap(KEY.enter);
  expect(lead.play).not.toHaveBeenCalled();
  expect(screen.getByTestId('player-cue')).toBeInTheDocument();
  state.seeking = false;
  fireEvent.seeked(video);
  await waitFor(() => expect(screen.queryByTestId('player-cue')).toBeNull());
  expect(screen.getByTestId('player-btn-playPause')).toHaveAccessibleName('Play');
  expect(shownAt()).toBe(1000);
  tap(KEY.enter);
  expect(lead.play).toHaveBeenCalledTimes(1);
  expect(state.play).not.toHaveBeenCalled();
});

it('shows that it is paused when the room has changed its mind before the first frame', async () => {
  const { video, state, player } = await mount({ plays: true, paused: true });
  expect(video).toHaveAttribute('autoplay');
  // An element that does not play yet says nothing when it is paused.
  state.pause.mockImplementation(() => {});
  act(() => player.pause());
  expect(video).not.toHaveAttribute('autoplay');
  fireEvent.loadedMetadata(video);
  fireEvent.loadedData(video);
  expect(screen.getByTestId('player-btn-playPause')).toHaveAccessibleName('Play');
});

it('asks for the opposite of what the room does, which the picture may still be on its way to', async () => {
  const { lead, state, video } = await playing();
  const bar = screen.getByTestId('player-osd');
  expect(bar).toHaveAttribute('data-visible', 'false');
  state.paused = true;
  fireEvent.pause(video);
  expect(bar).toHaveAttribute('data-visible', 'false');
  tap(KEY.enter);
  expect(screen.getByTestId('player-btn-playPause')).toHaveAccessibleName('Pause');
  expect(lead.pause).toHaveBeenCalledTimes(1);
  expect(lead.play).not.toHaveBeenCalled();
});

it.each([
  ['the pause view', undefined, 'true'],
  ['only what it waits for', 'Waiting for Mia', 'false'],
])('shows %s while the room is paused', async (_, cue, pauseView) => {
  serveDetail(server);
  const { starting } = await playing({ paused: true, cue });
  expect(starting).toBe(cue ?? 'Loading …');
  tap(KEY.down);
  await wait(1500);
  expect(screen.getByTestId('player-pause')).toHaveAttribute('data-visible', pauseView);
  expect(screen.queryByTestId('player-cue')?.textContent).toBe(cue);
});

it('leaves the keys to what covers it, and Back leaves at once', async () => {
  const { lead, onExit } = await playing({ covered: true, paused: true });
  expect(screen.getByTestId('player-osd')).toHaveAttribute('data-visible', 'false');
  tap(KEY.enter);
  tap(KEY.right);
  expect(lead.play).not.toHaveBeenCalled();
  expect(screen.getByTestId('player-osd')).toHaveAttribute('data-visible', 'false');
  await pressKey(KEY.back);
  expect(onExit).toHaveBeenCalledTimes(1);
});

it('says what has gone wrong once nothing covers it', async () => {
  const { video, uncover } = await playing({ covered: true });
  server.use(
    http.post(`${BASE_URL}/api/v2/playback/:id/progress`, () => problemResponse('gone', 410)),
  );
  fireEvent.pause(video);
  await screen.findByTestId('player-loading');
  await wait(100);
  expect(screen.queryByRole('button')).toBeNull();
  act(uncover);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Back' })).toHaveFocus());
});

describe('a seek of the viewer', () => {
  it('stays on the time line until the room lets it go, and the next skip counts from it', async () => {
    const { lead } = await playing();
    lead.seek.mockImplementation((position: number) => (lead.seekTarget = position));
    tap(KEY.right);
    tap(KEY.right);
    await wait(300);
    expect(lead.seek).toHaveBeenLastCalledWith(1030, undefined);
    // Longer than the player's own memory of a seek.
    await wait(1600);
    expect(shownAt()).toBe(1030);
    tap(KEY.right);
    await wait(300);
    expect(lead.seek).toHaveBeenLastCalledWith(1060, undefined);
    lead.seekTarget = undefined;
    await waitFor(() => expect(shownAt()).toBe(1000));
  });

  it('that is refused leaves the time line, and the next skip, where the player is', async () => {
    const { lead } = await playing();
    tap(KEY.right);
    for (let press = 0; press < 2; press += 1) {
      tap(KEY.right);
      await wait(300);
      expect(shownAt()).toBe(1000);
    }
    expect(lead.seek.mock.calls.map(([to]) => to as number)).toEqual([1030, 1030]);
  });
});

describe('what is left out', () => {
  const segments = [INTRO, RECAP, CREDITS];
  const values = {
    'playback.intro_skip_mode': 'always',
    'playback.auto_skip_recap': true,
    'playback.auto_skip_credits': true,
  };
  const pill = () => screen.queryByTestId('player-skip');

  it('offers what the profile skips by itself, and seeks for nobody unasked', async () => {
    const { at, lead } = await playing({ segments, values });
    for (const seconds of [1010, 1110, 5010]) {
      at(seconds);
      await waitFor(() => expect(pill()).toBeInTheDocument());
      expect(lead.seek).not.toHaveBeenCalled();
    }
    tap(KEY.enter);
    expect(lead.seek).toHaveBeenCalledWith(5300, 'credits');
  });

  it('offers it to nobody who may not seek', async () => {
    const { at } = await playing({ segments, values, canSeek: false });
    at(1010);
    await wait(300);
    expect(pill()).toBeNull();
  });

  it('leaves at the end of an episode, with no way to another one before', async () => {
    const { at, video, state, onExit, calls } = await playing({ episode: true });
    at(5395);
    await wait(300);
    for (const id of ['player-end', 'player-btn-nextEpisode', 'player-btn-episodes'])
      expect(screen.queryByTestId(id)).toBeNull();
    state.ended = true;
    fireEvent.ended(video);
    expect(onExit).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(calls.stop).toHaveLength(1));
  });

  it('has a gear for the quality alone', async () => {
    await playing({ qualities: [RUNG] });
    fireEvent.click(screen.getByTestId('player-btn-settings'));
    expect(await screen.findByTestId('menu-quality')).toBeInTheDocument();
    expect(screen.queryByTestId('menu-sleep')).toBeNull();
  });

  it('has no gear without one', async () => {
    await playing();
    expect(screen.queryByTestId('player-btn-settings')).toBeNull();
  });

  it('asks before it lowers the quality', async () => {
    const { video, calls } = await playing({
      values: { 'playback.buffering_quality_mode': 'always' },
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
    pass(STARTUP_GRACE_MS + 1);
    for (let stall = 0; stall < 2; stall += 1) {
      fireEvent(video, new Event('progress'));
      fireEvent(video, new Event('waiting'));
      pass(1500);
      fireEvent.playing(video);
      pass(1000);
    }
    expect(screen.getByTestId('player-buffering-lower')).toBeInTheDocument();
    expect(calls.replan).toEqual([]);
  });
});
