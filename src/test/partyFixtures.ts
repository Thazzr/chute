import type { components } from '../api/generated/schema';

type S = components['schemas'];

/** Someone in a Watch Party's room: a guest, unless said otherwise. */
export const partyMember = (
  display_name: string,
  changes: Partial<S['WatchTogetherRoomMember']> = {},
): S['WatchTogetherRoomMember'] => ({
  connected: true,
  display_name,
  is_host: false,
  is_self: false,
  lobby_ready: false,
  profile_id: display_name,
  user_id: '7',
  ...changes,
});

/** A room with nothing up next, as its host gets it, alone in it. */
export const partyRoom = (
  changes: Partial<S['WatchTogetherRoomSnapshot']> = {},
): S['WatchTogetherRoomSnapshot'] => {
  const members = changes.members ?? [partyMember('Alex', { is_host: true, is_self: true })];
  return {
    anchor_position_seconds: 0,
    anchor_updated_at: '2027-01-01T20:00:00.000Z',
    auto_advance: true,
    code: 'QWERTY',
    generation: 5,
    guest_control_policy: 'host_only',
    guests_can_seek: false,
    host_connected: true,
    is_paused: true,
    member_count: members.length,
    members,
    phase: 'lobby',
    playback_state: 'idle',
    room_id: 'room-1',
    selection_mode: 'host_pick',
    selection_revision: 1,
    self_can_control_transport: true,
    self_can_manage_room: true,
    self_can_seek: true,
    self_ignore_wait: false,
    self_role: 'host',
    ...changes,
  };
};

/** A film nobody has voted for, suggested by someone who is no longer there unless said otherwise. */
export const partySuggestion = (
  title: string,
  changes: Partial<S['WatchTogetherSuggestion']> = {},
): S['WatchTogetherSuggestion'] => ({
  content_id: title,
  content_type: 'movie',
  created_at: '2027-01-01T20:00:00.000Z',
  id: title,
  note: '',
  poster_url: '',
  room_id: 'room-1',
  subtitle: '2021',
  suggester_profile_id: 'gone',
  suggester_user_id: '7',
  title,
  vote_count: 0,
  voted_by_me: false,
  ...changes,
});

export const roomTicket = (ticket: string): S['EventsSocketTicket'] => ({
  ticket,
  protocol: 'silo.room.v2',
  expires_in: 30,
  max_connection_seconds: 300,
});
