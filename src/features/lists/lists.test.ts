import { describe, expect, it } from 'vitest';
import { en } from '../../i18n/messages';
import { ShellMemory } from '../../app/shell/tabs';
import {
  appliedOrder,
  chooseSort,
  chooseType,
  LIST_TYPES,
  listSorts,
  OWN_ORDER,
  sortLabels,
  type ListOrder,
  type ListSelection,
  type ListSort,
  type PersonalList,
} from './lists';
import { ListsMemory } from './listsMemory';

const DEFAULT_LIST: ListSelection = { ...OWN_ORDER, type: 'all' };

const COMMON: [ListSort, string][] = [
  ['title', 'Title'],
  ['added_at', 'Date added'],
  ['release_date', 'Release date'],
  ['last_air_date', 'Latest episode air date'],
  ['latest_episode_added', 'Latest episode added'],
  ['year', 'Year'],
  ['content_rating', 'Content rating'],
  ['runtime', 'Runtime'],
  ['rating_imdb', 'IMDb rating'],
  ['rating_tmdb', 'TMDB rating'],
  ['resolution', 'Resolution'],
  ['bitrate', 'Bitrate'],
];

describe('the sorts of a list', () => {
  it.each<[PersonalList, [ListSort, string][]]>([
    ['favorites', [['list', 'List order'], ...COMMON]],
    ['watchlist', [['list', 'List order'], ...COMMON]],
    ['history', [['list', 'Watch history'], ...COMMON, ['date_viewed', 'Date viewed']]],
  ])('of the %s start with its own order', (list, expected) => {
    const labels = sortLabels(list);
    expect(listSorts(list).map((sort) => [sort, en[labels[sort]]])).toEqual(expected);
  });
});

describe('chooseSort', () => {
  const by = (sort: ListSort, over: Partial<ListSelection> = {}): ListSelection => ({
    sort,
    descending: true,
    type: 'all',
    ...over,
  });

  it.each<[string, ListSelection, ListSort, ListSelection]>([
    ['a title starts at A', DEFAULT_LIST, 'title', by('title', { descending: false })],
    [
      'a content rating starts at the lowest',
      DEFAULT_LIST,
      'content_rating',
      by('content_rating', { descending: false }),
    ],
    ['every other starts at the highest', DEFAULT_LIST, 'year', by('year')],
    ['the same again turns round', by('year'), 'year', by('year', { descending: false })],
    [
      'the own order keeps the type and has no direction',
      by('year', { type: 'movie' }),
      'list',
      { ...DEFAULT_LIST, type: 'movie' },
    ],
    [
      'an air date shows episodes',
      by('year', { type: 'movie' }),
      'last_air_date',
      by('last_air_date', { type: 'episode' }),
    ],
    [
      'a new episode shows series in place of movies',
      by('year', { type: 'movie' }),
      'latest_episode_added',
      by('latest_episode_added', { type: 'series' }),
    ],
    [
      'and in place of episodes',
      by('year', { type: 'episode' }),
      'latest_episode_added',
      by('latest_episode_added', { type: 'series' }),
    ],
    [
      'but leaves all media',
      by('year'),
      'latest_episode_added',
      by('latest_episode_added', { type: 'all' }),
    ],
    [
      'another sort keeps the type',
      by('title', { type: 'episode' }),
      'year',
      by('year', { type: 'episode' }),
    ],
  ])('%s', (_name, current, sort, expected) => {
    expect(chooseSort(current, sort)).toEqual(expected);
  });
});

describe('chooseType', () => {
  it('keeps a sort that goes with every type', () => {
    const current: ListSelection = { sort: 'year', descending: true, type: 'all' };
    for (const type of LIST_TYPES) expect(chooseType(current, type)).toEqual({ ...current, type });
  });

  it.each<[ListSort, string[]]>([
    ['last_air_date', ['series', 'episode']],
    ['latest_episode_added', ['series']],
  ])('changes from %s to the title for a type it means nothing for', (sort, kept) => {
    const current: ListSelection = { sort, descending: true, type: 'series' };
    for (const type of LIST_TYPES) {
      expect(chooseType(current, type)).toEqual(
        kept.includes(type) ? { ...current, type } : { sort: 'title', descending: false, type },
      );
    }
  });
});

describe('appliedOrder', () => {
  it.each<[string, PersonalList, { field: string; order: string } | undefined, unknown]>([
    ['nothing saved', 'watchlist', undefined, OWN_ORDER],
    ['an empty field', 'favorites', { field: '', order: '' }, OWN_ORDER],
    [
      'downwards',
      'favorites',
      { field: 'year', order: 'desc' },
      { sort: 'year', descending: true },
    ],
    ['upwards', 'watchlist', { field: 'year', order: 'asc' }, { sort: 'year', descending: false }],
    ['one the app does not offer', 'watchlist', { field: 'author', order: 'desc' }, undefined],
    ['the history has none', 'history', { field: 'year', order: 'desc' }, OWN_ORDER],
  ])('%s', (_name, list, applied, expected) => {
    expect(appliedOrder(list, applied)).toEqual(expected);
  });
});

describe('ListsMemory', () => {
  const byYear: ListOrder = { sort: 'year', descending: true };

  it('starts on the favourites in their own order, and forgets everything on a new sign-in', () => {
    const memory = new ListsMemory();
    const all = (list: PersonalList) => [memory.orderOf(list), memory.typeOf(list)];
    expect([memory.view, ...all('history')]).toEqual(['favorites', OWN_ORDER, 'all']);
    memory.show('history');
    memory.setOrder('history', byYear);
    memory.setType('history', 'movie');
    memory.indices.set('list:history', 3);
    expect([memory.view, ...all('history')]).toEqual(['history', byYear, 'movie']);
    // Each view has its own.
    expect(all('watchlist')).toEqual([OWN_ORDER, 'all']);
    memory.reset();
    expect([memory.view, ...all('history')]).toEqual(['favorites', OWN_ORDER, 'all']);
    expect(memory.visit).toEqual({});
    expect(memory.indices.get('list:history')).toBeUndefined();
  });

  it('keeps the sort of a visit until another view takes the place of this one', () => {
    const memory = new ListsMemory();
    memory.visit.order = byYear;
    memory.show('favorites');
    expect(memory.visit).toEqual({ order: byYear });
    memory.show('watchlist');
    expect(memory.visit).toEqual({});
  });

  it('keeps the sort of a visit until another tab takes the place of this one', () => {
    const shell = new ShellMemory();
    shell.selectTab('yourStuff');
    shell.lists.visit.order = byYear;
    shell.selectTab('yourStuff');
    expect(shell.lists.visit).toEqual({ order: byYear });
    shell.selectTab('home');
    expect(shell.lists.visit).toEqual({});
  });
});
