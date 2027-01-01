// The end screen, and when it comes, on the real PlayerScreen: the markers of the watch data, the
// position the video reports, the profile's settings, the keys. The session loads with real timers
// (MSW needs them); the intervals of the countdowns are faked afterwards.
import { useEffect, useState } from 'react';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { components } from '../../api/generated/schema';
import { Session } from '../../api/session';
import { BASE_URL, account, problemResponse } from '../../test/apiFixtures';
import { episodeOf, rollup, seasonOf } from '../../test/detailFixtures';
import { fakeVideo, installFakeMedia } from '../../test/fakeVideo';
import { catalogItem } from '../../test/flowFixtures';
import { KEY, pressKey } from '../../test/keys';
import { onDeckEpisode, serveOnDeck, type OnDeckEntry } from '../../test/onDeckFixtures';
import {
  ACCESS_TOKEN,
  SESSION_ID,
  allStopped,
  playableDecision,
  playbackCapabilities,
  playbackPlan,
  servePlayback,
  until,
  watchDetail,
  watchUserData,
  watchVersion,
} from '../../test/playbackFixtures';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
import { serveSettings } from '../../test/settingsFixtures';
import { holdAnswers, spoilerValues } from '../../test/spoilerFixtures';
import { PORTRAIT_HASH, stubCanvas } from '../../test/thumbhashFixtures';
import { PlayerScreen } from '../PlayerScreen';
import { clearInstallationCache } from '../session/startSession';
import type { SleepTimer } from '../sleepTimer';
import { isStillWatchingGated, recordAutoAdvance, resetStillWatchingStreak } from './stillWatching';

type S = components['schemas'];

const server = setupServer(
  http.get(`${BASE_URL}/api/v2/subtitles/providers/status`, () =>
    problemResponse('not_found', 404),
  ),
);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterAll(() => server.close());

let restoreMedia: () => void;
const onTestEnd: (() => void)[] = [];
beforeEach(() => {
  window.localStorage.clear();
  resetStillWatchingStreak();
  clearInstallationCache();
  restoreMedia = installFakeMedia();
});
afterEach(async () => {
  for (const undo of onTestEnd.splice(0)) undo();
  vi.useRealTimers();
  restoreMedia();
  cleanup();
  await allStopped();
  server.resetHandlers();
});

const key = (keyCode: number) => fireEvent.keyDown(window, { keyCode });
const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

/** 5400 s long, the credits run to the end. */
const CREDITS = { start_seconds: 5100, end_seconds: 5400 } as const;

const episodeWatch = (
  season: number,
  episode: number,
  markers: Partial<Pick<S['WatchFileVersion'], 'credits' | 'preview'>> = {},
) =>
  watchDetail({
    content_id: `e${season}${episode}`,
    type: 'episode',
    series_id: 'ser1',
    series_title: 'A Show',
    season_number: season,
    episode_number: episode,
    title: `Episode ${season}.${episode}`,
    versions: [watchVersion({ ...markers })],
  });

interface Options {
  watch?: S['WatchDetail'];
  /** The episodes of season 1, and of season 2 when the series continues. */
  episodes?: S['Episode'][];
  nextSeason?: S['Episode'][];
  values?: Record<string, unknown>;
  /** Further settings-server options (the manifest revision, a failing read). */
  settings?: Omit<Parameters<typeof serveSettings>[1] & object, 'values'>;
  onDeck?: OnDeckEntry[];
  holdList?: Promise<void>;
  similar?: S['CatalogItem'][] | 'fail';
  holdSimilar?: Promise<void>;
  onOpenDetail?: (itemId: string) => void;
  /** The season's episode list is not found: there are no neighbours to read. */
  noEpisodes?: boolean;
  /** The season's episode list waits for this before it answers. */
  holdEpisodes?: Promise<void>;
  /** The player was opened by an automatic start. */
  automatic?: boolean;
  /** The sleep timer the title before left running. */
  sleep?: SleepTimer;
  /** The settings answer is awaited before the profile's skip label appears (always, here). */
  threshold?: string;
  /** The playback plan of the episode. */
  plan?: S['PlaybackPlan'];
  /** The title resumes here: the player starts there with no prompt. */
  resumeAt?: number;
  /** The first frame has not played when the mount returns (its metadata and data are in). */
  beforeFirstFrame?: boolean;
  /** The button an OK keydown presses before the player's own key handling sees that keydown. */
  pressedOn?: string;
}

const STILLS = [
  episodeOf(1, 1, { still_url: '/img/still-11.png' }),
  episodeOf(1, 2, { still_url: '/img/still-12.png', air_date: '2008-01-27' }),
];

async function mount(options: Options = {}) {
  const base = options.watch ?? episodeWatch(1, 1);
  const watch =
    options.resumeAt === undefined
      ? base
      : {
          ...base,
          user_data: watchUserData({ position_seconds: options.resumeAt, duration_seconds: 5400 }),
        };
  const calls = servePlayback(server, {
    start: [playableDecision(options.plan ?? playbackPlan())],
    watch,
    capabilities: playbackCapabilities({
      features: ['playback_plan_v3', 'sequenced_progress_v1'],
    }),
  });
  const settings = serveSettings(server, { ...options.settings, values: options.values });
  const deck = serveOnDeck(server, { entries: options.onDeck, list: options.holdList });
  const similar: string[] = [];
  server.use(
    http.get(`${BASE_URL}/api/v2/recommendations/similar/:id`, async ({ params }) => {
      similar.push(String(params.id));
      await options.holdSimilar;
      if (options.similar === 'fail') return problemResponse('failed', 500);
      return HttpResponse.json({ items: options.similar ?? [] });
    }),
    http.get(`${BASE_URL}/api/v2/catalog/series/*`, ({ request }) => {
      const path = new URL(request.url).pathname;
      const match = /\/seasons(?:\/(\d+)\/episodes)?$/.exec(path);
      if (!match) return new HttpResponse(null, { status: 404 });
      if (match[1] === undefined) {
        const items = options.nextSeason ? [seasonOf(1), seasonOf(2)] : [seasonOf(1)];
        return HttpResponse.json({ items });
      }
      if (match[1] === '2') return HttpResponse.json({ items: options.nextSeason });
      if (options.holdEpisodes)
        return options.holdEpisodes.then(() =>
          HttpResponse.json({ items: options.episodes ?? STILLS }),
        );
      if (options.noEpisodes) return new HttpResponse(null, { status: 404 });
      return HttpResponse.json({ items: options.episodes ?? STILLS });
    }),
  );
  if (options.threshold)
    window.localStorage.setItem('chute.settings.stillWatchingThreshold', options.threshold);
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
        intent={options.resumeAt === undefined ? undefined : { kind: 'resume' }}
        onExit={() => onExit(generation)}
        onOpenDetail={options.onOpenDetail}
        onEpisode={onEpisode}
        automatic={options.automatic}
        sleep={options.sleep}
      />
    );
  }
  const view = renderWithSilo(<Host />, { session, cardPrefs: false });
  if (options.pressedOn) {
    // Registered before the player's own key listener: the end screen's button acts on the
    // keydown and React renders it (effects included) before the next listener gets the same
    // event. A browser does that between two listeners of a real event (it runs the microtasks
    // there); jsdom, dispatching from a script, does not, so the test does it by hand.
    const testId = options.pressedOn;
    const press = (e: KeyboardEvent) => {
      if (e.keyCode === KEY.enter) act(() => screen.queryByTestId(testId)?.click());
    };
    window.addEventListener('keydown', press);
    onTestEnd.push(() => window.removeEventListener('keydown', press));
  }
  await screen.findByTestId('player');
  const video = view.container.querySelector('video')!;
  const state = fakeVideo(video);
  state.duration = 5400;
  fireEvent.loadedMetadata(video);
  if (options.beforeFirstFrame) fireEvent.loadedData(video);
  else fireEvent.playing(video);
  await screen.findByLabelText('10 seconds back');
  // The neighbours are in once an episode has the button of its neighbour: Next for the first
  // episode of the two, Previous for the last.
  if (watch.type === 'episode' && !options.noEpisodes && !options.holdEpisodes) {
    const name = watch.episode_number === 1 ? 'Next episode' : 'Previous episode';
    await screen.findByRole('button', { name, hidden: true });
  }
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] });
  const at = (seconds: number) => {
    state.currentTime = seconds;
    fireEvent.timeUpdate(video);
  };
  return { calls, deck, similar, settings, video, state, onExit, onEpisode, at, view };
}

