import { useCallback } from 'react';
import { useT } from '../../i18n';
import {
  Artwork,
  CardBadges,
  CardFrame,
  Row,
  RowSkeleton,
  useMediaUrl,
  WatchStatus,
  type CardContext,
  type FocusIndexMemory,
} from '../../ui/media';
import { seasonCountText, seasonLabel, seasonProgress, type Season } from './info';
import { DETAIL_INSET, SEASON_CARDS } from './layout';
import { onPlayKey } from './playKey';

function SeasonCard({
  season,
  focusKey,
  onOpen,
  onPlay,
  onHold,
  onFocused,
}: {
  season: Season;
  focusKey: string;
  onOpen: (season: Season) => void;
  onPlay: (season: Season) => void;
  onHold: (season: Season) => void;
  onFocused: () => void;
}) {
  const t = useT();
  const url = useMediaUrl();
  const label = seasonLabel(season, t);
  const progress = seasonProgress(season);
  return (
    <CardFrame
      focusKey={focusKey}
      variant="poster"
      className="card-season"
      onClick={() => onOpen(season)}
      onHold={() => onHold(season)}
      onFocused={onFocused}
      onKeyDown={onPlayKey(() => onPlay(season))}
      onPlayDisc={season.play_content_id ? () => onPlay(season) : undefined}
      art={
        <>
          <Artwork src={url(season.poster_url)} thumbhash={season.poster_thumbhash} title={label} />
          <CardBadges item={season} raised={progress !== null} />
          {season.user_data ? (
            <WatchStatus
              played={season.user_data.played}
              watchedCount={season.user_data.watched_count}
              unplayedCount={season.user_data.unplayed_count}
            />
          ) : null}
          {progress !== null ? (
            <span className="card-progress" aria-hidden="true">
              <span
                className="card-progress-fill"
                data-testid="season-progress"
                style={{ width: `${Math.round(progress * 1000) / 10}%` }}
              />
            </span>
          ) : null}
        </>
      }
      caption={
        <>
          <span className="card-title" data-testid="season-label">
            {label}
          </span>
          <span className="card-sub" data-testid="season-count">
            {seasonCountText(season, t)}
          </span>
        </>
      }
    />
  );
}

/** The loading stand-in of the seasons row. */
export function SeasonRailSkeleton() {
  return (
    <div className="detail-season-skeleton" data-testid="seasons-skeleton">
      <RowSkeleton shape="poster" metrics={SEASON_CARDS} inset={DETAIL_INSET} />
    </div>
  );
}

const seasonKey = (season: Season) => String(season.season_number);

/**
 * The seasons of a series as a row of poster cards, the specials first, like the web's. OK opens a
 * season's page, the Play key and a click on the play disc play what the season continues with, and a
 * held OK opens the season's menu.
 */
export function SeasonRail({
  seasons,
  memory,
  onOpen,
  onPlay,
  onHold,
  onFocused,
}: {
  /** In display order. */
  seasons: readonly Season[];
  memory: FocusIndexMemory;
  onOpen: (season: Season) => void;
  onPlay: (season: Season) => void;
  onHold: (season: Season) => void;
  /** Any card got the focus (the page scrolls to this section). */
  onFocused: () => void;
}) {
  const t = useT();
  const renderCard = useCallback(
    (season: Season, ctx: CardContext) => (
      <SeasonCard
        season={season}
        focusKey={ctx.focusKey}
        onOpen={onOpen}
        onPlay={onPlay}
        onHold={onHold}
        onFocused={ctx.onFocused}
      />
    ),
    [onOpen, onPlay, onHold],
  );
  return (
    <Row
      rowId="seasons"
      title={t('detail.seasons')}
      note={t('detail.total', { count: seasons.length })}
      shape="poster"
      metrics={SEASON_CARDS}
      items={seasons}
      getKey={seasonKey}
      memory={memory}
      inset={DETAIL_INSET}
      onRowFocused={onFocused}
      renderCard={renderCard}
    />
  );
}
