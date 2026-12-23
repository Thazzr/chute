// Where the menu of a title card is: every screen that shows titles, and nowhere else.
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import type { ReactElement } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCurrentFocusKey, HOLD_OK_MS, setFocus } from '../../app/nav';
import { getPlatform, setPlatformForTests } from '../../platform';
import { EndScreen } from '../../playback/upnext/EndScreen';
import { BASE_URL } from '../../test/apiFixtures';
import { boxSetDetail, boxSetSummary, serveBoxSet } from '../../test/boxSetFixtures';
import { episodeOf, itemDetail, seasonOf, serveDetail } from '../../test/detailFixtures';
import { branding, catalogPage } from '../../test/flowFixtures';
import { holdOk } from '../../test/hold';
import { homeSection, serveHome } from '../../test/homeFixtures';
import { KEY } from '../../test/keys';
import { collectionCard, collectionTab, serveLibrary, titles } from '../../test/libraryFixtures';
import { onDeckEpisode, serveOnDeck } from '../../test/onDeckFixtures';
import { movies, servePerson } from '../../test/personFixtures';
import { renderWithSilo } from '../../test/renderFlow';
import { personMatch, serveSearch } from '../../test/searchFixtures';
import { serveSettings } from '../../test/settingsFixtures';
import { signedInSession } from '../../test/spoilerFixtures';
import { FocusIndexMemory } from '../../ui/media';
import { BoxSetMemory } from '../boxset/boxSetMemory';
import { BoxSetScreen } from '../boxset/BoxSetScreen';
import { DetailMemory } from '../detail/detailMemory';
import { DetailScreen } from '../detail/DetailScreen';
import { HomeScreen } from '../home/HomeScreen';
import { SectionGridScreen } from '../home/SectionGridScreen';
import { CollectionScreen } from '../library/CollectionScreen';
import { LibraryMemory, type LibraryView } from '../library/libraryMemory';
import { LibraryScreen } from '../library/LibraryScreen';
import { PersonMemory } from '../person/personMemory';
import { PersonScreen } from '../person/PersonScreen';
import { SearchMemory } from '../search/searchMemory';
import { SearchScreen } from '../search/SearchScreen';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => {
  serveSettings(server);
  server.use(http.get(`${BASE_URL}/api/v2/theme/branding`, () => HttpResponse.json(branding())));
});
afterEach(() => {
  server.resetHandlers();
  setPlatformForTests(null);
});
afterAll(() => server.close());

/** What any of the screens can start; one spy each, so a test sees that nothing else happened. */
const handlers = () => ({
  onPlay: vi.fn(),
  onOpenDetail: vi.fn(),
  onOpenPerson: vi.fn(),
  onOpenBoxSet: vi.fn(),
  onOpenCollection: vi.fn(),
  onExploreSection: vi.fn(),
  onBack: vi.fn(),
});
type Handlers = ReturnType<typeof handlers>;

const home = (on: Handlers) => <HomeScreen rowMemory={new FocusIndexMemory()} {...on} />;
const library = (on: Handlers, view: LibraryView) => {
  const memory = new LibraryMemory();
  memory.selectView('movie', view);
  return <LibraryScreen kind="movie" memory={memory} {...on} />;
};
const detail = (on: Handlers, itemId: string) => (
  <DetailScreen target={{ itemId }} memory={new DetailMemory().of({})} {...on} />
);
const search = (on: Handlers) => {
  const memory = new SearchMemory();
  memory.setQuery('sa');
  return <SearchScreen memory={memory} {...on} />;
};
const grid = (on: Handlers, of?: { id: string }) => (
  <SectionGridScreen
    sectionId="row"
    title="Row"
    library={of}
    memory={new FocusIndexMemory()}
    {...on}
  />
);

