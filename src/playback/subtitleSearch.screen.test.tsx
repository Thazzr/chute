// The subtitle search inside the real PlayerScreen: when it is offered, the search, the download
// and what the player does with it. Real timers throughout (the spatial navigation decides
// asynchronously).
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { onlineManager } from '@tanstack/react-query';
import { HttpResponse, delay, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import type { components } from '../api/generated/schema';
import { Session } from '../api/session';
import { QuietNotices } from '../app/notice';
import { BASE_URL, account, problemResponse } from '../test/apiFixtures';
import { fakeVideo, installFakeMedia } from '../test/fakeVideo';
import { KEY, pressKey } from '../test/keys';
import {
  ACCESS_TOKEN,
  allStopped,
  playableDecision,
  playbackPlan,
  servePlayback,
  sessionAbandoned,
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
  await allStopped();
  server.resetHandlers();
});

const EMBEDDED: S['SubtitleInventoryItemV3'] = {
  track_id: 'sub:0',
  combined_index: 0,
  source: 'embedded',
  forced: false,
  default: false,
  hearing_impaired: false,
  delivery: 'sidecar',
  language: 'en',
};
const STORED: S['SubtitleInventoryItemV3'] = {
  ...EMBEDDED,
  track_id: 'sub:1',
  combined_index: 1,
  source: 'downloaded',
  language: 'fr',
  stored_subtitle_id: 7,
};
const found = (overrides: Partial<S['SubtitleSearchResult']>): S['SubtitleSearchResult'] => ({
  id: 'r1',
  language: 'fr',
  provider: 'opensubtitles',
  release_name: 'Release.One',
  score: 40,
  hearing_impaired: false,
  downloads: 1200,
  format: 'srt',
  ...overrides,
});
// Not in the order of their scores: the server's order counts.
const RESULTS = [
  found({ score: 39.4 }),
  found({
    id: 'r2',
    provider: 'subdl',
    release_name: 'Release.Two',
    score: 70,
    hearing_impaired: true,
  }),
  found({ id: 'r3', release_name: 'Release.Three', score: 40, downloads: 1 }),
];

interface World {
  /** The provider status; a number is a failure. */
  status: Partial<S['SubtitleProviderStatus']> | number;
  /** What a search answers; a number is a failure. */
  search: S['SubtitleSearchResults'] | number;
  searches: unknown[];
  downloads: unknown[];
  /** Answers the oldest download that waits. */
  answer: ((response: Response) => void)[];
  /** The tracks saved as the title's own choice. */
  saved: unknown[];
  replans: ReturnType<typeof servePlayback>['replan'];
}
const stored = () =>
  HttpResponse.json({
    subtitle: {
      id: '7',
      media_file_id: 'file-1',
      language: 'fr',
      provider: 'subdl',
      release_name: 'Release.Two',
      score: 70,
      hearing_impaired: true,
      format: 'srt',
      created_at: '2026-01-01T00:00:00.000Z',
      timing: { offset_ms: 0, scale: 1 },
    },
  } satisfies S['SubtitleDownloadResult']);

/** The player until it is left, with the app's notices quiet over it. */
function App() {
  const [playing, setPlaying] = useState(true);
  if (!playing) return null;
  return (
    <>
      <QuietNotices />
      <PlayerScreen
        contentId="m1"
        title="First Title"
        intent={{ kind: 'beginning' }}
        onExit={() => setPlaying(false)}
        onEpisode={vi.fn()}
      />
    </>
  );
}

