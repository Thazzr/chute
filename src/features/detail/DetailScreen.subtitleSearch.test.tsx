// The subtitle search on a movie's and an episode's page: when it is offered, for which file, and
// what a download does to the page. The dialog itself is held by the player's tests.
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { useState } from 'react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { components } from '../../api/generated/schema';
import { Session } from '../../api/session';
import { getCurrentFocusKey } from '../../app/nav';
import { BASE_URL, account, problemResponse } from '../../test/apiFixtures';
import {
  fileVersion,
  itemDetail,
  rollup,
  serveDetail,
  serveSubtitles,
  serveTrackPrefs,
  storedSubtitle,
} from '../../test/detailFixtures';
import { KEY, pressKey } from '../../test/keys';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
import { PLAY_KEY } from './ActionRow';
import { DetailMemory } from './detailMemory';
import { DetailScreen } from './DetailScreen';

type S = components['schemas'];

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => server.close());

const ENTRY = 'Search subtitles…';
const DOWNLOADED = 'Subtitle downloaded';
const RESULT: S['SubtitleSearchResult'] = {
  id: 'r1',
  language: 'de',
  provider: 'subdl',
  release_name: 'Film.German',
  score: 80,
  hearing_impaired: false,
  downloads: 10,
  format: 'srt',
};
const NEW = storedSubtitle({ id: '9', media_file_id: 'hd', release_name: 'Film.German' });

const item = itemDetail({
  versions: [
    fileVersion({ file_id: 'hd', resolution: '1080p', subtitle_tracks: [] }),
    fileVersion({ file_id: 'uhd', resolution: '2160p', subtitle_tracks: [] }),
  ],
  user_data: rollup({ last_file_id: 'uhd' }),
});

