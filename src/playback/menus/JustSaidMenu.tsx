import { useState } from 'react';
import type { components } from '../../api/generated/schema';
import { useLanguage, useT, type MessageKey } from '../../i18n';
import { languageName } from '../../i18n/languages';
import { formatClock } from '../format';
import { useJustSaid, type JustSaidRead } from './justSaid';
import { MenuPopover, MenuRow } from './MenuPopover';

const lineKey = (index: number) => `player-menu-just-said-${index}`;

/** A line plays from this long before it, so that its first word is heard whole. */
const LEAD_SECONDS = 1;

/** What the menu says while it has no lines. */
const WITHOUT_LINES: Record<components['schemas']['WatchDialogueLines']['state'], MessageKey> = {
  preparing: 'player.justSaid.preparing',
  failed: 'player.justSaid.failed',
  no_subtitles: 'player.justSaid.noSubtitles',
  ready: 'player.justSaid.empty',
};

/**
 * The last lines said before the place at which the menu opened, oldest first. It opens on the
 * newest; OK on a line plays it again.
 */
export function JustSaidMenu({
  place,
  onChoose,
  remember,
  recall,
  onSide,
  ...playing
}: Omit<JustSaidRead, 'at'> & {
  /** Where the video is now, in source seconds. */
  place(): number;
  /** Seeks there (source seconds) and closes the menu. */
  onChoose(seconds: number): void;
  remember(key: string): void;
  recall(): string | null;
  onSide(direction: 'left' | 'right'): void;
}) {
  const t = useT();
  const lang = useLanguage();
  // The video goes on under the menu; the lines stay those of the opening.
  const [at] = useState(() => Math.floor(place()));
  const { data, isError } = useJustSaid({ ...playing, at });
  const lines = data?.lines ?? [];
  const time = formatClock(at);
  const language = data?.fallback ? languageName(data.language, lang) : null;
  const label = t('player.menu.justSaid');
  const header = (
    <>
      <p className="player-menu-heading">{label}</p>
      <p className="player-menu-note player-just-said-note">
        {language
          ? t('player.justSaid.beforeIn', { time, language })
          : t('player.justSaid.before', { time })}
      </p>
    </>
  );

  // A popover takes the focus once, when it mounts, so it waits for the rows.
  if (lines.length === 0) {
    return (
      <div className="player-menu" data-testid="player-menu-justSaid">
        {header}
        <p className="player-just-said-sentence" role="status">
          {t(WITHOUT_LINES[isError ? 'failed' : (data?.state ?? 'preparing')])}
        </p>
      </div>
    );
  }
  const rows = lines.map((_, index) => lineKey(index));
  return (
    <MenuPopover
      label={label}
      testId="justSaid"
      rows={rows}
      header={header}
      fallback={lineKey(lines.length - 1)}
      remember={remember}
      recall={recall}
      onSide={onSide}
    >
      <div role="menu" aria-label={label}>
        {lines.map((line, index) => (
          <MenuRow
            key={index}
            focusKey={lineKey(index)}
            className="player-just-said-line"
            role="menuitem"
            onClick={() => onChoose(Math.max(0, line.start_seconds - LEAD_SECONDS))}
          >
            <span className="player-menu-meta player-just-said-time">
              {formatClock(line.start_seconds)}
            </span>
            <span className="player-just-said-text" dir="auto">
              {line.text}
            </span>
          </MenuRow>
        ))}
      </div>
    </MenuPopover>
  );
}
