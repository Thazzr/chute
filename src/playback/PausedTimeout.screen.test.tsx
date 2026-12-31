// A session the server ended because it stayed paused too long: the notice on the real
// PlayerScreen, how it continues in a new session, and that every other 410 stays an error.
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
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
  until,
} from '../test/playbackFixtures';
import { memoryStorage, renderWithSilo } from '../test/renderFlow';
import { serveSettings } from '../test/settingsFixtures';
import { KEY, pressKey } from '../test/keys';
import { PlayerScreen } from './PlayerScreen';
import { setResumeRewind } from './resumeRewind';
import { PROGRESS_INTERVAL_MS } from './session/ProgressReporter';
import { clearInstallationCache } from './session/startSession';
import type { SleepTimer } from './sleepTimer';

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

const OK = 13;
const PLAY = 415;
const PLAY_PAUSE = 179;
const BACK = 461;
const RIGHT = 39;
const UP = 38;

const NOTICE = 'Playback stopped because it was paused for too long.';

const key = (keyCode: number) => fireEvent.keyDown(window, { keyCode });
const focusKey = () => document.activeElement?.getAttribute('data-focus-key');

/** One plan per session; the audio track and the stream are what a new session must carry over. */
const planOf = (n: number, seekable = true) =>
  playbackPlan({
    plan_id: `plan:${n}`,
    plan_attempt_key: `v3:key-${n}`,
    session_id: `session-${n}`,
    selected_tracks: { audio: { id: 'file:1:audio:3', index: 3 } },
    timeline: {
      can_seek_anywhere: seekable,
      player_start_seconds: 0,
      seek_restoration: 'source_position',
      source_start_seconds: 0,
      stream_origin_seconds: 0,
      timeline_offset_seconds: 0,
    },
  });

type Answer = { status: 410; code: string; reason?: string } | null;

/** What the progress and replan endpoints answer; null = the session lives. */
interface Ends {
  progress: Answer;
  replan: Answer;
}

function ended(answer: Exclude<Answer, null>): Response {
  return HttpResponse.json(
    {
      type: `https://siloserver.org/docs/api/v2/problems/${answer.code}`,
      title: answer.code,
      status: 410,
      detail: 'ended',
      instance: 'urn:silo:request:1',
      ...(answer.reason ? { reason: answer.reason } : {}),
    },
    { status: 410, headers: { 'content-type': 'application/problem+json' } },
  );
}

