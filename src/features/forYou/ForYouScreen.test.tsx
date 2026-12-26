import { act, screen, waitFor } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { Session } from '../../api/session';
import { account } from '../../test/apiFixtures';
import { recommendationRow, serveForYou, tasteProfile } from '../../test/forYouFixtures';
import { KEY, pressKey } from '../../test/keys';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
import { FocusIndexMemory } from '../../ui/media';
import { ForYouScreen } from './ForYouScreen';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function setup(lang: 'de' | 'en' = 'en') {
  const session = new Session(memoryStorage());
  session.set({
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onExploreSection = vi.fn();
  renderWithSilo(
    <ForYouScreen
      memory={new FocusIndexMemory()}
      onPlay={vi.fn()}
      onOpenDetail={vi.fn()}
      onExploreSection={onExploreSection}
      onWatchTonight={vi.fn()}
    />,
    { session, lang, queryClient },
  );
  return { queryClient, onExploreSection };
}

const rowTitles = async () =>
  (await screen.findAllByTestId('row-title')).map((title) => title.textContent);

it('reads the rows for the profile and shows them in order, with known titles translated and empty rows left out', async () => {
  const calls = serveForYou(server, {
    rows: [
      recommendationRow('cluster', 2, {
        title: 'Because you enjoy Crime',
        title_key: 'home.section.becauseYouEnjoy',
        title_args: { genres: 'Krimi' },
      }),
      recommendationRow('top_rated', 0),
      recommendationRow('popular', 2, { title: 'New', title_key: 'home.section.notYetKnown' }),
      recommendationRow('editorial', 2, { title: 'Picked by hand' }),
    ],
  });
  setup('de');
  expect(await rowTitles()).toEqual(['Weil du Krimi magst', 'New', 'Picked by hand']);
  expect(calls).toEqual([
    {
      path: '/api/v2/recommendations/discover',
      query: { poster_width: '195' },
      profile: 'p1',
    },
  ]);
});

it.each([
  ['cluster', /^Personalized picks/],
  ['similar_users_liked', /^Personalized picks/],
  ['top_rated', /^Highly rated and recently added titles/],
])('with a row of type %s says where the picks come from', async (type, subtitle) => {
  serveForYou(server, { rows: [recommendationRow('popular'), recommendationRow(type)] });
  setup();
  expect(await screen.findByText(subtitle)).toBeInTheDocument();
});

it('shows what the server knows of the profile’s taste', async () => {
  serveForYou(server);
  setup();
  const card = await screen.findByTestId('taste-card');
  expect(card).toHaveTextContent('Top GenresCrime, DramaFavorite DirectorsAnn Example');
});

it.each([
  ['knows nothing', tasteProfile({ top_genres: [], favorite_directors: [] })],
  ['fails', 500],
])('leaves the taste card out, without a word, when its read %s', async (_, taste) => {
  serveForYou(server, { taste });
  const { queryClient } = setup();
  await rowTitles();
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  expect(screen.queryByTestId('taste-card')).toBeNull();
  expect(screen.queryByTestId('notice')).toBeNull();
});

it('says that the read failed; Retry reads again, and says so when there is nothing to show', async () => {
  serveForYou(server, { rows: 500 });
  setup();
  expect(await screen.findByText('Failed to load recommendations.')).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Watch Tonight' })).toHaveFocus());
  await pressKey(KEY.down);
  expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus();
  expect(screen.queryByTestId('notice')).toBeNull();
  serveForYou(server, { rows: [] });
  await pressKey(KEY.enter);
  expect(await screen.findByText('Nothing to show yet')).toBeInTheDocument();
});

it('keeps the rows when a refresh fails, and says so once', async () => {
  serveForYou(server);
  const { queryClient } = setup();
  await rowTitles();
  const notices: string[] = [];
  const watcher = new MutationObserver(() => {
    const text = screen.queryByTestId('notice')?.textContent;
    if (text) notices.push(text);
  });
  watcher.observe(document.body, { childList: true, subtree: true });
  serveForYou(server, { rows: 503 });
  await act(() => queryClient.refetchQueries({ queryKey: ['recommendations', 'discover'] }));
  await waitFor(() => expect(notices).toEqual(["Couldn't refresh recommendations."]));
  watcher.disconnect();
  expect(await rowTitles()).toEqual(['Row popular']);
});

it('offers "Explore all" only for a row whose kind has a full list', async () => {
  serveForYou(server, {
    rows: [
      recommendationRow('genre_sampler', 1, { kind: 'genre', key: 'Crime', title: 'Top Crime' }),
      recommendationRow('editorial', 1),
      recommendationRow('newer', 1, { kind: 'a-newer-kind' }),
    ],
  });
  const { onExploreSection } = setup();
  await rowTitles();
  const cards = await screen.findAllByRole('button', { name: /Explore all/ });
  expect(cards).toHaveLength(1);
  act(() => cards[0]!.click());
  expect(onExploreSection).toHaveBeenCalledWith({
    kind: 'genre',
    key: 'Crime',
    title: 'Top Crime',
  });
});
