import type { SpoilerSettings } from '../../ui/media';
import { protectsEpisodeOverview, protectsEpisodeStill } from '../../ui/media';
import { useProfileSettings } from '../../features/settings/profileSettings';
import type { EpisodeRef } from '../episodes/neighbours';
import type { Heading } from '../session/types';
import type { EpisodeNeighbours } from '../episodes/useEpisodeNeighbours';

/** The title the end screen offers, with what may be shown of it: spoiler protection is applied. */
export interface NextTitle {
  contentId: string;
  title: string;
  /** The line above the name: an episode's series, or the own title of a movie. */
  heading: string | undefined;
  /** What names an episode under the heading; null for a movie. */
  episode: Pick<EpisodeRef, 'seasonNumber' | 'episodeNumber' | 'title'> | null;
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
  { next, nextEntry, settled }: EpisodeNeighbours,
  playing: Heading | null,
): NextSource {
  const spoilers = useSpoilers();
  return {
    settled,
    finished: playing?.seriesTitle,
    next: next && {
      contentId: next.contentId,
      title: next.title,
      heading: playing?.seriesTitle,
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
