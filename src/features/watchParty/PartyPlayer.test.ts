// What the player says it waits for, and where it starts.
import { expect, it } from 'vitest';
import { translate } from '../../i18n';
import { partyMember, partyRoom } from '../../test/partyFixtures';
import { waitText } from './PartyPlayer';
import { newest, roomPosition } from './queries';

it.each<[string, 'waiting' | 'paused' | 'playing', string[], boolean, string | undefined]>([
  ['one of the others', 'waiting', ['Mia Sommer'], false, 'Warten auf Mia Sommer'],
  ['two', 'waiting', ['Mia Sommer', 'Ben'], false, 'Warten auf Mia Sommer und Ben'],
  ['more', 'waiting', ['Mia Sommer', 'Ben', 'Elif'], false, 'Warten auf 3 andere'],
  // The room is what this player waits for first.
  ['nobody but the viewer', 'waiting', [], true, "Gleich geht's los"],
  ['the room to be reached', 'playing', [], true, 'Hole auf …'],
  ['nothing', 'playing', ['Mia Sommer'], false, undefined],
  ['nothing in a pause', 'paused', ['Mia Sommer'], false, undefined],
])('names %s', (_, playback_state, syncing, catchingUp, text) => {
  const members = [
    partyMember('Alex', { is_self: true, is_syncing: true }),
    partyMember('Jonas Berg'),
    ...syncing.map((name) => partyMember(name, { is_syncing: true })),
  ];
  const room = partyRoom({ phase: 'playing', playback_state, members });
  expect(waitText(room, catchingUp, (key, params) => translate('de', key, params), 'de')).toBe(
    text,
  );
});

it.each([
  ['plays on since then', 'playing', 132],
  ['stands', 'paused', 130],
  ['waits', 'waiting', 130],
] as const)('starts where an answer told last that the room is, which %s', (_, state, position) => {
  const known = { room: partyRoom({ playback_state: state }), room_access_token: 'old' };
  const room = { ...known.room, anchor_position_seconds: 130 };
  const now = newest(known, { room, room_access_token: 'new' });
  expect(roomPosition(now.room, Date.now() - 2000)).toBeCloseTo(position, 0);
});

it('takes only the token from an answer that does not know yet what this app can do', () => {
  const known = { room: partyRoom({ phase: 'playing' }), room_access_token: 'old' };
  const room = partyRoom({ generation: known.room.generation + 1, preparation_pending: true });
  expect(newest(known, { room, room_access_token: 'new' })).toEqual({
    room: known.room,
    room_access_token: 'new',
  });
});
