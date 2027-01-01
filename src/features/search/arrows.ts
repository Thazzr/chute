// Where the arrow keys lead in the search screen: along the keyboard, from its right edge into the
// results and back, and up and down the blocks of the results.
import { moveFocusTo, type ArrowHandler } from '../../app/nav';
import { cardFocusKey, gridCardKey, gridFocusKey, rowFocusKey } from '../../ui/media';
import { SEGMENTS, type Segment } from './info';
import { keyFocusKey, keyOfFocusKey, moveOnKeyboard } from './keys';

export const SEARCH_KEYBOARD_KEY = 'search-keyboard';
export const SEARCH_PILLS_KEY = 'search-pills';
export const SEARCH_PILL_PREFIX = 'search-pill:';
export const SEARCH_RETRY_KEY = 'search-retry';
export const BOX_SET_ROW_ID = 'search-boxsets';
export const PEOPLE_ROW_ID = 'search-people';
export const SEARCH_GRID_ID = 'search';
/** The row of titles to request under the library's. */
export const REQUEST_ROW_ID = 'search-requests';

const pillKey = (segment: Segment | undefined) => `${SEARCH_PILL_PREFIX}${segment}`;
const firstPillKey = pillKey(SEGMENTS[0]);

/** The blocks of the results in reading order: the key of each, and how the keys inside it begin. */
const BLOCKS = {
  pills: [SEARCH_PILLS_KEY, SEARCH_PILL_PREFIX],
  boxSets: [rowFocusKey(BOX_SET_ROW_ID), cardFocusKey(BOX_SET_ROW_ID, '')],
  people: [rowFocusKey(PEOPLE_ROW_ID), cardFocusKey(PEOPLE_ROW_ID, '')],
  grid: [gridFocusKey(SEARCH_GRID_ID), gridCardKey(SEARCH_GRID_ID, '')],
  requests: [rowFocusKey(REQUEST_ROW_ID), cardFocusKey(REQUEST_ROW_ID, '')],
  retry: [SEARCH_RETRY_KEY, SEARCH_RETRY_KEY],
} as const;
type ResultBlock = keyof typeof BLOCKS;
const ORDER = Object.keys(BLOCKS) as ResultBlock[];

/** The parts of the tab. */
export type SearchBlock = 'keyboard' | ResultBlock;

/** Which part a focus key belongs to (a card, a group, a pill, a key); null for anything else. */
export function blockOf(focusKey: string): SearchBlock | null {
  if (keyOfFocusKey(focusKey) || focusKey === SEARCH_KEYBOARD_KEY) return 'keyboard';
  const inside = ORDER.find((block) => {
    const [key, start] = BLOCKS[block];
    return focusKey === key || focusKey.startsWith(start);
  });
  return inside ?? null;
}

export type PresentBlocks = Partial<Record<ResultBlock, boolean>>;

/** The blocks that exist now, in reading order. */
export function presentBlocks(present: PresentBlocks): ResultBlock[] {
  return ORDER.filter((block) => present[block] === true);
}

/**
 * The arrow handler of the whole tab. `present` says which blocks have something to focus, and
 * `segments` which ones have a pill, in their order. The rows and the grid decide their own presses
 * first; what reaches this handler is a press at their edge: Left from the first column goes back to
 * the keyboard, Up and Down move to the next block.
 */
export function searchArrows(
  present: () => PresentBlocks,
  segments: readonly Segment[],
): ArrowHandler {
  const lastPillKey = pillKey(segments[segments.length - 1]);
  return (direction, fromKey) => {
    const block = blockOf(fromKey);
    if (block === null) return false;
    const blocks = presentBlocks(present());

    if (block === 'keyboard') {
      const key = keyOfFocusKey(fromKey);
      // The group itself holds the focus (it has no keys): leave the press to the library.
      if (!key) return false;
      const move = moveOnKeyboard(direction, key);
      if ('to' in move) return moveFocusTo(keyFocusKey(move.to.id));
      if ('out' in move) {
        // Box sets, else people, else the titles; the segments only when there is nothing else.
        const first = blocks.find((block) => block !== 'pills') ?? blocks[0];
        return first ? moveFocusTo(BLOCKS[first][0]) : true;
      }
      // Up from the first row: the tab bar, found by the library.
      return 'up' in move ? false : true;
    }

    if (direction === 'left') {
      // The first pill, or the edge of a block that declined the press: back to the keyboard. A
      // pill with a neighbour on its left lets the library move there.
      if (block === 'pills' && fromKey !== firstPillKey) return false;
      return moveFocusTo(SEARCH_KEYBOARD_KEY);
    }
    if (direction === 'right') {
      // A pill with a neighbour on its right lets the library move there; every other press
      // that got this far is at the edge.
      return block !== 'pills' || fromKey === lastPillKey;
    }
    const at = blocks.indexOf(block);
    const target = blocks[at + (direction === 'down' ? 1 : -1)];
    if (target) return moveFocusTo(BLOCKS[target][0]);
    // Up from the first block is the tab bar's; Down from the last one is the end.
    return direction === 'up' ? false : true;
  };
}
