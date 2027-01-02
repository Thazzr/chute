import { useEffect, useState } from 'react';
import { Play } from 'lucide-react';
import { Focusable, FocusGroup } from '../../app/nav';
import { useT } from '../../i18n';
import { EndBackdrop } from '../../playback/upnext/EndBackdrop';
import { useSpoilers, type NextTitle } from '../../playback/upnext/nextSource';
import { NextTitleBlock, StartsIn } from '../../playback/upnext/NextTitleBlock';
import {
  protectsEpisodeOverview,
  protectsEpisodeStill,
  type SpoilerSettings,
} from '../../ui/media';
import type { ItemDetail } from '../detail/info';
import { useItemDetail } from '../detail/queries';
import { useRoom, type PartySocket } from './party';
import type { RoomSnapshot } from './queries';

export type UpNext = NonNullable<RoomSnapshot['up_next']>;

/** So long the server counts down. */
const COUNTDOWN_S = 10;
const READ_MS = 250;

/** The episode as the end page shows one; its own page has its still as the backdrop. */
const nextTitle = (detail: ItemDetail, spoilers: SpoilerSettings): NextTitle => ({
  contentId: detail.content_id,
  title: detail.title,
  series: detail.series_title,
  episode: {
    seasonNumber: detail.season_number ?? 0,
    episodeNumber: detail.episode_number ?? 0,
    title: detail.title,
  },
  picture: {
    url: detail.backdrop_url,
    thumbhash: detail.backdrop_thumbhash,
    protect: protectsEpisodeStill(
      { user_data: detail.user_data, still_is_episode_still: detail.backdrop_is_episode_still },
      spoilers,
    ),
  },
  overview: protectsEpisodeOverview(detail, spoilers) ? undefined : detail.overview,
  air_date: detail.air_date,
  episode_labels: detail.episode_labels,
  runtime: detail.runtime ?? 0,
});

/** Whole seconds until the room begins, by the server's clock; 0 while that is not known. */
function useSecondsUntil(startsAt: string, { secondsUntil }: PartySocket): number {
  const read = () => Math.ceil(secondsUntil(startsAt) ?? 0);
  const [, setRead] = useState(read);
  useEffect(() => {
    const timer = setInterval(() => setRead(read()), READ_MS);
    return () => clearInterval(timer);
  });
  return read();
}

/**
 * The episode that follows for everyone together, in the place of the end page, which shows more than
 * fits here: what else there is to watch, and the title that ends. The host can start it at once or
 * call it off; the others only see it. Whoever leaves the app ends what is prepared for them, as Back
 * does: the server would keep it, and nobody would be there to play it.
 */
export function NextForAll({
  roomId,
  contentId,
  upNext,
  startsAt,
  socket,
  onExit,
}: {
  roomId: string;
  contentId: string;
  upNext: UpNext;
  startsAt: string;
  socket: PartySocket;
  onExit: () => void;
}) {
  const t = useT();
  const spoilers = useSpoilers();
  const { room, advance } = useRoom(roomId);
  const { data } = useItemDetail(contentId);
  const next = data && nextTitle(data, spoilers);
  const seconds = useSecondsUntil(startsAt, socket);
  useEffect(() => {
    const onVisibility = () => document.visibilityState === 'hidden' && onExit();
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  });
  const { transition_id: transition, ready_count: ready, participant_count: total } = upNext;
  const heading = t('player.upNext.heading');
  return (
    <div
      className="player-end party-next"
      role="dialog"
      aria-modal="true"
      aria-label={heading}
      data-testid="party-next"
    >
      <EndBackdrop thumbhash={next && !next.picture.protect ? next.picture.thumbhash : undefined} />
      <FocusGroup focusKey="party-next" boundary className="player-end-body">
        <div className="player-end-column">
          <div className="player-end-kicker">
            <p className="player-end-heading">{heading}</p>
          </div>
          <NextTitleBlock next={next} />
          {room?.self_can_manage_room ? (
            <div className="player-end-actions">
              <Focusable
                focusKey="party-next-play"
                className="player-end-play"
                // Once the room has said when it begins, there is nothing left to hurry.
                onClick={() => room.up_next && advance.run({ transition, action: 'play_now' })}
              >
                <Play size={36} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                {t('watchParty.playNow')}
              </Focusable>
              <Focusable
                focusKey="party-next-cancel"
                className="player-end-play player-end-pick"
                onClick={() => advance.run({ transition, action: 'cancel' })}
              >
                {t('watchParty.playNow.cancel')}
              </Focusable>
            </div>
          ) : null}
          {advance.isError ? (
            <p className="player-end-problem" role="alert">
              {t('watchParty.failed')}
            </p>
          ) : null}
          <div className="player-end-status party-next-status">
            {seconds > 0 ? (
              <StartsIn seconds={seconds} total={Math.max(COUNTDOWN_S, seconds)} />
            ) : (
              <p className="player-end-startsin" role="status">
                {t('watchParty.startsSoon')}
              </p>
            )}
            <p className="player-end-startsin">{t('watchParty.ready', { ready, total })}</p>
          </div>
        </div>
      </FocusGroup>
    </div>
  );
}
