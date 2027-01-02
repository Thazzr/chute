import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  FocusGroup,
  Focusable,
  getCurrentFocusKey,
  moveFocusTo,
  setFocus,
  type ArrowHandler,
} from '../../app/nav';
import { Button } from '../../app/ui';
import { useLanguage, useT, type MessageKey } from '../../i18n';
import { appLanguageChoice, type AppLanguageChoice } from '../../i18n/appLanguage';
import { languageName } from '../../i18n/languages';
import { ChoiceDialog } from '../detail/ChoiceDialog';
import { bitrateOptions, formatBitrate } from './bitrate';
import { NEXT_UP_SECONDS, nextUpLabel } from './nextUp';
import { useProfileSettingWriter } from './profileSettingWriter';
import type { DeviceSettingKey, ProfileSettingKey, SettingValues } from './profileSettings';
import type { ThisTvSetting } from './thisTv';

/** What a setting applies to: the profile on every device, or this TV only. */
export type Scope = 'profile' | 'device';

/** The short line under a row that says what it applies to. */
export function ScopeLine({ scope }: { scope: Scope }) {
  const t = useT();
  return <p className="settings-scope">{t(`settings.scope.${scope}`)}</p>;
}

/** The line under a row whose write failed; `text` says more than that it did. */
export function SaveFailed({ text = 'settings.saveFailed' }: { text?: MessageKey }) {
  const t = useT();
  return (
    <p className="settings-error" role="alert">
      {t(text)}
    </p>
  );
}

/** Holds the dialog of a row. Not inside the row: the pane is moved by a transform, which would carry a fixed dialog with it. */
export function OverScreen({ children }: { children: ReactNode }) {
  return createPortal(
    <FocusGroup focusKey="settings-dialogs" autoRestoreFocus={false}>
      {children}
    </FocusGroup>,
    document.body,
  );
}

/**
 * Left and Right walk a row's controls by index, so a row that wraps still has them in order. A
 * control whose press would change nothing is passed over, unless it already holds the focus (a
 * move leaves the focus on its button, which may be one of these now).
 */
export const walkControls =
  (keys: readonly string[], idle: readonly string[]): ArrowHandler =>
  (direction, fromKey) => {
    if (direction !== 'left' && direction !== 'right') return false;
    const at = keys.indexOf(fromKey);
    const ahead = direction === 'right' ? keys.slice(at + 1) : keys.slice(0, at).reverse();
    const target = ahead.find((key) => !idle.includes(key));
    return target ? moveFocusTo(target) : false;
  };

export interface Choice<V> {
  value: V;
  label: string;
}

/** A setting of the profile with a page of its own, and the button that opens it. */
export function OpenPageRow({
  focusKey,
  title,
  hint,
  label,
  onOpen,
}: {
  focusKey: string;
  title: string;
  hint: string;
  /** The button's text. */
  label: string;
  onOpen: () => void;
}) {
  return (
    <>
      <p className="settings-name" id={`${focusKey}-label`}>
        {title}
      </p>
      <p className="settings-hint">{hint}</p>
      <ScopeLine scope="profile" />
      <div className="settings-choices">
        <Button
          focusKey={focusKey}
          className="choice settings-pill"
          data-testid={focusKey}
          aria-describedby={`${focusKey}-label`}
          onClick={onOpen}
        >
          {label}
        </Button>
      </div>
    </>
  );
}

/**
 * One setting as a row of pills. Like the tabs, focus and hover only move the highlight; OK or a
 * click selects and saves at once. A selected value that is not a choice (or none) marks no pill; focus
 * then starts on the first. The focus stays on the pill that was pressed. While `busy` (a write runs) a
 * press does nothing; `failed` adds the line that says the last write did not go through.
 */
