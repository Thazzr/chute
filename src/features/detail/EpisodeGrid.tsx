import { useCallback, type CSSProperties } from 'react';
import {
  CardSkeleton,
  Grid,
  useMeasures,
  useMediaUrl,
  useSpoilerSettings,
  type GridCardContext,
} from '../../ui/media';
import { EpisodeCard } from './EpisodeCard';
import type { Episode } from './info';
import { GapCard, type Gaps } from './GapCard';
import { EPISODE_GRID } from './layout';
import { entryStill, placeInSeason, type SeasonEntry } from './seasonEntries';

const noop = () => undefined;
const entryKey = (entry: SeasonEntry) => entry.key;
const firstListed = (entries: readonly SeasonEntry[]) =>
  entries.findIndex(({ kind }) => kind === 'listed');

/** Rows the loading stand-in draws. */
const SKELETON_ROWS = 2;

/** The loading stand-in of the episode grid: stills of the same size, in the same slots. */
export function EpisodeGridSkeleton() {
  const { columns, card, gap, inset } = EPISODE_GRID;
  const rowPitch = useMeasures().gridRowPitch(EPISODE_GRID);
  const step = card.width + gap;
  return (
    <div
      className="detail-episode-grid"
      data-testid="episode-skeleton"
      aria-hidden="true"
      style={gridHeight(SKELETON_ROWS, rowPitch)}
    >
      <div className="grid-viewport">
        <div className="grid-track" style={{ left: inset, height: SKELETON_ROWS * rowPitch }}>
          {Array.from({ length: SKELETON_ROWS * columns }, (_, i) => (
            <div
              className="grid-slot"
              key={i}
              style={{ left: (i % columns) * step, top: Math.floor(i / columns) * rowPitch }}
            >
              <CardSkeleton shape="landscape" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The grid is as tall as its rows, but never taller than what is left of the screen. */
function gridHeight(rows: number, rowPitch: number): CSSProperties {
  return { '--grid-rows-height': `${rows * rowPitch + 14}px` } as CSSProperties;
}

/**
 * The episodes of a season as a grid of stills, five across, like the web's. OK opens an episode's
 * page, the Play key plays it, a held OK opens its menu. Only the rows near the viewport are mounted; the grid scrolls with a
 * transform, and it starts on the card with `startKey`, or before the viewer has been in it on the first
 * episode that is there.
 */
export function EpisodeGrid({
  gridId,
  entries,
  gaps,
  startKey,
  onOpen,
  onPlay,
  onHold,
  onFocused,
}: {
  gridId: string;
  entries: readonly SeasonEntry[];
  gaps: Gaps;
  startKey: string | undefined;
  onOpen: (episode: Episode) => void;
  onPlay: (episode: Episode) => void;
  onHold: (episode: Episode) => void;
  /** The card with this key got the focus (the page scrolls to this section). */
  onFocused: (key: string) => void;
}) {
  const url = useMediaUrl();
  const spoilers = useSpoilerSettings();
  const rowPitch = useMeasures().gridRowPitch(EPISODE_GRID);
  // The picture ahead of the focus is fetched, unless it is a protected still.
  const artUrl = useCallback(
    (entry: SeasonEntry) => url(entryStill(entry, spoilers)),
    [spoilers, url],
  );
  const renderCard = useCallback(
    (entry: SeasonEntry, ctx: GridCardContext) => {
      const { focusKey } = ctx;
      const focused = () => {
        ctx.onFocused();
        onFocused(entry.key);
      };
      return entry.kind === 'listed' ? (
        <EpisodeCard
          episode={entry.episode}
          focusKey={focusKey}
          onOpen={onOpen}
          onPlay={onPlay}
          onHold={onHold}
          onFocused={focused}
        />
      ) : (
        <GapCard entry={entry} gaps={gaps} focusKey={focusKey} onFocused={focused} />
      );
    },
    [gaps, onOpen, onPlay, onHold, onFocused],
  );
  return (
    <div
      className="detail-episode-grid"
      data-testid="episode-grid"
      style={gridHeight(Math.ceil(entries.length / EPISODE_GRID.columns), rowPitch)}
    >
      <Grid
        gridId={gridId}
        items={entries}
        getKey={entryKey}
        initialIndex={
          startKey === undefined
            ? firstListed(entries)
            : entries.findIndex(({ key }) => key === startKey)
        }
        follow={(card) =>
          startKey === undefined ? firstListed(entries) : placeInSeason(entries, card)
        }
        hasMore={false}
        loadingMore={false}
        answeredAt={0}
        onLoadMore={noop}
        artUrl={artUrl}
        layout={EPISODE_GRID}
        // A row that has scrolled out must not show its captions at the top of the viewport.
        hideRowsAbove
        renderCard={renderCard}
      />
    </div>
  );
}