async function open(options: { seekable?: boolean; sleep?: SleepTimer } = {}) {
  const sessions = [1, 2, 3, 4, 5, 6].map((n) =>
    playableDecision(planOf(n, options.seekable ?? true), `session-${n}`),
  );
  const calls = servePlayback(server, { start: sessions });
  serveSettings(server);
  const ends: Ends = { progress: null, replan: null };
  const progress: { sessionId: string; body: Record<string, unknown> }[] = [];
  const replans: Record<string, unknown>[] = [];
  server.use(
    http.post(`${BASE_URL}/api/v2/playback/:sessionId/progress`, async ({ request, params }) => {
      progress.push({
        sessionId: String(params.sessionId),
        body: (await request.json()) as Record<string, unknown>,
      });
      return ends.progress ? ended(ends.progress) : HttpResponse.json({ outcome: 'applied' });
    }),
    http.post(`${BASE_URL}/api/v2/playback/:sessionId/replan`, async ({ request }) => {
      replans.push((await request.json()) as Record<string, unknown>);
      return ends.replan ? ended(ends.replan) : HttpResponse.json(sessions[0]);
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
  const onExit = vi.fn();
  const view = renderWithSilo(
    <PlayerScreen
      contentId="m1"
      title="First Title"
      intent={{ kind: 'beginning', quality: '720p' }}
      onExit={onExit}
      onEpisode={vi.fn()}
      sleep={options.sleep}
    />,
    { session },
  );
  await screen.findByTestId('player');
  const video = () => view.container.querySelector('video')!;
  fireEvent.loadedMetadata(video());
  fireEvent.playing(video());
  return { calls, ends, progress, replans, onExit, view, video };
}

type Ctx = Awaited<ReturnType<typeof open>>;

const TIMED_OUT = { status: 410, code: 'playback_session_paused_timeout' } as const;

/** Pauses at `position`; the heartbeat's paused report is what the server answers with 410. */
async function pauseAt(ctx: Ctx, position: number) {
  const state = fakeVideo(ctx.video());
  state.currentTime = position;
  state.paused = true;
  fireEvent.pause(ctx.video());
  await until(() => ctx.progress.length > 0 && ctx.ends.progress !== null);
}

async function noticeShown() {
  await screen.findByText(NOTICE);
}

describe('the paused-timeout notice', () => {
  it('shows after a progress 410 for a paused timeout, with the position to continue at', async () => {
    const ctx = await open();
    ctx.ends.progress = TIMED_OUT;
    await pauseAt(ctx, 754);
    await noticeShown();
    expect(screen.getByRole('alert')).toHaveTextContent(NOTICE);
    const buttons = screen.getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual(['Resume from 12:34', 'Back']);
    await waitFor(() => expect(focusKey()).toBe('player-continue'));
    // A notice, not an error: no error colour, no technical details.
    expect(document.querySelector('.error')).toBeNull();
    expect(screen.queryByTestId('player-error-details')).toBeNull();
    expect(screen.queryByTestId('player-error')).toBeNull();
  });

  it('sends no stop and no further progress for the ended session', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const ctx = await open();
    ctx.ends.progress = TIMED_OUT;
    await pauseAt(ctx, 754);
    await noticeShown();
    const sent = ctx.progress.length;
    act(() => {
      vi.advanceTimersByTime(PROGRESS_INTERVAL_MS * 3);
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(ctx.progress).toHaveLength(sent);
    cleanup();
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(ctx.calls.stop).toHaveLength(0);
  });

  it('shows after a seek re-anchor replan answered with a paused timeout', async () => {
    const ctx = await open({ seekable: false });
    const state = fakeVideo(ctx.video());
    state.duration = 5400;
    state.seekable = [[0, 30]];
    state.currentTime = 25;
    ctx.ends.replan = TIMED_OUT;
    key(UP);
    key(RIGHT);
    await noticeShown();
    expect(ctx.replans[0]).toMatchObject({ operation: 'seek_reanchor' });
    expect(screen.getByRole('button', { name: 'Resume from 0:25' })).toBeInTheDocument();
    expect(ctx.calls.stop).toHaveLength(0);
  });

  it('shows after the failure recovery of a media error answered with a paused timeout', async () => {
    const ctx = await open();
    fakeVideo(ctx.video()).currentTime = 300;
    ctx.ends.replan = TIMED_OUT;
    const video = ctx.video();
    fakeVideo(video).error = { code: 4, message: 'unsupported' };
    fireEvent.error(video);
    await noticeShown();
    expect(ctx.replans[0]).toMatchObject({ operation: 'failure_recovery' });
    expect(screen.getByRole('button', { name: 'Resume from 5:00' })).toBeInTheDocument();
    expect(screen.queryByTestId('player-error-details')).toBeNull();
  });
});

describe('continuing after a paused timeout', () => {
  async function timedOut(sleep?: SleepTimer): Promise<Ctx> {
    const ctx = await open({ sleep });
    ctx.ends.progress = TIMED_OUT;
    await pauseAt(ctx, 754);
    await noticeShown();
    ctx.ends.progress = null;
    return ctx;
  }

  async function expectContinued(ctx: Ctx, starts: number) {
    await until(() => ctx.calls.start.length === starts);
    const body = ctx.calls.start[starts - 1]!.body;
    expect(body).toMatchObject({
      start_position: 747,
      quality_preference: '720p',
      audio_track_id: 'file:1:audio:3',
      audio_track_index: 3,
      client_features: expect.arrayContaining(['playback_plan_v3', 'paused_timeout_v1']),
    });
    await screen.findByTestId('player');
    expect(screen.queryByText(NOTICE)).toBeNull();
    return body;
  }

  it('starts a new session at the position with the tracks and quality, on OK', async () => {
    const ctx = await timedOut();
    // The notice puts the focus on the continue button; Enter presses what has the focus.
    await waitFor(() => expect(focusKey()).toBe('player-continue'));
    await pressKey(KEY.enter);
    await expectContinued(ctx, 2);
    // It plays by itself: the new element autoplays, where the paused one before did not.
    expect(ctx.video()).toHaveAttribute('autoplay');
    expect(ctx.onExit).not.toHaveBeenCalled();
    expect(ctx.calls.stop).toHaveLength(0);
  });

  it.each([
    ['plays on past a sleep timer whose time was up meanwhile', 15, 0],
    ['is paused by a sleep timer that still runs, when its time is up', 30, 1],
  ])('%s', async (_name, minutes, pauses) => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] });
    const ctx = await timedOut({ minutes, until: performance.now() + minutes * 60_000 });
    act(() => void vi.advanceTimersByTime(15 * 60_000));
    key(PLAY);
    await expectContinued(ctx, 2);
    fireEvent.playing(ctx.video());
    act(() => void vi.advanceTimersByTime(15 * 60_000));
    expect(fakeVideo(ctx.video()).pause).toHaveBeenCalledTimes(pauses);
  });

  it('runs the new session heartbeat with its own sequence', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const ctx = await timedOut();
    key(OK);
    await expectContinued(ctx, 2);
    const before = ctx.progress.length;
    fireEvent.playing(ctx.video());
    fakeVideo(ctx.video()).currentTime = 760;
    act(() => {
      vi.advanceTimersByTime(PROGRESS_INTERVAL_MS);
    });
    await until(() => ctx.progress.length > before);
    const report = ctx.progress[before]!;
    expect(report.sessionId).toBe('session-2');
    expect(report.body).toMatchObject({ sequence: 1, is_paused: false });
  });

  it('starts the heartbeat of the new session fresh, not on the schedule of the ended one', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const ctx = await open();
    ctx.ends.progress = TIMED_OUT;
    await pauseAt(ctx, 754);
    await noticeShown();
    ctx.ends.progress = null;
    // The old heartbeat would tick at 10 s, 20 s, 30 s of the clock that started at the first frame.
    act(() => {
      vi.advanceTimersByTime(PROGRESS_INTERVAL_MS * 2.5);
    });
    key(OK);
    await expectContinued(ctx, 2);
    fireEvent.playing(ctx.video());
    const before = ctx.progress.length;
    act(() => {
      vi.advanceTimersByTime(PROGRESS_INTERVAL_MS / 2);
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(ctx.progress).toHaveLength(before);
    act(() => {
      vi.advanceTimersByTime(PROGRESS_INTERVAL_MS / 2);
    });
    await until(() => ctx.progress.length === before + 1);
    expect(ctx.progress[before]?.sessionId).toBe('session-2');
  });

  it('does not let a reconnect that was waiting restart the session behind the notice', async () => {
    const ctx = await open();
    ctx.ends.progress = TIMED_OUT;
    // A lost connection: the reconnect reports once (answered with the timeout), then waits 1 s.
    const video = ctx.video();
    fakeVideo(video).currentTime = 754;
    fakeVideo(video).error = { code: 2, message: 'network' };
    fireEvent.error(video);
    await noticeShown();
    ctx.ends.progress = null;
    key(OK);
    await expectContinued(ctx, 2);
    await new Promise((resolve) => setTimeout(resolve, 1300));
    expect(ctx.replans).toHaveLength(0);
  });

  it.each([
    ['the default rewind of 7 s', undefined, 754, 'Resume from 12:34', 747],
    ['a rewind of 0', 0, 754, 'Resume from 12:34', 754],
    ['a position before the rewind', undefined, 5, 'Resume from 0:05', 0],
  ])('applies the rewind setting: %s', async (_name, rewind, position, label, expected) => {
    if (rewind !== undefined) setResumeRewind(rewind);
    const ctx = await open();
    ctx.ends.progress = TIMED_OUT;
    await pauseAt(ctx, position);
    await noticeShown();
    // The label names where the viewer paused; the start is moved back like the resume prompt's.
    expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
    ctx.ends.progress = null;
    key(OK);
    await until(() => ctx.calls.start.length === 2);
    expect(ctx.calls.start[1]?.body.start_position).toBe(expected);
  });

  it.each([
    ['Play', PLAY],
    ['Play/Pause', PLAY_PAUSE],
  ])('the %s key continues too', async (_name, keyCode) => {
    const ctx = await timedOut();
    key(keyCode);
    await expectContinued(ctx, 2);
  });

  it('moves to Back with Down and leaves with Enter there', async () => {
    const ctx = await timedOut();
    await waitFor(() => expect(focusKey()).toBe('player-continue'));
    await pressKey(KEY.down);
    await waitFor(() => expect(focusKey()).toBe('player-back'));
    await pressKey(KEY.enter);
    expect(ctx.onExit).toHaveBeenCalledTimes(1);
    expect(ctx.calls.start).toHaveLength(1);
  });

  it('leaves on Back, and on OK on the Back button', async () => {
    const first = await timedOut();
    key(BACK);
    await waitFor(() => expect(first.onExit).toHaveBeenCalledTimes(1));
    expect(first.calls.start).toHaveLength(1);
    cleanup();
    await allStopped();
    server.resetHandlers();
    clearInstallationCache();

    const second = await timedOut();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(second.onExit).toHaveBeenCalledTimes(1);
    expect(second.calls.start).toHaveLength(1);
  });

  it('can continue after four paused timeouts in a row', async () => {
    const ctx = await timedOut();
    for (let n = 2; n <= 5; n += 1) {
      key(OK);
      await expectContinued(ctx, n);
      fireEvent.playing(ctx.video());
      ctx.ends.progress = TIMED_OUT;
      const before = ctx.progress.length;
      fakeVideo(ctx.video()).currentTime = 754;
      fakeVideo(ctx.video()).paused = true;
      fireEvent.pause(ctx.video());
      await until(() => ctx.progress.length > before);
      await noticeShown();
      ctx.ends.progress = null;
    }
    expect(ctx.calls.start).toHaveLength(5);
  });
});

describe('every other 410 stays an error', () => {
  it.each([
    ['reason admin', { status: 410, code: 'playback_session_ended', reason: 'admin' }],
    ['reason no_progress', { status: 410, code: 'playback_session_ended', reason: 'no_progress' }],
    ['no reason', { status: 410, code: 'playback_session_ended' }],
  ] as const)('keeps the session-ended view for %s', async (_name, answer) => {
    const ctx = await open();
    ctx.ends.progress = answer;
    await pauseAt(ctx, 754);
    await screen.findByText('The playback session has ended.');
    expect(screen.getByRole('alert')).toHaveClass('error');
    expect(screen.getByTestId('player-error-details')).toBeInTheDocument();
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Back']);
    expect(screen.queryByText(NOTICE)).toBeNull();
    key(PLAY);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(ctx.calls.start).toHaveLength(1);
  });
});
