import { useLayoutEffect } from 'react';
import { applyTextScale } from '../../ui/textScale';
import { useProfileSettings, type SettingValues } from './profileSettings';

/** The factors of Silo's web app. */
const TEXT_SCALE: Record<SettingValues['ui.text_scale'], number> = {
  default: 1,
  large: 1.125,
  'x-large': 1.25,
};

/** Sets a `data-*` attribute of the root element, which src/styles/tokens.css selects on, or takes it off. */
function mark(name: string, value: string | null): void {
  if (value === null) document.documentElement.removeAttribute(name);
  else document.documentElement.setAttribute(name, value);
}

/**
 * Draws the app in the open profile's text size, text weight and contrast; rendered by every screen
 * of an open profile, like `ProfileLanguage`, and taken back when the last of them unmounts. Until
 * the profile's settings have answered the defaults hold.
 */
export function ProfileReadability() {
  const { values } = useProfileSettings();
  const scale = TEXT_SCALE[values['ui.text_scale']];
  const strong = values['ui.text_weight'] === 'strong';
  const highContrast = values['ui.high_contrast'];

  // Layout effects: a screen swap takes them back and sets them again in one commit, with no frame between.
  useLayoutEffect(() => {
    applyTextScale(scale);
    return () => applyTextScale(null);
  }, [scale]);
  useLayoutEffect(() => {
    mark('data-text-weight', strong ? 'strong' : null);
    mark('data-high-contrast', highContrast ? 'true' : null);
    return () => {
      mark('data-text-weight', null);
      mark('data-high-contrast', null);
    };
  }, [strong, highContrast]);
  return null;
}
