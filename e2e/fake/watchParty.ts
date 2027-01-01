import type { components } from '../../src/api/generated/schema';
import type { Area } from './area.ts';

type S = components['schemas'];

export interface WatchPartyOptions {
  /**
   * The server has the Watch Party. The viewer hosts the room they open and is alone in it; with `next`
   * two guests are there and "Second Title" is up next, with `playing` the room is watching it.
   */
  watchParty?: boolean | 'next' | 'playing';
}

const person = (name: string, more: Partial<S['WatchTogetherRoomMember']> = {}) => ({
  user_id: '1',
  profile_id: name,
  display_name: name,
  connected: true,
  is_host: false,
  is_self: false,
  lobby_ready: false,
  ...more,
});

export const watchPartyArea: Area = ({ watchParty }) => {
  const titled = watchParty === 'next' || watchParty === 'playing';
  const members = [
    person('Alex', { is_host: true, is_self: true }),
    ...(titled ? [person('Mia Sommer', { lobby_ready: true }), person('Jonas Berg')] : []),
  ];
  let room: S['WatchTogetherRoomSnapshot'] | undefined;
  const answer = () => ({ room, room_access_token: `proof-${room?.room_id}` });
  return {
    recordedBodies: /^\/api\/v2\/watch-together\/rooms$/,
    answer({ method, path, route, headers, body, send, sendNothing }) {
      if (!watchParty) return false;
      if (route === 'GET /api/v2/watch-together/capabilities') {
        return send(200, {
          state: 'available',
          allowed: true,
          revision: '1',
          socket_protocol: 'silo.room.v2',
          max_member_state_ids: 200,
          connection_replaced: true,
          lobby_ready: true,
          member_state: true,
          party_upgrades: true,
          picker: true,
          selection_mode_switch: true,
          staged_selection: true,
          stop_playback: true,
          vote_host_override: true,
        } satisfies S['WatchTogetherCapabilities']);
      }
      if (route === 'POST /api/v2/watch-together/rooms') {
        room = {
          ...(JSON.parse(body) as S['WatchTogetherCreateInputBody']),
          code: 'K7QM2XPD',
          invite_path: '/rooms/join?token=4f1c09be72a85d3361e0b7c94a2f58d6e3719b0c85a4f2d7',
          phase: watchParty === 'playing' ? 'playing' : 'lobby',
          playback_state: watchParty === 'playing' ? 'playing' : 'idle',
          selected_content_id: titled ? 'm2' : undefined,
          members,
          member_count: members.length,
          self_role: 'host',
          self_can_manage_room: true,
          self_can_control_transport: true,
          self_can_seek: true,
          self_ignore_wait: false,
          host_connected: true,
          is_paused: false,
          auto_advance: false,
          guest_control_policy: 'host_only',
          guests_can_seek: false,
          anchor_position_seconds: 0,
          anchor_updated_at: '2026-01-01T00:00:00.000Z',
          generation: 1,
          selection_revision: 1,
        };
        return send(201, answer());
      }
      if (!room || !path.startsWith(`/api/v2/watch-together/rooms/${room.room_id}`)) return false;
      if (path.endsWith('/selection-mode')) {
        room = { ...room, selection_mode: 'vote' };
        return send(200, answer());
      }
      if (method === 'DELETE') {
        room = undefined;
        return sendNothing();
      }
      return headers['x-room-token'] === `proof-${room.room_id}`
        ? send(200, answer())
        : send(403, { title: 'forbidden', status: 403 });
    },
  };
};
