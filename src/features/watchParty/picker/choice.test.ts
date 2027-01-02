import { expect, it } from 'vitest';
import { translate } from '../../../i18n';
import { episodeOf, itemDetail } from '../../../test/detailFixtures';
import { listed } from '../../../test/listsFixtures';
import { partyMember, partyRoom } from '../../../test/partyFixtures';
import { episodeNaming } from '../../../ui/media/episodeName';
import type { RoomSnapshot } from '../queries';
import {
  missedBefore,
  nextForRoom,
  pickerWay,
  putsUpNext,
  seasonTogether,
  suggestionFields,
  type MemberStates,
} from './choice';
import type { Picker } from './rows';

const upNext = { selected_content_id: 'm2' };
const guest = { self_can_manage_room: false };
it.each<[string, Partial<RoomSnapshot>, ReturnType<typeof pickerWay>, boolean]>([
  ['a host', {}, 'pick', true],
  ['a host with something up next', upNext, 'change', true],
  ['a host whose room votes', { ...upNext, selection_mode: 'vote' }, 'suggest', false],
  ['a guest', { ...guest, ...upNext }, 'suggest', false],
  ['a guest whose room votes', { ...guest, selection_mode: 'vote' }, 'suggest', false],
  ['a host whose room plays', { ...upNext, phase: 'playing' }, null, false],
  ['a guest whose room plays', { ...guest, phase: 'playing' }, null, false],
])('%s has the button and the verb of the room', (_, changes, way, stages) => {
  const room = partyRoom(changes);
  expect(pickerWay(room, { picker: true })).toBe(way);
  expect(putsUpNext(room)).toBe(stages);
  expect(pickerWay(room, { picker: false })).toBeNull();
});

const fields = (...[detail]: Parameters<typeof itemDetail>) =>
  suggestionFields(
    itemDetail(detail),
    (key, params) => translate('en', key, params),
    episodeNaming('en', 'auto'),
  );

it('suggests a film with its year and its poster', () => {
  expect(fields({ content_id: 'm1', title: 'Moss', year: 2019, poster_url: '/moss' })).toEqual({
    content_id: 'm1',
    content_type: 'movie',
    title: 'Moss',
    subtitle: '2019',
    poster_url: '/moss',
  });
});

it('suggests an episode with its place in its series, whose poster it has', () => {
  const episode = {
    content_id: 'e1',
    type: 'episode',
    title: 'Tide',
    series_title: 'Kelp',
    season_number: 2,
    episode_number: 3,
    poster_url: '/still',
    series_poster_url: '/kelp',
  };
  expect(fields(episode)).toEqual({
    content_id: 'e1',
    content_type: 'episode',
    title: 'Tide',
    subtitle: 'Kelp · S2 · E3',
    poster_url: '/kelp',
  });
  const dated = { ...episode, episode_labels: 'air_date' as const, air_date: '2026-11-20' };
  expect(fields(dated).subtitle).toBe('Kelp · Nov 20, 2026');
});

const people = ['Sam', 'Kim', 'Lee'].map((name) => partyMember(name));
/** Who has watched which episodes to the end; the rest is begun or not there at all. */
const watched = (by: Record<string, string[]>): MemberStates => ({
  members: people,
  items: ['e1', 'e2', 'e3'].map((content_id) => ({
    content_id,
    members: people
      .filter(({ profile_id }) => by[profile_id])
      .map(({ user_id, profile_id }) => ({
        user_id,
        profile_id,
        on_watchlist: false,
        state: by[profile_id]!.includes(content_id) ? 'watched' : 'in_progress',
      })),
  })),
});
it.each<[string, Record<string, string[]>, ReturnType<typeof nextForRoom>]>([
  ['where most are', { Sam: ['e1'], Kim: ['e1'] }, { contentId: 'e2', count: 2 }],
  [
    'the earlier one of as many',
    { Sam: ['e1'], Lee: ['e1', 'e2', 'e3'] },
    { contentId: 'e1', count: 1 },
  ],
  ['a gap someone has left', { Sam: ['e1', 'e3'], Kim: ['e1'] }, { contentId: 'e2', count: 2 }],
  [
    'nothing once everyone has seen all',
    { Sam: ['e1', 'e2', 'e3'], Kim: ['e1', 'e2', 'e3'], Lee: ['e1', 'e2', 'e3'] },
    null,
  ],
])('the next episode of the room is %s', (_, by, next) => {
  expect(nextForRoom(['e1', 'e2', 'e3'], watched(by))).toEqual(next);
});

it.each<[string, Record<string, string[]>, ReturnType<typeof missedBefore>]>([
  [
    'whoever has missed what another has seen',
    { Sam: ['e1'], Kim: [], Lee: [] },
    { episode: 1, names: ['Kim', 'Lee'] },
  ],
  [
    'the first such episode',
    { Sam: ['e1', 'e2'], Kim: ['e1'], Lee: ['e2'] },
    { episode: 1, names: ['Lee'] },
  ],
  ['nobody where all have missed the same', { Sam: ['e3'], Kim: [], Lee: [] }, null],
  [
    'nobody where all have seen it',
    { Sam: ['e1', 'e2'], Kim: ['e1', 'e2'], Lee: ['e1', 'e2'] },
    null,
  ],
])('warns before the third episode of %s', (_, by, missed) => {
  const states = watched(by);
  const season = ['e1', 'e2', 'e3'].map((id, index) => episodeOf(1, index + 1, { content_id: id }));
  // Everyone else has begun them, which is not missed either.
  expect(missedBefore(3, season, states)).toBeNull();
  for (const item of states.items)
    item.members = item.members.filter(({ state }) => state === 'watched');
  expect(missedBefore(3, season, states)).toEqual(missed);
});

it('goes on in the season of the episode the room shares, else of the next one of the series', () => {
  const series = {
    item: listed('s1', { type: 'series' }),
    members: [],
    next_up: { content_id: 'e9', season_number: 3, episode_number: 1, member_count: 2 },
  };
  const episode = {
    item: listed('e5', { type: 'episode', series_id: 's1', season_number: 2 }),
    members: [],
  };
  const picker: Picker = { continue_together: [series], members: [], watchlist_union: [] };
  expect(seasonTogether(picker, 's1')).toBe(3);
  expect(seasonTogether({ ...picker, shared_history: [series, episode] }, 's1')).toBe(2);
  expect(seasonTogether(picker, 's2')).toBeUndefined();
  expect(seasonTogether(undefined, 's1')).toBeUndefined();
});
