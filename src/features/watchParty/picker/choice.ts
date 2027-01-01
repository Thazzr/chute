// What choosing a title does in a room, as pure functions: by whom it is put up next or suggested, what
// a suggestion says of it, and which episode of a series comes next for the room.
import type { components } from '../../../api/generated/schema';
import type { NameEpisode } from '../../../ui/media';
import { isEpisodeDetail, type Episode, type ItemDetail } from '../../detail/info';
import type { RoomSnapshot } from '../queries';
import { together, type Picker } from './rows';

type S = components['schemas'];
export type MemberStates = S['WatchTogetherMemberState'];

/** The host puts a title up next while nobody votes; everyone else, and then the host too, suggests. */
export const putsUpNext = (room: RoomSnapshot) =>
  room.self_can_manage_room && room.selection_mode === 'host_pick' && room.phase === 'lobby';

/** What the room's button that leads to the picker says, or null while there is none. */
export function pickerWay(
  room: RoomSnapshot,
  can: Pick<S['WatchTogetherCapabilities'], 'picker'> | undefined,
): 'pick' | 'change' | 'suggest' | null {
  if (!can?.picker || room.phase !== 'lobby') return null;
  if (!putsUpNext(room)) return 'suggest';
  return room.selected_content_id ? 'change' : 'pick';
}

/**
 * What a suggestion tells of its title: of a film the year, of an episode where it stands in its series.
 * `numbers` words the season and the episode.
 */
export function suggestionFields(
  detail: ItemDetail,
  nameEpisode: NameEpisode,
  numbers: (season: number, episode: number) => string,
): Omit<S['WatchTogetherSuggestionCreateInputBody'], 'suggestion_id'> {
  const { content_id, season_number: season, episode_number: episode } = detail;
  if (!isEpisodeDetail(detail))
    return {
      content_id,
      content_type: 'movie',
      title: detail.title,
      subtitle: detail.year ? String(detail.year) : undefined,
      poster_url: detail.poster_url,
    };
  const known = season !== undefined && episode !== undefined;
  const { label } = nameEpisode(detail, known ? numbers(season, episode) : null);
  return {
    content_id,
    content_type: 'episode',
    title: detail.title,
    subtitle: [detail.series_title, label].filter(Boolean).join(' · '),
    poster_url: detail.series_poster_url,
  };
}

const isPerson =
  (one: { user_id: string; profile_id: string }) =>
  (other: { user_id: string; profile_id: string }) =>
    one.user_id === other.user_id && one.profile_id === other.profile_id;

/** What the room's answer says of a member and a title; nothing for a title they have not touched. */
export const stateOf = (
  { items }: MemberStates,
  contentId: string,
  member: { user_id: string; profile_id: string },
) => items.find((one) => one.content_id === contentId)?.members.find(isPerson(member));

/** Only what has a file can be played in a room. */
export const playable = (episodes: readonly Episode[]) =>
  episodes.filter(({ files }) => files && files.length > 0);

/**
 * The first episode of the season before the one chosen that some in the room have not begun and others
 * have, and who has not: to them the chosen one may tell too much.
 */
export function missedBefore(
  chosen: number,
  season: readonly Episode[],
  states: MemberStates,
): { episode: number; names: string[] } | null {
  for (const { content_id, episode_number: episode } of season) {
    if (episode >= chosen) continue;
    const missing = states.members.filter(
      (member) => (stateOf(states, content_id, member)?.state ?? 'unseen') === 'unseen',
    );
    if (missing.length > 0 && missing.length < states.members.length)
      return { episode, names: missing.map(({ display_name }) => display_name) };
  }
  return null;
}

/**
 * The episode most of the room would watch next, and how many that are. Everyone stands at the first
 * episode they have not watched to the end; of two with as many, the earlier one comes first.
 */
export function nextForRoom(
  episodeIds: readonly string[],
  states: MemberStates,
): { contentId: string; count: number } | null {
  const counts = episodeIds.map(() => 0);
  for (const member of states.members) {
    const next = episodeIds.findIndex((id) => stateOf(states, id, member)?.state !== 'watched');
    if (next >= 0) counts[next]! += 1;
  }
  const count = Math.max(0, ...counts);
  return count > 0 ? { contentId: episodeIds[counts.indexOf(count)]!, count } : null;
}

/** The season of a series in which the room goes on, if the picker knows that it does. */
export function seasonTogether(picker: Picker | undefined, seriesId: string): number | undefined {
  const shown = picker ? together(picker) : [];
  return (
    shown.find(({ item }) => item.series_id === seriesId)?.item.season_number ??
    shown.find(({ item }) => item.content_id === seriesId)?.next_up?.season_number
  );
}
