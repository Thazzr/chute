import type { CalendarDate } from '../../i18n/dates';
import { protectsEpisodeStill, type SpoilerSettings } from '../../ui/media';
import { parseDate } from '../person/info';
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

/** The calendar's days as numbers that can be compared and subtracted. */
export const dayNumber = ({ year, month, day }: CalendarDate) =>
  Date.UTC(year, month - 1, day) / 86_400_000;

/**
 * The cards of a season by episode number: the episodes it lists and, between them, the ones without a
 * file, as of `today` (a `dayNumber`). `unfolded` holds the ids of the missing episodes that a viewer has
 * unfolded from their stack.
 */
export function seasonEntries(
  listed: readonly Episode[],
  unavailable: readonly Episode[],
  unfolded: ReadonlySet<string>,
  today: number,
): SeasonEntry[] {
  const held = new Set(listed.flatMap(episodeParts).map((part) => part.content_id));
  const entries = listed.map((episode): SeasonEntry => ({
    kind: 'listed',
    key: episode.content_id,
    episode,
  }));
  for (const episode of unavailable) {
    const key = episode.content_id;
    const airs = parseDate(episode.air_date);
    if (!airs || held.has(key)) continue;
    const days = dayNumber(airs) - today;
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

const idsOn = (card: SeasonEntry) =>
  (card.kind === 'stack' ? card.run : episodeParts(card.episode)).map((one) => one.content_id);

/**
 * Where a card stands in a season that was read again: a stack stays the stack that holds any of its
 * episodes, and else it is the card that has the episode now. -1 when there is none.
 */
export function placeInSeason(entries: readonly SeasonEntry[], card: SeasonEntry): number {
  const ids = idsOn(card);
  const holds = (entry: SeasonEntry) => idsOn(entry).some((id) => ids.includes(id));
  const stack =
    card.kind === 'stack' ? entries.findIndex((e) => e.kind === 'stack' && holds(e)) : -1;
  return stack >= 0 ? stack : entries.findIndex(holds);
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
