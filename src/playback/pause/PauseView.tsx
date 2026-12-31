import { memo, useLayoutEffect, useRef, useState } from 'react';
import { QrCode } from '../../features/auth/SignInScreen';
import { castRow } from '../../features/detail/credits';
import {
  detailChips,
  episodeChips,
  heroCredits,
  initials,
  isEpisodeDetail,
  type ItemDetail,
} from '../../features/detail/info';
import type { SettingValues } from '../../features/settings/profileSettings';
import { useLanguage, useT } from '../../i18n';
import { Artwork, useMediaUrl, type NameEpisode } from '../../ui/media';
import { episodeLine } from '../upnext/episodeLine';
import type { pauseLink } from './pauseQr';

/** As many people as the row has columns (player-pause.css). */
const CAST_SHOWN = 9;

interface ContentsProps {
  detail: ItemDetail;
  /** The series of an episode; undefined when it could not be read. */
  series: ItemDetail | undefined;
  link?: ReturnType<typeof pauseLink>;
  /** The name the player's bar gives the title: an episode's series, else its own. */
  title: string;
  /** Seconds of the file that plays. */
  duration: number;
  /**
   * The player's own reading of the profile's settings, and the naming that follows them. A reader
   * that mounted here would ask a server without the settings contract again; the skip pill leaves
   * while that is open and takes the focus when it returns.
   */
  settings: SettingValues;
  nameEpisode: NameEpisode;
  /** The last episode of a file that holds several; undefined for one. */
  lastNumber: number | undefined;
}

const dotted = (parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' · ');

/**
 * The description, in as many whole lines as its box has room for: the layout makes the box
 * (player-pause.css) but cannot count lines. They are counted after every draw: a new text size, or
 * a name in the place of the art, changes the room.
 */
function Overview({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = ref.current!;
    const lines = Math.floor(box.clientHeight / parseFloat(getComputedStyle(box).lineHeight));
    // One at least: in a small window it may run a little into the air above the clock.
    box.style.setProperty('--lines', String(lines || 1));
  });
  return (
    <div className="player-pause-overview" ref={ref}>
      <p>{text}</p>
    </div>
  );
}

/** Drawn again only for other contents: the player around it draws at every time update. */
const Contents = memo(function Contents({
  detail,
  series,
  link,
  title,
  duration,
  settings,
  nameEpisode,
  lastNumber,
}: ContentsProps) {
  const t = useT();
  const lang = useLanguage();
  const url = useMediaUrl();
  const [failed, setFailed] = useState<string | null>(null);
  const episode = isEpisodeDetail(detail);

  const art = settings['ui.title_art'] ? url((episode ? series : detail)?.logo_url) : null;

  const name = episode
    ? episodeLine(
        {
          seasonNumber: detail.season_number ?? 0,
          episodeNumber: detail.episode_number ?? 0,
          episodeNumberEnd: lastNumber,
          title: detail.title,
        },
        { air_date: detail.air_date, episode_labels: detail.episode_labels },
        t,
        nameEpisode,
      )
    : null;

  const { credits, genres } = heroCredits(detail, t);
  // By its label, because without a director the writers are the first of the credits.
  const lead = credits.find(({ label }) => label === t('detail.credit.directedBy'));
  const chips = episode
    ? episodeChips(detail, lang, settings['ui.date_format'], t, { duration })
    : detailChips(detail, [], t, 0, { duration });
  const facts = dotted([
    // A date that names the episode is not said again.
    ...chips.filter((chip) => chip !== name?.code),
    genres.join(', '),
    lead && `${lead.label} ${lead.names}`,
  ]);

  // Not `protectsEpisodeOverview`: it takes a started episode as watched, and this one is started.
  const spoils =
    settings['catalog.hide_unwatched_episode_overviews'] && detail.user_data?.played !== true;
  const overview = episode && (spoils || !detail.overview) ? series?.overview : detail.overview;

  const own = castRow(detail);
  const cast = (series && own.length === 0 ? castRow(series) : own).slice(0, CAST_SHOWN);
  const caption = link && t('player.pause.scan', { provider: link.provider });

  return (
    <>
      {link && caption ? (
        <div className="player-pause-qr">
          <QrCode value={link.url} label={caption} compact />
          <span aria-hidden="true">{caption}</span>
        </div>
      ) : null}
      <div className="player-pause-text">
        {art !== null && art !== failed ? (
          <img className="player-pause-art" src={art} alt={title} onError={() => setFailed(art)} />
        ) : (
          <h2 className="player-pause-title">{title}</h2>
        )}
        {name ? <p className="player-pause-episode">{dotted([name.code, name.title])}</p> : null}
        {facts ? <p className="player-pause-facts">{facts}</p> : null}
        {overview ? <Overview text={overview} /> : null}
      </div>
      {cast.length > 0 ? (
        <ul className="player-pause-cast" aria-label={t('detail.cast')}>
          {cast.map((person) => (
            <li key={person.key}>
              <div className="player-pause-portrait">
                <Artwork
                  src={url(person.photo)}
                  thumbhash={person.thumbhash}
                  title={initials(person.name)}
                />
              </div>
              <p className="player-pause-name">{person.name}</p>
              <p className="player-pause-role">{person.subtitle}</p>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
});

/**
 * What is paused, told above the player's bar: the title art, a line of facts, the description and
 * the first of the cast. Nothing in it takes the focus, and a click on it is one on the picture.
 * It is mounted from the start and hidden, so that it always fades in, and its pictures are loaded
 * before the first pause.
 */
export function PauseView({
  visible,
  pill,
  detail,
  ...told
}: Omit<ContentsProps, 'detail'> & {
  visible: boolean;
  /** A pill stands in the corner, where the last of the cast are. */
  pill: boolean;
  detail: ItemDetail | undefined;
}) {
  return (
    <div
      className="player-pause"
      data-visible={visible}
      data-pill={pill}
      data-testid="player-pause"
    >
      {detail ? <Contents detail={detail} {...told} /> : null}
    </div>
  );
}
