import { expect, it } from 'vitest';
import { homeSection } from '../../../test/homeFixtures';
import { listed } from '../../../test/listsFixtures';
import { partyMember } from '../../../test/partyFixtures';
import {
  isHidden,
  pickerRows,
  sharedProgress,
  type Picker,
  type PickerEntry,
  type PickerReads,
  type PickerTab,
  type Read,
  withoutCard,
} from './rows';

const entry = (id: string, more: Partial<PickerEntry> = {}): PickerEntry => ({
  item: listed(id, { type: 'movie' }),
  members: [],
  ...more,
});
const read = <T>(data: T): Read<T> => ({ data, isPending: false, isLoadingError: false });
const pending: Read<never> = { data: undefined, isPending: true, isLoadingError: false };
const failed: Read<never> = { data: undefined, isPending: false, isLoadingError: true };
const pickerOf = (more: Partial<Picker> = {}): Picker => ({
  continue_together: [entry('begun')],
  members: [],
  watchlist_union: [entry('wanted')],
  ...more,
});
const section = (section_type: string, ...items: ReturnType<typeof listed>[]) =>
  homeSection(section_type, 0, { section_type, items });
const film = (id: string) => listed(id, { type: 'movie' });
const show = (id: string) => listed(id, { type: 'series' });

const reads = (more: Partial<PickerReads> = {}): PickerReads => ({
  picker: read(pickerOf()),
  home: read([
    section('recently_added', film('new')),
    section('continue_watching', film('mine'), listed('ep', { type: 'episode' })),
    section('trending', film('loud'), show('loud show'), listed('album', { type: 'album' })),
    section('genre', show('only shows')),
    section('favorites', film('liked')),
    section('empty'),
    section('popular', film('known')),
    section('fifth', film('too many')),
  ]),
  movies: read([film('added')]),
  series: read([show('added show')]),
  ...more,
});
const shown = (tab: PickerTab, more?: Partial<PickerReads>) =>
  pickerRows(tab, reads(more)).rows.map(
    ({ id, entries }) => `${id}: ${entries.map(({ item }) => item.content_id).join()}`,
  );

it.each<[PickerTab, string[]]>([
  [
    'all',
    [
      'together: begun',
      'personal: mine,ep',
      'watchlists: wanted',
      'trending: loud,loud show',
      'genre: only shows',
      'popular: known',
      'movies: added',
      'series: added show',
    ],
  ],
  ['movies', ['personal: mine', 'trending: loud', 'popular: known', 'movies: added']],
  ['series', ['personal: ep', 'trending: loud show', 'genre: only shows', 'series: added show']],
  ['together', ['together: begun']],
  ['watchlists', ['watchlists: wanted']],
  ['recent', ['movies: added', 'series: added show']],
])('shows the rows of "%s" in their order, without those that are empty', (tab, rows) => {
  expect(shown(tab)).toEqual(rows);
});

it('shows what the room has watched together, and what several have begun only where that is not kept', () => {
  const picker = (shared: PickerEntry[]) => read(pickerOf({ shared_history: shared }));
  expect(shown('together', { picker: picker([entry('shared')]) })).toEqual(['together: shared']);
  expect(shown('together', { picker: picker([]) })).toEqual([]);
});

it('hides an episode that was watched together with its series, and a title of the own by itself', () => {
  const episode = (id: string, series_id: string) => listed(id, { type: 'episode', series_id });
  const picker = pickerOf({
    shared_history: [entry('film'), { item: episode('e1', 's1'), members: [] }],
  });
  const common = { shelf: 'together', item: episode('e2', 's1') } as const;
  const own = { shelf: 'personal', item: episode('e1', 's1') } as const;
  expect([common, own].map((card) => isHidden(picker, card))).toEqual([false, false]);
  const without = withoutCard(withoutCard(picker, common), own);
  expect([common, own].map((card) => isHidden(without, card))).toEqual([true, true]);
  expect(without.shared_history).toEqual([entry('film')]);
  expect(without.hidden_personal).toEqual(['e1']);
});

it('offers to hide in the own row and in what was watched together, and in no other', () => {
  const shelves = (picker: Picker) =>
    pickerRows('all', reads({ picker: read(picker) })).rows.flatMap(({ shelf }) => shelf ?? []);
  expect(shelves(pickerOf({ shared_history: [entry('shared')] }))).toEqual([
    'together',
    'personal',
  ]);
  expect(shelves(pickerOf())).toEqual(['personal']);
});

it('leaves out of the own titles what is hidden, doubled or at the same place in "Together"', () => {
  const at = (id: string, position_seconds?: number) =>
    listed(id, { type: 'movie', position_seconds });
  const personal = shown('movies', {
    picker: read(
      pickerOf({
        hidden_personal: ['hidden'],
        shared_history: [
          entry('same', { resume_position_seconds: 60 }),
          entry('further', { resume_position_seconds: 60 }),
          entry('untouched'),
        ],
      }),
    ),
    home: read([
      section(
        'continue_watching',
        at('hidden'),
        at('same', 60),
        at('further', 90),
        at('untouched'),
      ),
      section('next_up', at('further', 90), at('last')),
      section('in_progress', at('third')),
    ]),
    movies: read([]),
  });
  expect(personal).toEqual(['personal: further,last']);
});

it('stops at the first row that is still read, and tells of a read that failed', () => {
  expect(shown('all', { home: pending })).toEqual(['together: begun']);
  expect(pickerRows('all', reads({ home: pending })).waiting).toBe(true);
  expect(pickerRows('watchlists', reads({ home: pending }))).toMatchObject({
    waiting: false,
    failed: false,
  });
  expect(pickerRows('all', reads({ home: failed }))).toMatchObject({
    waiting: false,
    failed: true,
  });
  expect(shown('all', { home: failed })).toContain('watchlists: wanted');
});

it('draws a shared title as far as the one who is furthest behind', () => {
  const sam = { ...partyMember('Sam'), position_seconds: 50, duration_seconds: 100 };
  const kim = { ...partyMember('Kim'), position_seconds: 20, duration_seconds: 100 };
  const long = { item: listed('m', { duration_seconds: 200 }) };
  expect(sharedProgress(entry('m', { ...long, members: [sam, kim] }))).toBe(0.2);
  expect(
    sharedProgress(entry('m', { ...long, members: [sam, kim], resume_position_seconds: 150 })),
  ).toBe(0.75);
  expect(sharedProgress(entry('m', { members: [partyMember('Kim')] }))).toBeNull();
});
