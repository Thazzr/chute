import { useEffect, useState } from 'react';
import { CircleCheck } from 'lucide-react';
import { getCurrentFocusKey, moveFocusTo } from '../../app/nav';
import {
  episodeCaptionTitle,
  episodeWatched,
  orderSeasons,
  seasonLabel,
  type Episode,
} from '../../features/detail/info';
import { useSeasonEpisodes, useSeasons } from '../../features/detail/queries';
import { useT } from '../../i18n';
import { Artwork, protectsEpisodeStill, useEpisodeNaming, useMediaUrl } from '../../ui/media';
import { holdsEpisode, isPlayable } from '../episodes/neighbours';
import { useSpoilers } from '../upnext/nextSource';
import { MenuControl, MenuPopover, MenuRow } from './MenuPopover';
import { SeasonLine } from './SeasonLine';

const seasonKey = (season: number) => `player-menu-season-${season}`;
const RETRY_KEY = 'player-menu-episodes-retry';
const episodeKey = (contentId: string) => `player-menu-episode-${contentId}`;

/** As many placeholder rows as the popover shows at once. */
const SKELETON_ROWS = 8;

/** Rows of the episode rows' shape while a season's episodes load; nothing to focus. */
function EpisodeSkeletons({ count = SKELETON_ROWS }: { count?: number }) {
  const t = useT();
  return (
    <div role="status" aria-label={t('player.loading')}>
      {Array.from({ length: Math.min(count, SKELETON_ROWS) }, (_, index) => (
        <div
          key={index}
          className="menu-item menu-item-split player-menu-row player-menu-chapter player-episode-skeleton"
        >
          <span className="player-episode-thumb skeleton-block" />
          <span className="skeleton-line skeleton-line-title" />
        </div>
      ))}
    </div>
  );
}

/** The reads that failed, in one line, and the row that starts them again. */
function FailedRead({
  reads,
}: {
  reads: readonly { isLoadingError: boolean; refetch(): Promise<unknown> }[];
}) {
  const t = useT();
  return (
    <>
      <p className="player-menu-note player-episodes-failed" role="alert">
        {t('detail.episodesError')}
      </p>
      <MenuRow
        focusKey={RETRY_KEY}
        onClick={() => {
          for (const read of reads) if (read.isLoadingError) void read.refetch();
        }}
      >
        {t('common.retry')}
      </MenuRow>
    </>
  );
}

/**
 * The series' episodes, which only the TV has in its player: the seasons as buttons in the first
 * row, below them one row per episode of the chosen season (still, number and title, watched).
 * It opens on the season and the episode that play; OK on a season shows its episodes, OK on an
 * episode plays it, unless it cannot play (the rule of Previous and Next). The reads are the detail
 * page's, so an unwatched still is covered as there.
 */
