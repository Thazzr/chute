import { useLayoutEffect } from 'react';
import { useSilo } from '../../app/SiloContext';
import {
  appLanguageChoice,
  languageForTag,
  rememberLanguage,
  rememberedLanguage,
  setProfileLanguage,
} from '../../i18n/appLanguage';
import { detectLanguage } from '../../i18n';
import { useProfileSettings } from './profileSettings';

/**
 * Sets the app's language from the open profile's `ui.app_language`; rendered by every screen of
 * an open profile, and the language goes back to the TV's when the last of them unmounts.
 * Until the profile's settings have answered, and after a read that failed, it shows the language last applied for the profile
 * on this TV, so a start does not flip from one language to the other.
 */
export function ProfileLanguage() {
  const { session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  const { values, answered } = useProfileSettings();
  // A server without the key is not asked for it, so the default (null, the TV's language) stands.
  const tag = values['ui.app_language'];
  const tv = detectLanguage(navigator.language);
  // What is kept for the profile: null when it follows the TV.
  const applied = appLanguageChoice(tag) === 'auto' ? null : languageForTag(tag, tv);
  const language = answered ? languageForTag(tag, tv) : (rememberedLanguage(profileId) ?? tv);

  // Layout effects: a screen swap clears and sets in one commit, with no frame in the TV's language.
  useLayoutEffect(() => setProfileLanguage(language), [language]);
  useLayoutEffect(() => () => setProfileLanguage(null), []);
  useLayoutEffect(() => {
    if (answered) rememberLanguage(profileId, applied);
  }, [answered, profileId, applied]);
  return null;
}
