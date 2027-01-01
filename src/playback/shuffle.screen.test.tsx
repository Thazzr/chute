// A shuffle on the real PlayerScreen: when its end screen comes, what each button asks the server,
// and what the viewer sees of the answers.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Session } from '../api/session';
import { account } from '../test/apiFixtures';
import { serveDetail } from '../test/detailFixtures';
import { firstEpisodeWatch, serveEndScreenReads } from '../test/endScreenFixtures';
import { fakeVideo, installFakeMedia } from '../test/fakeVideo';
import { KEY, pressKey } from '../test/keys';
import {
  ACCESS_TOKEN,
  allStopped,
  servePlayback,
  until,
  watchDetail,
} from '../test/playbackFixtures';
import { memoryStorage, renderWithSilo } from '../test/renderFlow';
import { serveSettings } from '../test/settingsFixtures';
import { film, serveShuffle, shuffleOf } from '../test/shuffleFixtures';
import { PlayerScreen } from './PlayerScreen';
import { clearInstallationCache } from './session/startSession';
import type { SleepTimer } from './sleepTimer';
import { recordAutoAdvance, resetStillWatchingStreak } from './upnext/stillWatching';

const server = setupServer();
/** The reads of a series' seasons, which a shuffle has no use for. */
let seasons: string[] = [];
server.events.on('request:start', ({ request }) => {
  if (request.url.includes('/seasons')) seasons.push(request.url);
});
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterAll(() => server.close());