export function PillRow<V extends string | number | boolean>({
  id,
  title,
  hint,
  scope,
  choices,
  selected,
  onPick,
  busy = false,
  failed = false,
  notice,
  noticeTestId,
}: {
  id: string;
  title: string;
  hint?: string;
  /** What the row applies to; null for a row that says so in a line of its own. */
  scope: Scope | null;
  choices: readonly Choice<V>[];
  /** The marked value; null (or one that is no choice) marks no pill. */
  selected: V | null;
  onPick(value: V): void;
  busy?: boolean;
  failed?: boolean;
  /** A line under the hint, for a state the pills cannot show. */
  notice?: string;
  /** The test id of the notice line, where the default `<id>-notice` does not fit. */
  noticeTestId?: string;
}) {
  const pillKey = (value: V) => `${id}-${String(value)}`;
  const marked = choices.find((choice) => choice.value === selected);
  const start = marked ?? choices[0]!;
  // Left and Right walk the pills by index, so a row that wraps in a narrow window still has them
  // in order. From the first pill Left goes on to the shell (back to the section list).
  const walk: ArrowHandler = (direction, fromKey) => {
    if (direction !== 'left' && direction !== 'right') return false;
    const at = choices.findIndex((choice) => pillKey(choice.value) === fromKey);
    const target = choices[at + (direction === 'right' ? 1 : -1)];
    return target ? moveFocusTo(pillKey(target.value)) : false;
  };
  return (
    <>
      <p className="settings-name" id={`${id}-label`}>
        {title}
      </p>
      {hint === undefined ? null : <p className="settings-hint">{hint}</p>}
      {notice === undefined ? null : (
        <p className="settings-hint" data-testid={noticeTestId ?? `${id}-notice`}>
          {notice}
        </p>
      )}
      {scope === null ? null : <ScopeLine scope={scope} />}
      <FocusGroup
        focusKey={id}
        enterable
        saveLastFocusedChild={false}
        preferredChildFocusKey={pillKey(start.value)}
        onArrow={walk}
        className="settings-choices"
        role="radiogroup"
        aria-labelledby={`${id}-label`}
        aria-busy={busy}
        data-testid={id}
      >
        {choices.map((choice) => (
          <Focusable
            key={String(choice.value)}
            focusKey={pillKey(choice.value)}
            className={`btn choice settings-pill${choice === marked ? ' selected' : ''}`}
            role="radio"
            aria-checked={choice === marked}
            aria-disabled={busy}
            onClick={() => onPick(choice.value)}
          >
            {choice.label}
          </Focusable>
        ))}
      </FocusGroup>
      {failed ? <SaveFailed /> : null}
    </>
  );
}

/** The pills Show and Hide of a list's entry, with the focus keys `<id>-show` and `<id>-hide`. */
export function ShowHidePills({
  id,
  hidden,
  busy,
  onPick,
}: {
  id: string;
  hidden: boolean;
  busy: boolean;
  onPick: (hide: boolean) => void;
}) {
  const t = useT();
  return (
    <>
      <Focusable
        focusKey={`${id}-show`}
        className={`btn choice settings-pill${hidden ? '' : ' selected'}`}
        role="radio"
        aria-checked={!hidden}
        aria-disabled={busy}
        onClick={() => onPick(false)}
      >
        {t('settings.library.show')}
      </Focusable>
      <Focusable
        focusKey={`${id}-hide`}
        className={`btn choice settings-pill${hidden ? ' selected' : ''}`}
        role="radio"
        aria-checked={hidden}
        aria-disabled={busy}
        onClick={() => onPick(true)}
      >
        {t('settings.library.hide')}
      </Focusable>
    </>
  );
}

/**
 * The line and the button of a failed read. When it leaves while the button holds the focus (the
 * read worked), the focus goes to `nextKey`, the start of what was read, through the queued
 * `setFocus`.
 */
export function ReadFailed({
  text,
  focusKey,
  nextKey,
  onRetry,
}: {
  text: string;
  focusKey: string;
  nextKey: string;
  onRetry: () => void;
}) {
  const t = useT();
  useEffect(
    () => () => {
      if (getCurrentFocusKey() === focusKey) void setFocus(nextKey);
    },
    [focusKey, nextKey],
  );
  return (
    <>
      <p className="settings-error" role="alert">
        {text}
      </p>
      <div className="settings-choices">
        <Button
          focusKey={focusKey}
          className="choice settings-pill"
          data-testid={focusKey}
          onClick={onRetry}
        >
          {t('common.retry')}
        </Button>
      </div>
    </>
  );
}

/**
 * A single button that acts on a setting's stored values. When it leaves while it holds the focus
 * (the action worked), the focus goes to the setting's own row, through the queued `setFocus`: the
 * navigation service removes the row's element in a queue of its own, and `moveFocusTo` would run
 * before that.
 */
