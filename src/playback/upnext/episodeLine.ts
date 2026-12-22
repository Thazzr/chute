import type { Language, MessageKey } from '../../i18n';
import { formatWrittenDate, type DateFormat } from '../../i18n/dates';
import { runtimeChip, type Episode } from '../../features/detail/info';
import { parseDate } from '../../features/person/info';
import type { EpisodeRef } from '../episodes/neighbours';

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

/**
 * The next episode's name in the parts the web draws it in: the code ("S2:F4") and the title, with
 * a dot between them. An episode without a title has the code alone.
 */
export function episodeLine(
  episode: Pick<EpisodeRef, 'seasonNumber' | 'episodeNumber' | 'title'>,
  t: Translate,
) {
  return {
    code: t('player.upNext.code', {
      season: episode.seasonNumber,
      episode: episode.episodeNumber,
    }),
    title: episode.title.trim(),
  };
}

/**
 * The parts of the line under the name, joined by a dot when drawn: the air date with the month
 * written out ("January 1, 2026"; text that is not a date shows as sent) and the runtime. Either
 * may be missing. The detail pages write the date shorter, so this is not `episodeMetaLine`.
 */
export function episodeMetaParts(
  episode: Pick<Episode, 'air_date' | 'runtime'>,
  lang: Language,
  format: DateFormat,
  t: Translate,
): string[] {
  const date = parseDate(episode.air_date);
  const written = date ? formatWrittenDate(date, lang, format) : (episode.air_date?.trim() ?? null);
  return [written, runtimeChip(episode.runtime, t)].filter((part): part is string => !!part);
}
