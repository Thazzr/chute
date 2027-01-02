import { Fragment } from 'react';
import { useLanguage, useT } from '../../i18n';
import { Artwork, useEpisodeNaming, useMediaUrl } from '../../ui/media';
import { useProfileSettings } from '../../features/settings/profileSettings';
import { episodeLine, episodeMetaParts } from './episodeLine';
import type { NextTitle } from './nextSource';

/** What comes next: its picture, its name and what it is about. Without a title it is still loading. */
export function NextTitleBlock({ next }: { next: NextTitle | undefined }) {
  const t = useT();
  const lang = useLanguage();
  const url = useMediaUrl();
  const { values } = useProfileSettings();
  const nameEpisode = useEpisodeNaming();
  if (!next)
    return (
      <div className="player-end-next" role="status" data-testid="player-end-loading">
        <div className="player-end-still" aria-hidden="true" />
        <div className="player-end-info" aria-hidden="true">
          <div className="player-end-ghost" />
          <div className="player-end-ghost" />
          <div className="player-end-ghost" />
          <div className="player-end-ghost" />
        </div>
      </div>
    );
  const meta = episodeMetaParts(next, lang, values['ui.date_format'], t, nameEpisode);
  const episode = next.episode ? episodeLine(next.episode, next, t, nameEpisode) : null;
  const title = episode ? episode.title : next.title;
  return (
    <div className="player-end-next">
      <div className="player-end-still" data-testid="player-end-still">
        {next.picture.url ? (
          <Artwork
            src={url(next.picture.url)}
            thumbhash={next.picture.thumbhash}
            title={next.title}
            protect={next.picture.protect}
          />
        ) : (
          <span className="player-end-nostill">{t('player.upNext.noPreview')}</span>
        )}
      </div>
      <div className="player-end-info">
        {episode ? (
          <p className="player-end-episode" data-testid="player-end-episode">
            {next.series ? (
              <>
                <span className="player-end-series">{next.series}</span>
                <span className="player-end-dot" aria-hidden="true" />
              </>
            ) : null}
            <span className="player-end-code" data-testid="player-end-code">
              {episode.code}
            </span>
          </p>
        ) : null}
        {title ? (
          <p className="player-end-title" data-testid="player-end-title">
            {title}
          </p>
        ) : null}
        {meta.length > 0 ? (
          <p className="player-end-meta" data-testid="player-end-meta">
            {meta.map((part, index) => (
              <Fragment key={index}>
                {index > 0 ? <span className="player-end-dot" aria-hidden="true" /> : null}
                {part}
              </Fragment>
            ))}
          </p>
        ) : null}
        {next.overview ? (
          <p className="player-end-overview" data-testid="player-end-overview">
            {next.overview}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** The ring is drawn in a 64 px box and shown at 40 px. */
const RING_RADIUS = 28;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

/** The seconds until the next title starts, of `total`, with a ring that runs out. */
export function StartsIn({ seconds, total }: { seconds: number; total: number }) {
  const t = useT();
  return (
    <div className="player-end-countdown" data-testid="player-end-countdown">
      <svg
        width="40"
        height="40"
        viewBox="0 0 64 64"
        className="player-end-ring"
        aria-hidden="true"
      >
        <circle cx="32" cy="32" r={RING_RADIUS} className="player-end-ring-track" />
        <circle
          cx="32"
          cy="32"
          r={RING_RADIUS}
          className="player-end-ring-fill"
          data-testid="player-end-ring"
          strokeDasharray={RING_LENGTH}
          strokeDashoffset={RING_LENGTH * (1 - seconds / total)}
        />
      </svg>
      <span className="player-end-startsin" data-testid="player-end-startsin">
        {t('player.upNext.startsIn', { seconds })}
      </span>
    </div>
  );
}
