import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';
import { toApiError } from '../../api/client';
import { useSilo } from '../../app/SiloContext';
import { getCurrentFocusKey, setFocus } from '../../app/nav';
import { useLanguage, useT, type MessageKey } from '../../i18n';
import { ChoiceDialog, type Choice } from '../detail/ChoiceDialog';
import {
  LANGUAGE_ROWS,
  LanguageList,
  chosenLabel,
  specialFor,
  type SpecialChoice,
} from './LanguageRow';
import {
  LIBRARY_SETTING_KEYS,
  PROFILE_SETTINGS,
  useProfileSettings,
  useResetProfileSettingAt,
  useSetProfileSettingAt,
  writtenValuesKey,
  type LibrarySettingKey,
  type SettingValues,
} from './profileSettings';
import { readFailed } from './libraries';
import { useWriteSequence } from './writeSequence';

/** What a library holds of its own; a key without a stored value is missing, and null is a value. */
type OwnValues = Partial<Pick<SettingValues, LibrarySettingKey>>;
type Value = SettingValues[LibrarySettingKey];

interface Field {
  title: MessageKey;
  /** The part of the line under the library's name. */
  summary: MessageKey;
  specials: readonly SpecialChoice<Value>[];
  /** The languages follow the special choices. */
  languages: boolean;
}

const fixed = (value: Value, label: MessageKey): SpecialChoice<Value> => ({
  id: String(value),
  label,
  value,
  matches: (stored) => stored === value,
});

const FIELDS: Record<LibrarySettingKey, Field> = {
  'playback.audio_language': {
    title: 'settings.audioLanguage.title',
    summary: 'settings.library.summary.audio',
    specials: LANGUAGE_ROWS['settings-audio-language'].specials,
    languages: true,
  },
  'playback.subtitle_language': {
    title: 'settings.subtitleLanguage.title',
    summary: 'settings.library.summary.subtitles',
    specials: LANGUAGE_ROWS['settings-subtitle-language'].specials,
    languages: true,
  },
  'playback.subtitle_mode': {
    title: 'settings.subtitleMode.title',
    summary: 'settings.library.summary.mode',
    specials: [
      fixed('auto', 'settings.subtitleMode.auto'),
      fixed('always', 'settings.subtitleMode.always'),
      fixed('off', 'settings.off'),
    ],
    languages: false,
  },
  'playback.show_forced_subtitles': {
    title: 'settings.forcedSubtitles.title',
    summary: 'settings.library.summary.forced',
    specials: [fixed(true, 'settings.on'), fixed(false, 'settings.off')],
    languages: false,
  },
};

/**
 * The languages a library has of its own (`own`, undefined until the server answered) and their
 * writes. Not optimistic, and one write at a time, as for the profile's own values.
 */
