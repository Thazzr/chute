// The control channel on the real PlayerScreen: a server message over the picture (also over a
// paused player and the end screen, without taking the focus) and the screens an administrator's
// stop leads to.
import { useEffect, useState } from 'react';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { components } from '../api/generated/schema';
import { Session } from '../api/session';
import { BASE_URL, account } from '../test/apiFixtures';
import { episodeOf, seasonOf } from '../test/detailFixtures';
import { fakeVideo, installFakeMedia } from '../test/fakeVideo';
import { FakeSocket } from '../test/fakeSocket';
import { KEY } from '../test/keys';
import { serveOnDeck } from '../test/onDeckFixtures';
import {
  ACCESS_TOKEN,
  SESSION_ID,
  playableDecision,
  playbackPlan,
  servePlayback,
  until,
  watchDetail,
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
  restoreMedia();
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 30));
  server.resetHandlers();
});

const focused = () => document.activeElement;
const focusKey = () => document.activeElement?.getAttribute('data-focus-key');

async function mount(options: { episode?: boolean; lang?: 'en' | 'de' } = {}) {
  const watch: S['WatchDetail'] = options.episode
    ? watchDetail({
        content_id: 'e11',
        type: 'episode',
        series_id: 'ser1',
        series_title: 'A Show',
        season_number: 1,
        episode_number: 1,
        title: 'Episode 1.1',
      })
    : watchDetail();
  servePlayback(server, { watch, start: [playableDecision(playbackPlan())] });
  serveSettings(server);
  serveOnDeck(server);
  server.use(
    http.get(`${BASE_URL}/api/v2/catalog/series/*`, ({ request }) => {
      const match = /\/seasons(?:\/(\d+)\/episodes)?$/.exec(new URL(request.url).pathname);
      if (!match) return new HttpResponse(null, { status: 404 });
      if (match[1] === undefined) return HttpResponse.json({ items: [seasonOf(1)] });
      return HttpResponse.json({ items: [episodeOf(1, 1), episodeOf(1, 2)] });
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
  // A host that renders again hands the player a new `onExit` each time.
  function Host() {
    const [generation, render] = useState(0);
    useEffect(() => {
      const again = () => render((n) => n + 1);
      window.addEventListener('host-render', again);
      return () => window.removeEventListener('host-render', again);
    }, []);
    return (
      <PlayerScreen
        contentId={watch.content_id}
        title={watch.title}
        intent={{ kind: 'beginning', quality: '720p' }}
        onExit={() => onExit(generation)}
        onEpisode={vi.fn()}
      />
    );
  }
  const view = renderWithSilo(<Host />, { session, cardPrefs: false, lang: options.lang });
  await screen.findByTestId('player');
  const video = view.container.querySelector('video')!;
  const state = fakeVideo(video);
  state.duration = 5400;
  fireEvent.playing(video);
  await screen.findByTestId('player-osd');
  await until(() => FakeSocket.instances.length === 1);
  const socket = FakeSocket.last();
  act(() => socket.open());
  return { socket, video, state, onExit, view };
}

type Ctx = Awaited<ReturnType<typeof mount>>;

const send = (ctx: Ctx, name: string, extra: Record<string, unknown> = {}) =>
  act(() =>
    ctx.socket.receive({
      type: 'command',
      command_id: `c-${Math.random()}`,
      session_id: SESSION_ID,
      name,
      payload: {},
      ...extra,
    }),
  );

const resultsOf = (ctx: Ctx) => ctx.socket.frames().filter((frame) => frame.type === 'result');

describe('a message over the player', () => {
  it('shows the card with the server text and answers the command', async () => {
    const ctx = await mount();
    send(ctx, 'display_message', { payload: { title: 'Heads up', message: 'Dinner is ready' } });
    const card = await screen.findByTestId('server-notice');
    expect(card).toHaveTextContent('Heads up');
    expect(card).toHaveTextContent('Dinner is ready');
    expect(card).toHaveAttribute('data-tone', 'info');
    expect(card).toHaveAttribute('data-visible', 'true');
    await waitFor(() => expect(resultsOf(ctx)).toHaveLength(1));
    expect(resultsOf(ctx)[0]).toMatchObject({ status: 'completed' });
  });

  it('uses the fallback texts in German', async () => {
    const ctx = await mount({ lang: 'de' });
    send(ctx, 'server_restarting');
    const card = await screen.findByTestId('server-notice');
    expect(card).toHaveTextContent('Server wird neu gestartet');
    expect(card).toHaveTextContent(
      'Die Wiedergabe kann bald enden, während der Server neu startet.',
    );
    expect(card).toHaveAttribute('data-tone', 'warning');
  });

  it('goes 8 s after it came', async () => {
    const ctx = await mount();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      send(ctx, 'display_message', { payload: { message: 'Hello' } });
      const card = screen.getByTestId('server-notice');
      expect(card).toHaveAttribute('data-visible', 'true');
      act(() => void vi.advanceTimersByTime(7_999));
      expect(card).toHaveAttribute('data-visible', 'true');
      act(() => void vi.advanceTimersByTime(1));
      expect(card).toHaveAttribute('data-visible', 'false');
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows over a paused player, takes no focus and does not touch playback', async () => {
    const ctx = await mount();
    ctx.state.paused = true;
    fireEvent.pause(ctx.video);
    await screen.findByLabelText('Play');
    const before = focused();
    ctx.state.play.mockClear();
    ctx.state.pause.mockClear();
    send(ctx, 'display_message', { payload: { message: 'Hello' } });
    expect(await screen.findByTestId('server-notice')).toHaveTextContent('Hello');
    expect(focused()).toBe(before);
    expect(ctx.state.play).not.toHaveBeenCalled();
    expect(ctx.state.pause).not.toHaveBeenCalled();
  });

  it('shows over the end screen, above it, and leaves the focus where it was', async () => {
    const ctx = await mount({ episode: true });
    ctx.state.currentTime = 5370;
    fireEvent.timeUpdate(ctx.video);
    const end = await screen.findByTestId('player-end');
    const before = focused();
    const key = focusKey();
    send(ctx, 'server_shutting_down');
    const card = await screen.findByTestId('server-notice');
    expect(card).toHaveTextContent('Server shutting down');
    // Later in the document than the end screen: drawn above it.
    expect(end.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(focused()).toBe(before);
    expect(focusKey()).toBe(key);
  });
});

describe('an administrator controls the playback', () => {
  it('pauses the picture and the bar follows', async () => {
    const ctx = await mount();
    send(ctx, 'pause', { issued_by: { kind: 'admin' } });
    await screen.findByLabelText('Play');
    expect(ctx.state.pause).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('player-osd')).toHaveAttribute('data-visible', 'true');
  });

  it('resumes it', async () => {
    const ctx = await mount();
    send(ctx, 'pause');
    await screen.findByLabelText('Play');
    send(ctx, 'unpause');
    await waitFor(() => expect(ctx.state.play).toHaveBeenCalledTimes(1));
    // The element answers a play() with its `playing` event, as it does after the remote's key.
    fireEvent.playing(ctx.video);
    await screen.findByLabelText('Pause');
  });
});

describe('the screen after a server stop', () => {
  const heading = () => screen.getByRole('heading', { level: 1 });

  it('an administrator with a title and a message: both, and Back focused', async () => {
    const ctx = await mount();
    send(ctx, 'stop', {
      issued_by: { kind: 'admin' },
      payload: { title: 'Maintenance', message: 'Back in an hour' },
    });
    await screen.findByTestId('player-server-ended');
    expect(heading()).toHaveTextContent('Maintenance');
    expect(screen.getByRole('alert')).toHaveTextContent('Back in an hour');
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Back']);
    await waitFor(() => expect(focusKey()).toBe('player-back'));
    expect(screen.queryByTestId('player-error')).toBeNull();
    expect(screen.queryByTestId('player')).toBeNull();
  });

  it('an administrator without a message: the heading for administrators, nothing under it', async () => {
    const ctx = await mount();
    send(ctx, 'terminate', { issued_by: { kind: 'admin' } });
    await screen.findByTestId('player-server-ended');
    expect(heading()).toHaveTextContent('An administrator ended this playback session.');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(ctx.onExit).not.toHaveBeenCalled();
  });

  it('shows the administrator heading in German', async () => {
    const ctx = await mount({ lang: 'de' });
    send(ctx, 'stop', { issued_by: { kind: 'admin' } });
    await screen.findByTestId('player-server-ended');
    expect(heading()).toHaveTextContent('Ein Administrator hat diese Wiedergabesitzung beendet.');
    expect(screen.getByRole('button')).toHaveTextContent('Zurück');
  });

  it('another sender with a reason: the neutral heading and the reason as the message', async () => {
    const ctx = await mount();
    send(ctx, 'stop', { reason: ' Quota reached ' });
    await screen.findByTestId('player-server-ended');
    expect(heading()).toHaveTextContent('Playback ended');
    expect(screen.getByRole('alert')).toHaveTextContent('Quota reached');
  });

  it('another sender without a message leaves the player as Back does', async () => {
    const ctx = await mount();
    send(ctx, 'stop');
    await waitFor(() => expect(ctx.onExit).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('player-server-ended')).toBeNull();
    expect(ctx.state.pause).not.toHaveBeenCalled();
  });

  it('leaves once through the latest onExit, also when the host renders again around the end', async () => {
    const ctx = await mount();
    act(() => void window.dispatchEvent(new Event('host-render')));
    send(ctx, 'stop');
    await waitFor(() => expect(ctx.onExit).toHaveBeenCalledTimes(1));
    expect(ctx.onExit).toHaveBeenCalledWith(1);
    act(() => void window.dispatchEvent(new Event('host-render')));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(ctx.onExit).toHaveBeenCalledTimes(1);
  });

  it('a payload title without a message and without an administrator still leaves silently', async () => {
    const ctx = await mount();
    send(ctx, 'stop', { payload: { title: 'Goodbye' } });
    await waitFor(() => expect(ctx.onExit).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('player-server-ended')).toBeNull();
  });

  it('OK on Back leaves, once', async () => {
    const ctx = await mount();
    send(ctx, 'stop', { payload: { message: 'Bye' } });
    await screen.findByTestId('player-server-ended');
    await waitFor(() => expect(focusKey()).toBe('player-back'));
    fireEvent.keyDown(window, { keyCode: KEY.enter });
    await waitFor(() => expect(ctx.onExit).toHaveBeenCalledTimes(1));
  });

  it('the Back key leaves too', async () => {
    const ctx = await mount();
    send(ctx, 'stop', { payload: { message: 'Bye' } });
    await screen.findByTestId('player-server-ended');
    fireEvent.keyDown(window, { keyCode: KEY.back });
    await waitFor(() => expect(ctx.onExit).toHaveBeenCalledTimes(1));
  });
});
