import { getPlatform, readProfileEntry, writeProfileEntry } from '../../platform';

/** The presets, in the order of their pills. The server knows more filters; the web shows these. */
export const CALENDAR_FILTERS = ['following', 'trending', 'everything'] as const;
export type CalendarFilter = (typeof CALENDAR_FILTERS)[number];

/** What the calendar lists: a preset, of one library or (null) of all. Kept per profile on this TV. */
export interface CalendarChoice {
  filter: CalendarFilter;
  libraryId: string | null;
}

const STORAGE_KEY = 'chute.calendar.profiles';

export function storedChoice(profileId: string): CalendarChoice {
  const entry = readProfileEntry(getPlatform().storage, STORAGE_KEY, profileId);
  const { filter, libraryId } = (entry ?? {}) as Record<keyof CalendarChoice, unknown>;
  return {
    filter: CALENDAR_FILTERS.find((known) => known === filter) ?? 'following',
    libraryId: typeof libraryId === 'string' ? libraryId : null,
  };
}

export function storeChoice(profileId: string, choice: CalendarChoice): void {
  writeProfileEntry(getPlatform().storage, STORAGE_KEY, profileId, choice);
}
