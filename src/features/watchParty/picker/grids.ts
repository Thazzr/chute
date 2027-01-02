// The app's grids of episodes and of search results, as the picker draws them. A window 1280 px wide
// has room for fewer columns: each of them ends inside the safe area.
import type { GridMetrics } from '../../../ui/media';
import { EPISODE_GRID } from '../../detail/layout';
import { SEARCH_GRID } from '../../search/layout';

const NARROW_EPISODES: GridMetrics = { ...EPISODE_GRID, columns: 3 };
const NARROW_TITLES: GridMetrics = { ...SEARCH_GRID, columns: 2 };

/** As in src/styles/watch-party.css. */
const isNarrow = () => window.innerWidth <= 1600;

export const episodeGrid = () => (isNarrow() ? NARROW_EPISODES : EPISODE_GRID);
export const titleGrid = () => (isNarrow() ? NARROW_TITLES : SEARCH_GRID);
