import { useState, type ComponentProps } from 'react';
import { Button } from '../../app/ui';
import { useLanguage, useT, type Language, type MessageKey } from '../../i18n';
import { languageName } from '../../i18n/languages';
import { ChoiceDialog, type Choice } from '../detail/ChoiceDialog';
import { languageOptions, listsRegionalLanguages, ORIGINAL_KEYWORD } from './languageChoices';
import { useProfileSettingWriter } from './profileSettingWriter';
import { useProfileSettings, useSettingsRevision } from './profileSettings';
import { OverScreen, SaveFailed, ScopeLine } from './settingsRows';

type LanguageSettingKey =
  'playback.audio_language' | 'catalog.metadata_language' | 'playback.subtitle_language';

/** A choice that is no language: it stands for one stored value (null or a keyword) and writes it. */
export interface SpecialChoice<V = string | null> {
  id: string;
  label: MessageKey;
  value: V;
  /** Whether a stored value is this choice. */
  matches(stored: V): boolean;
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

export const LANGUAGE_ROWS = {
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

/** The special choice a stored value stands for, if any. A stored empty string counts as unset. */
export const specialFor = <V,>(
  specials: readonly SpecialChoice<V | null>[],
  stored: V | null,
): SpecialChoice<V | null> | undefined => {
  const value = typeof stored === 'string' && !stored.trim() ? null : stored;
  return specials.find((special) => special.matches(value));
};

/** The name of a stored value: its special choice, else the language. */
export function chosenLabel<V>(
  specials: readonly SpecialChoice<V | null>[],
  stored: V | null,
  t: ReturnType<typeof useT>,
  lang: Language,
): string {
  const special = specialFor(specials, stored);
  // What is no special choice is a non-empty tag, which always has a name.
  return special ? t(special.label) : languageName(String(stored), lang)!;
}

/** The list a language is chosen from: the choices that are none, then the languages by name. */
export function LanguageList({
  id,
  title,
  first,
  stored,
  suggested = [],
  accepts = () => true,
  onPick,
  onClose,
  ...dialog
}: {
  id: string;
  title: string;
  first: readonly Choice[];
  /** The language that is chosen now; null when none is. */
  stored: string | null;
  /** The languages the server has seen, which join the list. */
  suggested?: readonly string[];
  /** Whether the list offers a language. */
  accepts?: (tag: string) => boolean;
  onPick: (tag: string) => void;
  onClose: () => void;
} & Pick<ComponentProps<typeof ChoiceDialog>, 'action' | 'returnTo'>) {
  const lang = useLanguage();
  const regional = listsRegionalLanguages(useSettingsRevision());
  const choices: Choice[] = [
    ...first,
    ...languageOptions({ stored, regional, suggested, lang })
      .filter((option) => accepts(option.tag))
      .map((option) => ({
        key: `${id}-lang-${option.tag}`,
        label: option.name,
        checked: option.tag === stored,
        onSelect: () => onPick(option.tag),
      })),
  ];
  return (
    <ChoiceDialog
      testId={`${id}-dialog`}
      label={title}
      title={title}
      choices={choices}
      initialKey={choices.find((choice) => choice.checked)?.key}
      onClose={onClose}
      {...dialog}
    />
  );
}

/**
 * A language setting as a row like the maximum bitrate: it shows the current choice, OK opens the
 * list, and a pick writes it at the profile.
 */
export function LanguageRow({ id }: { id: LanguageRowId }) {
  const kind: LanguageRowKind = LANGUAGE_ROWS[id];
  const t = useT();
  const lang = useLanguage();
  const writer = useProfileSettingWriter(kind.settingKey);
  const { suggestions } = useProfileSettings();
  const [open, setOpen] = useState(false);

  const current = specialFor(kind.specials, writer.value);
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
          {chosenLabel(kind.specials, writer.value, t, lang)}
        </span>
      </Button>
      <p className="settings-hint">{t(kind.hint)}</p>
      <ScopeLine scope="profile" />
      {writer.failed ? <SaveFailed /> : null}
      {open ? (
        <OverScreen>
          <LanguageList
            id={id}
            title={t(kind.title)}
            first={kind.specials.map((special) => ({
              key: `${id}-${special.id}`,
              label: t(special.label),
              checked: special === current,
              onSelect: () => pick(special.value),
            }))}
            stored={current ? null : writer.value}
            suggested={kind.suggests ? suggestions[kind.settingKey] : undefined}
            onPick={pick}
            onClose={() => setOpen(false)}
          />
        </OverScreen>
      ) : null}
    </>
  );
}