let restoreMedia: () => void;
beforeEach(() => {
  window.localStorage.clear();
  seasons = [];
  resetStillWatchingStreak();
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

const SHUFFLE = { id: 'sh1', scopeTitle: 'Films' };

/** Plays `watch` (the movie m1) as the current title of a shuffle; only intervals are faked. */
async function mount(
  options: Parameters<typeof serveShuffle>[1] & {
    watch?: ReturnType<typeof watchDetail>;
    values?: Record<string, unknown>;
    /** The server does not know the settings contract. */
    noSettings?: boolean;
    automatic?: boolean;
    sleep?: SleepTimer;
  } = {},
) {
  const watch = options.watch ?? watchDetail();
  const calls = servePlayback(server, { watch });
  serveSettings(server, {
    values: options.values,
    ...(options.noSettings ? { capabilities: 'fail' as const } : {}),
  });
  serveEndScreenReads(server);
  const shuffles = serveShuffle(server, options);
  const session = new Session(memoryStorage());
  session.set({
    accessToken: ACCESS_TOKEN,
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  const onExit = vi.fn();
  const onEpisode = vi.fn();
  const view = renderWithSilo(
    <PlayerScreen
      contentId={watch.content_id}
      title={watch.title}
      intent={{ kind: 'beginning' }}
      shuffle={SHUFFLE}
      automatic={options.automatic}
      sleep={options.sleep}
      onExit={onExit}
      onEpisode={onEpisode}
    />,
    { session, cardPrefs: false },
  );
  await screen.findByTestId('player');
  const video = view.container.querySelector('video')!;
  const state = fakeVideo(video);
  state.duration = 5400;
  fireEvent.playing(video);
  await screen.findByLabelText('10 seconds back');
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const at = (seconds: number) => {
    state.currentTime = seconds;
    fireEvent.timeUpdate(video);
  };
  const end = () => {
    state.ended = true;
    state.currentTime = 5400;
    fireEvent.ended(video);
  };
  return { calls, shuffles, onExit, onEpisode, at, end };
}

const card = () => screen.queryByTestId('player-end');
const play = () => screen.getByTestId('player-end-play');
const pick = () => screen.getByTestId('player-end-pick');
const seconds = (ms: number) => act(() => void vi.advanceTimersByTime(ms * 1000));
const shows = (title: string) =>
  waitFor(() => expect(within(card()!).getByText(title)).toBeInTheDocument());
/** The card is up with this title and its first button has the focus. */
async function offers(title: string) {
  await shows(title);
  await waitFor(() => expect(play()).toHaveFocus());
}

describe('the end screen of a shuffle', () => {
  it('comes for a movie at the moment Show Next Up names, with what the server holds then', async () => {
    const { at, shuffles } = await mount();
    at(5369);
    expect(card()).toBeNull();
    expect(shuffles.asked).toEqual([]);
    shuffles.shuffle = shuffleOf(film('m1'), film('m9', { air_date: '2008-01-27', runtime: 45 }));
    at(5370);
    await offers('Film m9');
    expect(shuffles.asked).toEqual(['GET sh1']);
    expect(screen.getByRole('dialog', { name: 'Up next at random' })).toBeInTheDocument();
    expect(screen.getByTestId('player-end-chip')).toHaveTextContent(/^Shuffling Films$/);
    expect(screen.getByTestId('player-end-meta')).toHaveTextContent('January 27, 200845m');
    // A movie has no number in a series.
    expect(screen.queryByTestId('player-end-episode')).toBeNull();
  });

  it('with Show Next Up off comes at the end of the stream all the same, and not earlier', async () => {
    const { at, end, onExit } = await mount({ values: { 'playback.next_up_enabled': false } });
    at(5399);
    expect(card()).toBeNull();
    end();
    await offers('Film m2');
    expect(onExit).not.toHaveBeenCalled();
  });

  it('takes the place of the series for an episode: no episode buttons, no episode list, no season lists', async () => {
    const episode = film('x5', {
      type: 'episode',
      series_title: 'Other Show',
      season_number: 2,
      episode_number: 5,
      title: 'Pilot',
      poster_url: '/img/still-x5.png',
      backdrop_url: '/img/backdrop-x5.png',
      overview: 'Who did it.',
    });
    const { at } = await mount({
      watch: firstEpisodeWatch(),
      shuffle: shuffleOf(film('e11'), episode),
      values: { 'catalog.hide_unwatched_episode_overviews': true },
    });
    expect(screen.getByRole('button', { name: 'Info', hidden: true })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Episodes', hidden: true })).toBeNull();
    at(5380);
    await offers('Other Show');
    expect(screen.getByTestId('player-end-episode')).toHaveTextContent('Other ShowS2:E5');
    expect(screen.getByTestId('player-end-title')).toHaveTextContent('Pilot');
    expect(screen.getByTestId('player-end-still').querySelector('img')).toHaveAttribute(
      'src',
      expect.stringContaining('/img/still-x5.png'),
    );
    expect(screen.queryByTestId('player-end-overview')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Next episode', hidden: true })).toBeNull();
    expect(seasons).toEqual([]);
  });

  it('names an episode by its air date where its series asks for that, once', async () => {
    const match = film('x296', {
      type: 'episode',
      series_title: 'NBA',
      season_number: 2026,
      episode_number: 296,
      title: 'Bulls at Wizards',
      episode_labels: 'air_date',
      air_date: '2026-11-20',
      runtime: 45,
    });
    const { at } = await mount({ shuffle: shuffleOf(film('m1'), match) });
    at(5380);
    await offers('NBA');
    expect(screen.getByTestId('player-end-episode')).toHaveTextContent('NBANov 20, 2026');
    expect(screen.getByTestId('player-end-title')).toHaveTextContent('Bulls at Wizards');
    expect(screen.getByTestId('player-end-meta')).toHaveTextContent(/^45m$/);
  });

  it('covers the still of an unwatched episode with spoiler protection on, and never a movie’s picture', async () => {
    const { at } = await mount({
      shuffle: shuffleOf(film('m1'), film('x5', { type: 'episode', poster_url: '/img/x5.png' })),
      queue: [film('m3', { backdrop_url: '/img/m3.png', overview: 'A film.' })],
      values: {
        'catalog.hide_unwatched_episode_images': true,
        'catalog.hide_unwatched_episode_overviews': true,
      },
    });
    at(5380);
    expect(await screen.findByTestId('art-protected')).toBeInTheDocument();
    fireEvent.click(pick());
    await waitFor(() =>
      expect(screen.getByTestId('player-end-overview')).toHaveTextContent('A film.'),
    );
    expect(screen.queryByTestId('art-protected')).toBeNull();
  });
});

describe('Play Next Up in a shuffle', () => {
  it('moves the shuffle on once, however often it is pressed, and plays the title that is current then', async () => {
    const { at, shuffles, onEpisode, calls } = await mount();
    at(5380);
    await offers('Film m2');
    // The server has moved on to another title than the card shows.
    shuffles.shuffle = shuffleOf(film('m1'), film('m7'));
    fireEvent.click(play());
    fireEvent.click(play());
    await waitFor(() => expect(onEpisode).toHaveBeenCalled());
    expect(onEpisode.mock.calls).toEqual([
      [{ contentId: 'm7', title: 'Film m7', automatic: undefined, shuffle: SHUFFLE }],
    ]);
    expect(shuffles.asked).toEqual(['GET sh1', 'POST sh1/advance m1']);
    await until(() => calls.stop.length === 1);
  });

  it('is pressed by the countdown after the stream has ended, as an automatic start', async () => {
    const { end, shuffles, onEpisode } = await mount();
    end();
    await offers('Film m2');
    seconds(9);
    expect(shuffles.asked).toEqual(['GET sh1']);
    seconds(1);
    await waitFor(() =>
      expect(onEpisode).toHaveBeenCalledWith({
        contentId: 'm2',
        title: 'Film m2',
        automatic: true,
        shuffle: SHUFFLE,
      }),
    );
  });

  it('waits for the viewer once the still-watching limit is reached', async () => {
    window.localStorage.setItem('chute.settings.stillWatchingThreshold', '1');
    recordAutoAdvance();
    const { end, shuffles } = await mount({ automatic: true });
    end();
    await offers('Film m2');
    expect(screen.queryByTestId('player-end-countdown')).toBeNull();
    seconds(60);
    expect(shuffles.asked).toEqual(['GET sh1']);
  });

  it('waits for the viewer with the sleep timer at the end of the film', async () => {
    const { end, shuffles } = await mount({ sleep: 'end' });
    end();
    await offers('Film m2');
    expect(screen.queryByTestId('player-end-countdown')).toBeNull();
    seconds(60);
    expect(shuffles.asked).toEqual(['GET sh1']);
  });

  it('says so when it fails, asks no second time by itself, and works on the next press', async () => {
    const { end, shuffles, onEpisode } = await mount();
    end();
    await offers('Film m2');
    shuffles.failing = 500;
    seconds(10);
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't continue the shuffle.");
    expect(screen.queryByTestId('player-end-countdown')).toBeNull();
    expect(screen.getByTestId('player-end-title')).toHaveTextContent('Film m2');
    seconds(60);
    expect(shuffles.asked).toEqual(['GET sh1', 'POST sh1/advance m1']);
    shuffles.failing = null;
    fireEvent.click(play());
    await waitFor(() => expect(onEpisode).toHaveBeenCalledTimes(1));
  });

  it('starts nothing any more once the viewer has left', async () => {
    const { at, shuffles, onEpisode } = await mount();
    at(5380);
    await offers('Film m2');
    fireEvent.click(play());
    cleanup();
    await until(() => shuffles.asked.includes('POST sh1/advance m1'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(onEpisode).not.toHaveBeenCalled();
  });
});

describe('Pick Another', () => {
  it('is beside Play, shows another title, keeps the focus and starts the countdown over', async () => {
    const { end, shuffles, onEpisode } = await mount();
    end();
    await offers('Film m2');
    seconds(7);
    expect(screen.getByTestId('player-end-startsin')).toHaveTextContent('Starts in 3s');
    await pressKey(KEY.right);
    expect(pick()).toHaveFocus();
    await pressKey(KEY.enter);
    await shows('Film m3');
    expect(pick()).toHaveFocus();
    expect(screen.getByTestId('player-end-startsin')).toHaveTextContent('Starts in 10s');
    expect(shuffles.asked).toEqual(['GET sh1', 'POST sh1/skip m2']);
    seconds(9);
    expect(onEpisode).not.toHaveBeenCalled();
    seconds(1);
    await waitFor(() => expect(onEpisode).toHaveBeenCalledTimes(1));
    expect(onEpisode.mock.calls[0]![0]).toMatchObject({ contentId: 'm3' });
  });

  it('before the end lets the count go on, and the title picked starts with the end', async () => {
    const { at, end, onEpisode } = await mount();
    at(5380);
    await offers('Film m2');
    at(5385);
    fireEvent.click(pick());
    await shows('Film m3');
    expect(screen.getByTestId('player-end-startsin')).toHaveTextContent('Starts in 15s');
    end();
    await waitFor(() => expect(onEpisode).toHaveBeenCalledTimes(1));
    expect(onEpisode.mock.calls[0]![0]).toMatchObject({ contentId: 'm3', automatic: true });
  });

  it('keeps the title and says so when it fails; the next press picks', async () => {
    const { at, shuffles } = await mount();
    at(5380);
    await offers('Film m2');
    shuffles.failing = 500;
    fireEvent.click(pick());
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't pick another.");
    expect(screen.getByTestId('player-end-title')).toHaveTextContent('Film m2');
    shuffles.failing = null;
    fireEvent.click(pick());
    await shows('Film m3');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('a read that is still under way', () => {
  it('does not bring back the title that was skipped meanwhile', async () => {
    const { at, end, shuffles } = await mount();
    at(5380);
    await offers('Film m2');
    fireEvent.click(screen.getByTestId('player-end-mini'));
    let release!: () => void;
    shuffles.held = new Promise((resolve) => (release = resolve));
    end();
    await offers('Film m2');
    await until(() => shuffles.asked.length === 2);
    fireEvent.click(pick());
    await shows('Film m3');
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await shows('Film m3');
  });
});

describe('the card of the next title', () => {
  it.each([
    ['Pick Another', [KEY.right], 'player-end-pick'],
    ['Stop shuffling', [KEY.down, KEY.right], 'player-end-stop'],
  ])('starts on Play Next Up, though the one before was left on %s', async (_, keys, left) => {
    const first = await mount();
    first.end();
    await offers('Film m2');
    for (const key of keys) await pressKey(key);
    expect(screen.getByTestId(left)).toHaveFocus();
    seconds(10);
    await waitFor(() => expect(first.onEpisode).toHaveBeenCalledTimes(1));
    // The next player takes this one's place, and nobody presses a key while it plays.
    cleanup();
    (await mount()).end();
    await offers('Film m2');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(play()).toHaveFocus();
  });
});

describe('leaving a shuffle', () => {
  it('Stop shuffling, beside the switch, deletes the shuffle and leaves', async () => {
    const { at, shuffles, onExit } = await mount();
    at(5380);
    await offers('Film m2');
    await pressKey(KEY.down);
    await pressKey(KEY.right);
    expect(screen.getByTestId('player-end-stop')).toHaveFocus();
    // From the second button of a row Up and Down go on as from the first.
    await pressKey(KEY.up);
    expect(play()).toHaveFocus();
    await pressKey(KEY.right);
    await pressKey(KEY.down);
    expect(screen.getByTestId('player-end-autoplay')).toHaveFocus();
    await pressKey(KEY.right);
    await pressKey(KEY.enter);
    expect(onExit).toHaveBeenCalledTimes(1);
    await until(() => shuffles.asked.length === 2);
    expect(shuffles.asked).toEqual(['GET sh1', 'DELETE sh1']);
  });

  it('Down from Play reaches Stop shuffling where the server does not know the switch', async () => {
    const { at } = await mount({ noSettings: true });
    at(5380);
    await offers('Film m2');
    expect(screen.queryByTestId('player-end-autoplay')).toBeNull();
    await pressKey(KEY.down);
    expect(screen.getByTestId('player-end-stop')).toHaveFocus();
  });

  it('Back leaves the shuffle on the server', async () => {
    const { at, shuffles, onExit, calls } = await mount();
    at(5380);
    await offers('Film m2');
    await pressKey(KEY.back);
    expect(onExit).toHaveBeenCalledTimes(1);
    await until(() => calls.stop.length === 1);
    expect(shuffles.asked).toEqual(['GET sh1']);
  });
});

describe('when nothing else can play', () => {
  const finished = async () => {
    await waitFor(() => expect(screen.getByTestId('player-end-back')).toHaveFocus());
    expect(screen.getByRole('dialog', { name: 'Finished' })).toBeInTheDocument();
    expect(screen.queryByTestId('player-end-play')).toBeNull();
    expect(screen.queryByTestId('player-end-pick')).toBeNull();
    expect(screen.queryByTestId('player-end-stop')).toBeNull();
  };

  it('says Finished for a scope whose one title has just played', async () => {
    const { end, onEpisode } = await mount({ shuffle: shuffleOf(film('m1'), film('m1')) });
    end();
    await finished();
    expect(screen.getByText("You've finished Film m1")).toBeInTheDocument();
    seconds(60);
    expect(onEpisode).not.toHaveBeenCalled();
  });

  it.each([null, 409])(
    'skips series recommendations when an episode ends a shuffle (error: %s)',
    async (error) => {
      const { similar } = serveDetail(server);
      const episode = film('e11', { type: 'episode', series_title: 'A Show' });
      const { end, shuffles } = await mount({
        watch: firstEpisodeWatch(),
        shuffle: shuffleOf(episode, episode),
      });
      shuffles.failing = error;
      end();
      await finished();
      await waitFor(() => expect(screen.queryByTestId('row-skeleton')).toBeNull());
      expect(similar).toEqual([]);
    },
  );

  it('takes the server’s word over the title read before, but keeps it when the read merely fails', async () => {
    const { at, end, shuffles } = await mount();
    at(5380);
    await offers('Film m2');
    fireEvent.click(screen.getByTestId('player-end-mini'));
    shuffles.failing = 500;
    end();
    await until(() => shuffles.asked.length === 2);
    await offers('Film m2');
    cleanup();

    const again = await mount();
    again.at(5380);
    await offers('Film m2');
    fireEvent.click(screen.getByTestId('player-end-mini'));
    again.shuffles.failing = 409;
    again.end();
    await finished();
    expect(screen.getByText('End of playback')).toBeInTheDocument();
  });
});
