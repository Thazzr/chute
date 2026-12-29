import { memo } from 'react';
import { useLanguage, useT, type MessageKey } from '../../i18n';
import { formatWallClock, type TimeFormat } from '../../i18n/clock';
import { Artwork, CardFrame, useMediaUrl, WatchStatus } from '../../ui/media';
import type { DetailTarget } from '../detail/detailMemory';
import type { CalendarEvent } from './queries';

const BADGES: Partial<Record<string, MessageKey>> = {
  series_premiere: 'calendar.badge.seriesPremiere',
  season_premiere: 'calendar.badge.seasonPremiere',
  finale: 'calendar.badge.finale',
  digital: 'calendar.badge.digital',
  physical: 'calendar.badge.physical',
};

/** What an entry is, under its title: "S1 · E2 – Title", "Season 2" or "Movie". */
function subtitleOf(event: CalendarEvent, t: ReturnType<typeof useT>): string {
  const { type, season_number: season, episode_number: episode, episode_title: title } = event;
  if (type === 'movie') return t('calendar.movie');
  if (season === undefined) return '';
  if (type === 'season_premiere' || episode === undefined) {
    return season === 0 ? t('detail.specials') : t('calendar.season', { season });
  }
  return title
    ? t('calendar.episodeTitled', { season, episode, title })
    : t('calendar.episode', { season, episode });
}

/** One release or airing. An entry is no catalog title: it has no menu and no play disc. */
export const CalendarCard = memo(function CalendarCard({
  event,
  timeFormat,
  focusKey,
  onOpen,
  onFocused,
}: {
  event: CalendarEvent;
  timeFormat: TimeFormat;
  focusKey: string;
  onOpen: (target: DetailTarget) => void;
  onFocused: () => void;
}) {
  const t = useT();
  const lang = useLanguage();
  const url = useMediaUrl();
  return (
    <CardFrame
      focusKey={focusKey}
      variant="poster"
      className={event.watched ? 'calendar-card calendar-card-watched' : 'calendar-card'}
      onClick={() =>
        onOpen({
          itemId: event.type === 'movie' ? event.content_id : (event.series_id ?? event.content_id),
        })
      }
      onFocused={onFocused}
      art={
        <>
          <Artwork
            src={url(event.poster_url)}
            thumbhash={event.poster_thumbhash}
            title={event.title}
          />
          {/* At the foot: beside the tick at the top "New Season" would not fit. */}
          <span className="card-badges">
            <span className="badge-foot">
              <span className="badge-stack badge-stack-bottom-left">
                {event.badges.map((badge) => {
                  const known = BADGES[badge];
                  return (
                    <span key={badge} className="badge">
                      <span className="badge-text">{known ? t(known) : badge}</span>
                    </span>
                  );
                })}
              </span>
            </span>
          </span>
          <WatchStatus played={event.watched} />
        </>
      }
      caption={
        <>
          <span className="card-title" data-testid="card-title">
            {event.title}
          </span>
          <span className="card-sub" data-testid="card-sub">
            {subtitleOf(event, t)}
          </span>
          {/* `air_time` alone is the network's wall clock, not the viewer's: only the instant tells the local time. */}
          {event.air_at ? (
            <span className="card-sub" data-testid="card-time">
              {formatWallClock(new Date(event.air_at), timeFormat, lang)}
            </span>
          ) : null}
        </>
      }
    />
  );
});