export function ActionRow({
  focusKey,
  settingKey,
  label,
  describedBy,
  saving,
  failed,
  onPress,
}: {
  focusKey: string;
  /** The focus key of the setting's row, where the focus goes when this row leaves while focused. */
  settingKey: string;
  label: string;
  /** The id of the setting's name, for a label that does not say which setting it acts on. */
  describedBy?: string;
  saving: boolean;
  failed: boolean;
  onPress: () => void;
}) {
  useEffect(
    () => () => {
      if (getCurrentFocusKey() === focusKey) void setFocus(settingKey);
    },
    [focusKey, settingKey],
  );
  return (
    <>
      <div className="settings-choices">
        <Button
          focusKey={focusKey}
          className="choice settings-pill"
          data-testid={focusKey}
          aria-describedby={describedBy}
          aria-disabled={saving}
          onClick={onPress}
        >
          {label}
        </Button>
      </div>
      {failed ? <SaveFailed /> : null}
    </>
  );
}

/** The focus key of the button under a setting's row that decides whose value counts here. */
export const thisTvKey = (id: string) => `${id}-this-tv`;

/**
 * The button under a setting's row (`id`) that gives this TV a value of its own, the one in effect,
 * and then goes back to the profile's. It also carries the line of a failed write for the two.
 */
export function ThisTvRow({
  id,
  setting,
}: {
  id: string;
  setting: Pick<ThisTvSetting<DeviceSettingKey>, 'own' | 'busy' | 'failed' | 'toggleOwn'>;
}) {
  const t = useT();
  return (
    <ActionRow
      focusKey={thisTvKey(id)}
      settingKey={id}
      label={t(setting.own ? 'settings.thisTv.useProfile' : 'settings.thisTv.own')}
      describedBy={`${id}-label`}
      saving={setting.busy}
      failed={setting.failed}
      onPress={setting.toggleOwn}
    />
  );
}

/** The settings whose value is a plain string, number or boolean: the ones a pill can stand for. */
type PillSettingKey = {
  [K in ProfileSettingKey]: SettingValues[K] extends string | number | boolean ? K : never;
}[ProfileSettingKey];

/**
 * A pill row for one profile setting: it shows the server's effective value and writes a pick at
 * the profile (see `useProfileSettingWriter`). The row is mounted with its section, so a failure
 * line goes when the section is left.
 */
export function ProfilePillRow<K extends PillSettingKey>({
  id,
  settingKey,
  title,
  hint,
  choices,
}: {
  id: string;
  settingKey: K;
  title: string;
  hint: string;
  choices: readonly Choice<SettingValues[K]>[];
}) {
  const writer = useProfileSettingWriter(settingKey);
  return (
    <PillRow
      id={id}
      title={title}
      hint={hint}
      scope="profile"
      choices={choices}
      selected={writer.value}
      onPick={(value) => void writer.save(value)}
      busy={writer.saving}
      failed={writer.failed}
    />
  );
}

/**
 * The app's language for the profile (`ui.app_language`): Match device, Deutsch or English. A
 * stored language the app does not have marks no pill, and a line says what the app shows instead.
 */
export function AppLanguageRow() {
  const t = useT();
  const lang = useLanguage();
  const writer = useProfileSettingWriter('ui.app_language');
  const choice = appLanguageChoice(writer.value);
  // No pill for `other`, the stored language the app lacks: the row marks none then.
  const choices: Choice<AppLanguageChoice>[] = [
    { value: 'auto', label: t('settings.language.auto') },
    { value: 'de', label: t('settings.language.de') },
    { value: 'en', label: t('settings.language.en') },
  ];
  return (
    <PillRow
      id="settings-language"
      title={t('settings.language.title')}
      hint={t('settings.language.hint')}
      notice={
        choice === 'other'
          ? t('settings.language.unavailable', {
              // A non-empty tag always has a name; the fallback only narrows the type.
              language: languageName(writer.value, lang) ?? '',
            })
          : undefined
      }
      scope="profile"
      choices={choices}
      selected={choice}
      onPick={(value) => void writer.save(value === 'auto' ? null : value)}
      busy={writer.saving}
      failed={writer.failed}
    />
  );
}

const BITRATE_KEY = 'settings-bitrate';

