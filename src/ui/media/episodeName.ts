// How an episode is named. The numbers of some series mean nothing to a viewer (a sports league
// numbered S2026E296): the server marks them with `episode_labels: air_date`, and the air date then
// stands wherever the numbers would.
import { useMemo } from 'react';
import { useProfileSetting } from '../../features/settings/profileSettings';
import { parseDate } from '../../features/person/info';
import { useLanguage, type Language } from '../../i18n';
import { formatCalendarDate, type DateFormat } from '../../i18n/dates';

/**
 * What the rule reads of an episode. An episode of a season's list does not carry
 * `episode_labels`: it is handed down from the page's or the player's own title.
 */
export interface NamedEpisode {
  title: string;
  episode_number?: number;
  air_date?: string;
  episode_labels?: string;
}

export interface EpisodeName {
  /** The numbers in the wording of the place, or the air date ("Nov 20, 2026"); null for neither. */
  label: string | null;
  /** The label is the air date. */
  byDate: boolean;
  /**
   * The episode's title. Under a date it is empty for one the server only numbered ("Episode 296",
   * in English for every viewer, is what it stores for an episode without a title).
   */
  title: string;
}

/**
 * What follows the number of the first episode of a file that holds several: "–E03" after "S01E02".
 * Empty for a single episode, whose `last` the server leaves out.
 */
export const rangeTail = (last: number | undefined, word: (last: number) => string): string =>
  last === undefined ? '' : `–${word(last)}`;

/** Names an episode; `numbers` is how the place words its season and episode number, if known. */
export type NameEpisode = (episode: NamedEpisode, numbers: string | null) => EpisodeName;

/** The one rule every label of an episode goes through, for a language and a date format. */
export function episodeNaming(lang: Language, format: DateFormat): NameEpisode {
  return (episode, numbers) => {
    const { title } = episode;
    const date = episode.episode_labels === 'air_date' ? parseDate(episode.air_date) : null;
    if (!date) return { label: numbers, byDate: false, title };
    return {
      label: formatCalendarDate(date, 'medium', lang, format),
      byDate: true,
      title: title.trim() === `Episode ${episode.episode_number}` ? '' : title,
    };
  };
}

/** The rule in the app's language and the profile's date format. Cards take it from `CardPrefs`. */
export function useEpisodeNaming(): NameEpisode {
  const lang = useLanguage();
  const format = useProfileSetting('ui.date_format').value;
  return useMemo(() => episodeNaming(lang, format), [lang, format]);
}
