import { useMemo, useState } from 'react';
import { useItemDetail } from '../../features/detail/queries';
import type { EpisodeRef } from '../episodes/neighbours';
import { PAUSE_VIEW_RETURN_MS } from '../osd/timing';
import { useDelayedFlag } from '../osd/useDelayedFlag';
import { getPauseQr, pauseLink } from './pauseQr';

/**
 * What the pause view tells, and whether it is up. The title's detail, and with an episode its
 * series', is read as soon as the first picture stands: the hidden view is filled with it, so that
 * a pause only has to show what is there. An episode waits for both answers and does without its
 * series' when that read fails; without the title's own there is no view.
 */
export function usePauseView({
  contentId,
  seriesId,
  singleEpisode,
  framed,
  paused,
  free,
  seeking,
}: {
  contentId: string;
  /** The series of an episode; undefined for any other title. */
  seriesId: string | undefined;
  singleEpisode?: EpisodeRef;
  /**
   * The first picture stands. The profile's settings, which decide on the title art and an
   * episode's description, are known by then: the session's start waits for them.
   */
  framed: boolean;
  paused: boolean;
  /** The bar is up, and no menu, Info, end screen or pill takes the space above it. */
  free: boolean;
  /** A skip or a scrub is going on: its preview card takes that space. */
  seeking: boolean;
}) {
  const own = useItemDetail(contentId, framed);
  const series = useItemDetail(seriesId ?? '', framed && seriesId !== undefined);
  // A read that is not asked for yet can hold what the title's page has read.
  const answered = framed && (seriesId === undefined || !series.isPending);
  const detail = answered ? own.data : undefined;
  const [showQr] = useState(getPauseQr);
  const link = useMemo(() => {
    if (!showQr || detail?.content_id !== contentId || series.data?.content_id !== seriesId) {
      return null;
    }
    return pauseLink(detail, series.data, singleEpisode);
  }, [showQr, detail, contentId, series.data, seriesId, singleEpisode]);
  // Only a seek in the pause is waited out: one that was over before it does not hold the view up.
  const rested = useDelayedFlag(!seeking, paused ? PAUSE_VIEW_RETURN_MS : 0, 0);
  return {
    shown: paused && free && rested && detail !== undefined,
    detail,
    series: series.data,
    link,
  };
}
