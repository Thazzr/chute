import { useState } from 'react';
import { useItemDetail } from '../../features/detail/queries';
import { PAUSE_VIEW_DELAY_MS } from '../osd/timing';
import { useDelayedFlag } from '../osd/useDelayedFlag';

/**
 * What the pause view tells, and whether it is up. The title's detail, and with an episode its
 * series', is read at the first pause and kept from then on. An episode waits for both answers and
 * does without its series' when that read fails; without the title's own there is no view.
 */
export function usePauseView({
  contentId,
  seriesId,
  known,
  paused,
  free,
}: {
  contentId: string;
  /** The series of an episode; undefined for any other title. */
  seriesId: string | undefined;
  /** The profile's settings are known; they decide on the title art and an episode's description. */
  known: boolean;
  paused: boolean;
  /** Only the bar stands over the picture: the space above it is free. */
  free: boolean;
}) {
  // Never taken back, so that the view stays mounted with its pictures from pause to pause.
  const [asked, setAsked] = useState(false);
  if (paused && known && !asked) setAsked(true);
  const own = useItemDetail(contentId, asked);
  const series = useItemDetail(seriesId ?? '', asked && seriesId !== undefined);
  // A read that is not asked for yet can hold what the title's page has read.
  const answered = asked && (seriesId === undefined || !series.isPending);
  const detail = answered ? own.data : undefined;
  const due = useDelayedFlag(paused && free, PAUSE_VIEW_DELAY_MS, 0);
  return { shown: due && detail !== undefined, detail, series: series.data };
}
