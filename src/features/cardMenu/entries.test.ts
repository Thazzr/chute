import { describe, expect, it } from 'vitest';
import type { components } from '../../api/generated/schema';
import { de, en } from '../../i18n/messages';
import { episodeOf, rollup, seasonOf } from '../../test/detailFixtures';
import { catalogItem } from '../../test/flowFixtures';
import type { CatalogItem } from '../../ui/media';
import type { Episode, Season } from '../detail/info';
import type { PersonalList } from '../lists/lists';
import { cardEntries, clearsShow, episodeItem, removedText, seasonItem } from './entries';

type State = components['schemas']['CatalogItemUserState'];

const state = (overrides: Partial<State> = {}): State => ({
  in_watchlist: false,
  is_favorite: false,
  not_interested: false,
  played: false,
  ...overrides,
});
const labels = (overrides: Partial<CatalogItem>) =>
  cardEntries(catalogItem({ content_id: 'x', ...overrides })).map(({ label }) => en[label]);

const LISTS = ['Add to Favorites', 'Add to Watchlist', 'Not Interested'];
const REMOVE_CW = 'Remove from Continue Watching';
const inProgress = {
  position_seconds: 60,
  item_source: 'in_progress',
  progress_updated_at: '2026-01-02T03:04:05.000Z',
};
const nextUp = { item_source: 'next_up', series_id: 'ser' };

