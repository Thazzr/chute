import { useState } from 'react';
import { CalendarClock, CircleAlert } from 'lucide-react';
import { useLanguage, useT } from '../../i18n';
import { formatCalendarDate, formatDayRange } from '../../i18n/dates';
import {
  CardFrame,
  CardPill,
  useMediaUrl,
  useNameEpisode,
  useSpoilerSettings,
} from '../../ui/media';
import { parseDate } from '../person/info';
import { useProfileSetting } from '../settings/profileSettings';
import { episodeCaptionTitle, episodeCode } from './info';
import { entryStill, type GapEntry } from './seasonEntries';

/** What the cards of a season's gaps share. */
export interface Gaps {
  /** The season's poster, for an episode without a still to show. */
  posterUrl: string | undefined;
  /** The season can be requested: OK on a missing episode asks. */
  requestable: boolean;
  /** The season has been requested. */
  requested: boolean;
  onOpen: (entry: GapEntry) => void;
}

const noop = () => undefined;

/** The first picture that loads, else a plain surface. The poster is shown whole. */
function GapArt({ still, poster }: { still: string | null; poster: string | null }) {
  const [failed, setFailed] = useState<readonly string[]>([]);
  const src = [still, poster].find((one) => one && !failed.includes(one));
  return (
    <span className="art gap-art">
      {src ? (
        <img
          className={src === still ? 'art-img' : 'art-img gap-poster'}
          src={src}
          alt=""
          decoding="async"
          onError={() => setFailed([...failed, src])}
        />
      ) : (
        <CalendarClock className="gap-blank" size={40} aria-hidden="true" />
      )}
    </span>
  );
}

/**
 * The card of an episode the library has no file for, among the season's episodes: one that is still to
 * air, a missing one, or the stack of a long run of missing ones. It plays nothing and has no menu.
 */
export function GapCard({
  entry,
  gaps,
  focusKey,
  onFocused,
}: {
  entry: GapEntry;
  gaps: Gaps;
  focusKey: string;
  onFocused: () => void;
}) {
  const t = useT();
  const lang = useLanguage();
  const dateFormat = useProfileSetting('ui.date_format').value;
  const nameEpisode = useNameEpisode();
  const spoilers = useSpoilerSettings();
  const url = useMediaUrl();
  const { kind, episode } = entry;

  // In the order of the dates, not of the numbers: a postponed episode airs after later ones. Only
  // episodes with a date get here.
  const run = kind === 'stack' ? entry.run : [episode];
  const aired = run.map((one) => one.air_date ?? '').sort();
  const first = parseDate(aired[0])!;
  const date = formatCalendarDate(first, 'medium', lang, dateFormat);
  const dates = formatDayRange(first, parseDate(aired[aired.length - 1])!, lang, dateFormat);

  let title = episodeCaptionTitle(episode, t, nameEpisode);
  let pill = t('detail.missing.aired', { date });
  let note = '';
  if (kind === 'stack') {
    const last = run[run.length - 1]!.episode_number;
    const name = nameEpisode(episode, episodeCode({ ...episode, episode_number_end: last }, t));
    title = name.byDate ? dates : name.label!;
    pill = t('detail.missing.count', { count: run.length });
    note = t('detail.missing.showAll');
  } else if (kind === 'upcoming') {
    const { days } = entry;
    pill = days === 0 ? t('detail.upcoming.today') : t('detail.upcoming.airs', { date });
    if (days === 1) note = t('detail.upcoming.tomorrow');
    else if (days > 1) note = t('detail.upcoming.inDays', { count: days });
  } else if (gaps.requestable) note = t('requests.send.confirm');
  const Icon = kind === 'upcoming' ? CalendarClock : CircleAlert;
  return (
    <CardFrame
      focusKey={focusKey}
      variant="landscape"
      className={`card-gap card-gap-${kind}`}
      onClick={() => gaps.onOpen(entry)}
      // Without it a held OK would count as a press.
      onHold={noop}
      onFocused={onFocused}
      art={
        <>
          <GapArt still={url(entryStill(entry, spoilers))} poster={url(gaps.posterUrl)} />
          {gaps.requested && kind !== 'upcoming' ? (
            <CardPill place="end" text={t('requests.requested')} />
          ) : null}
          <span className="gap-marks">
            <span className="card-pill gap-pill">
              <Icon size={20} aria-hidden="true" />
              {pill}
            </span>
            {kind === 'stack' ? <span className="card-pill">{dates}</span> : null}
          </span>
        </>
      }
      caption={
        <>
          <span className="card-title" data-testid="gap-title">
            {title}
          </span>
          <span className="card-sub gap-line">
            <span className="gap-tag">
              {t(kind === 'upcoming' ? 'card.status.upcoming' : 'detail.missing.tag')}
            </span>
            <span className="gap-note">{note}</span>
          </span>
        </>
      }
    />
  );
}