async function mount(
  options: Partial<Pick<World, 'status' | 'search'>> & {
    inventory?: S['SubtitleInventoryItemV3'][];
    /** What the plans after a download list. */
    listed?: S['SubtitleInventoryItemV3'][];
  } = {},
) {
  const { inventory = [EMBEDDED], listed = [EMBEDDED, STORED] } = options;
  const plan = (id: string, over: Partial<S['PlaybackPlan']>) =>
    playableDecision(playbackPlan({ plan_id: id, plan_attempt_key: `v3:${id}`, ...over }));
  const calls = servePlayback(server, {
    start: [plan('plan:1', { subtitle: { mode: 'off', inventory } })],
    replan: [
      plan('plan:2', { subtitle: { mode: 'off', inventory: listed } }),
      plan('plan:3', {
        subtitle: { mode: 'off', inventory: listed },
        selected_tracks: { subtitle: { id: 'sub:1', index: 1 } },
      }),
    ],
  });
  serveSettings(server, { values: { 'playback.subtitle_language': 'fr' } });
  const world: World = {
    status: {},
    search: { results: RESULTS, warnings: ['subsource did not answer.'] },
    searches: [],
    downloads: [],
    answer: [],
    saved: [],
    replans: calls.replan,
    ...options,
  };
  const answerWith = (value: object | number) =>
    typeof value === 'number' ? problemResponse('failed', value) : HttpResponse.json(value);
  server.use(
    http.get(`${BASE_URL}/api/v2/subtitles/providers/status`, () =>
      answerWith(
        typeof world.status === 'number'
          ? world.status
          : {
              state: 'available',
              allowed: true,
              enabled: true,
              providers: ['opensubtitles'],
              revision: 'r1',
              schema_version: 1,
              ...world.status,
            },
      ),
    ),
    http.post(`${BASE_URL}/api/v2/subtitles/search`, async ({ request }) => {
      world.searches.push(await request.json());
      return answerWith(world.search);
    }),
    http.post(`${BASE_URL}/api/v2/subtitles/download`, async ({ request }) => {
      world.downloads.push(await request.json());
      return new Promise<Response>((resolve) => world.answer.push(resolve));
    }),
  );
  server.use(
    http.put(`${BASE_URL}/api/v2/settings/values/:key`, () => HttpResponse.json({})),
    http.put(`${BASE_URL}/api/v2/subtitle-prefs/m1`, async ({ request }) => {
      world.saved.push(await request.json());
      return HttpResponse.json({});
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
  const view = renderWithSilo(<App />, { session });
  await screen.findByTestId('player');
  const video = view.container.querySelector('video')!;
  const state = fakeVideo(video);
  state.duration = 5400;
  state.paused = false;
  fireEvent.playing(video);
  await screen.findByLabelText('10 seconds back');
  return { world, state, queryClient: view.queryClient };
}

const FAILURE = "Couldn't download the subtitle.";
const focusOn = (name: string | RegExp) =>
  waitFor(() => expect(document.activeElement).toHaveAccessibleName(name));
/** Goes to an element and presses OK. */
const press = async (element: HTMLElement) => {
  act(() => element.focus());
  await pressKey(KEY.enter);
};
const openMenu = async () => {
  // Any key shows the overlay.
  await pressKey(KEY.up);
  fireEvent.click(await screen.findByRole('button', { name: 'Subtitles' }));
  await waitFor(() =>
    expect(screen.getByTestId('player-menu-subtitles')).toContainElement(
      document.activeElement as HTMLElement,
    ),
  );
};
const openSearch = async () => {
  await openMenu();
  await press(await screen.findByRole('menuitem', { name: 'Search subtitles…' }));
  await focusOn('Search');
};
const search = async () => {
  await pressKey(KEY.enter);
  return screen.findAllByTestId('subtitle-result');
};
/** The dialog opened, searched, and the focus on the second result. */
const toSecondResult = async () => {
  await openSearch();
  await search();
  await pressKey(KEY.down);
  await pressKey(KEY.down);
  await focusOn(/Release\.Two/);
};
const operations = (world: World) => world.replans.map(({ body }) => body.operation);

describe('the way to the subtitle search', () => {
  it('is there for a title without subtitles', async () => {
    await mount({ inventory: [] });
    await openMenu();
    expect(await screen.findByRole('menuitem', { name: 'Search subtitles…' })).toBeInTheDocument();
  });

  it.each<[string, World['status']]>([
    ['is not configured', { state: 'not_configured' }],
    ['is switched off', { enabled: false }],
    ['is not allowed', { allowed: false }],
    ['cannot be asked', 500],
  ])('is missing where the search %s', async (_, status) => {
    await mount({ status });
    await openMenu();
    expect(screen.queryByRole('menuitem', { name: 'Search subtitles…' })).toBeNull();
  });

  it('has no button without a search and without subtitles', async () => {
    await mount({ inventory: [], status: { enabled: false } });
    expect(screen.queryByRole('button', { name: 'Subtitles' })).toBeNull();
  });
});

describe('a search', () => {
  it('asks for the playing file in one language, the profile’s at first, and lists what the server found in its order', async () => {
    const { world } = await mount();
    await openSearch();
    const rows = await search();
    expect(world.searches).toEqual([{ media_file_id: 'file-1', languages: ['fr'] }]);
    expect(rows.map((row) => row.textContent)).toEqual([
      '39Release.One1,200 downloadsopensubtitles',
      '70Release.TwoHI1,200 downloadssubdl',
      '40Release.Three1 downloadopensubtitles',
    ]);
    expect(
      ['39', '70', '40'].map((score) => screen.getByText(score).getAttribute('data-tone')),
    ).toEqual(['poor', 'good', 'fair']);
    expect(screen.getByText('subsource did not answer.')).toBeInTheDocument();

    await press(screen.getByRole('button', { name: 'Language: French' }));
    await focusOn('French');
    await press(screen.getByRole('radio', { name: 'Danish' }));
    // What was found for French is gone.
    expect(screen.queryAllByTestId('subtitle-result')).toEqual([]);
    await focusOn('Language: Danish');
    await pressKey(KEY.right);
    await search();
    expect(world.searches[1]).toEqual({ media_file_id: 'file-1', languages: ['da'] });
  });

  it('that failed is sent again by Retry', async () => {
    const { world } = await mount({ search: 503 });
    await openSearch();
    await pressKey(KEY.enter);
    await screen.findByText('The search failed.');
    await focusOn('Try again');
    world.search = { results: RESULTS, warnings: [] };
    expect(await search()).toHaveLength(3);
    expect(world.searches).toHaveLength(2);
    await focusOn('Search');
  });
});

describe('a download', () => {
  it('is sent once however often OK is pressed, and again only by a new press after a failure', async () => {
    const { world } = await mount();
    await toSecondResult();
    await pressKey(KEY.enter);
    await pressKey(KEY.enter);
    await pressKey(KEY.down);
    await pressKey(KEY.enter);
    await waitFor(() => expect(world.answer).toHaveLength(1));
    expect(screen.getByText('Downloading…')).toBeInTheDocument();
    for (const row of screen.getAllByTestId('subtitle-result')) {
      expect(row).toHaveAttribute('aria-disabled', 'true');
    }
    // Nor does a search take the list away under it.
    await press(screen.getByRole('button', { name: 'Search' }));
    expect(world.searches).toHaveLength(1);
    world.answer[0]!(problemResponse('provider_failed', 502));
    // The dialog says it, and nothing beside it.
    expect(await screen.findAllByText(FAILURE)).toHaveLength(1);
    expect(world.downloads).toHaveLength(1);
    expect(world.replans).toHaveLength(0);

    await press(screen.getByRole('button', { name: /Release\.Two/ }));
    await waitFor(() => expect(world.downloads).toHaveLength(2));
    expect(world.downloads[1]).toEqual({
      media_file_id: 'file-1',
      provider: 'subdl',
      subtitle_id: 'r2',
      language: 'fr',
      release_name: 'Release.Two',
      score: 70,
      hearing_impaired: true,
    });
  });

  it('goes out and fails at once without a connection, and is not kept for later', async () => {
    const { world } = await mount();
    await toSecondResult();
    onlineManager.setOnline(false);
    try {
      await pressKey(KEY.enter);
      await waitFor(() => expect(world.answer).toHaveLength(1));
      world.answer[0]!(HttpResponse.error());
      await screen.findByText(FAILURE);
    } finally {
      onlineManager.setOnline(true);
    }
    expect(world.downloads).toHaveLength(1);
  });

  it('closes the dialog and the menu, and the subtitle plays and is remembered like a pick', async () => {
    const { world, queryClient } = await mount();
    await toSecondResult();
    await pressKey(KEY.enter);
    await waitFor(() => expect(world.answer).toHaveLength(1));
    // The download is through a moment before the dialog is gone: one more OK right then.
    const row = document.activeElement as HTMLElement;
    queryClient.getMutationCache().subscribe(({ mutation }) => {
      if (mutation?.state.status === 'success' && row.isConnected) row.click();
    });
    world.answer[0]!(stored());
    await waitFor(() => expect(screen.queryByTestId('player-menu-subtitles')).toBeNull());
    expect(screen.queryByTestId('subtitle-search')).toBeNull();
    await waitFor(() => expect(operations(world)).toEqual(['track_change', 'track_change']));
    await openMenu();
    await waitFor(() =>
      expect(screen.getByRole('menuitemradio', { name: /French/ })).toBeChecked(),
    );
    expect(screen.queryByText('Subtitle downloaded')).toBeNull();
    await waitFor(() => expect(world.saved).toMatchObject([{ subtitle_track_index: 1 }]));
    expect(world.downloads).toHaveLength(1);
  });

  it('says so when it does not play, also when the viewer has closed the dialog meanwhile', async () => {
    const { world } = await mount({ listed: [EMBEDDED] });
    await toSecondResult();
    await pressKey(KEY.enter);
    await waitFor(() => expect(world.answer).toHaveLength(1));
    await pressKey(KEY.back);
    await focusOn('Search subtitles…');
    // Opened again, the dialog knows of it.
    await pressKey(KEY.enter);
    await focusOn('Search');
    expect(screen.getByText('Downloading…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Search' })).toHaveAttribute('aria-disabled', 'true');
    await pressKey(KEY.back);
    await focusOn('Search subtitles…');
    world.answer[0]!(stored());
    await screen.findByText('Subtitle downloaded');
    expect(operations(world)).toEqual(['track_change']);
    // The menu the viewer went back to stays.
    expect(within(screen.getByTestId('player-menu-subtitles')).getByText('Off')).toBeVisible();

    // The server does not know the session any more: the player starts anew, and shows only that it loads.
    server.use(
      http.post(`${BASE_URL}/api/v2/playback/:id/progress`, () =>
        problemResponse('playback_session_not_found', 404),
      ),
      // Passed on to the handler of every start, a moment later.
      http.post(`${BASE_URL}/api/v2/playback/start`, async () => void (await delay(300))),
    );
    sessionAbandoned();
    fireEvent.pause(document.querySelector('video')!);
    await screen.findByTestId('player-loading');
    expect(screen.queryByText('Subtitle downloaded')).toBeNull();
  });

  it.each([
    ['closed the dialog', () => screen.queryByTestId('subtitle-search')],
    ['left the player', () => screen.queryByTestId('player')],
  ])('that fails after the viewer has %s says so all the same', async (_, left) => {
    const { world } = await mount();
    await toSecondResult();
    await pressKey(KEY.enter);
    await waitFor(() => expect(world.answer).toHaveLength(1));
    for (let press = 0; press < 5 && left(); press += 1) await pressKey(KEY.back);
    expect(left()).toBeNull();
    world.answer[0]!(problemResponse('provider_failed', 502));
    expect(await screen.findByText(FAILURE)).toBeVisible();
    expect(world.replans).toHaveLength(0);
  });
});

it('has the keys while it is open: the media keys do nothing, and Back closes one layer at a time', async () => {
  const { state } = await mount();
  await openSearch();
  for (const key of [415, 19, 10252, 413, 417, 412]) await pressKey(key);
  expect(state.play).not.toHaveBeenCalled();
  expect(state.pause).not.toHaveBeenCalled();
  expect(state.seeks).toEqual([]);
  expect(screen.getByTestId('player')).toBeInTheDocument();
  await pressKey(KEY.back);
  await waitFor(() => expect(screen.queryByTestId('subtitle-search')).toBeNull());
  await focusOn('Search subtitles…');
  // The keys are the player's again.
  await pressKey(19);
  expect(state.pause).toHaveBeenCalled();
  await pressKey(KEY.back);
  await waitFor(() => expect(screen.queryByTestId('player-menu-subtitles')).toBeNull());
  expect(screen.getByTestId('player')).toBeInTheDocument();
});
