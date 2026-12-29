import { QueryClient } from '@tanstack/react-query';
import { screen, waitFor } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import type { components } from '../../api/generated/schema';
import { BASE_URL } from '../../test/apiFixtures';
import { KEY, pressKey } from '../../test/keys';
import { renderWithSilo } from '../../test/renderFlow';
import type { WatchTonightCard } from './queries';
import { SuggestionScreen } from './SuggestionScreen';
import { WatchTonightMemory } from './watchTonightMemory';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const movie = (id: string): WatchTonightCard => ({
  content_id: id,
  title: `Film ${id}`,
  type: 'movie',
  status: 'matched',
  watch_tonight_source: 'recommendation',
  genres: [],
  cast: [],
});

const page = (
  items: WatchTonightCard[],
  has_more: boolean,
  paging_limited = false,
): components['schemas']['WatchTonightCardPage'] => ({
  items,
  has_more,
  is_cold: false,
  paging_limited,
});

function setup(answer: (excluded: string[]) => Response | Promise<Response>) {
  const reads: string[][] = [];
  server.use(
    http.get(`${BASE_URL}/api/v2/recommendations/watch-tonight/cards`, ({ request }) => {
      const excluded = new URL(request.url).searchParams.getAll('exclude_ids');
      reads.push(excluded);
      return answer(excluded);
    }),
  );
  const onPlay = vi.fn();
  const onOpenDetail = vi.fn();
  // Genres are chosen for "Something new"; what has been begun is not narrowed by them.
  const memory = new WatchTonightMemory();
  memory.chooseGenres(['Drama']);
  renderWithSilo(
    <SuggestionScreen
      mode="continue"
      memory={memory}
      onPlay={onPlay}
      onOpenDetail={onOpenDetail}
      onBack={vi.fn()}
      onMissing={vi.fn()}
    />,
    { queryClient: new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } }) },
  );
  return { reads, onPlay, onOpenDetail };
}

const button = (name: string) => screen.getByRole('button', { name });

it('names an episode by its air date where its series asks for that', async () => {
  const match = {
    ...movie('e296'),
    type: 'episode',
    title: 'Bulls at Wizards',
    series_title: 'NBA',
    season_number: 2026,
    episode_number: 296,
    episode_labels: 'air_date',
    air_date: '2026-11-20',
  } as const;
  setup(() => HttpResponse.json(page([match], false)));
  expect(await screen.findByText('Nov 20, 2026 – Bulls at Wizards')).toBeInTheDocument();
});

it('names an episode by its series, resumes what its card points at and leads to its own page', async () => {
  const { onPlay, onOpenDetail } = setup(() =>
    HttpResponse.json(
      page(
        [
          {
            ...movie('e2'),
            type: 'episode',
            title: 'The Cup',
            watch_tonight_source: 'continue_watching',
            series_id: 's1',
            series_title: 'A Show',
            season_number: 1,
            episode_number: 2,
            play_content_id: 'e2-file',
            position_seconds: 600,
            year: 2020,
            runtime: 103,
            content_rating: 'PG',
            genres: ['Drama', 'Crime', 'Comedy', 'Horror'],
            overview: 'Somebody ordered a second cup.',
            cast: [{ name: 'Ann Actor' }, { name: 'Bo Actor' }],
          },
        ],
        false,
      ),
    ),
  );
  const suggestion = await screen.findByTestId('suggestion');
  expect([...suggestion.children].slice(0, -1).map((line) => line.textContent)).toEqual([
    'Continue watching',
    'A Show',
    'S1 · E2 – The Cup',
    '2020 · 1h 43m · PG',
    'Drama · Crime · Comedy',
    'Somebody ordered a second cup.',
    'With Ann Actor, Bo Actor',
  ]);
  await waitFor(() => expect(button('Resume')).toHaveFocus());
  await pressKey(KEY.enter);
  expect(onPlay).toHaveBeenCalledWith(expect.objectContaining({ content_id: 'e2-file' }), {
    kind: 'resume',
  });
  button('More info').click();
  expect(onOpenDetail).toHaveBeenCalledWith({ itemId: 'e2' });
});

