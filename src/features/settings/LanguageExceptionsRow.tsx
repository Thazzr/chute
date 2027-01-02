import { useState } from 'react';
import { FocusGroup, Focusable, useFocusHeir } from '../../app/nav';
import { useLanguage, useT } from '../../i18n';
import { canonicalLanguageTag, languageName } from '../../i18n/languages';
import { ChoiceDialog } from '../detail/ChoiceDialog';
import { LANGUAGE_ROWS, LanguageList, chosenLabel } from './LanguageRow';
import { languageOptions, ORIGINAL_KEYWORD } from './languageChoices';
import { useProfileSettingWriter } from './profileSettingWriter';
import { useProfileSettings } from './profileSettings';
import { OverScreen, SaveFailed, ScopeLine, walkControls } from './settingsRows';

export const EXCEPTIONS_KEY = 'settings-language-exceptions';
const ADD_KEY = `${EXCEPTIONS_KEY}-add`;
const pillKey = (source: string) => `${EXCEPTIONS_KEY}-${source}`;

const { specials: METADATA_SPECIALS } = LANGUAGE_ROWS['settings-metadata-language'];

/** A pill that opens a list. When it goes while it has the focus, the row takes it. */
function OpenPill({
  focusKey,
  label,
  busy,
  onOpen,
}: {
  focusKey: string;
  label: string;
  busy: boolean;
  onOpen: () => void;
}) {
  const noteFocus = useFocusHeir(focusKey);
  return (
    <Focusable
      focusKey={focusKey}
      className="btn choice settings-pill"
      aria-haspopup="dialog"
      aria-disabled={busy}
      onFocused={noteFocus}
      onClick={onOpen}
    >
      {label}
    </Focusable>
  );
}

/**
 * The exceptions to the metadata language: titles of one original language are served in another
 * language than the one chosen above, or in their own. A pill for each, which opens the list of the
 * languages it can stand for, and one that adds an exception: first the original language is
 * chosen, then what it is served in, and only then something is written.
 */
export function LanguageExceptionsRow() {
  const t = useT();
  const lang = useLanguage();
  const writer = useProfileSettingWriter('catalog.metadata_language_overrides');
  const suggested = useProfileSettings().suggestions['catalog.metadata_language'] ?? [];
  /** The list on show: of the original languages (`null`), or of what one of them is served in. */
  const [open, setOpen] = useState<{ source: string | null } | null>(null);

  const exceptions = writer.value;
  const nameOf = (source: string) => languageName(source, lang)!;
  const sources = Object.keys(exceptions).sort((a, b) => nameOf(a).localeCompare(nameOf(b), lang));
  const taken = sources.map(canonicalLanguageTag);
  // The original languages without an exception. A title's has no region, only the language's code.
  const free = languageOptions({ stored: null, regional: false, suggested, lang }).filter(
    ({ tag }) => !tag.includes('-') && !taken.includes(canonicalLanguageTag(tag)),
  );

  const close = () => setOpen(null);
  const show = (source: string | null) => {
    if (!writer.saving) setOpen({ source });
  };
  const write = (source: string, target: string) => {
    close();
    void writer.save({ ...exceptions, [source]: target });
  };
  const remove = (source: string) => {
    close();
    const left = Object.entries(exceptions).filter(([other]) => other !== source);
    void (left.length > 0 ? writer.save(Object.fromEntries(left)) : writer.reset());
  };

  const sourceList = (
    <ChoiceDialog
      key="source"
      testId={`${EXCEPTIONS_KEY}-source-dialog`}
      label={t('settings.languageExceptions.source')}
      title={t('settings.languageExceptions.source')}
      choices={free.map(({ tag, name }) => ({
        key: `${EXCEPTIONS_KEY}-source-${tag}`,
        label: name,
        checked: false,
        onSelect: () => setOpen({ source: canonicalLanguageTag(tag) }),
      }))}
      onClose={close}
    />
  );
  const targetList = (source: string) => {
    const target = exceptions[source];
    const id = `${EXCEPTIONS_KEY}-target`;
    return (
      <LanguageList
        key="target"
        id={id}
        title={t('settings.languageExceptions.target', { language: nameOf(source) })}
        first={[
          {
            key: `${id}-original`,
            label: t('settings.language.original'),
            checked: target === ORIGINAL_KEYWORD,
            onSelect: () => write(source, ORIGINAL_KEYWORD),
          },
        ]}
        stored={target === undefined || target === ORIGINAL_KEYWORD ? null : target}
        suggested={suggested}
        top={
          target === undefined
            ? undefined
            : {
                key: `${id}-remove`,
                label: t('settings.languageExceptions.remove'),
                onSelect: () => remove(source),
              }
        }
        returnTo={ADD_KEY}
        onPick={(tag) => write(source, tag)}
        onClose={close}
      />
    );
  };

  return (
    <>
      <p className="settings-name" id={`${EXCEPTIONS_KEY}-label`}>
        {t('settings.languageExceptions.title')}
      </p>
      <p className="settings-hint">{t('settings.languageExceptions.hint')}</p>
      <ScopeLine scope="profile" />
      <FocusGroup
        focusKey={EXCEPTIONS_KEY}
        enterable
        saveLastFocusedChild={false}
        preferredChildFocusKey={sources[0] === undefined ? ADD_KEY : pillKey(sources[0])}
        onArrow={walkControls([...sources.map(pillKey), ...(free.length > 0 ? [ADD_KEY] : [])], [])}
        className="settings-choices"
        role="group"
        aria-labelledby={`${EXCEPTIONS_KEY}-label`}
        aria-busy={writer.saving}
        data-testid={EXCEPTIONS_KEY}
      >
        {sources.map((source) => (
          <OpenPill
            key={source}
            focusKey={pillKey(source)}
            label={t('settings.languageExceptions.pair', {
              source: nameOf(source),
              target: chosenLabel(METADATA_SPECIALS, exceptions[source]!, t, lang),
            })}
            busy={writer.saving}
            onOpen={() => show(source)}
          />
        ))}
        {free.length > 0 ? (
          <OpenPill
            focusKey={ADD_KEY}
            label={t('settings.languageExceptions.add')}
            busy={writer.saving}
            onOpen={() => show(null)}
          />
        ) : null}
      </FocusGroup>
      {writer.failed ? <SaveFailed /> : null}
      {open ? (
        <OverScreen>{open.source === null ? sourceList : targetList(open.source)}</OverScreen>
      ) : null}
    </>
  );
}
