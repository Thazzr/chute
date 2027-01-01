import { useCallback, useMemo, useState } from 'react';
import { Button } from '../../../app/ui';
import { useT } from '../../../i18n';
import {
  Grid,
  protectsEpisodeStill,
  useMediaUrl,
  useSpoilerSettings,
  type FocusIndexMemory,
  type GridCardContext,
} from '../../../ui/media';
import { EpisodeCard } from '../../detail/EpisodeCard';
import { EpisodeGridSkeleton } from '../../detail/EpisodeGrid';
import { defaultSeason, orderSeasons, seasonLabel, type Episode } from '../../detail/info';
import { EPISODE_GRID } from '../../detail/layout';
import { useItemDetail, useSeasonEpisodes, useSeasons } from '../../detail/queries';
import { PillRow } from '../../library/PillRow';
import { nextForRoom, seasonTogether } from './choice';
import { useMemberStates, usePicker } from './queries';

const contentId = (episode: Episode) => episode.content_id;
/** Where the memory keeps the chosen season, beside the episode of each. */
const SEASON = 'season';
const noop = () => undefined;

/**
 * The seasons of a series and the episodes of one of them, to choose one for the room. It opens at the
 * season the room is in, on the episode most of it would watch next.
 */
export function SeriesScreen({
  roomId,
  seriesId,
  memory,
  onOpen,
}: {
  roomId: string;
  seriesId: string;
  memory: FocusIndexMemory;
  onOpen: (episodeId: string) => void;
}) {
  const t = useT();
  const url = useMediaUrl();
  const spoilers = useSpoilerSettings();
  const detail = useItemDetail(seriesId);
  const seasons = useSeasons(seriesId, true);
  const picker = usePicker(roomId);

  const [picked, setPicked] = useState(memory.get(SEASON));
  const list = orderSeasons(seasons.data ?? []);
  const known = [picked, seasonTogether(picker.data, seriesId), detail.data?.play_season_number];
  const season =
    detail.isPending || picker.isPending
      ? undefined
      : (known.find((number) => list.some(({ season_number }) => season_number === number)) ??
        defaultSeason(list));

  const episodes = useSeasonEpisodes(seriesId, season);
  const labels = detail.data?.episode_labels;
  // Only what has a file can be played in a room.
  const playable = useMemo(
    () =>
      (episodes.data ?? [])
        .filter(({ files }) => files && files.length > 0)
        .map((episode): Episode => ({ ...episode, episode_labels: labels })),
    [episodes.data, labels],
  );
  const ids = playable.map(contentId);
  const states = useMemberStates(roomId, ids);
  const next = states.data ? nextForRoom(ids, states.data) : null;
  const nextId = next?.contentId;
  const mark = next ? t('watchParty.nextFor', { count: next.count }) : undefined;

  const artUrl = useCallback(
    (episode: Episode) => (protectsEpisodeStill(episode, spoilers) ? null : url(episode.still_url)),
    [spoilers, url],
  );
  const renderCard = useCallback(
    (episode: Episode, { focusKey, autoFocus, onFocused }: GridCardContext) => (
      <EpisodeCard
        episode={episode}
        focusKey={focusKey}
        // Who picks a season stays on its pill.
        autoFocus={autoFocus && picked === undefined}
        onFocused={onFocused}
        onOpen={({ content_id }) => onOpen(content_id)}
        mark={episode.content_id === nextId ? mark : undefined}
      />
    ),
    [nextId, mark, onOpen, picked],
  );

  const failed = seasons.isLoadingError ? seasons : episodes.isLoadingError ? episodes : null;
  return (
    <main className="party-series" data-testid="party-series">
      <h1>{detail.data?.title}</h1>
      {season !== undefined ? (
        <PillRow
          focusKey="party-seasons"
          keyPrefix="party-season:"
          label={t('watchParty.seasons')}
          items={list.map((one) => ({
            id: String(one.season_number),
            label: seasonLabel(one, t),
          }))}
          selected={String(season)}
          onPick={(id) => {
            memory.set(SEASON, Number(id));
            setPicked(Number(id));
          }}
          testId="party-seasons"
        />
      ) : (
        <div className="lib-pills" aria-hidden="true">
          <span className="skeleton-bar party-season-skeleton" />
        </div>
      )}
      {failed ? (
        <div role="alert">
          <p className="error">{t('watchParty.failed')}</p>
          <Button focusKey="party-series-retry" autoFocus onClick={() => void failed.refetch()}>
            {t('common.retry')}
          </Button>
        </div>
      ) : seasons.data?.length === 0 || (episodes.data && playable.length === 0) ? (
        <p className="note">{t('watchParty.noEpisodes')}</p>
      ) : !episodes.data || states.isLoading ? (
        <EpisodeGridSkeleton />
      ) : (
        <div className="detail-episode-grid" data-testid="party-episodes">
          <Grid
            key={season}
            gridId={`party-episodes-${season}`}
            items={playable}
            getKey={contentId}
            initialIndex={Math.max(0, ids.indexOf(nextId ?? ''))}
            hasMore={false}
            loadingMore={false}
            answeredAt={0}
            onLoadMore={noop}
            memory={memory}
            artUrl={artUrl}
            layout={EPISODE_GRID}
            hideRowsAbove
            renderCard={renderCard}
          />
        </div>
      )}
    </main>
  );
}