export function useLibraryLanguages(libraryId: string, enabled: boolean) {
  const { client, baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  const set = useSetProfileSettingAt('profile_library', libraryId);
  const reset = useResetProfileSettingAt('profile_library', libraryId);
  const { saving, failed, run } = useWriteSequence<'write'>();
  const query = useQuery({
    queryKey: writtenValuesKey(baseUrl, profileId, libraryId),
    enabled,
    queryFn: async (): Promise<OwnValues> => {
      const { data, error, response } = await client.GET('/api/v2/settings/values', {
        params: {
          query: {
            scope: 'profile_library',
            library_id: libraryId,
            keys: [...LIBRARY_SETTING_KEYS],
          },
        },
      });
      if (!data) throw toApiError(error, response);
      return Object.fromEntries(
        LIBRARY_SETTING_KEYS.flatMap((key) => {
          const item = data.items.find((candidate) => candidate.key === key);
          const value = item?.is_set ? PROFILE_SETTINGS[key].parse(item.value) : undefined;
          return value === undefined ? [] : [[key, value]];
        }),
      );
    },
  });
  return {
    own: query.data,
    readFailed: query.data === undefined && readFailed(query),
    /** Reads them again, and resolves to whether they are there now. */
    read: async () => (await query.refetch()).data !== undefined,
    saving,
    failed: failed !== null,
    save: (key: LibrarySettingKey, value: Value) => run('write', () => set(key, value)),
    reset: (keys: readonly LibrarySettingKey[]) =>
      run('write', async () => {
        for (const key of keys) await reset(key);
      }),
  };
}

/** What a library has of its own, in the words of the line under its name. */
export function useLibraryLanguagesSummary(own: OwnValues = {}): string[] {
  const t = useT();
  const lang = useLanguage();
  return LIBRARY_SETTING_KEYS.flatMap((key) => {
    const value = own[key];
    const { summary, specials } = FIELDS[key];
    return value === undefined
      ? []
      : [t(summary, { value: chosenLabel(specials, value, t, lang) })];
  });
}

/**
 * The languages of one library: a row for each setting, which opens the list of its choices, and a
 * button that takes the profile's for all of them again, while the library has any of its own.
 */
export function LibraryLanguagesDialog({
  id,
  name,
  own,
  languages,
  onClose,
}: {
  id: string;
  name: string;
  own: OwnValues;
  languages: Pick<ReturnType<typeof useLibraryLanguages>, 'saving' | 'failed' | 'save' | 'reset'>;
  onClose: () => void;
}) {
  const t = useT();
  const lang = useLanguage();
  const { values } = useProfileSettings();
  const [open, setOpen] = useState<LibrarySettingKey | null>(null);
  const resetKey = `${id}-reset`;
  const lastRow = `${id}-${LIBRARY_SETTING_KEYS[LIBRARY_SETTING_KEYS.length - 1]!}`;
  const hasOwn = Object.keys(own).length > 0;
  useEffect(() => {
    if (!hasOwn && getCurrentFocusKey() === resetKey) void setFocus(lastRow);
  }, [hasOwn, resetKey, lastRow]);

  const inherited = (key: LibrarySettingKey) =>
    t('settings.library.profileDefault', {
      value: chosenLabel(FIELDS[key].specials, values[key], t, lang),
    });
  const shown = (key: LibrarySettingKey) => {
    const value = own[key];
    return value === undefined ? inherited(key) : chosenLabel(FIELDS[key].specials, value, t, lang);
  };

  const list = (key: LibrarySettingKey) => {
    const listId = `${id}-${key}`;
    const field = FIELDS[key];
    const stored = own[key];
    const current = stored === undefined ? undefined : specialFor(field.specials, stored);
    const pick = (write: () => Promise<boolean>) => () => {
      setOpen(null);
      void write();
    };
    const first: Choice[] = [
      {
        key: `${listId}-inherit`,
        label: inherited(key),
        checked: stored === undefined,
        onSelect: pick(() => languages.reset([key])),
      },
      ...field.specials.map((special) => ({
        key: `${listId}-${special.id}`,
        label: t(special.label),
        checked: special === current,
        onSelect: pick(() => languages.save(key, special.value)),
      })),
    ];
    return (
      <LanguageList
        id={listId}
        title={t(field.title)}
        first={first}
        stored={current === undefined && typeof stored === 'string' ? stored : null}
        languages={field.languages}
        onPick={(tag) => pick(() => languages.save(key, tag))()}
        onClose={() => setOpen(null)}
      />
    );
  };

  return (
    <>
      <ChoiceDialog
        testId={`${id}-dialog`}
        label={name}
        title={name}
        description={t('settings.library.languages.hint')}
        choices={[
          ...LIBRARY_SETTING_KEYS.map((key) => ({
            key: `${id}-${key}`,
            label: t(FIELDS[key].title),
            value: shown(key),
            disabled: languages.saving,
            onSelect: () => setOpen(key),
          })),
          ...(hasOwn
            ? [
                {
                  key: resetKey,
                  label: t('settings.library.reset'),
                  icon: <RotateCcw size={32} aria-hidden="true" />,
                  disabled: languages.saving,
                  // All of them: another client may have stored one since they were read.
                  onSelect: () => void languages.reset(LIBRARY_SETTING_KEYS),
                },
              ]
            : []),
        ]}
        note={languages.failed ? { text: t('settings.saveFailed') } : undefined}
        onClose={onClose}
      />
      {open === null ? null : list(open)}
    </>
  );
}
