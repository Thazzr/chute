// Which seasons of a series can be asked for, what the choice opens with, and what is sent for it. Every
// function takes the seasons in ascending order.
import type { MessageKey, Params } from '../../i18n/translate';
import { episodeCountText } from '../detail/info';
import type { RequestSeason } from './queries';

type Seasons = readonly RequestSeason[];

/** It has episodes, and the first was on by today's date in UTC. */
const hasAired = ({ episode_count, air_date }: RequestSeason): boolean =>
  episode_count > 0 && air_date !== undefined && air_date <= new Date().toISOString().slice(0, 10);

/** Neither complete in the library nor asked for already. */
export const choosable = ({ availability, requested }: RequestSeason): boolean =>
  availability !== 'available' && !requested;

/** What the choice opens with. */
export const preselected = (seasons: Seasons) =>
  seasons.filter((season) => choosable(season) && hasAired(season));

export const upcoming = (seasons: Seasons) =>
  seasons.filter((season) => choosable(season) && !hasAired(season));

/** The newest season that has aired, before that the first with a date; none if it is not choosable. */
export function latest(seasons: Seasons): RequestSeason | undefined {
  const season = seasons.filter(hasAired).pop() ?? seasons.find(({ air_date }) => air_date);
  return season && choosable(season) ? season : undefined;
}

export const numbersOf = (seasons: Seasons): number[] =>
  seasons.map(({ season_number }) => season_number);

/**
 * The season numbers to send for a choice, or undefined to leave them to the server: it chooses for a
 * viewer who has changed nothing. When nothing is preselected it does so only for a series the library
 * has no part of; else there is nothing to send yet.
 */
export function seasonsToSend(
  seasons: Seasons,
  chosen: readonly number[],
  inLibrary: boolean,
): number[] | undefined {
  const start = numbersOf(preselected(seasons));
  const unchanged = chosen.join() === start.join();
  return unchanged && (start.length > 0 || !inLibrary) ? undefined : [...chosen];
}

/** "1–3, 5" */
export function seasonRanges(numbers: readonly number[]): string {
  const runs: { first: number; last: number }[] = [];
  for (const number of numbers) {
    const run = runs[runs.length - 1];
    if (run?.last === number - 1) run.last = number;
    else runs.push({ first: number, last: number });
  }
  return runs.map(({ first, last }) => (first === last ? first : `${first}–${last}`)).join(', ');
}

/** "2022 · 9 episodes", or that neither is known yet. */
export function seasonFacts(
  { air_date, episode_count }: RequestSeason,
  t: (key: MessageKey, params?: Params) => string,
): string {
  const facts = [
    air_date?.slice(0, 4),
    episode_count > 0 ? episodeCountText(episode_count, t) : undefined,
  ].filter(Boolean);
  return facts.join(' · ') || t('requests.season.notAnnounced');
}

/** The one thing to say about a season beside its facts, if there is any. */
export function seasonTag(season: RequestSeason): MessageKey | null {
  if (season.availability === 'available') return 'requests.season.inLibrary';
  if (season.requested) return 'requests.requested';
  if (season.availability === 'partial') return 'requests.partial';
  const announced = season.air_date !== undefined && season.episode_count > 0;
  return announced && !hasAired(season) ? 'requests.season.notOut' : null;
}
