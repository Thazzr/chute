import type { Language } from './translate';

/** "Alex, Jonas Berg und Elif Kaya"; in British English, which has no comma before the "and". */
export const joinNames = (names: readonly string[], lang: Language): string =>
  new Intl.ListFormat(lang === 'de' ? 'de' : 'en-GB').format(names);
