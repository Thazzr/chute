import { useState } from 'react';
import { createPortal } from 'react-dom';
import { FocusGroup } from '../../app/nav';
import { Button } from '../../app/ui';
import { useLanguage, useT, type MessageKey } from '../../i18n';
import { languageName } from '../../i18n/languages';
import { ChoiceDialog } from '../detail/ChoiceDialog';
import { languageOptions, listsRegionalLanguages, ORIGINAL_KEYWORD } from './languageChoices';
import { useProfileSettingWriter } from './profileSettingWriter';
import { useProfileSettings, useSettingsRevision } from './profileSettings';
import { SaveFailed, ScopeLine } from './settingsRows';

type LanguageSettingKey =
  'playback.audio_language' | 'catalog.metadata_language' | 'playback.subtitle_language';

/** A choice that is no language: it stands for one stored value (null or a keyword) and writes it. */
interface SpecialChoice {
  id: string;
  label: MessageKey;
  value: string | null;
  /** Whether a stored value is this choice. */
  matches(stored: string | null): boolean;
}

interface LanguageRowKind {
  settingKey: LanguageSettingKey;
  title: MessageKey;
  hint: MessageKey;
  /** Listed first, in this order. */
  specials: readonly SpecialChoice[];
  /** The server's suggestions (the languages it has seen) join the list. */
  suggests: boolean;
}

const isOriginalAlias = (stored: string | null): boolean =>
  stored !== null && [ORIGINAL_KEYWORD, 'original'].includes(stored.toLowerCase());

const LANGUAGE_ROWS = {
  'settings-audio-language': {
    settingKey: 'playback.audio_language',
    title: 'settings.audioLanguage.title',
    hint: 'settings.audioLanguage.hint',
    // No preference means each title's original language, so null and the keywords are one choice.
    specials: [
      {
        id: 'original',
        label: 'settings.language.original',
        value: null,
        matches: (stored) => stored === null || isOriginalAlias(stored),
      },
    ],
    suggests: false,
  },
  'settings-metadata-language': {
    settingKey: 'catalog.metadata_language',
    title: 'settings.metadataLanguage.title',
    hint: 'settings.metadataLanguage.hint',
    specials: [
      {
        id: 'default',
        label: 'settings.metadataLanguage.libraryDefault',
        value: null,
        matches: (stored) => stored === null,
      },
      {
        id: 'original',
        label: 'settings.language.original',
        value: ORIGINAL_KEYWORD,
        matches: (stored) => stored === ORIGINAL_KEYWORD,
      },
    ],
    suggests: true,
  },
  'settings-subtitle-language': {
    settingKey: 'playback.subtitle_language',
    title: 'settings.subtitleLanguage.title',
    hint: 'settings.subtitleLanguage.hint',
    specials: [
      {
        id: 'none',
        label: 'settings.subtitleLanguage.none',
        value: null,
        matches: (stored) => stored === null,
      },
    ],
    suggests: false,
  },
} as const satisfies Record<string, LanguageRowKind>;

export type LanguageRowId = keyof typeof LANGUAGE_ROWS;

/**
 * A language setting as a row like the maximum bitrate: it shows the current choice, OK opens the
 * list (the special choices, then the languages by name), and a pick writes it at the profile.
 * A stored empty string counts as unset.
 */
export function LanguageRow({ id }: { id: LanguageRowId }) {
  const kind: LanguageRowKind = LANGUAGE_ROWS[id];
  const t = useT();
  const lang = useLanguage();
  const writer = useProfileSettingWriter(kind.settingKey);
  const { suggestions } = useProfileSettings();
  const revision = useSettingsRevision();
  const [open, setOpen] = useState(false);

  const stored = writer.value?.trim() ? writer.value : null;
  const current = kind.specials.find((special) => special.matches(stored));
  const options = languageOptions({
    stored: current === undefined ? stored : null,
    regional: listsRegionalLanguages(revision),
    suggested: kind.suggests ? (suggestions[kind.settingKey] ?? []) : [],
    lang,
  });
  const shown = current ? t(current.label) : languageName(stored, lang);
  const specialKey = (special: SpecialChoice) => `${id}-${special.id}`;
  const tagKey = (tag: string) => `${id}-lang-${tag}`;
  const pick = (value: string | null) => {
    setOpen(false);
    void writer.save(value);
  };
  return (
    <>
      <Button
        focusKey={id}
        className="settings-link"
        data-testid={id}
        aria-haspopup="dialog"
        aria-disabled={writer.saving}
        onClick={() => {
          if (!writer.saving) setOpen(true);
        }}
      >
        <span>{t(kind.title)}</span>
        <span className="settings-link-value" data-testid={`${id}-value`}>
          {shown}
        </span>
      </Button>
      <p className="settings-hint">{t(kind.hint)}</p>
      <ScopeLine scope="profile" />
      {writer.failed ? <SaveFailed /> : null}
      {open
        ? createPortal(
            // Not inside the row: the pane is moved by a transform, which would carry a fixed dialog with it.
            <FocusGroup focusKey="settings-dialogs" autoRestoreFocus={false}>
              <ChoiceDialog
                testId={`${id}-dialog`}
                label={t(kind.title)}
                title={t(kind.title)}
                choices={[
                  ...kind.specials.map((special) => ({
                    key: specialKey(special),
                    label: t(special.label),
                    checked: special === current,
                    onSelect: () => pick(special.value),
                  })),
                  ...options.map((option) => ({
                    key: tagKey(option.tag),
                    label: option.name,
                    checked: option.tag === stored,
                    onSelect: () => pick(option.tag),
                  })),
                ]}
                initialKey={current ? specialKey(current) : tagKey(stored!)}
                onClose={() => setOpen(false)}
              />
            </FocusGroup>,
            document.body,
          )
        : null}
    </>
  );
}