describe('cardEntries', () => {
  it.each<[string, Partial<CatalogItem>, string[]]>([
    [
      'an unstarted movie',
      { type: 'movie', user_state: state() },
      ['Play', 'Mark Watched', ...LISTS],
    ],
    [
      'a movie whose type is written differently',
      { type: ' Movie ', position_seconds: 60, user_state: state() },
      ['Resume', 'Play from Beginning', 'Mark Watched', 'Mark Unwatched', ...LISTS],
    ],
    [
      'a movie in progress',
      { type: 'movie', position_seconds: 60, user_state: state() },
      ['Resume', 'Play from Beginning', 'Mark Watched', 'Mark Unwatched', ...LISTS],
    ],
    [
      'a watched movie',
      { type: 'movie', user_state: state({ played: true }) },
      ['Play', 'Play from Beginning', 'Mark Unwatched', ...LISTS],
    ],
    [
      'a movie on every list',
      {
        type: 'movie',
        user_state: state({ is_favorite: true, in_watchlist: true, not_interested: true }),
      },
      [
        'Play',
        'Mark Watched',
        'Remove from Favorites',
        'Remove from Watchlist',
        'Show in Recommendations',
      ],
    ],
    [
      'a movie of Continue Watching',
      { type: 'movie', ...inProgress, user_state: state() },
      ['Resume', 'Play from Beginning', 'Mark Watched', 'Mark Unwatched', ...LISTS, REMOVE_CW],
    ],
    ['a movie the server says nothing of the viewer about', { type: 'movie' }, ['Play']],
    [
      'the same, in progress',
      { type: 'movie', position_seconds: 60 },
      ['Resume', 'Play from Beginning', 'Mark Unwatched'],
    ],
    ['an unstarted episode', { type: 'episode', user_state: state() }, ['Play', 'Mark Watched']],
    [
      'an episode of Continue Watching',
      { type: 'episode', ...inProgress, user_state: state() },
      ['Resume', 'Play from Beginning', 'Mark Watched', 'Mark Unwatched', REMOVE_CW],
    ],
    [
      'an episode of Next Up',
      { type: 'episode', ...nextUp, user_state: state() },
      ['Play', 'Mark Watched', 'Remove from Next Up'],
    ],
    [
      'a watched episode on both lists',
      {
        type: 'episode',
        user_state: state({ played: true, is_favorite: true, in_watchlist: true }),
      },
      [
        'Play',
        'Play from Beginning',
        'Mark Unwatched',
        'Remove from Favorites',
        'Remove from Watchlist',
      ],
    ],
    [
      'a series with something to play',
      { type: 'series', play_content_id: 'e1', user_state: state() },
      ['Play', 'Mark Series Watched', ...LISTS],
    ],
    [
      'a series that carries the position of its episode',
      { type: 'series', play_content_id: 'e1', position_seconds: 60, user_state: state() },
      ['Play', 'Mark Series Watched', ...LISTS],
    ],
    [
      'a watched series without anything to play',
      { type: 'series', user_state: state({ played: true }) },
      ['Mark Series Unwatched', ...LISTS],
    ],
    [
      'a season with something to play',
      { type: 'season', play_content_id: 'e1', user_state: state({ played: true }) },
      ['Play', 'Mark Season Unwatched'],
    ],
    [
      'a season that carries the position of its episode',
      { type: 'season', play_content_id: 'e1', position_seconds: 600, user_state: state() },
      ['Play', 'Mark Season Watched'],
    ],
    [
      'a season on the watchlist without anything to play',
      { type: 'season', user_state: state({ in_watchlist: true }) },
      ['Mark Season Watched', 'Remove from Watchlist'],
    ],
    ['a series with neither a state nor anything to play', { type: 'series' }, []],
  ])('%s', (_name, item, expected) => {
    expect(labels(item)).toEqual(expected);
  });

  it.each<[PersonalList, string, Partial<CatalogItem>, string[]]>([
    ...(['favorites', 'watchlist'] as const).map(
      (list): [PersonalList, string, Partial<CatalogItem>, string[]] => [
        list,
        'a movie',
        { type: 'movie', user_state: state({ is_favorite: true, in_watchlist: true }) },
        [
          'Play',
          'Mark Watched',
          'Remove from Favorites',
          'Remove from Watchlist',
          'Not Interested',
        ],
      ],
    ),
    [
      'history',
      'a watched movie',
      { type: 'movie', user_state: state({ played: true }) },
      ['Play', 'Play from Beginning', 'Mark Unwatched', ...LISTS, 'Remove from History'],
    ],
    [
      'history',
      'a movie of Continue Watching',
      { type: 'movie', ...inProgress, user_state: state() },
      [
        'Resume',
        'Play from Beginning',
        'Mark Watched',
        'Mark Unwatched',
        ...LISTS,
        REMOVE_CW,
        'Remove from History',
      ],
    ],
    [
      'history',
      'a watched episode',
      { type: 'episode', user_state: state({ played: true }) },
      ['Play', 'Play from Beginning', 'Mark Unwatched', 'Remove from History'],
    ],
    // Whatever the server says of it, a title of the history can leave it.
    ['history', 'a series without a state', { type: 'series' }, ['Remove from History']],
  ])('in the %s: %s', (list, _name, item, expected) => {
    const entries = cardEntries(catalogItem({ content_id: 'x', ...item }), true, list);
    expect(entries.map(({ label }) => en[label])).toEqual(expected);
  });

  it.each([
    ['movie', false],
    ['episode', false],
    ['season', true],
    [' Series ', true],
  ])('leaving the history clears the whole show for a %s: %s', (type, whole) => {
    expect(clearsShow(catalogItem({ type }))).toBe(whole);
  });

  it('plays what the card points at, and names the state each entry sets', () => {
    const series = catalogItem({
      content_id: 'ser',
      type: 'series',
      play_content_id: 'e1',
      user_state: state({ in_watchlist: true }),
    });
    expect(cardEntries(series).map(({ action }) => action)).toEqual([
      { kind: 'play', target: { ...series, content_id: 'e1' } },
      { kind: 'watched', played: true },
      { kind: 'flag', flag: 'is_favorite', on: true },
      { kind: 'flag', flag: 'in_watchlist', on: false },
      { kind: 'flag', flag: 'not_interested', on: true },
    ]);
    const movie = catalogItem({ content_id: 'm', type: 'movie', ...inProgress });
    expect(cardEntries(movie).map(({ action }) => action)).toEqual([
      { kind: 'play', target: movie },
      { kind: 'beginning', target: movie },
      { kind: 'watched', played: false },
      { kind: 'remove', surface: 'continue_watching' },
    ]);
  });
});

it.each<[string, Partial<CatalogItem>, object | undefined]>([
  ['a film', { type: 'Movie', title: 'Dune' }, { contentId: 'x', type: 'movie', title: 'Dune' }],
  [
    'an episode',
    { type: 'episode', title: 'Pilot', series_title: 'Moss' },
    { contentId: 'x', type: 'episode', title: 'Moss' },
  ],
  [
    'a series, for the episode it points at',
    { type: 'series', title: 'Moss', play_content_id: 'e7' },
    { contentId: 'e7', type: 'episode', title: 'Moss' },
  ],
  [
    'a season, for the episode it points at',
    { type: 'season', title: 'Season 1', play_content_id: 'e7' },
    { contentId: 'e7', type: 'episode', title: 'Season 1' },
  ],
  ['a series with nothing to play', { type: 'series' }, undefined],
  ['what no party can play', { type: 'audiobook' }, undefined],
])('offers a Watch Party for %s, where there are any', (_, changes, title) => {
  const offered = (parties: boolean) =>
    cardEntries(catalogItem({ content_id: 'x', ...changes }), true, undefined, parties)
      .map(({ action }) => action)
      .filter(({ kind }) => kind === 'party');
  expect(offered(true)).toEqual(title ? [{ kind: 'party', title }] : []);
  expect(offered(false)).toEqual([]);
});

