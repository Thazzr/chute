import { useSyncExternalStore } from 'react';
import { getPlatform, readProfileEntry, writeProfileEntry } from '../platform';
import type { Language } from './translate';

/**
 * What a profile's `ui.app_language` stands for: `auto` (no tag, "Match device"), one of the app's
 * languages, or `other` (a language the app does not have). The primary subtag decides, so `de-AT`
 * is German; an empty tag counts as none.
 */
export type AppLanguageChoice = 'auto' | Language | 'other';

export function appLanguageChoice(tag: string | null): AppLanguageChoice {
  const primary = tag?.trim().toLowerCase().split(/[-_]/)[0];
  if (!primary) return 'auto';
  return primary === 'de' || primary === 'en' ? primary : 'other';
}

/** The language the app shows for a profile's tag: the TV's own for `auto`, English for a lacking one. */
export function languageForTag(tag: string | null, tvLanguage: Language): Language {
  const choice = appLanguageChoice(tag);
  if (choice === 'auto') return tvLanguage;
  return choice === 'other' ? 'en' : choice;
}

// The language of the open profile, set by the component that reads the profile's settings; null
// while no profile is open, when the TV's language applies.
let profileLanguage: Language | null = null;
const listeners = new Set<() => void>();

export function setProfileLanguage(language: Language | null): void {
  profileLanguage = language;
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The open profile's language, or null when none is open. */
export function useProfileLanguage(): Language | null {
  return useSyncExternalStore(subscribe, () => profileLanguage);
}

const MEMORY_KEY = 'chute.language.profiles';

/** The language last applied for a profile on this TV, so a start does not flip; null without one. */
export function rememberedLanguage(profileId: string): Language | null {
  const stored = readProfileEntry(getPlatform().storage, MEMORY_KEY, profileId);
  return stored === 'de' || stored === 'en' ? stored : null;
}

/**
 * Keeps the language applied for a profile (null: it follows the TV, so there is nothing to keep).
 * Writes only when it differs from the record.
 */
export function rememberLanguage(profileId: string, language: Language | null): void {
  const { storage } = getPlatform();
  if ((readProfileEntry(storage, MEMORY_KEY, profileId) ?? null) === language) return;
  writeProfileEntry(storage, MEMORY_KEY, profileId, language);
}