/** The maximum bitrate: a row like the subtitle appearance entry that opens a list of the steps. */
export function BitrateRow({ bitrate }: { bitrate: ThisTvSetting<'playback.max_bitrate_kbps'> }) {
  const t = useT();
  const lang = useLanguage();
  const [open, setOpen] = useState(false);
  const label = (kbps: number | null) =>
    kbps === null ? t('settings.bitrate.none') : formatBitrate(kbps, lang, t);
  const keyOf = (kbps: number | null) => `settings-bitrate-${kbps ?? 'none'}`;
  const options = [null, ...bitrateOptions(bitrate.value)];
  const pick = (kbps: number | null) => {
    setOpen(false);
    bitrate.pick(kbps);
  };
  return (
    <>
      <Button
        focusKey={BITRATE_KEY}
        className="settings-link"
        data-testid={BITRATE_KEY}
        aria-haspopup="dialog"
        aria-disabled={bitrate.busy}
        onClick={() => {
          if (!bitrate.busy) setOpen(true);
        }}
      >
        <span id={`${BITRATE_KEY}-label`}>{t('settings.bitrate.title')}</span>
        <span className="settings-link-value" data-testid="settings-bitrate-value">
          {label(bitrate.value)}
        </span>
      </Button>
      <p className="settings-hint">{t('settings.bitrate.hint')}</p>
      <ScopeLine scope={bitrate.own ? 'device' : 'profile'} />
      {open ? (
        <OverScreen>
          <ChoiceDialog
            testId="settings-bitrate-dialog"
            label={t('settings.bitrate.title')}
            title={t('settings.bitrate.title')}
            choices={options.map((kbps) => ({
              key: keyOf(kbps),
              label: label(kbps),
              checked: kbps === bitrate.value,
              onSelect: () => pick(kbps),
            }))}
            initialKey={keyOf(bitrate.value)}
            onClose={() => setOpen(false)}
          />
        </OverScreen>
      ) : null}
    </>
  );
}

const NEXT_UP_KEY = 'settings-next-up';

/** Off, or seconds before the end (the stored time may be one the list does not offer). */
type NextUpChoice = 'off' | number;

/**
 * "Show Next Up": when the end screen of an episode comes, as one choice over two settings, the
 * way the web app offers it. Off writes the switch only; a time writes the seconds and then turns
 * the switch on (where the server has one), and stops after the first write that fails.
 */
export function NextUpRow() {
  const t = useT();
  const seconds = useProfileSettingWriter('playback.next_up_prompt_seconds');
  const enabled = useProfileSettingWriter('playback.next_up_enabled');
  const [open, setOpen] = useState(false);
  // The second write starts in the same tick the first one ends, so a writer is always saving.
  const busy = seconds.saving || enabled.saving;
  const [failed, setFailed] = useState(false);
  const current: NextUpChoice = enabled.value ? seconds.value : 'off';
  const label = (choice: NextUpChoice) =>
    choice === 'off' ? t('settings.off') : nextUpLabel(choice, t);
  const keyOf = (choice: NextUpChoice) => `${NEXT_UP_KEY}-${choice}`;
  const options: NextUpChoice[] = [
    ...(enabled.known ? (['off'] as const) : []),
    ...NEXT_UP_SECONDS,
  ];
  // A stored time the list does not offer marks nothing, and the dialog opens on its first option.
  const listed = options.find((choice) => choice === current);
  const pick = (choice: NextUpChoice) => {
    setOpen(false);
    void (async () => {
      let written: boolean;
      if (choice === 'off') {
        written = await enabled.save(false);
      } else {
        written = await seconds.save(choice);
        if (written && enabled.known) written = await enabled.save(true);
      }
      setFailed(!written);
    })();
  };
  return (
    <>
      <Button
        focusKey={NEXT_UP_KEY}
        className="settings-link"
        data-testid={NEXT_UP_KEY}
        aria-haspopup="dialog"
        aria-disabled={busy}
        onClick={() => {
          if (!busy) setOpen(true);
        }}
      >
        <span>{t('settings.nextUp.title')}</span>
        <span className="settings-link-value" data-testid="settings-next-up-value">
          {label(current)}
        </span>
      </Button>
      <p className="settings-hint">{t('settings.nextUp.hint')}</p>
      <ScopeLine scope="profile" />
      {failed ? <SaveFailed /> : null}
      {open ? (
        <OverScreen>
          <ChoiceDialog
            testId="settings-next-up-dialog"
            label={t('settings.nextUp.title')}
            title={t('settings.nextUp.title')}
            choices={options.map((choice) => ({
              key: keyOf(choice),
              label: label(choice),
              checked: choice === current,
              onSelect: () => pick(choice),
            }))}
            initialKey={listed === undefined ? undefined : keyOf(listed)}
            onClose={() => setOpen(false)}
          />
        </OverScreen>
      ) : null}
    </>
  );
}