describe('the entries of the rows of a detail page', () => {
  const texts = (item: CatalogItem, playable?: boolean) =>
    cardEntries(item, playable).map(({ label }) => en[label]);

  it.each<[string, Partial<Episode>, string[]]>([
    ['an episode without watch data', {}, ['Play', 'Mark Watched']],
    ['an unstarted episode', { user_data: rollup() }, ['Play', 'Mark Watched']],
    [
      'an episode in progress',
      { user_data: rollup({ position_seconds: 5, duration_seconds: 2700 }) },
      ['Resume', 'Play from Beginning', 'Mark Watched', 'Mark Unwatched'],
    ],
    [
      'a watched episode',
      { user_data: rollup({ played: true, position_seconds: 0 }) },
      ['Play', 'Play from Beginning', 'Mark Unwatched'],
    ],
    [
      'a watched episode that is being watched again',
      { user_data: rollup({ played: true, position_seconds: 600, duration_seconds: 2700 }) },
      ['Resume', 'Play from Beginning', 'Mark Watched', 'Mark Unwatched'],
    ],
  ])('%s', (_name, over, expected) => {
    expect(texts(episodeItem(episodeOf(1, 2, over), 'An Episode'))).toEqual(expected);
  });

  it('an episode that cannot play has neither play entry', () => {
    const watched = episodeOf(1, 2, { user_data: rollup({ played: true }) });
    expect(texts(episodeItem(watched, 'An Episode'), false)).toEqual(['Mark Unwatched']);
  });

  const target = { play_content_id: 'e12' };
  it.each<[string, Partial<Season>, string[]]>([
    ['a season without watch data', target, ['Play', 'Mark Season Watched']],
    ['an unstarted season', { ...target, user_data: rollup() }, ['Play', 'Mark Season Watched']],
    [
      'a season partly watched, with the position of its next episode',
      { ...target, user_data: rollup({ watched_count: 1, position_seconds: 600 }) },
      ['Play', 'Mark Season Watched'],
    ],
    [
      'a watched season',
      { ...target, user_data: rollup({ played: true, watched_count: 3 }) },
      ['Play', 'Mark Season Unwatched'],
    ],
    ['a season without anything to play', { user_data: rollup() }, ['Mark Season Watched']],
  ])('%s', (_name, over, expected) => {
    expect(texts(seasonItem(seasonOf(1, over), 'Season 1'))).toEqual(expected);
  });

  it('play the episode itself and the episode a season points at', () => {
    const play = (item: CatalogItem) => cardEntries(item)[0]!.action;
    expect(play(episodeItem(episodeOf(1, 2), 'An Episode'))).toMatchObject({
      kind: 'play',
      target: { content_id: 'e12' },
    });
    expect(play(seasonItem(seasonOf(1, target), 'Season 1'))).toMatchObject({
      kind: 'play',
      target: { content_id: 'e12' },
    });
  });
});

describe('removedText', () => {
  const BOTH = [
    'Removed from Continue Watching and Next Up',
    'Aus „Weiterschauen“ und „Nächste Folgen“ entfernt',
  ];
  it.each([
    ['episode', 'continue_watching', BOTH],
    ['episode', 'next_up', BOTH],
    ['series', 'continue_watching', BOTH],
    ['series', 'next_up', BOTH],
    [' Episode ', 'next_up', BOTH],
    [
      'movie',
      'continue_watching',
      ['Removed from Continue Watching', 'Aus „Weiterschauen“ entfernt'],
    ],
    ['movie', 'next_up', ['Removed from Next Up', 'Aus „Nächste Folgen“ entfernt']],
  ] as const)('for a %s of %s', (type, surface, texts) => {
    const key = removedText({ surface, item: catalogItem({ type }) });
    expect([en[key], de[key]]).toEqual(texts);
  });

  it('names the Next Up row in the menu as the row names itself', () => {
    expect(de['card.menu.removeFromNextUp']).toBe(`Aus „${de['section.title.nextUp']}“ entfernen`);
  });
});