export function EpisodesMenu({
  seriesId,
  playing,
  labels,
  onChoose,
  onCurrent,
  remember,
  recall,
  onSide,
}: {
  seriesId: string;
  /** The numbers of the episode that plays, by which Previous and Next find their place too. */
  playing: { season: number; episode: number };
  /** How the series labels its episodes, which the entries of the list do not say. */
  labels: Episode['episode_labels'];
  /** Another episode: it plays in this one's place. */
  onChoose(episode: { contentId: string; title: string }): void;
  /** The episode that plays already: the menu closes. */
  onCurrent(): void;
  remember(key: string): void;
  recall(): string | null;
  onSide(direction: 'left' | 'right'): void;
}) {
  const t = useT();
  const url = useMediaUrl();
  const nameEpisode = useEpisodeNaming();
  const spoilers = useSpoilers();
  const [chosen, setChosen] = useState(playing.season);
  const seasonsRead = useSeasons(seriesId, true);
  const playingRead = useSeasonEpisodes(seriesId, playing.season);
  const chosenRead = useSeasonEpisodes(seriesId, chosen);
  const seasons = seasonsRead.data;
  const playingSeason = playingRead.data;
  const episodes = chosenRead.data;

  // "Try again" leaves when its read starts anew (OK on it, or the connection is back): the focus
  // goes to the season it belongs to. At opening there is no season yet, and the list takes it.
  const chosenFailed = chosenRead.isLoadingError;
  useEffect(() => {
    if (!chosenFailed && getCurrentFocusKey() === RETRY_KEY) moveFocusTo(seasonKey(chosen));
  }, [chosenFailed, chosen]);

  const heading = <p className="player-menu-heading">{t('episodeList.title')}</p>;
  // A popover takes the focus once, when it mounts. So the list waits for the row it opens on, and
  // a failed opening is a popover of its own: the skeleton of the next try stands between the two.
  if (seasonsRead.isLoadingError || playingRead.isLoadingError) {
    return (
      <MenuPopover
        label={t('episodeList.title')}
        testId="episodes"
        rows={[RETRY_KEY]}
        fallback={RETRY_KEY}
        remember={remember}
        recall={recall}
        onSide={onSide}
      >
        {heading}
        <FailedRead reads={[seasonsRead, playingRead]} />
      </MenuPopover>
    );
  }
  if (!seasons || !playingSeason) {
    return (
      <div className="player-menu" data-testid="player-menu-episodes">
        {heading}
        <EpisodeSkeletons />
      </div>
    );
  }

  const ordered = orderSeasons(seasons);
  const [firstSeason, ...otherSeasons] = ordered.map((season) => seasonKey(season.season_number));
  const isCurrent = (episode: Episode) =>
    episode.season_number === playing.season &&
    holdsEpisode(episode.episode_number, episode.episode_number_end, playing.episode);
  const current = playingSeason.find(isCurrent);
  let rows;
  if (chosenFailed) {
    rows = <FailedRead reads={[chosenRead]} />;
  } else if (!episodes) {
    rows = (
      <EpisodeSkeletons
        count={ordered.find((season) => season.season_number === chosen)?.episode_count}
      />
    );
  } else if (episodes.length === 0) {
    rows = <p className="player-menu-note player-episodes-empty">{t('detail.episodesEmpty')}</p>;
  } else {
    rows = (
      <div role="menu" aria-label={t('episodeList.title')}>
        {episodes.map((episode) => (
          <MenuRow
            key={episode.content_id}
            focusKey={episodeKey(episode.content_id)}
            className="player-menu-chapter player-menu-episode"
            role="menuitem"
            aria-current={isCurrent(episode) ? 'true' : undefined}
            data-current={isCurrent(episode)}
            aria-disabled={isPlayable(episode) ? undefined : true}
            onClick={() => {
              if (isCurrent(episode)) onCurrent();
              else if (isPlayable(episode)) {
                onChoose({ contentId: episode.content_id, title: episode.title });
              }
            }}
          >
            <span className="player-episode-thumb">
              {/* No title for the tile of a missing still: the row says it beside it. */}
              <Artwork
                src={url(episode.still_url)}
                thumbhash={episode.still_thumbhash}
                title=""
                protect={protectsEpisodeStill(episode, spoilers)}
                loading="lazy"
              />
            </span>
            <span className="player-episode-text">
              <span className="player-menu-row-name">
                {episodeCaptionTitle({ ...episode, episode_labels: labels }, t, nameEpisode)}
              </span>
              {isPlayable(episode) ? null : (
                <span className="player-menu-meta">{t('episodeList.unavailable')}</span>
              )}
            </span>
            {episodeWatched(episode) ? (
              <span className="player-episode-check" role="img" aria-label={t('detail.watched')}>
                <CircleCheck size={28} aria-hidden="true" />
              </span>
            ) : null}
          </MenuRow>
        ))}
      </div>
    );
  }
  return (
    <MenuPopover
      label={t('episodeList.title')}
      testId="episodes"
      rows={[
        ...(firstSeason ? [[firstSeason, ...otherSeasons] as const] : []),
        ...(chosenFailed ? [RETRY_KEY] : []),
        ...(episodes ?? []).map((episode) => episodeKey(episode.content_id)),
      ]}
      entry={seasonKey(chosen)}
      header={
        <>
          {heading}
          <SeasonLine label={t('detail.seasons')}>
            {ordered.map((season) => (
              <MenuControl
                key={season.season_number}
                focusKey={seasonKey(season.season_number)}
                className="player-season"
                aria-pressed={season.season_number === chosen}
                onClick={() => setChosen(season.season_number)}
              >
                {seasonLabel(season, t)}
              </MenuControl>
            ))}
          </SeasonLine>
        </>
      }
      fallback={current ? episodeKey(current.content_id) : seasonKey(playing.season)}
      remember={remember}
      recall={recall}
      onSide={onSide}
    >
      {rows}
    </MenuPopover>
  );
}
