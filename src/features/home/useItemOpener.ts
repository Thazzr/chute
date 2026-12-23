import { useCallback } from 'react';
import type { StartIntent } from '../../playback/resume';
import type { CatalogItem } from '../../ui/media';
import { useCardMenu } from '../cardMenu/CardMenu';
import type { DetailTarget } from '../detail/detailMemory';
import type { PersonalList } from '../lists/lists';
import { openItem, playCard } from './openItem';

/** What a screen that shows cards hands over: the player and the detail page. */
export interface ItemHandlers {
  onPlay: (item: CatalogItem, intent?: StartIntent) => void;
  onOpenDetail: (target: DetailTarget) => void;
}

/**
 * `open` is what a card does on OK (see `openItem`); a featured slide's "More Info" does the same.
 * `play` is what the remote's Play key does on a card and what a slide's "Play" does (see
 * `playCard`). `menu` is what OK held down on a title card does; it never changes.
 * `list` is the viewer's own list the cards stand in, if any.
 */
export function useItemOpener(
  { onPlay, onOpenDetail }: ItemHandlers,
  list?: PersonalList,
): {
  open: (item: CatalogItem) => void;
  play: (item: CatalogItem) => void;
  menu: (item: CatalogItem) => void;
} {
  const open = useCallback(
    (item: CatalogItem) => openItem(item, { play: onPlay, openDetail: onOpenDetail }),
    [onPlay, onOpenDetail],
  );
  const play = useCallback(
    (item: CatalogItem) => playCard(item, { play: onPlay, openDetail: onOpenDetail }),
    [onPlay, onOpenDetail],
  );
  return { open, play, menu: useCardMenu(onPlay, list) };
}
