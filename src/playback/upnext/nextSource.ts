import { useMemo } from 'react';
import type { CatalogItem, SpoilerSettings } from '../../ui/media';
import { episodeRowUnwatched, protectsEpisodeOverview, protectsEpisodeStill } from '../../ui/media';
import { episodeItem } from '../../features/cardMenu/entries';
import { useProfileSettings } from '../../features/settings/profileSettings';
import type { EpisodeRef } from '../episodes/neighbours';
import type { Heading } from '../session/types';
import type { EpisodeNeighbours } from '../episodes/useEpisodeNeighbours';

/** The title the end screen offers, with what may be shown of it: spoiler protection is applied. */
export interface NextTitle {
  contentId: string;
  title: string;
  /** An episode's series. */
  series: string | undefined;
  /** What names an episode beside its series; null for a movie. */
  episode: Omit<EpisodeRef, 'contentId'> | null;
  picture: { url?: string; thumbhash?: string; protect: boolean };
  overview: string | undefined;
  air_date: string | undefined;
  episode_labels: Heading['episodeLabels'];
  runtime: number;
}

/** What the viewer can do with a shuffle on the end screen, besides playing its next title. */
export interface ShuffleControls {
  scopeTitle: string;
  /** Asks the server for another next title. */
  pickAnother(): void;
  /** Ends the shuffle and leaves the player. */
  stop(): void;
  /** What the last press could not do; null when it worked. */
  problem: string | null;
}

/** Where the end screen gets "what comes next" from: an episode's series, or a shuffle. */
export interface NextSource {
  /** The answer is known: `next` null then means that nothing follows. */
  settled: boolean;
  next: NextTitle | null;
  comingUp?: readonly CatalogItem[];
  /** What the viewer has finished when nothing follows, if it has a name. */
  finished: string | undefined;
  shuffle?: ShuffleControls;
}

export function useSpoilers(): SpoilerSettings {
  const { values } = useProfileSettings();
  return {
    images: values['catalog.hide_unwatched_episode_images'],
    overviews: values['catalog.hide_unwatched_episode_overviews'],
  };
}

/** The next episode of the series; `playing` names what plays now. */
export function useEpisodeSource(
  { next, nextEntry, settled, comingUp }: EpisodeNeighbours,
  playing: Heading | null,
): NextSource {
  const spoilers = useSpoilers();
  // Keep the watch state for spoiler protection, but no runtime: these are not resume cards.
  const cards = useMemo(
    () =>
      comingUp?.map((episode) => ({
        ...episodeItem(episode, episode.title),
        episodeUnwatched: episodeRowUnwatched(episode),
        series_title: playing?.seriesTitle,
        episode_labels: playing?.episodeLabels,
        season_number: episode.season_number,
        episode_number: episode.episode_number,
        air_date: episode.air_date,
        backdrop_url: episode.still_url,
        backdrop_thumbhash: episode.still_thumbhash,
        backdrop_is_episode_still: episode.still_is_episode_still,
      })),
    [comingUp, playing],
  );
  return {
    settled,
    comingUp: cards,
    finished: playing?.seriesTitle,
    next: next && {
      contentId: next.contentId,
      title: next.title,
      series: playing?.seriesTitle,
      episode: next,
      picture: {
        url: nextEntry?.still_url,
        thumbhash: nextEntry?.still_thumbhash,
        protect: nextEntry !== null && protectsEpisodeStill(nextEntry, spoilers),
      },
      overview:
        nextEntry && !protectsEpisodeOverview(nextEntry, spoilers) ? nextEntry.overview : undefined,
      air_date: nextEntry?.air_date,
      episode_labels: playing?.episodeLabels,
      runtime: nextEntry?.runtime ?? 0,
    },
  };
}