/** Focuses the card with this name and says what it calls itself. */
async function focusCard(name: string | RegExp) {
  const card = (await screen.findAllByRole('button', { name }, { timeout: 5000 }))[0]!;
  const key = card.getAttribute('data-focus-key')!;
  await act(async () => void (await setFocus(key)));
  await waitFor(() => expect(getCurrentFocusKey()).toBe(key));
}

describe('a held OK on a title card opens its menu', () => {
  const page = () => catalogPage(titles('Title', 3));

  it.each<[string, string, (on: Handlers) => ReactElement]>([
    [
      'Home',
      'a 2',
      (on) => {
        serveHome(server, { sections: [homeSection('a', 3)] });
        return home(on);
      },
    ],
    [
      'the full list of a Home row',
      'Title 2',
      (on) => {
        serveHome(server, { page });
        return grid(on);
      },
    ],
    [
      'the full list of a library row',
      'Title 2',
      (on) => {
        serveHome(server, { page });
        return grid(on, { id: 'lib-1' });
      },
    ],
    [
      "a library's Recommended view",
      'a 2',
      (on) => {
        serveLibrary(server, { sections: { 'lib-1': [homeSection('a', 3)] } });
        return library(on, 'recommended');
      },
    ],
    [
      "a library's Browse view",
      'Title 2',
      (on) => {
        serveLibrary(server);
        return library(on, 'browse');
      },
    ],
    [
      'a collection page',
      'c1- 2',
      (on) => {
        serveLibrary(server);
        return (
          <CollectionScreen
            target={{ libraryId: 'lib-1', collectionId: 'c1', title: 'Best' }}
            memory={new FocusIndexMemory()}
            {...on}
          />
        );
      },
    ],
    [
      'a box set page',
      'Film 2',
      (on) => {
        serveBoxSet(server);
        return (
          <BoxSetScreen
            target={{ boxSetId: 'bs-1', libraryId: 'lib-1' }}
            memory={new BoxSetMemory().of({})}
            {...on}
          />
        );
      },
    ],
    [
      'a person page',
      'Movie 2',
      (on) => {
        servePerson(server, { titles: { video: movies(3), movie: movies(3) } });
        return (
          <PersonScreen target={{ personId: 'p-1' }} memory={new PersonMemory().of({})} {...on} />
        );
      },
    ],
    [
      'the search results',
      'Title 2',
      (on) => {
        serveSearch(server);
        return search(on);
      },
    ],
    [
      '"More like this" of a detail page',
      'Like 2',
      (on) => {
        serveDetail(server, { similar: titles('Like', 3) });
        return detail(on, 'm1');
      },
    ],
    [
      "the box set row of a movie's page",
      'Film 2',
      (on) => {
        serveDetail(server, { capabilities: { box_sets: true }, boxSet: boxSetDetail() });
        return detail(on, 'm1');
      },
    ],
  ])('%s', async (_name, title, build) => {
    const on = handlers();
    renderWithSilo(build(on), { session: signedInSession() });
    await focusCard(new RegExp(title));
    await holdOk();
    expect(await screen.findByRole('dialog', { name: title })).toHaveAttribute(
      'data-testid',
      'card-menu',
    );
    for (const spy of Object.values(on)) expect(spy).not.toHaveBeenCalled();
  });
});

