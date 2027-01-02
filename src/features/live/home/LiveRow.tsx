import { memo, useCallback, useState } from 'react';
import { useT, type Translate } from '../../../i18n';
import {
  Artwork,
  CardFrame,
  CardPill,
  Row,
  useMediaUrl,
  useSpoilerSettings,
  type CardContext,
  type RowPlace,
} from '../../../ui/media';
import { onPlayKey } from '../../detail/playKey';
import type { TVChannel, TVHomeRow } from '../capabilities';
import type { LiveRow, OnNowItem } from './rows';
import './liveHome.css';

const channelId = (item: OnNowItem) => item.channel.id;
const channelName = ({ number, name }: TVChannel) => (number ? `${number} · ${name}` : name);

function programTitle({ channel, now }: OnNowItem, t: Translate) {
  if (channel.unplayable) return t('home.live.unavailable');
  if (!now) return t('home.live.noProgram');
  return now.program.listing === 'none' ? t('home.live.noListings') : now.program.title;
}

/** A scheduled program has no watched flag. Keep episode spoilers covered when requested. */
function usePicture({ now }: OnNowItem) {
  const url = useMediaUrl();
  const spoilers = useSpoilerSettings();
  if (spoilers.images && now?.summary?.backdrop_is_episode_still) return null;
  return url(now?.summary?.backdrop_url ?? now?.program.image_url);
}

function LiveCard({
  item,
  ctx,
  serverTime,
  play,
}: {
  item: OnNowItem;
  ctx: CardContext;
  serverTime: string;
  play: () => void;
}) {
  const t = useT();
  const url = useMediaUrl();
  const { channel, now } = item;
  const title = programTitle(item, t);
  const picture = usePicture(item);
  const name = channelName(channel);
  const program = now?.program;
  const start = program && Date.parse(program.start_at);
  const end = program && Date.parse(program.end_at);
  const progress =
    start !== undefined && end !== undefined && end > start && program?.listing !== 'none'
      ? Math.min(1, Math.max(0, (Date.parse(serverTime) - start) / (end - start)))
      : 0;
  return (
    <CardFrame
      focusKey={ctx.focusKey}
      onFocused={ctx.onFocused}
      variant="landscape"
      label={`${name} · ${title}`}
      onClick={play}
      onKeyDown={onPlayKey(play)}
      onPlayDisc={play}
      className={
        picture
          ? undefined
          : channel.logo_tone === 'dark'
            ? 'live-logo live-logo-dark'
            : 'live-logo'
      }
      art={
        <>
          <Artwork
            src={picture ?? url(channel.logo_url)}
            title={channel.name}
            thumbhash={picture ? now?.summary?.backdrop_thumbhash : undefined}
          />
          {channel.number ? <CardPill place="start" text={channel.number} /> : null}
          {progress > 0 ? (
            <span className="card-progress" aria-hidden="true">
              <span className="card-progress-fill" style={{ width: `${progress * 100}%` }} />
            </span>
          ) : null}
        </>
      }
      caption={
        <>
          <span className="card-title">{title}</span>
          <span className="card-sub">{channel.name}</span>
        </>
      }
    />
  );
}

export function LiveHero({ item }: { item: OnNowItem }) {
  const t = useT();
  const picture = usePicture(item);
  const [failed, setFailed] = useState<string>();
  const { channel, now, next } = item;
  const spoilers = useSpoilerSettings();
  const overview =
    spoilers.overviews && now?.summary?.type === 'episode' ? undefined : now?.summary?.overview;
  return (
    <div className="hero-card" data-testid="live-hero">
      {picture && picture !== failed ? (
        <img
          className="hero-backdrop"
          src={picture}
          alt=""
          decoding="async"
          onError={() => setFailed(picture)}
        />
      ) : null}
      <div className="hero-shade" aria-hidden="true" />
      <div className="hero-text">
        <p className="hero-meta live-hero-line">
          {t('home.live.onNow')} · {channelName(channel)}
        </p>
        <h2 className="hero-title">{programTitle(item, t)}</h2>
        {overview ? <p className="hero-synopsis">{overview}</p> : null}
        {next ? (
          <p className="hero-meta live-hero-line">
            {t('home.live.next', { title: next.program.title })}
          </p>
        ) : null}
      </div>
    </div>
  );
}

export const OnNowRow = memo(function OnNowRow({
  live,
  rowIndex,
  onRowFocused,
  onCardFocused,
  onLive,
  ...place
}: RowPlace & {
  live: LiveRow;
  onCardFocused: (rowId: string, channelId: string) => void;
  onLive: (row: TVHomeRow, channel?: TVChannel) => void;
}) {
  const t = useT();
  const { row } = live;
  const renderCard = useCallback(
    (item: OnNowItem, ctx: CardContext) => (
      <LiveCard
        item={item}
        ctx={ctx}
        serverTime={live.serverTime}
        play={() => onLive(row, item.channel)}
      />
    ),
    [live.serverTime, onLive, row],
  );
  return (
    <Row
      {...place}
      title={place.title || t('home.live.onNow')}
      shape="landscape"
      items={live.items}
      getKey={channelId}
      onExploreAll={live.hasMore ? () => onLive(row) : undefined}
      onRowFocused={() => onRowFocused(rowIndex)}
      onCardFocused={(item) => onCardFocused(place.rowId, item.channel.id)}
      renderCard={renderCard}
    />
  );
});
