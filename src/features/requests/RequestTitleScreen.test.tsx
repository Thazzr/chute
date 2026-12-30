import { screen, waitFor, within } from '@testing-library/react';
import { HttpResponse, delay, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import type { components } from '../../api/generated/schema';
import { BASE_URL, problemResponse } from '../../test/apiFixtures';
import { KEY, pressKey } from '../../test/keys';
import { renderWithSilo } from '../../test/renderFlow';
import { serveSettings } from '../../test/settingsFixtures';
import { FocusIndexMemory } from '../../ui/media';
import { RequestTitleScreen } from './RequestTitleScreen';

type S = components['schemas'];

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const REQUESTS = `${BASE_URL}/api/v2/requests`;
const DETAIL = `${REQUESTS}/detail/series/203`;
/** What a request for the series holds when the viewer names no seasons. */
const ASKED: S['MediaRequestCreate'] = {
  media_type: 'series',
  tmdb_id: 203,
  title: 'Night Bus Society',
  overview: 'Nobody has ever got off at the last stop. '.repeat(8),
};
const SERIES: S['RequestMediaDetail'] = {
  ...ASKED,
  availability: 'missing',
  in_watchlist: false,
  request: { requestable: true, following: false, requested_by_viewer: false },
  genres: [],
  networks: [],
  production_companies: [],
  creators: [],
  cast: [],
  recommendations: [],
  seasons: [],
};
const SEASONS: S['RequestMediaSeason'][] = [1, 2].map((season_number) => ({
  season_number,
  air_date: '2020-01-01',
  episode_count: 8,
  availability: 'missing',
  requested: false,
}));

/** The series is asked for from now on, which the page finds out when it reads it again. */
function showAsked(seasons: S['RequestMediaSeason'][] = []) {
  // Without the id of the request, which the page would read as well.
  const request: S['RequestMediaState'] = {
    requestable: false,
    following: false,
    requested_by_viewer: true,
    state: 'pending',
    status: 'pending',
  };
  server.use(
    http.get(DETAIL, async () => {
      await delay(100);
      return HttpResponse.json({ ...SERIES, seasons, request });
    }),
  );
}

/** The page of the series, with the focus on its pill. Requests for it are held back until `answer`. */
async function openPage(seasons: S['RequestMediaSeason'][] = []) {
  const sent: unknown[] = [];
  let answer: (response: Response) => void = () => undefined;
  const held = new Promise<Response>((resolve) => (answer = resolve));
  serveSettings(server);
  server.use(
    http.get(DETAIL, () => HttpResponse.json({ ...SERIES, seasons })),
    http.post(REQUESTS, async ({ request }) => {
      sent.push(await request.json());
      return (await held).clone();
    }),
  );
  renderWithSilo(
    <RequestTitleScreen
      target={{ mediaType: 'series', tmdbId: 203 }}
      memory={new FocusIndexMemory()}
      onOpenDetail={vi.fn()}
      onOpenRequest={vi.fn()}
      onBack={vi.fn()}
    />,
  );
  const pill = await screen.findByRole('button', { name: 'Request series' });
  await waitFor(() => expect(pill).toHaveFocus());
  return { pill, sent, answer };
}

it.each([
  {
    question: 'Request this series?',
    about: 'Night Bus Society',
    word: 'Request',
    seasons: [],
  },
  {
    question: 'Request seasons',
    about: 'What do you want of Night Bus Society?',
    word: 'Request seasons 1–2',
    seasons: SEASONS,
  },
])(
  '"$question" sends one request at a time, and stays until one has gone through',
  async ({ question, about, word, seasons }) => {
    const { pill, sent, answer } = await openPage(seasons);
    await pressKey(KEY.enter);
    const dialog = within(screen.getByRole('dialog', { name: question }));
    expect(dialog.getByText(about)).toBeInTheDocument();
    const button = dialog.getByRole('button', { name: word });
    expect(button).toHaveFocus();
    expect(sent).toEqual([]);

    await pressKey(KEY.enter);
    await waitFor(() => expect(button).toHaveAccessibleName('Sending …'));
    await pressKey(KEY.enter);

    // The page is read again after a failure; that must not hold up the next try.
    const readAgain = vi.fn(() => delay('infinite'));
    server.use(http.get(DETAIL, readAgain));
    answer(problemResponse('unavailable', 500));
    await screen.findByText('The request did not get through. Try again.');
    await waitFor(() => expect(button).toHaveAccessibleName(word));
    await waitFor(() => expect(readAgain).toHaveBeenCalled());
    expect(sent).toEqual([ASKED]);

    // The dialog leaves for a pill that has its new word already, so OK cannot ask twice.
    showAsked(seasons);
    server.use(http.post(REQUESTS, () => new Response(null, { status: 201 })));
    await pressKey(KEY.enter);
    await waitFor(() => expect(button).not.toBeInTheDocument());
    expect(pill).toHaveAccessibleName('Requested');
    expect(pill).toHaveFocus();
  },
);

it('a request that goes through leaves open what was opened since', async () => {
  const { pill, answer } = await openPage();
  await pressKey(KEY.enter);
  await pressKey(KEY.enter);
  await pressKey(KEY.back);
  await pressKey(KEY.up);
  await pressKey(KEY.enter);
  expect(screen.getByTestId('synopsis-dialog')).toBeInTheDocument();

  showAsked();
  answer(new Response(null, { status: 201 }));
  await waitFor(() => expect(pill).toHaveAccessibleName('Requested'));
  // Still open: OK is on its own button and closes it. On the page, OK would open it again.
  await pressKey(KEY.enter);
  expect(screen.queryByTestId('synopsis-dialog')).toBeNull();
});
