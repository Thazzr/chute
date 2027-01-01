import { useState } from 'react';
import { Button } from '../../../app/ui';
import { useNotify } from '../../../app/notice';
import { useLanguage, useT } from '../../../i18n';
import { joinNames } from '../../../i18n/names';
import { uuidV4 } from '../../../playback/uuid';
import { useNameEpisode } from '../../../ui/media';
import { DetailBackdrop } from '../../detail/DetailHero';
import { isEpisodeDetail, type ItemDetail } from '../../detail/info';
import { useItemDetail, useSeasonEpisodes } from '../../detail/queries';
import { START_KEY } from '../PartyRoomScreen';
import { useRoom } from '../party';
import { PeoplePanel } from '../people';
import type { RoomSnapshot } from '../queries';
import { TitleFacts, TitleFactsSkeleton } from '../TitleFacts';
import { missedBefore, playable, putsUpNext, stateOf, suggestionFields } from './choice';
import { useMemberStates } from './queries';

/** Who in the room has seen the title, and who has it on their watchlist. */
function WhoHasSeen({ room, contentId }: { room: RoomSnapshot; contentId: string }) {
  const t = useT();
  const { data } = useMemberStates(room.room_id, [contentId]);
  if (!data) return null;
  return (
    <PeoplePanel
      title={t('watchParty.whoSeen')}
      people={data.members}
      room={room}
      testId="party-who-seen"
    >
      {(member) => {
        const known = stateOf(data, contentId, member);
        const { state = 'unseen', position_seconds: at, duration_seconds: length } = known ?? {};
        const seen =
          state === 'in_progress' && at && length
            ? t('watchParty.seen.percent', { percent: Math.round((at / length) * 100) })
            : t(`watchParty.seen.${state}`);
        const listed = known?.on_watchlist ? t('watchParty.seen.onWatchlist') : null;
        return [seen, listed].filter(Boolean).join(' · ');
      }}
    </PeoplePanel>
  );
}

/** Who in the room an episode may tell too much, as they have not seen an earlier one; null for a film. */
function useSpoilerWarning(
  roomId: string,
  { series_id: series = '', season_number: season, episode_number: chosen }: ItemDetail,
): string | null {
  const t = useT();
  const lang = useLanguage();
  const { data = [] } = useSeasonEpisodes(series, season);
  const episodes = playable(data);
  // Of the whole season, as its page has asked already.
  const states = useMemberStates(
    roomId,
    episodes.map(({ content_id }) => content_id),
  ).data;
  const missed = states && chosen !== undefined ? missedBefore(chosen, episodes, states) : null;
  if (!missed) return null;
  const { episode, names } = missed;
  return t(names.length === 1 ? 'watchParty.notSeen.one' : 'watchParty.notSeen', {
    names: joinNames(names, lang),
    episode,
  });
}

/**
 * The one button of a title. What it does is the room's to say, and changes with it: it puts the title up
 * next, and says what it takes the place of, or suggests it. Who would be told too much comes first.
 */
function Choose({
  detail,
  room,
  live: { putUpNext, suggest },
  onChosen,
}: {
  detail: ItemDetail;
  room: RoomSnapshot;
  live: ReturnType<typeof useRoom>;
  onChosen: (focusKey?: string) => void;
}) {
  const t = useT();
  const notify = useNotify();
  const nameEpisode = useNameEpisode();
  // One per visit, so that an attempt without an answer can be repeated.
  const [suggestionId] = useState(uuidV4);
  const fieldsOf = (title: ItemDetail) =>
    suggestionFields(title, nameEpisode, (season, episode) =>
      t('hero.episodeIdentity', { season, episode }),
    );
  const upNext = putsUpNext(room);
  const replacedId = upNext ? room.selected_content_id : undefined;
  const { data: replaced } = useItemDetail(replacedId ?? '', replacedId !== undefined);

  const warning = useSpoilerWarning(room.room_id, detail);

  const choose = () => {
    if (upNext) return putUpNext.run(detail.content_id, () => onChosen(START_KEY));
    const fields = fieldsOf(detail);
    suggest.run({ ...fields, suggestion_id: suggestionId }, () => {
      notify(t('watchParty.suggested', { title: fields.title }));
      onChosen();
    });
  };
  return (
    <>
      {warning ? (
        <p className="detail-meta party-warning" data-testid="party-warning">
          {warning}
        </p>
      ) : replaced && replacedId !== detail.content_id ? (
        <p className="detail-meta" data-testid="party-replaces">
          {t('watchParty.choose.replaces', {
            title: fieldsOf(replaced)[isEpisodeDetail(replaced) ? 'subtitle' : 'title'] ?? '',
          })}
        </p>
      ) : null}
      <Button
        focusKey="party-choose"
        className="party-button"
        aria-busy={putUpNext.isPending || suggest.isPending}
        autoFocus
        onClick={choose}
      >
        {t(upNext ? 'watchParty.choose.putUpNext' : 'watchParty.choose.suggest')}
      </Button>
    </>
  );
}

/** One title for the room: what it is, who has seen it, and the button that puts it up next or suggests it. */
export function TitleScreen({
  roomId,
  contentId,
  onChosen,
}: {
  roomId: string;
  contentId: string;
  /** It is up next or suggested: back to the room, in which the button that now counts has this key. */
  onChosen: (focusKey?: string) => void;
}) {
  const t = useT();
  const live = useRoom(roomId);
  const { data: detail, isError, refetch } = useItemDetail(contentId);
  const { room } = live;
  // For TypeScript: the room is in its entry for as long as the app is in it.
  if (!room) return null;
  return (
    <main className="party-choice" data-testid="party-choice">
      {detail ? <DetailBackdrop detail={detail} scrolled={false} /> : null}
      <div className="party-title-text">
        {detail ? (
          <>
            <TitleFacts detail={detail} />
            <Choose detail={detail} room={room} live={live} onChosen={onChosen} />
          </>
        ) : isError ? (
          <div role="alert">
            <h2 className="detail-title">{t('watchParty.titleUnavailable')}</h2>
            <Button
              focusKey="party-choice-retry"
              className="party-button"
              autoFocus
              onClick={() => void refetch()}
            >
              {t('common.retry')}
            </Button>
          </div>
        ) : (
          <div role="status" aria-label={t('watchParty.titleLoading')}>
            <TitleFactsSkeleton />
            <div className="skeleton-bar detail-skeleton-play" />
          </div>
        )}
      </div>
      <WhoHasSeen room={room} contentId={contentId} />
    </main>
  );
}