async function setup(
  options: { status?: Partial<S['SubtitleProviderStatus']>; detail?: typeof item } = {},
) {
  serveDetail(server, {
    item: () => options.detail ?? item,
    settings: { values: { 'playback.subtitle_language': 'de' } },
  });
  /** What the server lists for the file "hd"; a test adds what a download stored. */
  const listed: S['StoredSubtitle'][] = [];
  const reads = serveSubtitles(server, { byFile: { hd: listed } });
  const writes = serveTrackPrefs(server);
  const searches: unknown[] = [];
  let answer: (response: Response) => void = () => undefined;
  const downloads: unknown[] = [];
  server.use(
    http.get(`${BASE_URL}/api/v2/subtitles/providers/status`, () =>
      HttpResponse.json({
        state: 'available',
        allowed: true,
        enabled: true,
        providers: ['subdl'],
        revision: 'r1',
        schema_version: 1,
        ...options.status,
      } satisfies S['SubtitleProviderStatus']),
    ),
    http.post(`${BASE_URL}/api/v2/subtitles/search`, async ({ request }) => {
      searches.push(await request.json());
      return HttpResponse.json({
        results: [RESULT],
        warnings: [],
      } satisfies S['SubtitleSearchResults']);
    }),
    http.post(`${BASE_URL}/api/v2/subtitles/download`, async ({ request }) => {
      downloads.push(await request.json());
      return new Promise<Response>((resolve) => (answer = resolve));
    }),
  );
  const session = new Session(memoryStorage());
  session.set({
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  const target = { itemId: item.content_id };
  const memory = new DetailMemory().of({});
  let leave: () => void = () => undefined;
  function Visit() {
    const [open, setOpen] = useState(true);
    leave = () => setOpen(false);
    if (!open) return null;
    const nothing = () => undefined;
    return (
      <DetailScreen
        target={target}
        memory={memory}
        onPlay={nothing}
        onOpenDetail={nothing}
        onOpenPerson={nothing}
        onOpenBoxSet={nothing}
        onOpenCollection={nothing}
        onBack={nothing}
      />
    );
  }
  renderWithSilo(<Visit />, { session });
  // The page's own focus first: it would take back one that a test sets before.
  await waitFor(() => expect(getCurrentFocusKey()).toBe(PLAY_KEY));
  return {
    listed,
    reads,
    searches,
    downloads,
    /** The tracks saved as the title's own choice. */
    saved: () => writes.filter((call) => call.group === 'subtitle-prefs').map((call) => call.body),
    answer: (response: Response) => answer(response),
    leave: () => act(() => leave()),
  };
}

type Page = Awaited<ReturnType<typeof setup>>;

const pill = () => screen.getByTestId('pill-subtitles');
/** Goes to an element and presses OK. */
const press = async (element: HTMLElement) => {
  act(() => element.focus());
  await pressKey(KEY.enter);
};
const openSubtitles = async () => {
  await press(pill());
  return screen.findByTestId('pill-subtitles-dialog');
};
const pickVersion = async (name: RegExp) => {
  await press(screen.getByTestId('pill-version'));
  await press(await screen.findByRole('radio', { name }));
};
/** The file picked that is neither the page's own nor the list's first, the search opened for it, and its one result asked for. */
const downloadForOtherFile = async (page: Page) => {
  await pickVersion(/^1080p/);
  await openSubtitles();
  await press(await screen.findByRole('button', { name: ENTRY }));
  await press(await screen.findByRole('button', { name: 'Search' }));
  await press(await screen.findByTestId('subtitle-result'));
  await waitFor(() => expect(page.downloads).toHaveLength(1));
};
const stored = () => HttpResponse.json({ subtitle: NEW } satisfies S['SubtitleDownloadResult']);

it.each([
  ['movie', item],
  ['episode', { ...item, type: 'episode', series_id: 's1', season_number: 1, episode_number: 1 }],
])(
  'ends the list of a %s without subtitles with the search, which is no choice',
  async (_, detail) => {
    await setup({ detail });
    const list = await openSubtitles();
    const entry = await within(list).findByRole('button', { name: ENTRY });
    expect(
      within(list)
        .getAllByRole('radio')
        .map((row) => row.textContent),
    ).toEqual(['AutoOff', 'Off']);
    expect(within(list).getByRole('radio', { name: 'Off' }).compareDocumentPosition(entry)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  },
);

it('leaves the pill and its list as they are where the search is not offered', async () => {
  await setup({ status: { allowed: false } });
  const list = await openSubtitles();
  await within(list).findByText('No subtitles available.');
  expect(within(list).queryByRole('button', { name: ENTRY })).toBeNull();
});

it('searches for the chosen file, and the downloaded subtitle becomes the choice like a pick', async () => {
  const page = await setup();
  await downloadForOtherFile(page);
  expect(page.searches).toEqual([{ media_file_id: 'hd', languages: ['de'] }]);
  page.listed.push(NEW);
  page.answer(stored());

  expect(await screen.findByText(DOWNLOADED)).toBeVisible();
  await waitFor(() => expect(pill()).toHaveTextContent('SubsGerman · SRT'));
  expect(screen.queryByRole('dialog')).toBeNull();
  await waitFor(() => expect(pill()).toHaveFocus());
  await waitFor(() =>
    expect(page.saved()).toMatchObject([{ track_signature: { source: 'downloaded' } }]),
  );
  // Once when the list opened, and again after the download.
  expect(page.reads).toEqual(['hd', 'hd']);
  expect(within(await openSubtitles()).getByRole('radio', { name: /Film\.German/ })).toBeChecked();
  expect(page.downloads).toMatchObject([{ media_file_id: 'hd', subtitle_id: 'r1' }]);
});

it('picks nothing when the server does not list the downloaded subtitle', async () => {
  const page = await setup();
  await downloadForOtherFile(page);
  page.listed.push(storedSubtitle({ id: '7', media_file_id: 'hd', language: 'es' }));
  page.answer(stored());
  expect(await screen.findByText(DOWNLOADED)).toBeVisible();
  expect(
    await within(await openSubtitles()).findByRole('radio', { name: /Spanish/ }),
  ).not.toBeChecked();
  expect(screen.getByRole('radio', { name: /^Auto/ })).toBeChecked();
  expect(page.saved()).toEqual([]);
});

it.each<[string, (page: Page) => Promise<void> | void, saved: unknown[]]>([
  [
    'picked another choice',
    async () => {
      await pressKey(KEY.back);
      await press(screen.getByRole('radio', { name: 'Off' }));
    },
    [{ subtitle_mode: 'off' }],
  ],
  [
    'picked another file',
    async () => {
      await pressKey(KEY.back);
      await pressKey(KEY.back);
      await pickVersion(/^2160p/);
    },
    [],
  ],
  ['left the page', (page) => page.leave(), []],
])(
  'says a download is through but picks nothing when the viewer has %s',
  async (_, meanwhile, saved) => {
    const page = await setup();
    await downloadForOtherFile(page);
    await meanwhile(page);
    const before = page.reads.length;
    page.listed.push(NEW);
    page.answer(stored());
    expect(await screen.findByText(DOWNLOADED)).toBeVisible();
    await waitFor(() => expect(page.reads.length).toBeGreaterThan(before));
    // Time for the answer of that read, which is when a pick would be made.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(page.saved()).toMatchObject(saved);
    expect(page.saved()).toHaveLength(saved.length);
  },
);

it('says that a download failed after its dialog was closed', async () => {
  const page = await setup();
  await downloadForOtherFile(page);
  await pressKey(KEY.back);
  page.answer(problemResponse('provider_failed', 502));
  expect(await screen.findByText("Couldn't download the subtitle.")).toBeVisible();
  expect(screen.queryByText(DOWNLOADED)).toBeNull();
});
