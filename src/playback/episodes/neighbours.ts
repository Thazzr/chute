// The pure rules that find the previous and next episode of the one that plays, as Silo's web
// player does. The module is also the base for Up Next, which wants the same "next" answer.
import type { components } from '../../api/generated/schema';

type Episode = components['schemas']['Episode'];

/** The part of a catalog episode the neighbour rules read. */
export type NeighbourEpisode = Pick<
  Episode,
  | 'content_id'
  | 'season_number'
  | 'episode_number'
  | 'episode_number_end'
  | 'spanned_episodes'
  | 'title'
> & { files?: readonly { unreadable?: boolean }[] };

/** An episode the player can switch to. */
export interface EpisodeRef {
  contentId: string;
  seasonNumber: number;
  episodeNumber: number;
  /** The last episode of a file that holds several; absent for a single episode. */
  episodeNumberEnd?: number;
  title: string;
}

export interface Neighbours {
  /** Only a confirmed single episode can link to its own page from the pause view. */
  singleEpisode?: EpisodeRef;
  /**
   * The last episode of the file that plays, when it holds several and the first of them plays.
   * Absent for a later one, which is named by its own number alone.
   */
  lastNumber?: number;
  previous: EpisodeRef | null;
  next: EpisodeRef | null;
}

export const NO_NEIGHBOURS: Neighbours = { previous: null, next: null };

/**
 * The season Next may cross into: the one numbered right after the current one, when the series
 * lists it. Season 0 (specials) is a season like any other, so its successor is season 1.
 */
export function nextSeasonNumber(
  seasons: readonly { season_number: number }[],
  current: number,
): number | undefined {
  return seasons.find((s) => s.season_number === current + 1)?.season_number;
}

/**
 * An episode whose files are all unreadable cannot play, so Previous and Next step over it. One
 * that lists no files at all stays: the list may leave them out, and the server decides on play.
 */
export function isPlayable(episode: NeighbourEpisode): boolean {
  const files = episode.files ?? [];
  return files.length === 0 || files.some((f) => f.unreadable !== true);
}

/**
 * Whether a row stands for this episode number of its season. A file that holds several episodes
 * (S01E02-E03) is one row: it has the number of the first and names the last.
 */
export function holdsEpisode(first: number, last: number | undefined, episode: number): boolean {
  return first <= episode && episode <= (last ?? first);
}

const toRef = (e: NeighbourEpisode): EpisodeRef => ({
  contentId: e.content_id,
  seasonNumber: e.season_number,
  episodeNumber: e.episode_number,
  episodeNumberEnd: e.episode_number_end,
  title: e.title,
});

/**
 * The episodes the neighbours are picked from: the current season's, then the next season's
 * (when it exists), in the order the server lists them, playable ones only. The previous season
 * is never part of it, so Previous stops at the first episode of the current season.
 */
export function neighbourList<T extends NeighbourEpisode>(
  current: readonly T[],
  next: readonly T[] = [],
) {
  return [...current, ...next].filter(isPlayable);
}

/** The entries before and after the one that holds the episode with these numbers; none when it is not in the list. */
export function neighboursOf(
  list: readonly NeighbourEpisode[],
  seasonNumber: number,
  episodeNumber: number,
): Neighbours & { nextIndex?: number } {
  const index = list.findIndex(
    (entry) =>
      entry.season_number === seasonNumber &&
      holdsEpisode(entry.episode_number, entry.episode_number_end, episodeNumber),
  );
  if (index < 0) return NO_NEIGHBOURS;
  const row = list[index]!;
  const previous = list[index - 1];
  const next = list[index + 1];
  return {
    singleEpisode:
      row.episode_number_end === undefined && !row.spanned_episodes?.length
        ? toRef(row)
        : undefined,
    lastNumber: row.episode_number === episodeNumber ? row.episode_number_end : undefined,
    previous: previous ? toRef(previous) : null,
    next: next ? toRef(next) : null,
    nextIndex: next ? index + 1 : undefined,
  };
}