const endScreen = () => screen.queryByTestId('player-end');
const similarKey = ['detail', 'similar', BASE_URL, 'p1', 'ser1'];

describe('the end screen', () => {
  it('comes up 30 s before the end over the playing picture, and not a second earlier', async () => {
    const { at, state } = await mount();
    at(5369);
    expect(endScreen()).toBeNull();
    const osd = screen.getByTestId('player-osd');
    key(KEY.up);
    expect(osd).toHaveAttribute('data-visible', 'true');
    at(5370);
    expect(endScreen()).not.toBeNull();
    expect(screen.getByTestId('player-end-episode')).toHaveTextContent('A Show');
    expect(screen.getByTestId('player-end-code')).toHaveTextContent('S1:E2');
    expect(screen.getByTestId('player-end-title')).toHaveTextContent('Episode 1.2');
    expect(screen.getByTestId('player-end-startsin')).toHaveTextContent('Starts in 30s');
    // The video keeps playing underneath, and the bar has given way.
    expect(state.pause).not.toHaveBeenCalled();
    expect(osd).toHaveAttribute('data-visible', 'false');
  });

  it('counts down with the playhead and starts the next episode at the end without waiting for the row', async () => {
    const { gate, release } = holdAnswers();
    const { at, video, state, onEpisode, deck } = await mount({
      episodes: [...STILLS, episodeOf(1, 3)],
      onDeck: [{ ...onDeckEpisode('x2'), holdDetail: gate }],
    });
    at(5375);
    expect(screen.getByTestId('player-end-startsin')).toHaveTextContent('Starts in 25s');
    await until(() => deck.details.includes('x2'));
    at(5390);
    // The picture stands still from here on, and so does the count.
    advance(30_000);
    expect(screen.getByTestId('player-end-startsin')).toHaveTextContent('Starts in 10s');
    expect(onEpisode).not.toHaveBeenCalled();
    endStream(video, state);
    expect(onEpisode).toHaveBeenCalledTimes(1);
    expect(onEpisode).toHaveBeenCalledWith({
      contentId: 'e12',
      title: 'Episode 1.2',
      automatic: true,
    });
    await release();
  });

  it('counts to the length the stream has now, where the plan names none', async () => {
    const plan = playbackPlan();
    const { at, state } = await mount({
      plan: { ...plan, source: { ...plan.source, duration_seconds: undefined } },
    });
    const startsIn = () => screen.getByTestId('player-end-startsin');
    at(5380);
    expect(startsIn()).toHaveTextContent('Starts in 20s');
    state.duration = 5410;
    at(5381);
    advance(1000);
    expect(startsIn()).toHaveTextContent('Starts in 29s');
    // Longer than Show Next Up's 30 s from here: the end screen stays, and so does the count.
    state.duration = 5500;
    at(5382);
    advance(1000);
    expect(startsIn()).toHaveTextContent('Starts in 118s');
  });

  it('is entered on the end of the stream when the 30 s were missed', async () => {
    const { at, video, state } = await mount();
    at(100);
    expect(endScreen()).toBeNull();
    state.ended = true;
    fireEvent.ended(video);
    await waitFor(() => expect(endScreen()).not.toBeNull());
    expect(screen.getByTestId('player-end-startsin')).toHaveTextContent('Starts in 10s');
  });

  it('is never entered by a movie: its end closes the player', async () => {
    const { at, video, state, onExit, similar } = await mount({ watch: watchDetail() });
    at(5390);
    expect(endScreen()).toBeNull();
    state.ended = true;
    fireEvent.ended(video);
    await waitFor(() => expect(onExit).toHaveBeenCalledTimes(1));
    expect(endScreen()).toBeNull();
    expect(similar).toEqual([]);
  });

  it.each(['empty', 'failed'])(
    'hides cached recommendations after an empty or failed refresh (%s)',
    async (result) => {
      const { gate, release } = holdAnswers();
      const { at, similar, view } = await mount({
        watch: episodeWatch(1, 2),
        similar: result === 'failed' ? 'fail' : [],
        holdSimilar: gate,
      });
      vi.useRealTimers();
      view.queryClient.setQueryData(similarKey, [catalogItem()]);
      at(5380);
      await waitFor(() => expect(similar).toEqual(['ser1']));
      await release();
      const finished = await screen.findByTestId('player-end-finished');
      expect(screen.getByText("You've finished A Show")).toBeInTheDocument();
      expect(within(finished).getByRole('button')).toHaveFocus();
      expect(screen.queryByTestId('row-skeleton')).toBeNull();
      expect(screen.queryByRole('region', { name: /More like this/i })).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
    },
  );

  it.each(['back', 'mini'])('keeps focus on %s when More like this arrives late', async (focus) => {
    const list = holdAnswers();
    const titles = holdAnswers();
    const { at, similar } = await mount({
      watch: episodeWatch(1, 2),
      onDeck: [onDeckEpisode('x1', { series_id: 'ser1' })],
      holdList: list.gate,
      similar: [
        catalogItem({ content_id: 'ser1', type: 'series', title: 'A Show' }),
        catalogItem({ content_id: 'ser2', type: 'series', title: 'Another Show' }),
        catalogItem({ content_id: 'ser2', type: 'series', title: 'Duplicate' }),
        catalogItem({ content_id: 'e21', type: 'episode', title: 'Pilot' }),
      ],
      holdSimilar: titles.gate,
    });
    vi.useRealTimers();
    at(5380);
    await waitFor(() => expect(screen.getByTestId('player-end-back')).toHaveFocus());
    expect(similar).toEqual([]);
    await list.release();
    await waitFor(() => expect(similar).toEqual(['ser1']));
    if (focus === 'mini') await pressKey(KEY.left);
    const control = screen.getByTestId(`player-end-${focus}`);
    expect(control).toHaveFocus();
    await titles.release();
    const row = await screen.findByRole('region', { name: /More like this/i });
    expect(within(row).getByRole('button')).toHaveTextContent('Another Show');
    expect(control).toHaveFocus();
  });

  it('waits for the last On Deck detail and skips recommendations when it gives another choice', async () => {
    const { gate, release } = holdAnswers();
    const { at, deck, similar } = await mount({
      watch: episodeWatch(1, 2),
      onDeck: [{ ...onDeckEpisode('x2'), holdDetail: gate }],
    });
    at(5380);
    await until(() => deck.details.includes('x2'));
    await release();
    expect(await screen.findByRole('region', { name: /On Deck/i })).toHaveTextContent('Show x2');
    expect(similar).toEqual([]);
  });

  it('shows the finished state, not a skeleton for good, when the season list cannot be read', async () => {
    const { at } = await mount({ noEpisodes: true });
    at(5380);
    await waitFor(() => expect(screen.getByTestId('player-end-finished')).toBeInTheDocument());
    expect(screen.queryByTestId('player-end-loading')).toBeNull();
  });

  it.each([
    ['before the end, and counts what is left', false, 'Starts in 15s'],
    ['after the end, and counts 10 s', true, 'Starts in 10s'],
  ])('waits behind a skeleton for season lists that come %s', async (_case, afterTheEnd, count) => {
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { at, video, state, similar } = await mount({ holdEpisodes: hold });
    at(5380);
    expect(screen.getByTestId('player-end-loading')).toBeInTheDocument();
    expect(screen.queryByTestId('player-end-finished')).toBeNull();
    at(5385);
    if (afterTheEnd) endStream(video, state);
    advance(30_000);
    await waitFor(() => expect(screen.queryByTestId('row-skeleton')).toBeNull());
    release();
    await waitFor(() => expect(screen.getByTestId('player-end-play')).toBeInTheDocument());
    expect(screen.queryByTestId('player-end-loading')).toBeNull();
    expect(screen.getByTestId('player-end-startsin')).toHaveTextContent(count);
    expect(similar).toEqual([]);
  });

  it('has the keys: OK is Play now (not a pause), and the picture is not clickable through it', async () => {
    vi.useRealTimers();
    const { at, state, onEpisode } = await mount();
    vi.useRealTimers();
    at(5380);
    await waitFor(() => expect(screen.getByTestId('player-end-play')).toHaveFocus());
    fireEvent.click(screen.getByTestId('player-end'));
    expect(state.pause).not.toHaveBeenCalled();
    await pressKey(KEY.enter);
    expect(onEpisode).toHaveBeenCalledWith({ contentId: 'e12', title: 'Episode 1.2' });
    expect(state.pause).not.toHaveBeenCalled();
    expect(state.play).not.toHaveBeenCalled();
  });

  it('Back and the close button stop the session and leave the player', async () => {
    const first = await mount();
    first.at(5380);
    await waitFor(() => expect(screen.getByTestId('player-end-play')).toHaveFocus());
    vi.useRealTimers();
    fireEvent.keyDown(window, { keyCode: KEY.back });
    expect(first.onExit).toHaveBeenCalledTimes(1);
    await until(() => first.calls.stop.length === 1);
    cleanup();

    const second = await mount();
    vi.useRealTimers();
    second.at(5380);
    await waitFor(() => expect(screen.getByTestId('player-end-play')).toHaveFocus());
    fireEvent.click(screen.getByTestId('player-end-close'));
    expect(second.onExit).toHaveBeenCalledTimes(1);
  });

  it('offers the next three playable episodes after the featured one when On Deck comes back empty', async () => {
    const { gate, release } = holdAnswers();
    const { at, onEpisode, similar } = await mount({
      watch: episodeWatch(1, 3),
      episodes: [
        episodeOf(1, 1),
        episodeOf(1, 2, { episode_number_end: 3 }),
        episodeOf(1, 4),
        episodeOf(1, 5, { files: [{ file_id: 'f', file_size: 1, hdr: false, unreadable: true }] }),
        episodeOf(1, 6, { still_url: '/img/secret.png' }),
      ],
      nextSeason: [
        episodeOf(2, 1, { still_url: '/img/seen.png', user_data: rollup({ played: true }) }),
        episodeOf(2, 2, {
          still_url: '/img/started.png',
          user_data: rollup({ played: false, is_in_progress: true }),
        }),
        episodeOf(2, 3),
      ],
      values: spoilerValues(true, true),
      holdList: gate,
    });
    vi.useRealTimers();
    at(5380);
    await waitFor(() => expect(screen.getByTestId('player-end-play')).toHaveFocus());
    await pressKey(KEY.left);
    expect(screen.queryByText(/^Coming Up$/i)).toBeNull();
    await release();
    const row = await screen.findByRole('region', { name: /Coming Up/i });
    expect(screen.getByTestId('player-end-mini')).toHaveFocus();
    const cards = within(row).getAllByRole('button');
    expect(cards).toHaveLength(3);
    expect(cards[0]).toHaveTextContent('Episode 1.6');
    expect(cards[1]).toHaveTextContent('Episode 2.1');
    expect(cards[2]).toHaveTextContent('Episode 2.2');
    expect(within(cards[0]!).getByTestId('art-protected')).toBeInTheDocument();
    expect(cards[1]!.querySelector('img')).toHaveAttribute(
      'src',
      expect.stringContaining('seen.png'),
    );
    expect(cards[2]!.querySelector('img')?.src).toEqual(expect.stringContaining('started.png'));
    expect(row).not.toHaveTextContent('Synopsis of 1.6');
    await pressKey(KEY.down);
    await pressKey(KEY.right);
    expect(cards[1]).toHaveFocus();
    await pressKey(KEY.enter);
    expect(onEpisode.mock.calls).toEqual([[{ contentId: 'e21', title: 'Episode 2.1' }]]);
    expect(similar).toEqual([]);
  });

  it('plays the single Coming Up card once with the remote’s Play key despite cached recommendations', async () => {
    const { at, onEpisode, view } = await mount({
      episodes: [...STILLS, episodeOf(1, 3)],
      onDeck: [onDeckEpisode('x1', { series_id: 'ser1' })],
    });
    view.queryClient.setQueryData(similarKey, [catalogItem()]);
    at(5380);
    const row = await screen.findByRole('region', { name: /Coming Up/i });
    const card = within(row).getByRole('button');
    expect(card).toHaveTextContent('Episode 1.3');
    await waitFor(() => expect(screen.getByTestId('player-end-play')).toHaveFocus());
    await pressKey(KEY.left);
    await pressKey(KEY.down);
    expect(card).toHaveFocus();
    await pressKey(PLAY_KEY, card);
    expect(onEpisode.mock.calls).toEqual([[{ contentId: 'e13', title: 'Episode 1.3' }]]);
  });

  describe.each(['Coming Up', 'More like this'])('%s on refresh', (name) => {
    const finished = name === 'More like this';

    async function showRow() {
      const current = onDeckEpisode('x1', { series_id: 'ser1' });
      const onOpenDetail = vi.fn();
      const mounted = await mount({
        watch: finished ? episodeWatch(1, 2) : episodeWatch(1, 1),
        episodes: finished ? STILLS : [...STILLS, episodeOf(1, 3), episodeOf(1, 4)],
        onDeck: [current],
        similar: [catalogItem(), catalogItem({ content_id: 'item-2', title: 'Second Title' })],
        onOpenDetail,
      });
      vi.useRealTimers();
      mounted.at(5380);
      const row = await screen.findByRole('region', { name });
      return { ...mounted, current, row, onOpenDetail };
    }

    it.each(['progress', 'detail'])('keeps the selected card through a %s read', async (read) => {
      const { view, current, row, onEpisode, onOpenDetail } = await showRow();
      const card = within(row).getAllByRole('button')[1]!;
      const primary = finished ? 'player-end-back' : 'player-end-play';
      await waitFor(() => expect(screen.getByTestId(primary)).toHaveFocus());
      await pressKey(KEY.left);
      await pressKey(KEY.down);
      await pressKey(KEY.right);
      expect(card).toHaveFocus();

      async function openSelected() {
        await pressKey(KEY.enter);
        if (finished) expect(onOpenDetail.mock.calls).toEqual([['item-2']]);
        else expect(onEpisode.mock.calls).toEqual([[{ contentId: 'e14', title: 'Episode 1.4' }]]);
      }

      const { gate, release } = holdAnswers();
      const refresh = serveOnDeck(server, {
        list: gate,
        entries: [{ ...current, holdDetail: gate }],
      });
      const pending = view.queryClient.invalidateQueries({ queryKey: [read] });
      try {
        await act(() =>
          until(() =>
            read === 'progress' ? refresh.lists.length > 0 : refresh.details.includes('x1'),
          ),
        );
        expect.soft(card).toHaveFocus();
        if (read === 'progress') await openSelected();
      } finally {
        await release();
        await act(() => pending);
      }
      if (read === 'detail') {
        expect.soft(card).toHaveFocus();
        await openSelected();
      }
    });

    it('gives way to On Deck when another series becomes eligible', async () => {
      const { view } = await showRow();
      serveOnDeck(server, { entries: [onDeckEpisode('x2')] });
      await act(() => view.queryClient.invalidateQueries({ queryKey: ['progress'] }));
      expect(await screen.findByRole('region', { name: /On Deck/i })).toHaveTextContent('Show x2');
      expect(screen.queryByRole('region', { name })).toBeNull();
    });
  });

  it('fills Coming Up past repeated IDs of the current, featured and already offered episodes', async () => {
    const { at } = await mount({
      episodes: [1, 2, 1, 2, 5, 6, 5, 8].map((id, index) =>
        episodeOf(1, index + 1, { content_id: `e1${id}` }),
      ),
    });
    at(5380);
    const row = await screen.findByRole('region', { name: /Coming Up/i });
    const cards = within(row).getAllByRole('button');
    expect(cards).toHaveLength(3);
    expect(cards[0]).toHaveTextContent('Episode 1.5');
    expect(cards[1]).toHaveTextContent('Episode 1.6');
    expect(cards[2]).toHaveTextContent('Episode 1.8');
  });

  it('waits for a slow On Deck card instead of showing Coming Up, and plays it as the viewer’s start', async () => {
    vi.useRealTimers();
    const { gate, release } = holdAnswers();
    const { at, deck, onEpisode } = await mount({
      episodes: [...STILLS, episodeOf(1, 3)],
      onDeck: [
        onDeckEpisode('x1', { series_id: 'ser1', series_title: 'A Show', title: 'Same' }),
        {
          ...onDeckEpisode('x2', {
            series_id: 'other',
            series_title: 'Other Show',
            title: 'Pilot',
          }),
          holdDetail: gate,
        },
      ],
    });
    vi.useRealTimers();
    at(5380);
    await until(() => deck.details.includes('x2'));
    await waitFor(() => expect(screen.getByTestId('player-end-play')).toHaveFocus());
    await pressKey(KEY.left);
    expect(screen.queryByText(/^Coming Up$/i)).toBeNull();
    await release();
    const row = await screen.findByTestId('player-end-ondeck');
    expect(screen.queryByText(/^Coming Up$/i)).toBeNull();
    expect(
      within(row)
        .getAllByTestId('card-title')
        .map((c) => c.textContent),
    ).toEqual(['Other Show']);
    expect(screen.getByTestId('player-end-mini')).toHaveFocus();
    await pressKey(KEY.down);
    await waitFor(() =>
      expect(within(row).getByRole('button', { name: /Other Show/ })).toHaveFocus(),
    );
    await pressKey(KEY.enter);
    expect(onEpisode).toHaveBeenCalledWith({ contentId: 'x2', title: 'Pilot' });
  });

  it('reads the progress list and the item details only once the end screen shows', async () => {
    vi.useRealTimers();
    const { at, deck } = await mount({
      onDeck: [onDeckEpisode('x2', { series_id: 'other', series_title: 'Other Show' })],
    });
    vi.useRealTimers();
    // The pause view reads the playing episode and its series.
    const details = () => deck.details.filter((id) => id !== 'e11' && id !== 'ser1');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(deck.lists).toHaveLength(0);
    expect(details()).toEqual([]);
    at(5380);
    await screen.findByTestId('player-end-ondeck');
    expect(deck.lists).toHaveLength(1);
    expect(deck.lists[0]!.get('status')).toBe('in_progress');
    expect(deck.lists[0]!.get('limit')).toBe('20');
    expect(deck.lists[0]!.has('library_id')).toBe(false);
    expect(details()).toEqual(['x2']);
  });

  it('lets the Magic Remote wheel move its focus, where the playing picture ignores it', async () => {
    vi.useRealTimers();
    const { at } = await mount();
    vi.useRealTimers();
    const before = new WheelEvent('wheel', { deltaY: 100, cancelable: true });
    window.dispatchEvent(before);
    expect(before.defaultPrevented).toBe(false);
    at(5380);
    await waitFor(() => expect(screen.getByTestId('player-end-play')).toHaveFocus());
    const wheel = new WheelEvent('wheel', { deltaY: 100, cancelable: true });
    await act(async () => {
      window.dispatchEvent(wheel);
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(wheel.defaultPrevented).toBe(true);
    await waitFor(() => expect(screen.getByTestId('player-end-autoplay')).toHaveFocus());
  });

  it('does not let the controls act on a key while it shows', async () => {
    vi.useRealTimers();
    const { at, state, similar } = await mount({
      onDeck: [],
    });
    vi.useRealTimers();
    at(5380);
    await waitFor(() => expect(screen.getByTestId('player-end-play')).toHaveFocus());
    await pressKey(KEY.up);
    expect(screen.getByTestId('player-end-close')).toHaveFocus();
    await waitFor(() => expect(screen.queryByTestId('row-skeleton')).toBeNull());
    expect(screen.queryByText(/^Coming Up$/i)).toBeNull();
    expect(similar).toEqual([]);
    expect(screen.getByTestId('player-osd')).toHaveAttribute('data-visible', 'false');
    expect(state.pause).not.toHaveBeenCalled();
  });
});

// The fake element starts paused, so the remote's Play key starts it: the controls hear it again.
const PLAY_KEY = 415;
const player = () => screen.getByTestId('player');

/**
 * A press as the TV delivers it: the keydown and the keyup reach the window one by one (mount with
 * `pressedOn`, so the end screen is already gone when the player's own key handling gets the
 * same keydown).
 */
async function realPress() {
  window.dispatchEvent(new KeyboardEvent('keydown', { keyCode: KEY.enter, bubbles: true }));
  window.dispatchEvent(new KeyboardEvent('keyup', { keyCode: KEY.enter, bubbles: true }));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

describe('the mini player', () => {
  it('shrinks the picture into the mini player while the stream plays, and takes it back full size', async () => {
    const { at } = await mount();
    expect(player()).not.toHaveAttribute('data-end');
    at(5380);
    expect(player()).toHaveAttribute('data-end', 'mini');
    expect(screen.getByTestId('player-end-mini')).toHaveTextContent('Still playing');
  });

  it.each([
    ['from it to Play', 1, 'play', KEY.left, 'mini', 'play'],
    ['from it to Back on the last episode', 2, 'back', KEY.left, 'mini', 'back'],
    ['nowhere from the switch', 1, 'play', KEY.down, 'autoplay', 'autoplay'],
  ])(
    'fades out with the picture when the stream ends, and the focus moves %s',
    async (_, episode, primary, key, before, after) => {
      const { at, video, state } = await mount({ watch: episodeWatch(1, episode) });
      const control = (name: string) => screen.getByTestId(`player-end-${name}`);
      at(5380);
      await waitFor(() => expect(control(primary)).toHaveFocus());
      await pressKey(key);
      await waitFor(() => expect(control(before)).toHaveFocus());
      state.ended = true;
      fireEvent.ended(video);
      await waitFor(() => expect(player()).toHaveAttribute('data-end', 'ended'));
      expect(control('mini')).toBeDisabled();
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
      expect(control(after)).toHaveFocus();
    },
  );

  it('OK on it closes the end screen, gives the full picture back and the keys work again', async () => {
    vi.useRealTimers();
    const { at, state, onEpisode } = await mount();
    vi.useRealTimers();
    at(5380);
    await waitFor(() => expect(screen.getByTestId('player-end-play')).toHaveFocus());
    await pressKey(KEY.left);
    await waitFor(() => expect(screen.getByTestId('player-end-mini')).toHaveFocus());
    await pressKey(KEY.enter);
    expect(endScreen()).toBeNull();
    expect(screen.queryByTestId('player-end-backdrop')).toBeNull();
    expect(player()).not.toHaveAttribute('data-end');
    expect(state.play).not.toHaveBeenCalled();
    // The press that returned is over; the next key is the viewer's.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
    key(PLAY_KEY);
    expect(state.play).toHaveBeenCalledTimes(1);
    expect(onEpisode).not.toHaveBeenCalled();
  });

  it('one OK acts once: the same press does not also pause the picture it returns to', async () => {
    vi.useRealTimers();
    const { at, state } = await mount({ pressedOn: 'player-end-mini', watch: episodeWatch(1, 1) });
    vi.useRealTimers();
    at(5380);
    await waitFor(() => expect(screen.getByTestId('player-end-play')).toHaveFocus());
    await pressKey(KEY.left);
    await waitFor(() => expect(screen.getByTestId('player-end-mini')).toHaveFocus());
    // A real press: the events reach the window one by one, not batched by a test helper, so the
    // end screen is already gone when the player's own key handling gets the same keydown.
    await realPress();
    expect(endScreen()).toBeNull();
    // The press that returned did not also act as OK on the hidden controls: they stay hidden
    // and the playback is as it was.
    expect(screen.getByTestId('player-osd')).toHaveAttribute('data-visible', 'false');
    expect(state.play).not.toHaveBeenCalled();
    expect(state.pause).not.toHaveBeenCalled();
    // The next press is the viewer's again.
    key(PLAY_KEY);
    expect(state.play).toHaveBeenCalledTimes(1);
  });

  it('a click on it does the same', async () => {
    vi.useRealTimers();
    const { at } = await mount();
    vi.useRealTimers();
    at(5380);
    fireEvent.click(await screen.findByTestId('player-end-mini'));
    expect(endScreen()).toBeNull();
    expect(player()).not.toHaveAttribute('data-end');
  });

  it('is not entered by the last 30 s again after the return, but by the stream’s end', async () => {
    vi.useRealTimers();
    const { at, video, state, settings, view } = await mount({
      episodes: [...STILLS, episodeOf(1, 3)],
    });
    // Keep the empty list across the return to the picture so reopening tests a refresh.
    view.queryClient.setQueryDefaults(['progress'], { gcTime: Infinity });
    vi.useRealTimers();
    at(5380);
    await screen.findByRole('region', { name: /Coming Up/i });
    await waitFor(() => expect(screen.getByTestId('player-end-play')).toHaveFocus());
    await pressKey(KEY.left);
    await pressKey(KEY.enter);
    expect(endScreen()).toBeNull();
    expect(settings.overlayConfig).toHaveLength(0);
    at(100);
    at(5385);
    at(5399);
    expect(endScreen()).toBeNull();
    const { gate, release } = holdAnswers();
    serveOnDeck(server, { list: gate, entries: [onDeckEpisode('x2')] });
    state.ended = true;
    fireEvent.ended(video);
    await waitFor(() => expect(endScreen()).not.toBeNull());
    expect(player()).toHaveAttribute('data-end', 'ended');
    expect(screen.getByTestId('player-end-startsin')).toHaveTextContent('Starts in 10s');
    expect(screen.queryByText(/^Coming Up$/i)).toBeNull();
    await release();
    expect(await screen.findByRole('region', { name: /On Deck/i })).toHaveTextContent('Show x2');
  });

  it('keeps the player’s own layers away while the end screen shows: no subtitles', async () => {
    vi.useRealTimers();
    server.use(
      http.get(
        `${BASE_URL}/api/v2/stream/${SESSION_ID}/subtitles/:name`,
        () =>
          new HttpResponse('WEBVTT\n\n01:28:20.000 --> 01:29:55.000\nLast words', {
            headers: { 'content-type': 'text/vtt' },
          }),
      ),
    );
    const { at } = await mount({
      plan: playbackPlan({
        subtitle: {
          mode: 'render',
          inventory: [],
          artifact: {
            url: `/api/v2/stream/${SESSION_ID}/subtitles/0.vtt?file_id=file-1`,
            mime_type: 'text/vtt',
            format: 'vtt',
            timing_origin_seconds: 0,
          },
        },
      }),
    });
    vi.useRealTimers();
    at(5360);
    expect(await screen.findByText('Last words')).toBeInTheDocument();
    at(5380);
    expect(endScreen()).not.toBeNull();
    expect(screen.queryByText('Last words')).toBeNull();
    // Back at the picture they are drawn again.
    fireEvent.click(screen.getByTestId('player-end-mini'));
    expect(await screen.findByText('Last words')).toBeInTheDocument();
  });

  it('keeps the player’s own layers away while the end screen shows: no buffering spinner', async () => {
    vi.useRealTimers();
    const { at, video } = await mount();
    vi.useRealTimers();
    at(5380);
    fireEvent.waiting(video);
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(screen.queryByTestId('player-cue')).toBeNull();
    // Back at the picture the same wait shows it.
    fireEvent.click(await screen.findByTestId('player-end-mini'));
    expect(await screen.findByTestId('player-cue')).toBeInTheDocument();
  });

  it('has the next episode’s ThumbHash picture as the background, plain without one', async () => {
    const canvas = stubCanvas();
    vi.useRealTimers();
    const hashed = await mount({
      episodes: [
        episodeOf(1, 1),
        episodeOf(1, 2, { still_url: '/img/still-12.png', still_thumbhash: PORTRAIT_HASH }),
      ],
    });
    vi.useRealTimers();
    hashed.at(5380);
    const backdrop = await screen.findByTestId('player-end-backdrop');
    expect(canvas).toHaveBeenCalled();
    await waitFor(() =>
      expect(backdrop.getAttribute('style')).toContain('data:image/png;base64,14x32'),
    );
    cleanup();

    const plain = await mount();
    vi.useRealTimers();
    plain.at(5380);
    const bare = await screen.findByTestId('player-end-backdrop');
    expect(bare.getAttribute('style') ?? '').not.toContain('url(');
    vi.restoreAllMocks();
  });

  it('keeps the picture of an unwatched episode out of the background when spoilers are hidden', async () => {
    stubCanvas();
    vi.useRealTimers();
    const { at } = await mount({
      episodes: [
        episodeOf(1, 1),
        episodeOf(1, 2, { still_url: '/img/still-12.png', still_thumbhash: PORTRAIT_HASH }),
      ],
      values: { 'catalog.hide_unwatched_episode_images': true },
    });
    vi.useRealTimers();
    at(5380);
    const backdrop = await screen.findByTestId('player-end-backdrop');
    await waitFor(() => expect(screen.getByTestId('art-protected')).toBeInTheDocument());
    expect(backdrop.getAttribute('style') ?? '').not.toContain('url(');
    vi.restoreAllMocks();
  });
});

/** The stream plays to its end: the video says so, as the browser does. */
function endStream(video: HTMLVideoElement, state: { ended: boolean; currentTime: number }) {
  state.ended = true;
  state.currentTime = 5400;
  fireEvent.ended(video);
}

describe('Show Next Up: when the end screen comes', () => {
  it.each([10, 30, 60, 120])(
    'comes %i s before the end and not a second earlier',
    async (seconds) => {
      const { at } = await mount({ values: { 'playback.next_up_prompt_seconds': seconds } });
      at(5400 - seconds - 1);
      expect(endScreen()).toBeNull();
      at(5400 - seconds);
      expect(endScreen()).not.toBeNull();
    },
  );

  it('with "At the end" (0) comes only when the stream ends, not at its last second', async () => {
    const { at, video, state } = await mount({ values: { 'playback.next_up_prompt_seconds': 0 } });
    at(5399);
    expect(endScreen()).toBeNull();
    at(5400);
    expect(endScreen()).toBeNull();
    endStream(video, state);
    await waitFor(() => expect(endScreen()).not.toBeNull());
    expect(screen.getByTestId('player-end-startsin')).toHaveTextContent('Starts in 10s');
  });

  it('waits for the first frame: a resume inside the window brings no end screen until the picture plays', async () => {
    const { video } = await mount({ resumeAt: 5385, beforeFirstFrame: true });
    expect(endScreen()).toBeNull();
    fireEvent.playing(video);
    expect(endScreen()).not.toBeNull();
  });

  it('does not come at the start of an episode shorter than the window', async () => {
    const plan = playbackPlan();
    const { at } = await mount({
      plan: { ...plan, source: { ...plan.source, duration_seconds: 20 } },
    });
    expect(endScreen()).toBeNull();
    at(5);
    expect(endScreen()).not.toBeNull();
  });

  it('comes for a playhead exactly at the end', async () => {
    const { at } = await mount();
    at(5400);
    expect(endScreen()).not.toBeNull();
  });

  it('does not come for a playhead beyond the end', async () => {
    const { at } = await mount();
    at(5401);
    expect(endScreen()).toBeNull();
  });

  it('with the setting off shows nothing early, and the episode’s end closes the player and starts nothing', async () => {
    const { at, video, state, onExit, onEpisode, calls } = await mount({
      values: { 'playback.next_up_enabled': false },
    });
    at(5399);
    expect(endScreen()).toBeNull();
    endStream(video, state);
    await waitFor(() => expect(onExit).toHaveBeenCalledTimes(1));
    expect(endScreen()).toBeNull();
    expect(onEpisode).not.toHaveBeenCalled();
    vi.useRealTimers();
    await until(() => calls.stop.length === 1);
    expect(calls.start).toHaveLength(1);
  });

  it('with the setting off leaves once, also when the host renders again after the end', async () => {
    const { at, video, state, onExit } = await mount({
      values: { 'playback.next_up_enabled': false },
    });
    at(5399);
    endStream(video, state);
    await waitFor(() => expect(onExit).toHaveBeenCalledTimes(1));
    act(() => void window.dispatchEvent(new Event('host-render')));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it('with the setting off leaves through the latest onExit of the host', async () => {
    const { at, video, state, onExit } = await mount({
      values: { 'playback.next_up_enabled': false },
    });
    // The host renders again before the end: its `onExit` is a new one (generation 1).
    act(() => void window.dispatchEvent(new Event('host-render')));
    at(5399);
    endStream(video, state);
    await waitFor(() => expect(onExit).toHaveBeenCalledTimes(1));
    expect(onExit).toHaveBeenCalledWith(1);
  });

  it('with the setting off keeps the seconds out of it: the early moment is not used', async () => {
    const { at } = await mount({
      values: { 'playback.next_up_enabled': false, 'playback.next_up_prompt_seconds': 120 },
    });
    at(5300);
    expect(endScreen()).toBeNull();
  });

  it('behaves as on for a server that does not know the switch', async () => {
    const { at, state } = await mount({ settings: { manifestRevision: 32 } });
    at(5369);
    expect(endScreen()).toBeNull();
    at(5370);
    expect(endScreen()).not.toBeNull();
    expect(state.pause).not.toHaveBeenCalled();
  });

  it('uses the early moment once: back from the mini player it does not come again, the end brings it', async () => {
    vi.useRealTimers();
    const { at, video, state } = await mount({
      values: { 'playback.next_up_prompt_seconds': 60 },
    });
    vi.useRealTimers();
    at(5345);
    fireEvent.click(await screen.findByTestId('player-end-mini'));
    expect(endScreen()).toBeNull();
    at(5350);
    at(5360);
    expect(endScreen()).toBeNull();
    endStream(video, state);
    await waitFor(() => expect(endScreen()).not.toBeNull());
  });

  it('a movie is unaffected: its end closes the player, whatever the setting', async () => {
    const { at, video, state, onExit } = await mount({
      watch: watchDetail(),
      values: { 'playback.next_up_prompt_seconds': 120 },
    });
    at(5350);
    expect(endScreen()).toBeNull();
    endStream(video, state);
    await waitFor(() => expect(onExit).toHaveBeenCalledTimes(1));
  });
});

describe('the still-watching gate on the end screen', () => {
  it('holds the countdown back once the gate is closed', async () => {
    recordAutoAdvance();
    const { at, video, state } = await mount({ automatic: true, threshold: '1' });
    at(5380);
    expect(screen.getByTestId('player-end-play')).toBeInTheDocument();
    expect(screen.queryByTestId('player-end-countdown')).toBeNull();
    endStream(video, state);
    await waitFor(() => expect(player()).toHaveAttribute('data-end', 'ended'));
    expect(screen.queryByTestId('player-end-countdown')).toBeNull();
  });

  it('counts down while the gate has advances left', async () => {
    recordAutoAdvance();
    const { at } = await mount({ automatic: true, threshold: '2' });
    at(5380);
    expect(screen.getByTestId('player-end-startsin')).toBeInTheDocument();
  });

  it('a player the viewer opened clears the count of automatic advances', async () => {
    recordAutoAdvance();
    const { at } = await mount({ threshold: '1' });
    at(5380);
    expect(screen.getByTestId('player-end-startsin')).toBeInTheDocument();
  });

  it('an automatic start counts, and a viewer’s start does not', async () => {
    window.localStorage.setItem('chute.settings.stillWatchingThreshold', '1');
    vi.useRealTimers();
    const viewer = await mount();
    vi.useRealTimers();
    viewer.at(5380);
    await waitFor(() => expect(screen.getByTestId('player-end-play')).toHaveFocus());
    await pressKey(KEY.enter);
    expect(isStillWatchingGated()).toBe(false);
    cleanup();
    const automatic = await mount();
    automatic.at(5380);
    endStream(automatic.video, automatic.state);
    await waitFor(() => expect(isStillWatchingGated()).toBe(true));
  });
});

describe('the auto-play switch during the count', () => {
  /** The end screen 20 s before the end, and a server that keeps what the switch writes. */
  async function counting() {
    const values: Record<string, unknown> = {};
    const mounted = await mount({ values });
    server.use(
      http.put(`${BASE_URL}/api/v2/settings/values/:key`, async ({ request, params }) => {
        const { value } = (await request.json()) as { value: unknown };
        values[String(params.key)] = value;
        return HttpResponse.json({ key: String(params.key), scope: 'profile', value, revision: 1 });
      }),
    );
    mounted.at(5380);
    const press = async (on: boolean) => {
      const button = screen.getByTestId('player-end-autoplay');
      await waitFor(() => expect(button).toBeEnabled());
      fireEvent.click(button);
      await waitFor(() => expect(button).toHaveAttribute('aria-checked', String(on)));
    };
    return { ...mounted, press };
  }
  const startsIn = () => screen.queryByTestId('player-end-startsin');

  it('takes the count away, and brings back what is left then', async () => {
    const { at, press, video, state, onEpisode } = await counting();
    expect(startsIn()).toHaveTextContent('Starts in 20s');
    await press(false);
    expect(startsIn()).toBeNull();
    at(5388);
    await press(true);
    expect(startsIn()).toHaveTextContent('Starts in 12s');
    endStream(video, state);
    await waitFor(() => expect(onEpisode).toHaveBeenCalledTimes(1));
    expect(onEpisode.mock.calls[0]![0]).toMatchObject({ contentId: 'e12', automatic: true });
  });

  it('left off starts nothing at the end, and switched on after it counts 10 s', async () => {
    const { press, video, state, onEpisode } = await counting();
    await press(false);
    endStream(video, state);
    await waitFor(() => expect(player()).toHaveAttribute('data-end', 'ended'));
    advance(60_000);
    expect(onEpisode).not.toHaveBeenCalled();
    await press(true);
    expect(startsIn()).toHaveTextContent('Starts in 10s');
    advance(9000);
    expect(onEpisode).not.toHaveBeenCalled();
    advance(1000);
    expect(onEpisode).toHaveBeenCalledTimes(1);
  });
});

describe('the credits', () => {
  const MARKED = { ...CREDITS, source: 'scanner', confidence: 0.9 } as const;
  const SHOW_PROVENANCE = {
    'playback.show_marker_confidence': true,
    'playback.show_marker_source': true,
  };

  it('keep the pill and its provenance line away once the end screen is up early', async () => {
    const { at } = await mount({
      watch: episodeWatch(1, 1, { credits: MARKED }),
      values: SHOW_PROVENANCE,
    });
    at(5300);
    expect(screen.getByTestId('player-skip')).toBeInTheDocument();
    expect(screen.getByTestId('player-skip-provenance')).toBeInTheDocument();
    at(5380);
    expect(endScreen()).not.toBeNull();
    expect(screen.queryByTestId('player-skip')).toBeNull();
    expect(screen.queryByTestId('player-skip-provenance')).toBeNull();
  });

  it('keep the pill and its provenance line away once the stream ended inside them', async () => {
    const { at, video, state } = await mount({
      watch: episodeWatch(1, 1, { credits: MARKED }),
      values: { ...SHOW_PROVENANCE, 'playback.next_up_prompt_seconds': 0 },
    });
    at(5390);
    expect(screen.getByTestId('player-skip')).toBeInTheDocument();
    expect(screen.getByTestId('player-skip-provenance')).toBeInTheDocument();
    endStream(video, state);
    await waitFor(() => expect(endScreen()).not.toBeNull());
    expect(screen.queryByTestId('player-skip')).toBeNull();
    expect(screen.queryByTestId('player-skip-provenance')).toBeNull();
  });

  it('offer the next episode all through them, and OK starts it as the viewer’s start, without a seek', async () => {
    const { at, state, onEpisode } = await mount({
      watch: episodeWatch(1, 1, { credits: CREDITS }),
      values: { 'playback.auto_play_next': false, 'playback.next_up_enabled': false },
    });
    at(5099);
    expect(screen.queryByTestId('player-skip')).toBeNull();
    at(5100);
    expect(screen.getByTestId('player-skip')).toHaveTextContent('Next episode');
    at(5250);
    expect(screen.getByTestId('player-skip')).toHaveTextContent('Next episode');
    key(KEY.enter);
    expect(onEpisode).toHaveBeenCalledTimes(1);
    expect(onEpisode).toHaveBeenCalledWith({ contentId: 'e12', title: 'Episode 1.2' });
    expect(state.seeks).toEqual([]);
  });

  it('offer it again after the return from the mini player, and the press that returned does not take it', async () => {
    vi.useRealTimers();
    const { at, onEpisode } = await mount({
      watch: episodeWatch(1, 1, { credits: CREDITS }),
      pressedOn: 'player-end-mini',
    });
    vi.useRealTimers();
    at(5380);
    await waitFor(() => expect(screen.getByTestId('player-end-play')).toHaveFocus());
    await pressKey(KEY.left);
    await waitFor(() => expect(screen.getByTestId('player-end-mini')).toHaveFocus());
    await realPress();
    expect(endScreen()).toBeNull();
    expect(screen.getByTestId('player-skip')).toHaveTextContent('Next episode');
    expect(onEpisode).not.toHaveBeenCalled();
    await realPress();
    expect(onEpisode.mock.calls).toEqual([[{ contentId: 'e12', title: 'Episode 1.2' }]]);
  });

  it('turn the pill to the next episode when that becomes known during them, focus and all', async () => {
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { at, onEpisode } = await mount({
      watch: episodeWatch(1, 1, { credits: CREDITS }),
      holdEpisodes: hold,
    });
    at(5200);
    const pill = screen.getByTestId('player-skip');
    expect(pill).toHaveTextContent('Skip credits');
    expect(pill).toHaveFocus();
    release();
    await waitFor(() => expect(pill).toHaveTextContent('Next episode'));
    expect(pill).toHaveFocus();
    key(KEY.enter);
    expect(onEpisode).toHaveBeenCalledWith({ contentId: 'e12', title: 'Episode 1.2' });
  });

  it('are skipped to the very end where no next episode is known', async () => {
    const { at, state, onEpisode } = await mount({
      watch: episodeWatch(1, 2, { credits: CREDITS }),
    });
    at(5250);
    expect(screen.getByTestId('player-skip')).toHaveTextContent('Skip credits');
    key(KEY.enter);
    expect(state.seeks).toEqual([5400]);
    expect(onEpisode).not.toHaveBeenCalled();
  });

  it('that the profile skips start the next episode by itself', async () => {
    const { at, state, onEpisode } = await mount({
      watch: episodeWatch(1, 1, { credits: CREDITS }),
      values: { 'playback.auto_skip_credits': true },
    });
    at(5100);
    expect(onEpisode).toHaveBeenCalledTimes(1);
    expect(onEpisode).toHaveBeenCalledWith({
      contentId: 'e12',
      title: 'Episode 1.2',
      automatic: true,
    });
    expect(state.seeks).toEqual([]);
  });

  it.each([
    ['Autoplay is off', { values: { 'playback.auto_play_next': false } }],
    ['Show Next Up is off', { values: { 'playback.next_up_enabled': false } }],
    ['the still-watching gate is closed', { automatic: true, threshold: '1' }],
  ])('that the profile skips lead to the very end when %s', async (_case, options: Options) => {
    recordAutoAdvance();
    const { at, state, onEpisode } = await mount({
      ...options,
      watch: episodeWatch(1, 1, { credits: CREDITS }),
      values: { ...options.values, 'playback.auto_skip_credits': true },
    });
    at(5100);
    expect(state.seeks).toEqual([5400]);
    expect(onEpisode).not.toHaveBeenCalled();
  });
});

describe('the sleep timer', () => {
  const MINUTE = 60_000;
  const startsIn = () => screen.queryByTestId('player-end-startsin');
  /** Sets the timer in the gear's menu. */
  const choose = (name: string) => {
    fireEvent.click(screen.getByRole('button', { name: 'Settings', hidden: true }));
    fireEvent.click(screen.getByRole('menuitemradio', { name, hidden: true }));
  };
  const playNext = () => fireEvent.click(screen.getByTestId('player-end-play'));

  it('pauses when its time is up, is off then, and the episode that plays on is followed by the next', async () => {
    const { at, video, state, calls, onEpisode } = await mount();
    at(100);
    choose('15 minutes');
    advance(15 * MINUTE - 1000);
    expect(state.pause).not.toHaveBeenCalled();
    advance(1000);
    expect(state.pause).toHaveBeenCalledTimes(1);
    expect(screen.getByText('The sleep timer paused playback.')).toBeInTheDocument();
    await until(() => calls.progress.some(({ body }) => body.is_paused === true));
    fireEvent.playing(video);
    advance(MINUTE);
    expect(state.pause).toHaveBeenCalledTimes(1);
    endStream(video, state);
    advance(10_000);
    expect(onEpisode).toHaveBeenCalledTimes(1);
  });

  it('follows the latest choice, and runs on through a pause of the viewer', async () => {
    const { video, state } = await mount();
    choose('60 minutes');
    choose('15 minutes');
    act(() => video.pause());
    key(PLAY_KEY);
    fireEvent.playing(video);
    advance(15 * MINUTE - 1000);
    expect(state.pause).toHaveBeenCalledTimes(1);
    advance(1000);
    expect(state.pause).toHaveBeenCalledTimes(2);
  });

  it('is only off when its time is up in a pause: Play plays on', async () => {
    const { video, state } = await mount();
    choose('15 minutes');
    act(() => video.pause());
    advance(15 * MINUTE);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole('menuitemradio', { name: 'Off' })).toBeChecked();
    expect(screen.getByText('Sleep timer')).toBeInTheDocument();
    key(PLAY_KEY);
    fireEvent.playing(video);
    advance(MINUTE);
    expect(state.pause).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('The sleep timer paused playback.')).toBeNull();
  });

  it('pauses what the TV resumes by itself when its time ran out behind the Home key, and Play plays on', async () => {
    const { video, state } = await mount();
    choose('15 minutes');
    state.paused = false;
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    fireEvent(document, new Event('visibilitychange'));
    expect(state.pause).toHaveBeenCalledTimes(1);
    advance(15 * MINUTE);
    visibility.mockRestore();
    fireEvent(document, new Event('visibilitychange'));
    fireEvent.playing(video);
    expect(state.pause).toHaveBeenCalledTimes(2);
    expect(screen.getByText('The sleep timer paused playback.')).toBeInTheDocument();
    key(PLAY_KEY);
    fireEvent.playing(video);
    advance(MINUTE);
    expect(state.pause).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['beside the playing picture', false, 'Starts in 25s'],
    ['after the end', true, 'Starts in 10s'],
  ])(
    'stops a count %s when its time is up, and the button still works',
    async (_case, afterTheEnd, count) => {
      const { at, video, state, onEpisode } = await mount();
      choose('15 minutes');
      advance(15 * MINUTE - 1000);
      if (afterTheEnd) endStream(video, state);
      else at(5375);
      expect(startsIn()).toHaveTextContent(count);
      advance(1000);
      expect(startsIn()).toBeNull();
      if (!afterTheEnd) endStream(video, state);
      advance(MINUTE);
      expect(onEpisode).not.toHaveBeenCalled();
      playNext();
      expect(onEpisode).toHaveBeenCalledWith({ contentId: 'e12', title: 'Episode 1.2' });
    },
  );

  it('at the end of the episode leaves the end to the viewer, with the credits skipped by themselves too, and is off then', async () => {
    const { at, video, state, onEpisode } = await mount({
      watch: episodeWatch(1, 1, { credits: CREDITS }),
      values: { 'playback.auto_skip_credits': true },
    });
    choose('At the end of this episode');
    at(5100);
    expect(state.seeks).toEqual([5400]);
    at(5375);
    expect(startsIn()).toBeNull();
    endStream(video, state);
    advance(MINUTE);
    expect(onEpisode).not.toHaveBeenCalled();
    playNext();
    expect(onEpisode).toHaveBeenCalledWith({ contentId: 'e12', title: 'Episode 1.2' });
  });

  it('goes along when the viewer goes on from the credits', async () => {
    const { at, onEpisode } = await mount({ watch: episodeWatch(1, 1, { credits: CREDITS }) });
    choose('At the end of this episode');
    at(5200);
    key(KEY.enter);
    expect(onEpisode).toHaveBeenCalledWith({
      contentId: 'e12',
      title: 'Episode 1.2',
      sleep: 'end',
    });
  });

  it('pauses an episode whose start its time ran out in at the first picture, not before', async () => {
    const { video, state } = await mount({
      sleep: { minutes: 15, until: performance.now() },
      beforeFirstFrame: true,
    });
    expect(state.pause).not.toHaveBeenCalled();
    fireEvent.playing(video);
    expect(state.pause).toHaveBeenCalledTimes(1);
  });
});
