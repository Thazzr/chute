import type { Language } from '../../i18n';
import { canonicalLanguageTag, languageName } from '../../i18n/languages';

/** The stored word that stands for "the language each title was made in" (metadata language). */
export const ORIGINAL_KEYWORD = 'x-silo-original';

/** The languages the settings contract lists for a viewer to choose (BCP 47 tags). */
const LISTED_LANGUAGES = [
  'ar',
  'bn',
  'bg',
  'zh',
  'zh-Hans',
  'zh-Hant',
  'hr',
  'cs',
  'da',
  'nl',
  'en',
  'en-US',
  'en-GB',
  'fi',
  'fr',
  'fr-CA',
  'de',
  'el',
  'he',
  'hi',
  'hu',
  'id',
  'it',
  'ja',
  'ko',
  'ms',
  'no',
  'fa',
  'pl',
  'pt',
  'pt-BR',
  'pt-PT',
  'ro',
  'ru',
  'sk',
  'sl',
  'es',
  'es-419',
  'es-ES',
  'sv',
  'ta',
  'te',
  'th',
  'tr',
  'uk',
  'vi',
] as const;

/** The manifest revision from which the contract lists languages with a script or a region. */
const REGIONAL_FROM_REVISION = 8;

/** Whether a server at this manifest revision lists the regional and script variants. */
export const listsRegionalLanguages = (revision: number | null): boolean =>
  revision !== null && revision >= REGIONAL_FROM_REVISION;

export interface LanguageOption {
  tag: string;
  /** The language's name in the app's language. */
  name: string;
}

/** Two tags name the same language when their canonical forms are equal. */
const identity = (tag: string): string => canonicalLanguageTag(tag) ?? tag;

/**
 * The languages a row offers, sorted by their names in the app's language. `stored` is the
 * profile's language tag (not a special choice): when the list lacks it, it joins, and when it is
 * the same language as a listed one (`eng`, `pt_BR`) its spelling replaces the list's. `suggested`
 * are the languages the server has seen; a suggestion that is not a language code, or that the list
 * has already, is left out.
 */
export function languageOptions({
  stored,
  regional,
  suggested,
  lang,
}: {
  stored: string | null;
  regional: boolean;
  suggested: readonly string[];
  lang: Language;
}): LanguageOption[] {
  const tags = new Map<string, string>();
  for (const tag of LISTED_LANGUAGES) {
    if (regional || !tag.includes('-')) tags.set(identity(tag), tag);
  }
  for (const tag of suggested) {
    const key = canonicalLanguageTag(tag);
    if (key !== null && !tags.has(key)) tags.set(key, tag);
  }
  if (stored !== null) tags.set(identity(stored), stored);
  // Every tag here is a non-empty code, for which `languageName` always has a name.
  return Array.from(tags.values())
    .map((tag) => ({ tag, name: languageName(tag, lang)! }))
    .sort((a, b) => a.name.localeCompare(b.name, lang));
}
