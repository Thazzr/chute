import { protectsEpisodeStill, type SpoilerSettings } from '../../ui/media';
import { parseDate, today } from '../person/info';
import { episodeParts, type Episode } from './info';

interface Entry {
  /** Stable while the entry stands in the list. */
  key: string;
  /** The episode, or the first one of a stack. */
  episode: Episode;
}
/** Stands for one or more episodes the library has no file for. */
export type GapEntry = Entry &
  (
    | { kind: 'missing' }
    /** It airs in `days` days; 0 is today. */
    | { kind: 'upcoming'; days: number }
    /** A long run of missing episodes, folded into one card. */
    | { kind: 'stack'; run: readonly Episode[] }
  );
export type SeasonEntry = (Entry & { kind: 'listed' }) | GapEntry;

/** A longer run of missing episodes is one card. */
const LONGEST_RUN = 3;

function daysUntil(airDate: string | undefined, now: Date): number | null {
  const airs = parseDate(airDate);
  if (!airs) return null;
  const from = today(now);
  const day = Date.UTC(airs.year, airs.month - 1, airs.day);
  return (day - Date.UTC(from.year, from.month - 1, from.day)) / 86_400_000;
}

/**
 * The cards of a season by episode number: the episodes it lists and, between them, the ones without a
 * file. `unfolded` holds the ids of the missing episodes that a viewer has unfolded from their stack.
 */
export function seasonEntries(
  listed: readonly Episode[],
  unavailable: readonly Episode[],
  unfolded: ReadonlySet<string>,
  now = new Date(),
): SeasonEntry[] {
  const held = new Set(listed.flatMap(episodeParts).map((part) => part.content_id));
  const entries = listed.map((episode): SeasonEntry => ({
    kind: 'listed',
    key: episode.content_id,
    episode,
  }));
  for (const episode of unavailable) {
    const key = episode.content_id;
    const days = daysUntil(episode.air_date, now);
    if (days === null || held.has(key)) continue;
    entries.push(
      days < 0 ? { kind: 'missing', key, episode } : { kind: 'upcoming', key, episode, days },
    );
  }
  // Without gaps the server's order stands.
  if (entries.length === listed.length) return entries;
  entries.sort((a, b) => a.episode.episode_number - b.episode.episode_number);

  const folded: SeasonEntry[] = [];
  while (entries.length > 0) {
    // The missing ones up to the next other entry, or that entry alone.
    const other = entries.findIndex(({ kind }) => kind !== 'missing');
    const run = entries.splice(0, other < 0 ? entries.length : Math.max(other, 1));
    if (run.length <= LONGEST_RUN || run.some(({ key }) => unfolded.has(key))) folded.push(...run);
    else {
      const { key, episode } = run[0]!;
      folded.push({
        kind: 'stack',
        key: `stack:${key}`,
        episode,
        run: run.map((one) => one.episode),
      });
    }
  }
  return folded;
}

/**
 * The still a card of the season may show: not one that spoiler protection hides, and for an episode
 * without a file only its own (the season's poster is nearer to it than the series' picture).
 */
export function entryStill(
  { kind, episode }: SeasonEntry,
  spoilers: SpoilerSettings,
): string | undefined {
  const other = kind !== 'listed' && episode.still_is_episode_still === false;
  return other || protectsEpisodeStill(episode, spoilers) ? undefined : episode.still_url;
}
