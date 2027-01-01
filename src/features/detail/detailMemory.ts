import { gridCardKey } from '../../ui/media/Grid';
import { FocusIndexMemory } from '../../ui/media/scroll';

/** What opening a detail page needs: the item whose page it is (a movie, series, season or episode). */
export interface DetailTarget {
  itemId: string;
  /**
   * The page was opened from a "More Episodes" card: it replaces the one it was opened from (so Back
   * leaves the walk through the season at once) and starts with the focus on its own card in that
   * row. Any other way in pushes a page and starts on the primary button.
   */
  fromSibling?: true;
}

/** What one visit of a detail page remembers while the player (or another page) covers it. */
export class DetailEntryMemory {
  /** The focused card of the seasons row, the cast row and "More like this". */
  readonly rows = new FocusIndexMemory();
  /**
   * The card of the episode grid that had the focus last, by its key: its place in the list moves
   * when missing episodes unfold, and the row of an episode's page may fold them differently.
   */
  gridCard?: string;
  /** The missing episodes this visit has unfolded, by id. */
  unfolded: ReadonlySet<string> = new Set();
  /** This visit shows the season without the episodes that have no file: they came too late or not at all. */
  withoutGaps = false;
  private startedInRow = false;

  setGridCard(key: string): void {
    this.gridCard = key;
  }

  leaveOutGaps(): void {
    this.withoutGaps = true;
  }

  unfold(ids: readonly string[]): ReadonlySet<string> {
    this.unfolded = new Set([...this.unfolded, ...ids]);
    return this.unfolded;
  }

  /**
   * True the first time it is asked, once per visit: the page opened from a "More Episodes" card
   * puts the focus on its card in that row, and not again when it comes back from the player.
   */
  takeStartInRow(): boolean {
    if (this.startedInRow) return false;
    this.startedInRow = true;
    return true;
  }
}

/**
 * The memories of the detail pages on the screen stack, keyed by the stack entry's screen object:
 * a page that is opened again starts fresh, a page that comes back from the player keeps its
 * focused cards. The screen stack unmounts the page while another screen is on top, so this lives
 * with the flow.
 */
export class DetailMemory {
  private readonly entries = new WeakMap<object, DetailEntryMemory>();

  of(entry: object): DetailEntryMemory {
    let memory = this.entries.get(entry);
    if (!memory) {
      memory = new DetailEntryMemory();
      this.entries.set(entry, memory);
    }
    return memory;
  }
}

/** The id of the episode grid of a season's (or a one-season series') page. */
export const episodeGridId = (pageItemId: string) => `episodes:${pageItemId}`;

/**
 * Where the page under a replaced episode page lands when Back reaches it: on the card of the
 * last episode viewed, if that page shows the episode in a grid (it has remembered a focus in it).
 * The page remembers the episode's card instead, so the grid mounts it. Returns the card's
 * focus key, or null when the page does not show the episode (the focus stays where it was).
 */
export function restoreViewedEpisode(
  below: DetailEntryMemory,
  pageItemId: string,
  episodeId: string,
): string | null {
  if (below.gridCard === undefined) return null;
  below.setGridCard(episodeId);
  return gridCardKey(episodeGridId(pageItemId), episodeId);
}
