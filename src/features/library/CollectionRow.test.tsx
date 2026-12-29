// Rows of collections on Home and in a library, and the page a personal collection opens.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { components } from '../../api/generated/schema';
import { Session } from '../../api/session';
import { setFocus } from '../../app/nav';
import { account, BASE_URL } from '../../test/apiFixtures';
import { library, profile, profileCollection } from '../../test/flowFixtures';
import { homeSection, serveHome } from '../../test/homeFixtures';
import { serveLibrary, titles } from '../../test/libraryFixtures';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
import { serveShuffle, shuffleCapability } from '../../test/shuffleFixtures';
import { FocusIndexMemory, type SectionCollection } from '../../ui/media';
import { HomeScreen } from '../home/HomeScreen';
import { CollectionScreen } from './CollectionScreen';
import { LibraryMemory } from './libraryMemory';
import { LibraryScreen } from './LibraryScreen';
import type { CollectionTarget } from './targets';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function signedIn() {
  const session = new Session(memoryStorage());
  session.set({
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  return session;
}

const collection = (id: string, more: Partial<SectionCollection> = {}): SectionCollection => ({
  id,
  item_count: 12,
  library_id: '7',
  poster_is_collage: false,
  poster_url: '',
  source: 'library',
  title: `Collection ${id}`,
  ...more,
});
const personal = (id: string, creator_profile_id: string) =>
  collection(id, { source: 'user', library_id: undefined, creator_profile_id });

const shelf = (collections: SectionCollection[]): components['schemas']['Section'] =>
  homeSection('shelf', 0, {
    section_type: 'collection_posters',
    featured: true,
    collections,
    total_count: collections.length,
  });

function serveProfiles() {
  server.use(
    http.get(`${BASE_URL}/api/v2/profiles`, () =>
      HttpResponse.json(
        profileCollection([
          profile({ id: 'p1', name: 'Alex' }),
          profile({ id: 'p2', name: 'Kim' }),
        ]),
      ),
    ),
  );
}

function showHome(sections: components['schemas']['Section'][]) {
  serveHome(server, { sections });
  serveProfiles();
  const onOpenCollection = vi.fn<(target: CollectionTarget) => void>();
  renderWithSilo(
    <HomeScreen
      rowMemory={new FocusIndexMemory()}
      onPlay={vi.fn()}
      onOpenDetail={vi.fn()}
      onExploreSection={vi.fn()}
      onOpenCollection={onOpenCollection}
    />,
    { session: signedIn() },
  );
  return onOpenCollection;
}

describe('a row of collections', () => {
  it('shows each collection with its number of titles, and who made a personal one', async () => {
    showHome([shelf([collection('a'), personal('b', 'p1'), personal('c', 'p2')])]);
    await screen.findByRole('button', { name: 'Collection c, 12 titles, by Kim' });
    const row = within(screen.getByTestId('row-shelf'));
    // The collections are the whole row: there is no "Explore all" behind them.
    expect(row.getAllByRole('button').map((card) => card.getAttribute('aria-label'))).toEqual([
      'Collection a, 12 titles',
      'Collection b, 12 titles, User collection',
      'Collection c, 12 titles, by Kim',
    ]);
    expect(row.getAllByTestId('card-pill-end').map((pill) => pill.textContent)).toEqual([
      '12',
      '12',
      '12',
    ]);
  });

  it('is left out when it is empty', async () => {
    showHome([shelf([]), homeSection('recent')]);
    await screen.findByTestId('row-recent');
    expect(screen.queryByTestId('row-shelf')).toBeNull();
  });

  it('opens a collection of a library in that library, and a personal one without any', async () => {
    const onOpenCollection = showHome([shelf([collection('a'), personal('b', 'p2')])]);
    fireEvent.click(await screen.findByRole('button', { name: /^Collection a/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Collection b/ }));
    expect(onOpenCollection.mock.calls).toEqual([
      [{ libraryId: '7', collectionId: 'a', title: 'Collection a' }],
      [{ libraryId: undefined, collectionId: 'b', title: 'Collection b' }],
    ]);
  });

  it('gives the hero the collection that has the focus', async () => {
    showHome([homeSection('recent'), shelf([collection('a', { backdrop_url: '/img/a.webp' })])]);
    const card = await screen.findByRole('button', { name: /^Collection a/ });
    expect(screen.getByTestId('hero-title')).toHaveTextContent('recent 1');
    void setFocus(card.getAttribute('data-focus-key')!);
    await waitFor(() => expect(screen.getByTestId('hero-title')).toHaveTextContent('Collection a'));
    expect(screen.getByTestId('hero-meta')).toHaveTextContent('12 titles');
    expect(screen.getByTestId('hero-backdrop')).toHaveAttribute('src', `${BASE_URL}/img/a.webp`);
  });

  it("stands in a mixed library too, where the page it opens keeps the tab's kind", async () => {
    serveLibrary(server, {
      libraries: [library({ id: '7', name: 'All', type: 'mixed' })],
      sections: { '7': [shelf([collection('a')])] },
    });
    serveProfiles();
    const onOpenCollection = vi.fn<(target: CollectionTarget) => void>();
    renderWithSilo(
      <LibraryScreen
        kind="series"
        memory={new LibraryMemory()}
        onPlay={vi.fn()}
        onOpenDetail={vi.fn()}
        onExploreSection={vi.fn()}
        onOpenCollection={onOpenCollection}
      />,
      { session: signedIn() },
    );
    fireEvent.click(await screen.findByRole('button', { name: /^Collection a/ }));
    expect(onOpenCollection).toHaveBeenCalledWith({
      libraryId: '7',
      collectionId: 'a',
      title: 'Collection a',
      type: 'series',
    });
  });
});

describe('the page of a personal collection', () => {
  it('reads the titles through the catalog, asks for no library, and shuffles it as a personal one', async () => {
    const shuffles = serveShuffle(server);
    const calls = serveLibrary(server, {
      browse: () => ({
        items: titles('Film', 2),
        total: 2,
        total_exact: true,
        window_cursor: 'c',
      }),
    });
    server.use(
      http.get(`${BASE_URL}/api/v2/shuffles/capabilities`, () =>
        HttpResponse.json(shuffleCapability({ scope_kinds: ['user_collection'] })),
      ),
    );
    renderWithSilo(
      <CollectionScreen
        target={{ collectionId: 'u1', title: 'Rainy Days' }}
        memory={new FocusIndexMemory()}
        onPlay={vi.fn()}
        onOpenDetail={vi.fn()}
        onBack={vi.fn()}
      />,
      { session: signedIn() },
    );
    await screen.findAllByText('Film 1');
    expect(screen.getByTestId('collection-title')).toHaveTextContent('Rainy Days');
    expect(calls.browse.map((query) => [query.get('source'), query.get('collection_id')])).toEqual([
      ['user_collection', 'u1'],
    ]);
    expect(calls.collections).toEqual([]);
    fireEvent.click(await screen.findByRole('button', { name: 'Shuffle' }));
    await waitFor(() =>
      expect(shuffles.starts).toEqual([{ scope: { kind: 'user_collection', id: 'u1' } }]),
    );
  });
});
