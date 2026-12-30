import { QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import { HttpResponse, delay, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import type { components } from '../../api/generated/schema';
import { problemResponse } from '../../test/apiFixtures';
import { KEY, pressKey } from '../../test/keys';
import { renderWithSilo } from '../../test/renderFlow';
import { mediaRequest, REQUESTS } from '../../test/requestsFixtures';
import { serveSettings } from '../../test/settingsFixtures';
import { signedInSession } from '../../test/spoilerFixtures';
import { FocusIndexMemory } from '../../ui/media';
import { RequestTitleScreen } from './RequestTitleScreen';

type S = components['schemas'];

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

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

/** The viewer has asked for the series. With the `request_id` the page reads the request as well. */
const PENDING: S['RequestMediaState'] = {
  requestable: false,
  following: false,
  requested_by_viewer: true,
  state: 'pending',
  status: 'pending',
};

/** The series is asked for from now on, which the page finds out when it reads it again. */
function showAsked(seasons: S['RequestMediaSeason'][] = []) {
  server.use(
    http.get(DETAIL, async () => {
      await delay(100);
      return HttpResponse.json({ ...SERIES, seasons, request: PENDING });
    }),
  );
}

/**
 * The page of the series, with the focus on the button that says `word`. Requests for it are held back
 * until `answer`.
 */
async function openPage(title: Partial<S['RequestMediaDetail']> = {}, word = 'Request series') {
  const onOpenDetail = vi.fn();
  const sent: unknown[] = [];
  let answer: (response: Response) => void = () => undefined;
  const held = new Promise<Response>((resolve) => (answer = resolve));
  serveSettings(server);
  server.use(
    http.get(DETAIL, () => HttpResponse.json({ ...SERIES, ...title })),
    http.post(REQUESTS, async ({ request }) => {
      sent.push(await request.json());
      return (await held).clone();
    }),
  );
  renderWithSilo(
    <RequestTitleScreen
      target={{ mediaType: 'series', tmdbId: 203 }}
      memory={new FocusIndexMemory()}
      onOpenDetail={onOpenDetail}
      onOpenRequest={vi.fn()}
      onBack={vi.fn()}
    />,
    {
      session: signedInSession(),
      queryClient: new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } }),
    },
  );
  const pill = await screen.findByRole('button', { name: word });
  await waitFor(() => expect(pill).toHaveFocus());
  return { pill, sent, answer, onOpenDetail };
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
    const { pill, sent, answer } = await openPage({ seasons });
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

it.each<[string, S['RequestMediaState']]>([
  ['is there', { ...SERIES.request, requestable: false, reason: 'already_available' }],
  ['is asked for and partly there', { ...PENDING, state: 'partially_available' }],
])('a series that %s by now has its page in the library opened', async (_, request) => {
  const { onOpenDetail } = await openPage(
    { request, library_content_id: 's9' },
    'Open in the library',
  );
  await pressKey(KEY.enter);
  expect(onOpenDetail.mock.calls).toEqual([[{ itemId: 's9' }]]);
});

it('a series the library has some seasons of can be asked for the others', async () => {
  await openPage({ seasons: SEASONS, library_content_id: 's9' });
  await pressKey(KEY.enter);
  expect(screen.getByRole('dialog', { name: 'Request seasons' })).toBeInTheDocument();
});

it.each<[string, answer: () => Response, word: string]>([
  [
    'is not theirs',
    () => HttpResponse.json(mediaRequest({ requested_by_user_id: 'x' })),
    'Requested',
  ],
  ['they may not read', () => problemResponse('forbidden', 403), 'Requested'],
  ['the server hides from them', () => problemResponse('not_found', 404), 'Requested'],
  // Whose it is stays unknown then.
  ['cannot be read', () => problemResponse('unavailable', 500), 'Try again'],
])('offers a viewer no way to withdraw a request that %s', async (_, answer, word) => {
  server.use(http.get(`${REQUESTS}/r1`, answer));
  await openPage({ request: { ...PENDING, request_id: 'r1' } }, word);
  expect(screen.queryByRole('button', { name: 'Withdraw request' })).toBeNull();
});

it('the pill gets the focus as soon as the request is taken back', async () => {
  server.use(
    http.get(`${REQUESTS}/r1`, () => HttpResponse.json(mediaRequest())),
    http.post(`${REQUESTS}/r1/cancel`, () => {
      server.use(http.get(DETAIL, () => HttpResponse.json(SERIES)));
      return HttpResponse.json(mediaRequest({ state: 'cancelled', outcome: 'cancelled' }));
    }),
  );
  const { pill } = await openPage({ request: { ...PENDING, request_id: 'r1' } }, 'Requested');
  const withdraw = screen.getByRole('button', { name: 'Withdraw request' });
  for (const key of [KEY.right, KEY.enter, KEY.down, KEY.enter]) await pressKey(key);
  await waitFor(() => expect(withdraw).not.toBeInTheDocument());
  // With the button gone, not only once the navigation library restores a lost focus.
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  expect(pill).toHaveAccessibleName('Request series');
  expect(pill).toHaveFocus();
});
