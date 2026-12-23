import { describe, expect, it } from 'vitest';
import type { components } from '../../api/generated/schema';
import de from '../../i18n/de.json';
import en from '../../i18n/en.json';
import { catalogItem } from '../../test/flowFixtures';
import type { CatalogItem } from '../../ui/media';
import { cardEntries, removedText } from './entries';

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
      'a season on the watchlist without anything to play',
      { type: 'season', user_state: state({ in_watchlist: true }) },
      ['Mark Season Watched', 'Remove from Watchlist'],
    ],
    ['a series with neither a state nor anything to play', { type: 'series' }, []],
  ])('%s', (_name, item, expected) => {
    expect(labels(item)).toEqual(expected);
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
