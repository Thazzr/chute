import type { Language, MessageKey } from '../../i18n';
import { formatWrittenDate, type DateFormat } from '../../i18n/dates';
import { runtimeChip } from '../../features/detail/info';
import { parseDate } from '../../features/person/info';
import { rangeTail, type NameEpisode } from '../../ui/media';
import type { NextTitle } from './nextSource';

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

/**
 * The next episode's name in the parts the web draws it in: the code ("S2:F4", or the air date, see
 * `NameEpisode`) and the title, with a dot between them. An episode without a title has the code
 * alone.
 */
export function episodeLine(
  episode: NonNullable<NextTitle['episode']>,
  { air_date, episode_labels }: Pick<NextTitle, 'air_date' | 'episode_labels'>,
  t: Translate,
  nameEpisode: NameEpisode,
) {
  const { seasonNumber, episodeNumber, episodeNumberEnd } = episode;
  const { label, title } = nameEpisode(
    { title: episode.title, episode_number: episodeNumber, air_date, episode_labels },
    t('media.episode.code', { season: seasonNumber, episode: episodeNumber }) +
      rangeTail(episodeNumberEnd, (last) => t('detail.episodeShort', { episode: last })),
  );
  return { code: label, title: title.trim() };
}

/**
 * The parts of the line under the name, joined by a dot when drawn: the air date with the month
 * written out ("January 1, 2026"; text that is not a date shows as sent) and the runtime. Either
 * may be missing, and a date that names the episode is not said again. The detail pages write the
 * date shorter, so this is not `episodeMetaLine`.
 */
export function episodeMetaParts(
  next: Pick<NextTitle, 'title' | 'air_date' | 'episode_labels' | 'runtime'>,
  lang: Language,
  format: DateFormat,
  t: Translate,
  nameEpisode: NameEpisode,
): string[] {
  const date = parseDate(next.air_date);
  const written = nameEpisode(next, null).byDate
    ? null
    : date
      ? formatWrittenDate(date, lang, format)
      : next.air_date?.trim();
  return [written, runtimeChip(next.runtime, t)].filter((part): part is string => !!part);
}
