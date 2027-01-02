import { useRef, useState } from 'react';
import { useLanguage, useT } from '../../i18n';
import { Check } from 'lucide-react';
import type { ReplanResult } from '../session/types';
import { SLEEP_MINUTES, type SleepTimerControl } from '../sleepTimer';
import { formatBitrate } from './infoFormat';
import { MenuPopover, MenuRow } from './MenuPopover';
import { AUTO, changesQuality, type QualityMenu } from './qualityMenu';

export const QUALITY_KEY_PREFIX = 'player-menu-quality-';
const SLEEP_KEY_PREFIX = 'player-menu-sleep-';

const SLEEP_CHOICES = [undefined, ...SLEEP_MINUTES, 'end'] as const;
const sleepKey = (choice: number | 'end' | undefined) => SLEEP_KEY_PREFIX + (choice ?? 'off');

/** One choice of a section; the one in effect has the disc with the check. */
function ChoiceRow({
  focusKey,
  name,
  checked,
  bitrate,
  onPick,
}: {
  focusKey: string;
  name: string;
  checked: boolean;
  bitrate?: string | null;
  onPick(): void;
}) {
  return (
    <MenuRow focusKey={focusKey} role="menuitemradio" aria-checked={checked} onClick={onPick}>
      <span className="player-menu-row-name">{name}</span>
      <span className="menu-value">
        {bitrate ? <span data-testid="menu-bitrate">{bitrate}</span> : null}
        <span className="player-menu-disc">
          {checked ? (
            <span className="player-menu-disc-on" aria-hidden="true" data-testid="menu-selected">
              <Check size={20} strokeWidth={3} />
            </span>
          ) : null}
        </span>
      </span>
    </MenuRow>
  );
}

interface QualityProps {
  /** The session's quality preference. */
  preference: string;
  qualityChange(label: string): Promise<ReplanResult>;
  /** The pick was applied: the menu closes. */
  onApplied(): void;
}

/**
 * The quality, as Silo's web player lists it. A pick is a replan. One that is applied closes the
 * menu (the stream reloads under it and the focus goes back to the gear); a refused one leaves the
 * old stream playing, the menu open, and says so.
 */
function QualitySection({
  menu,
  preference,
  qualityChange,
  onApplied,
}: QualityProps & { menu: QualityMenu }) {
  const t = useT();
  const language = useLanguage();
  const busy = useRef(false);
  const [refused, setRefused] = useState(false);
  const decimal = language === 'de' ? ',' : '.';

  const pick = async (target: string) => {
    if (busy.current || !changesQuality(menu, preference, target)) return;
    busy.current = true;
    setRefused(false);
    try {
      const result = await qualityChange(target);
      if (result.kind === 'applied') onApplied();
      else setRefused(true);
    } finally {
      busy.current = false;
    }
  };

  return (
    <section className="player-menu-section" data-testid="menu-quality">
      <p className="player-menu-heading">
        {menu.unmatched !== null
          ? `${t('player.menu.quality')} · ${menu.unmatched}`
          : t('player.menu.quality')}
      </p>
      <div role="menu" aria-label={t('player.menu.quality')}>
        {[{ label: AUTO, name: t('player.menu.quality.auto'), bitrateKbps: 0 }, ...menu.rows].map(
          (row) => (
            <ChoiceRow
              key={row.label}
              focusKey={QUALITY_KEY_PREFIX + row.label}
              name={row.name}
              checked={menu.checked === row.label}
              bitrate={formatBitrate(row.bitrateKbps, decimal)}
              onPick={() => void pick(row.label)}
            />
          ),
        )}
      </div>
      {refused ? (
        <p className="player-menu-note" role="status" data-testid="menu-quality-note">
          {t('player.menu.quality.unavailable')}
        </p>
      ) : null}
    </section>
  );
}

/**
 * The gear's menu: the quality, where the title offers a choice, and the sleep timer, where there is
 * one. The gear is there only for a title that has either.
 */
export function SettingsMenu({
  menu,
  sleep,
  isEpisode,
  onSleepChosen,
  remember,
  recall,
  onSide,
  ...quality
}: QualityProps & {
  /** Null when the title has no quality to choose. */
  menu: QualityMenu | null;
  /** Undefined in a room. */
  sleep: SleepTimerControl | undefined;
  /** The playing title is an episode, else a film: what the timer calls its end. */
  isEpisode: boolean;
  /** The sleep timer was set or turned off: the menu closes. */
  onSleepChosen(): void;
  remember(key: string): void;
  recall(): string | null;
  onSide(direction: 'left' | 'right'): void;
}) {
  const t = useT();
  const timer = sleep?.timer;
  const minutesLeft = sleep?.minutesLeft;
  const chosen = typeof timer === 'object' ? timer.minutes : timer;
  const sleepName = (choice: number | 'end' | undefined) => {
    if (choice === undefined) return t('player.menu.off');
    if (choice === 'end') return t(isEpisode ? 'player.sleep.endEpisode' : 'player.sleep.endFilm');
    return t('player.sleep.minutes', { minutes: choice });
  };

  const qualityRows = menu
    ? [AUTO, ...menu.rows.map((row) => row.label)].map((label) => QUALITY_KEY_PREFIX + label)
    : [];
  const fallback = menu?.checked ? QUALITY_KEY_PREFIX + menu.checked : qualityRows[0];

  return (
    <MenuPopover
      label={t('player.menu.settings')}
      testId="settings"
      rows={[...qualityRows, ...(sleep ? SLEEP_CHOICES.map(sleepKey) : [])]}
      fallback={fallback ?? sleepKey(chosen)}
      remember={remember}
      recall={recall}
      onSide={onSide}
    >
      {menu ? <QualitySection menu={menu} {...quality} /> : null}
      {sleep ? (
        <section className="player-menu-section" data-testid="menu-sleep">
          <p className="player-menu-heading">
            {minutesLeft !== undefined
              ? `${t('player.sleep.title')} · ${t('player.sleep.left', { minutes: minutesLeft })}`
              : t('player.sleep.title')}
          </p>
          <div role="menu" aria-label={t('player.sleep.title')}>
            {SLEEP_CHOICES.map((choice) => (
              <ChoiceRow
                key={sleepKey(choice)}
                focusKey={sleepKey(choice)}
                name={sleepName(choice)}
                checked={choice === chosen}
                onPick={() => {
                  sleep.choose(choice);
                  onSleepChosen();
                }}
              />
            ))}
          </div>
        </section>
      ) : null}
    </MenuPopover>
  );
}
