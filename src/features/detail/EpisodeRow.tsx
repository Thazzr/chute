import { memo, useCallback, useMemo } from 'react';
import { useT } from '../../i18n';
import {
  Row,
  useMediaUrl,
  useSpoilerSettings,
  type CardContext,
  type FocusIndexMemory,
} from '../../ui/media';
import { EpisodeCard } from './EpisodeCard';
import type { Episode } from './info';
import { GapCard, type Gaps } from './GapCard';
import { DETAIL_INSET, EPISODE_ROW_CARD } from './layout';
import { entryStill, placeInSeason, type SeasonEntry } from './seasonEntries';

const entryKey = (entry: SeasonEntry) => entry.key;

export const EPISODE_ROW_ID = 'more-episodes';

/**
 * "More Episodes" on an episode's page: a row of all the episodes of its season, like the web's
 * carousel. The episode whose page it is carries the "Now Viewing" mark, and the row starts on it:
 * it is in view and holds the focus when the row is entered for the first time. After that the row
 * remembers the card the focus was on (`memory`), also while another page covers this one.
 */
export const EpisodeRow = memo(function EpisodeRow({
  entries,
  gaps,
  currentId,
  memory,
  onOpen,
  onPlay,
  onHold,
  onRowFocused,
}: {
  entries: readonly SeasonEntry[];
  gaps: Gaps;
  currentId: string;
  memory: FocusIndexMemory;
  onOpen: (episode: Episode) => void;
  onPlay: (episode: Episode) => void;
  onHold: (episode: Episode) => void;
  /** Any card got the focus (the page scrolls to this row). */
  onRowFocused: () => void;
}) {
  const t = useT();
  const url = useMediaUrl();
  const spoilers = useSpoilerSettings();
  const artUrl = useCallback(
    (entry: SeasonEntry) => url(entryStill(entry, spoilers)),
    [spoilers, url],
  );
  const currentIndex = useMemo(
    () => entries.findIndex(({ key }) => key === currentId),
    [entries, currentId],
  );
  const renderCard = useCallback(
    (entry: SeasonEntry, { focusKey, onFocused }: CardContext) =>
      entry.kind === 'listed' ? (
        <EpisodeCard
          episode={entry.episode}
          focusKey={focusKey}
          mark={entry.key === currentId ? t('detail.nowViewing') : undefined}
          onOpen={onOpen}
          onPlay={onPlay}
          onHold={onHold}
          onFocused={onFocused}
        />
      ) : (
        <GapCard entry={entry} gaps={gaps} focusKey={focusKey} onFocused={onFocused} />
      ),
    [currentId, gaps, onOpen, onPlay, onHold, t],
  );
  const follow = useCallback((card: SeasonEntry) => placeInSeason(entries, card), [entries]);
  return (
    <Row
      rowId={EPISODE_ROW_ID}
      title={t('detail.moreEpisodes')}
      shape="landscape"
      metrics={EPISODE_ROW_CARD}
      items={entries}
      getKey={entryKey}
      memory={memory}
      // A current episode that is not in the list (a stale list, -1) leaves the row on its first card.
      initialIndex={currentIndex}
      follow={follow}
      inset={DETAIL_INSET}
      artUrl={artUrl}
      onRowFocused={onRowFocused}
      renderCard={renderCard}
    />
  );
});
