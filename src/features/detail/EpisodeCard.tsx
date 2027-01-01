import { CircleCheck, Layers } from 'lucide-react';
import { useLanguage, useT } from '../../i18n';
import { isPlayable } from '../../playback/episodes/neighbours';
import { useProfileSetting } from '../settings/profileSettings';
import {
  Artwork,
  CardFrame,
  protectsEpisodeOverview,
  protectsEpisodeStill,
  useMediaUrl,
  useNameEpisode,
  useSpoilerSettings,
} from '../../ui/media';
import {
  episodeCaptionTitle,
  episodeCountText,
  episodeMetaLine,
  episodeParts,
  episodeProgress,
  episodeWatched,
  type Episode,
} from './info';
import { onPlayKey } from './playKey';

/**
 * An episode as a card: its still with the progress bar, then "S01E03 · Title" (or the air date in
 * place of the numbers) with the watched check, the air date and runtime, and three lines of
 * synopsis (hidden, like the still, while spoiler protection covers an unwatched episode). A file
 * that holds several episodes says how many on a line of its own, and has two lines of synopsis. The
 * episode grid and the "More Episodes" row of an episode's page draw the same card; OK opens the episode's page, the Play key and a click on the
 * play disc play it, and a held OK opens its menu; where nothing plays, there is neither. `mark`
 * singles one out with an outline ring and says why on a badge: on an episode's page the one whose page
 * it is ("Now Viewing").
 */
export function EpisodeCard({
  episode,
  focusKey,
  onOpen,
  onPlay,
  onHold,
  onFocused,
  autoFocus,
  mark,
}: {
  episode: Episode;
  focusKey: string;
  onOpen: (episode: Episode) => void;
  onPlay?: (episode: Episode) => void;
  onHold?: (episode: Episode) => void;
  onFocused: () => void;
  autoFocus?: boolean;
  mark?: string;
}) {
  const t = useT();
  const lang = useLanguage();
  const dateFormat = useProfileSetting('ui.date_format').value;
  const url = useMediaUrl();
  const spoilers = useSpoilerSettings();
  const progress = episodeProgress(episode);
  const nameEpisode = useNameEpisode();
  const held = episodeParts(episode).length;
  const title = episodeCaptionTitle(episode, t, nameEpisode);
  // The count's line comes out of the synopsis, so that every caption keeps its height.
  const synopsisClass = held > 1 ? 'episode-synopsis episode-synopsis-short' : 'episode-synopsis';
  return (
    <CardFrame
      focusKey={focusKey}
      variant="landscape"
      className="card-episode"
      onClick={() => onOpen(episode)}
      onHold={onHold && (() => onHold(episode))}
      onFocused={onFocused}
      autoFocus={autoFocus}
      onKeyDown={onPlay && onPlayKey(() => onPlay(episode))}
      onPlayDisc={onPlay && isPlayable(episode) ? () => onPlay(episode) : undefined}
      art={
        <>
          <Artwork
            src={url(episode.still_url)}
            thumbhash={episode.still_thumbhash}
            title={title}
            protect={protectsEpisodeStill(episode, spoilers)}
          />
          {progress !== null ? (
            <span className="card-progress" aria-hidden="true">
              <span
                className="card-progress-fill"
                data-testid="card-progress"
                style={{ width: `${Math.round(progress * 1000) / 10}%` }}
              />
            </span>
          ) : null}
          {mark ? (
            <>
              <span className="episode-current-ring" aria-hidden="true" />
              <span className="episode-now" data-testid="episode-now">
                <span className="episode-now-dot" aria-hidden="true" />
                {mark}
              </span>
            </>
          ) : null}
        </>
      }
      caption={
        <>
          <span className="card-title episode-heading">
            <span className="episode-title" data-testid="episode-title">
              {title}
            </span>
            {episodeWatched(episode) ? (
              <span
                className="episode-check"
                data-testid="episode-watched"
                role="img"
                aria-label={t('detail.watched')}
              >
                <CircleCheck size={24} aria-hidden="true" />
              </span>
            ) : null}
          </span>
          {held > 1 ? (
            <span className="card-sub">
              <span className="episode-count" data-testid="episode-count">
                <Layers size={18} aria-hidden="true" />
                {episodeCountText(held, t)}
              </span>
            </span>
          ) : null}
          <span className="card-sub" data-testid="episode-meta">
            {episodeMetaLine(episode, lang, dateFormat, t, nameEpisode)}
          </span>
          {protectsEpisodeOverview(episode, spoilers) ? (
            <span
              className={`${synopsisClass} episode-synopsis-hidden`}
              data-testid="episode-synopsis-hidden"
            >
              {t('detail.descriptionHidden')}
            </span>
          ) : (
            <span className={synopsisClass} data-testid="episode-synopsis">
              {episode.overview ?? ''}
            </span>
          )}
        </>
      }
    />
  );
}
