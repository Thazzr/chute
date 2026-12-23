import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Check, Eye, Heart, Play, Plus, RotateCcw, ThumbsDown, X } from 'lucide-react';
import { useT } from '../../i18n';
import type { StartIntent } from '../../playback/resume';
import { cardTitle, type CatalogItem } from '../../ui/media';
import { ChoiceDialog } from '../detail/ChoiceDialog';
import { useSetUserFlag, useSetWatched } from '../detail/itemActions';
import { useDismissItem, type DismissSurface } from '../home/queries';
import { RemoveDialog } from '../home/RemoveDialog';
import { cardEntries, type CardAction } from './entries';

/** Opens the player for an item, the way the screen of the card does it. */
type PlayItem = (item: CatalogItem, intent: StartIntent) => void;

const CardMenuContext = createContext<((item: CatalogItem, play: PlayItem) => void) | null>(null);

function icon(action: CardAction): ReactNode {
  const look = { size: 28, 'aria-hidden': true } as const;
  switch (action.kind) {
    case 'play':
      return <Play {...look} />;
    case 'beginning':
      return <RotateCcw {...look} />;
    case 'watched':
      return action.played ? <Check {...look} /> : <Eye {...look} />;
    case 'flag':
      if (action.flag === 'is_favorite') return <Heart {...look} />;
      if (action.flag === 'not_interested') return <ThumbsDown {...look} />;
      return action.on ? <Plus {...look} /> : <Check {...look} />;
    case 'remove':
      return <X {...look} />;
  }
}

/**
 * The menu a held OK opens on a title card, once for the whole screen. It stands around the screen,
 * not in it, so no transform or clipping box of a page holds the dialog, and inside the screen
 * stack, because it needs the server's client and Back. A screen only passes its own way into the
 * player (`useCardMenu`): that differs from screen to screen, everything else does not.
 */
export function CardMenuProvider({ children }: { children: ReactNode }) {
  const t = useT();
  const setWatched = useSetWatched();
  const setFlag = useSetUserFlag();
  const dismiss = useDismissItem();
  const [menu, setMenu] = useState<{ item: CatalogItem; play: PlayItem } | null>(null);
  const [removing, setRemoving] = useState<{ surface: DismissSurface; item: CatalogItem } | null>(
    null,
  );

  const open = useCallback((item: CatalogItem, play: PlayItem) => {
    // A card that offers nothing (a series without watch data or anything to play) has no menu.
    if (cardEntries(item).length > 0) setMenu({ item, play });
  }, []);

  const run = (item: CatalogItem, play: PlayItem, action: CardAction) => {
    switch (action.kind) {
      case 'play':
        return play(action.target, { kind: 'resume' });
      case 'beginning':
        return play(action.target, { kind: 'beginning' });
      case 'watched':
        return setWatched.mutate({ id: item.content_id, played: action.played });
      case 'flag':
        return setFlag.mutate({ id: item.content_id, flag: action.flag, on: action.on });
      case 'remove':
        return setRemoving({ surface: action.surface, item });
    }
  };
  const choose = (item: CatalogItem, play: PlayItem, action: CardAction) => {
    setMenu(null);
    // One task later the focus is on the card again: Back from the player then lands on it, and the
    // removal question gives the focus back to it.
    setTimeout(() => run(item, play, action), 0);
  };

  const closeRemoval = () => {
    setRemoving(null);
    dismiss.reset();
  };

  return (
    <CardMenuContext.Provider value={open}>
      {children}
      {menu ? (
        <ChoiceDialog
          testId="card-menu"
          label={cardTitle(menu.item)}
          title={cardTitle(menu.item)}
          choices={cardEntries(menu.item).map(({ label, action }) => ({
            key: `card-menu:${label}`,
            label: t(label),
            icon: icon(action),
            onSelect: () => choose(menu.item, menu.play, action),
          }))}
          onClose={() => setMenu(null)}
        />
      ) : null}
      {removing ? (
        <RemoveDialog
          surface={removing.surface}
          title={cardTitle(removing.item)}
          busy={dismiss.isPending}
          failed={dismiss.isError}
          onCancel={closeRemoval}
          onConfirm={() => dismiss.mutate(removing, { onSuccess: closeRemoval })}
        />
      ) : null}
    </CardMenuContext.Provider>
  );
}

/**
 * The `onHold` of a screen's title cards. It never changes, so the memoised rows and cards that get
 * it are not drawn again; `play` may be a new function on every render.
 */
export function useCardMenu(play: PlayItem): (item: CatalogItem) => void {
  const open = useContext(CardMenuContext);
  if (!open) throw new Error('A card menu needs a CardMenuProvider');
  const latest = useRef(play);
  useEffect(() => {
    latest.current = play;
  });
  return useMemo(() => (item) => open(item, (...request) => latest.current(...request)), [open]);
}
