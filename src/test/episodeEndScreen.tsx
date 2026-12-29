import type { ComponentProps } from 'react';
import type { EpisodeNeighbours } from '../playback/episodes/useEpisodeNeighbours';
import { EndScreen } from '../playback/upnext/EndScreen';
import { useEpisodeSource } from '../playback/upnext/nextSource';

/** The end screen of an episode, with its source built from the neighbours as the player builds it. */
export function EpisodeEndScreen({
  neighbours,
  seriesTitle,
  episodeLabels,
  ...rest
}: Omit<ComponentProps<typeof EndScreen>, 'source'> & {
  neighbours: EpisodeNeighbours;
  seriesTitle: string | undefined;
  episodeLabels?: 'air_date';
}) {
  const playing = { title: '', seriesTitle, episodeLabels };
  return <EndScreen source={useEpisodeSource(neighbours, playing)} {...rest} />;
}