it('walks on past the page it has read, without the cards already shown, and back again', async () => {
  let release = () => undefined as void;
  const { reads } = setup(async (excluded) => {
    if (excluded.length === 0) return HttpResponse.json(page([movie('1'), movie('2')], true));
    await new Promise<void>((resolve) => (release = resolve));
    return HttpResponse.json(page([movie('3')], false));
  });
  await screen.findByRole('heading', { name: 'Film 1' });
  await waitFor(() => expect(button('Play')).toHaveFocus());
  expect(screen.queryByRole('button', { name: 'Back to the last one' })).toBeNull();
  button('Another').focus();
  await pressKey(KEY.enter);
  expect(screen.getByRole('heading', { name: 'Film 2' })).toBeInTheDocument();

  // The page is used up: the card stays while the next one is read, however often OK is pressed.
  await pressKey(KEY.enter);
  await waitFor(() => expect(button('Another')).toHaveAttribute('aria-busy', 'true'));
  await pressKey(KEY.enter);
  expect(screen.getByRole('heading', { name: 'Film 2' })).toBeInTheDocument();
  await waitFor(() => expect(reads).toEqual([[], ['1', '2']]));
  release();
  expect(await screen.findByRole('heading', { name: 'Film 3' })).toBeInTheDocument();
  expect(button('Another')).toHaveFocus();

  button('Back to the last one').focus();
  await pressKey(KEY.enter);
  expect(screen.getByRole('heading', { name: 'Film 2' })).toBeInTheDocument();
  await pressKey(KEY.enter);
  expect(screen.getByRole('heading', { name: 'Film 1' })).toBeInTheDocument();
  // At once: the navigation's own repair takes 300 ms, in which no key works.
  expect(button('Play')).toHaveFocus();
});

it('asks without exclusions once the server takes no more of them, and excludes what came since', async () => {
  const pages = [
    page([movie('1')], true, true),
    page([movie('1'), movie('4')], true),
    page([movie('5')], false),
  ];
  const { reads } = setup(() => HttpResponse.json(pages.shift()));
  await screen.findByRole('heading', { name: 'Film 1' });
  for (let press = 0; press < 3; press += 1) {
    await waitFor(() => expect(button('Another')).toHaveAttribute('aria-busy', 'false'));
    button('Another').focus();
    await pressKey(KEY.enter);
  }
  expect(await screen.findByRole('heading', { name: 'Film 5' })).toBeInTheDocument();
  expect(reads).toEqual([[], [], ['1', '4']]);
});

it('offers Retry when the first read fails, and keeps the card with a word when a later one does', async () => {
  let failing = true;
  setup((excluded) =>
    failing
      ? HttpResponse.json({}, { status: 500 })
      : HttpResponse.json(page([movie(String(excluded.length + 1))], true)),
  );
  await waitFor(() => expect(button('Try again')).toHaveFocus());
  failing = false;
  await pressKey(KEY.enter);
  await screen.findByRole('heading', { name: 'Film 1' });
  await waitFor(() => expect(button('Play')).toHaveFocus());

  failing = true;
  button('Another').focus();
  await pressKey(KEY.enter);
  expect(await screen.findByTestId('notice')).toHaveTextContent('Failed to load recommendations.');
  expect(screen.getByRole('heading', { name: 'Film 1' })).toBeInTheDocument();
  failing = false;
  await pressKey(KEY.enter);
  expect(await screen.findByRole('heading', { name: 'Film 2' })).toBeInTheDocument();
});

it('offers Back alone when there is nothing to continue: no genre kept anything away', async () => {
  setup(() => HttpResponse.json(page([], false)));
  await waitFor(() => expect(button('Back')).toHaveFocus());
  expect(screen.getAllByRole('button')).toHaveLength(1);
});