describe('every other card has no menu, and OK acts as it goes down', () => {
  const series = () =>
    serveDetail(server, {
      item: () => itemDetail({ content_id: 'ser', type: 'series', versions: [] }),
      seasons: [seasonOf(1), seasonOf(2)],
      episodes: (season) => [episodeOf(season, 1), episodeOf(season, 2)],
    });
  const youTube = vi.fn(() => Promise.resolve('opened' as const));

  it.each<[string, string | RegExp, keyof Handlers | null, (on: Handlers) => ReactElement]>([
    [
      "the featured slide's Play button",
      'Play',
      'onPlay',
      (on) => {
        const featured = homeSection('feat', 3, { featured: true, item_limit: 5 });
        serveHome(server, { sections: [featured, homeSection('a', 3)] });
        return home(on);
      },
    ],
    [
      'an "Explore all" card',
      /^Explore all/,
      'onExploreSection',
      (on) => {
        serveHome(server, { sections: [homeSection('a', 3, { has_more: true })] });
        return home(on);
      },
    ],
    [
      'a collection',
      /Best of/,
      'onOpenCollection',
      (on) => {
        serveLibrary(server, {
          collections: {
            'lib-1': collectionTab('lib-1', [
              { name: 'All', order: 1, cards: [collectionCard('c1', { title: 'Best of' })] },
            ]),
          },
        });
        return library(on, 'collections');
      },
    ],
    [
      'a box set',
      /Great Saga/,
      'onOpenBoxSet',
      (on) => {
        serveSearch(server, { capabilities: { box_sets: true }, boxSets: () => [boxSetSummary()] });
        return search(on);
      },
    ],
    [
      'a person',
      /Sage Actor/,
      'onOpenPerson',
      (on) => {
        serveSearch(server, {
          capabilities: { people_media_scope: true },
          people: () => [personMatch()],
        });
        return search(on);
      },
    ],
    [
      'a cast member',
      /Ann Actor/,
      'onOpenPerson',
      (on) => {
        const cast = [{ name: 'Ann Actor', character: 'Ada', order: 0, person_id: 'p1' }];
        serveDetail(server, { item: () => itemDetail({ cast }) });
        return detail(on, 'm1');
      },
    ],
    [
      'a trailer',
      /The Teaser/,
      null,
      (on) => {
        setPlatformForTests({ ...getPlatform(), openYouTubeVideo: youTube });
        const teaser = {
          site: 'youtube',
          site_key: 'dQw4w9WgXcQ',
          kind: 'teaser',
          is_official: true,
          name: 'The Teaser',
        };
        serveDetail(server, { item: () => itemDetail({ videos: [teaser] }) });
        return detail(on, 'm1');
      },
    ],
    [
      'an extra',
      /Making of it/,
      'onPlay',
      (on) => {
        const extras = [{ content_id: 'x1', kind: 'making_of', title: 'Making of it' }];
        serveDetail(server, { item: () => itemDetail({ extras }) });
        return detail(on, 'm1');
      },
    ],
    [
      'an episode of a detail page',
      /Episode 1\.2/,
      'onOpenDetail',
      (on) => {
        const season = { content_id: 's1', type: 'season', series_id: 'ser', season_number: 1 };
        serveDetail(server, {
          item: () => itemDetail({ ...season, versions: [] }),
          seasons: [seasonOf(1)],
          episodes: () => [episodeOf(1, 1), episodeOf(1, 2)],
        });
        return detail(on, 's1');
      },
    ],
    [
      'a season of a detail page',
      /Season 2/,
      'onOpenDetail',
      (on) => {
        series();
        return detail(on, 'ser');
      },
    ],
    [
      'a card of the end screen',
      /Show d1/,
      'onPlay',
      (on) => {
        serveOnDeck(server, { entries: [onDeckEpisode('d1')] });
        return (
          <EndScreen
            seriesId="other"
            seriesTitle="Other"
            neighbours={{ previous: null, next: null, settled: true, nextEntry: null }}
            ended
            onPlayNext={vi.fn()}
            onPlayItem={on.onPlay}
            onReturn={vi.fn()}
            onClose={vi.fn()}
          />
        );
      },
    ],
  ])('%s', async (_name, title, opens, build) => {
    const on = handlers();
    renderWithSilo(build(on), { session: signedInSession() });
    await focusCard(title);
    const spy = opens ? on[opens] : youTube;
    spy.mockClear();
    fireEvent.keyDown(window, { keyCode: KEY.enter });
    expect(spy).toHaveBeenCalledTimes(1);
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, HOLD_OK_MS + 50)));
    fireEvent.keyUp(window, { keyCode: KEY.enter });
    expect(screen.queryByTestId('card-menu')).toBeNull();
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
