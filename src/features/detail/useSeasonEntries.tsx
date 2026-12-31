import { useCallback, useEffect, useMemo, useState } from 'react';
import { useT } from '../../i18n';
import { today } from '../person/info';
import { useSeasonRequestState, useSendRequest, type NewRequest } from '../requests/queries';
import { ChoiceDialog } from './ChoiceDialog';
import type { DetailEntryMemory } from './detailMemory';
import type { Gaps } from './GapCard';
import type { Episode, ItemDetail } from './info';
import { useUnavailableEpisodes } from './queries';
import { dayNumber, seasonEntries, type GapEntry } from './seasonEntries';

const NONE: readonly never[] = [];

/** How long the season's episodes, once they are there, wait for the ones without a file. */
const GAPS_WAIT_MS = 3000;

/**
 * The cards of the season a page lists: its episodes and, between them, the ones without a file, with what
 * OK on such a card does. OK on a stack unfolds it for as long as the page is on the screen stack; on a
 * missing episode it asks (`dialog`) whether to request the season, where the server offers that. Until
 * both lists are there (`loading`) there are no cards: one that came in later would move the others. So a
 * season whose gaps fail or take too long is shown without them, for the whole visit.
 */
export function useSeasonEntries({
  season,
  finding,
  seriesId,
  number,
  episodes,
  episode_labels,
  seriesTitle,
  memory,
}: {
  season: Pick<ItemDetail, 'content_id' | 'poster_url'> | undefined;
  /** The season is still being looked up. */
  finding: boolean;
  /** The series and the number `episodes` was read with. */
  seriesId: string;
  number: number | undefined;
  /** The season's own list, once it is there. */
  episodes: readonly Episode[] | undefined;
  episode_labels: ItemDetail['episode_labels'];
  seriesTitle: string;
  memory: DetailEntryMemory;
}) {
  const t = useT();
  const unavailable = useUnavailableEpisodes(season?.content_id, finding, seriesId, number);
  const [withoutGaps, setWithoutGaps] = useState(memory.withoutGaps);
  const loading = unavailable.loading && !withoutGaps;
  const lacksGaps = episodes !== undefined && unavailable.episodes === undefined;
  useEffect(() => {
    if (!lacksGaps) return;
    const timer = setTimeout(
      () => {
        memory.leaveOutGaps();
        setWithoutGaps(true);
      },
      loading ? GAPS_WAIT_MS : 0,
    );
    return () => clearTimeout(timer);
  }, [lacksGaps, loading, memory]);
  const [unfolded, setUnfolded] = useState(memory.unfolded);
  // Read with every draw: a page left open past midnight must not go on promising a day that has come.
  const day = dayNumber(today());
  const entries = useMemo(
    () =>
      episodes && !loading
        ? seasonEntries(
            episodes,
            ((!withoutGaps && unavailable.episodes) || NONE).map((entry) => ({
              ...entry,
              episode_labels,
            })),
            unfolded,
            day,
          )
        : NONE,
    [episodes, loading, withoutGaps, unavailable.episodes, episode_labels, unfolded, day],
  );

  const { data: state } = useSeasonRequestState(
    season?.content_id,
    entries.some(({ kind }) => kind === 'missing' || kind === 'stack'),
  );
  const offer = state?.request;
  const [asked, setAsked] = useState<NewRequest | null>(null);
  const send = useSendRequest();
  const close = () => setAsked(null);

  const onOpen = useCallback(
    (entry: GapEntry) => {
      if (entry.kind === 'stack') {
        setUnfolded(memory.unfold(entry.run.map(({ content_id }) => content_id)));
      } else if (entry.kind === 'missing' && offer) setAsked(offer);
    },
    [memory, offer],
  );
  const posterUrl = season?.poster_url;
  const requestable = offer !== undefined;
  const requested = state?.state === 'requested';
  const gaps = useMemo<Gaps>(
    () => ({ posterUrl, requestable, requested, onOpen }),
    [posterUrl, requestable, requested, onOpen],
  );

  return {
    entries,
    loading,
    gaps,
    dialog: asked ? (
      <ChoiceDialog
        testId="request-season-dialog"
        label={t('detail.missing.ask', { season: state?.season_number ?? 0 })}
        title={t('detail.missing.ask', { season: state?.season_number ?? 0 })}
        description={seriesTitle}
        choices={[
          {
            key: 'request-season-confirm',
            label: t(send.isPending ? 'requests.sending' : 'requests.send.confirm'),
            onSelect: () => {
              if (!send.isPending) send.mutate(asked, { onSettled: close });
            },
          },
          { key: 'request-season-cancel', label: t('requests.send.cancel'), onSelect: close },
        ]}
        onClose={close}
      />
    ) : null,
  };
}
