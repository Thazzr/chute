import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Check,
  Eye,
  Heart,
  Play,
  Plus,
  RotateCcw,
  ThumbsDown,
  Trash2,
  UsersRound,
  X,
} from 'lucide-react';
import { focusPlace, type FocusPlace } from '../../app/nav';
import { ActionNotice } from '../../app/notice';
import { useT } from '../../i18n';
import type { StartIntent } from '../../playback/resume';
import { cardTitle, type CatalogItem } from '../../ui/media';
import { ChoiceDialog } from '../detail/ChoiceDialog';
import { useRemoveFromHistory, useSetUserFlag, useSetWatched } from '../detail/itemActions';
import { useDismissItem, useUndoDismissal, type Dismissal } from '../home/queries';
import type { PersonalList } from '../lists/lists';
import { useStartParty } from '../watchParty/startParty';
import { cardEntries, clearsShow, removedText, type CardAction, type CardEntry } from './entries';

/** Opens the player for an item, the way the screen of the card does it. */
type PlayItem = (item: CatalogItem, intent: StartIntent) => void;

/** Opens the menu of a card; `playable` as in `cardEntries`. */
type OpenMenu = (item: CatalogItem, playable?: boolean) => void;

/** A card that was removed, as long as the notice offers to undo it. */
interface Removed {
  dismissal: Dismissal;
  /** Whether the server took it. */
  done: Promise<boolean>;
  place: FocusPlace;
}

const CardMenuContext = createContext<
  ((item: CatalogItem, play: PlayItem, playable?: boolean, list?: PersonalList) => void) | null
>(null);

function icon(action: CardAction): ReactNode {
  const look = { size: 28, 'aria-hidden': true } as const;
  switch (action.kind) {
    case 'play':
      return <Play {...look} />;
    case 'beginning':
      return <RotateCcw {...look} />;
    case 'party':
      return <UsersRound {...look} />;
    case 'watched':
      return action.played ? <Check {...look} /> : <Eye {...look} />;
    case 'flag':
      if (action.flag === 'is_favorite') return <Heart {...look} />;
      if (action.flag === 'not_interested') return <ThumbsDown {...look} />;
      return action.on ? <Plus {...look} /> : <Check {...look} />;
    case 'remove':
      return <X {...look} />;
    case 'forget':
      return <Trash2 {...look} />;
  }
}

/**
 * The menu a held OK opens on a card, once for the whole screen. It stands around the screen,
 * not in it, so no transform or clipping box of a page holds the dialog, and inside the screen
 * stack, because it needs the server's client and Back. A screen only passes its own way into the
 * player (`useCardMenu`): that differs from screen to screen, everything else does not.
 */
export function CardMenuProvider({ children }: { children: ReactNode }) {
  const t = useT();
  const setWatched = useSetWatched();
  const setFlag = useSetUserFlag();
  const dismiss = useDismissItem();
  const startParty = useStartParty();
  const parties = startParty !== undefined;
  const [menu, setMenu] = useState<{
    item: CatalogItem;
    play: PlayItem;
    entries: CardEntry[];
  } | null>(null);
  const undo = useUndoDismissal();
  const [removed, setRemoved] = useState<Removed | null>(null);
  const removeFromHistory = useRemoveFromHistory();
  // The card whose removal from the history waits for an answer.
  const [forgetting, setForgetting] = useState<CatalogItem | null>(null);

  const open = useCallback(
    (item: CatalogItem, play: PlayItem, playable?: boolean, list?: PersonalList) => {
      const entries = cardEntries(item, playable, list, parties);
      // A card that offers nothing (a series without watch data or anything to play) has no menu.
      if (entries.length > 0) setMenu({ item, play, entries });
    },
    [parties],
  );

  const run = (item: CatalogItem, play: PlayItem, action: CardAction) => {
    switch (action.kind) {
      case 'play':
        return play(action.target, { kind: 'resume' });
      case 'beginning':
        return play(action.target, { kind: 'beginning' });
      case 'party':
        return startParty?.(action.title);
      case 'watched':
        return setWatched.mutate({ id: item.content_id, played: action.played });
      case 'flag':
        return setFlag.mutate({ id: item.content_id, flag: action.flag, on: action.on });
      case 'remove': {
        const dismissal = { surface: action.surface, item };
        return setRemoved({
          dismissal,
          place: focusPlace(),
          done: dismiss.mutateAsync(dismissal).then(
            () => true,
            () => false,
          ),
        });
      }
      case 'forget':
        return setForgetting(item);
    }
  };
  const choose = (item: CatalogItem, play: PlayItem, action: CardAction) => {
    setMenu(null);
    // One task later the focus is on the card again: Back from the player then lands on it, and the
    // notice about a removed card gives the focus back to its place.
    setTimeout(() => run(item, play, action), 0);
  };
  const forget = (item: CatalogItem) => {
    setForgetting(null);
    removeFromHistory.mutate(item);
  };
  const undoRemoval = async ({ dismissal, done }: Removed) => {
    // In order: a removal that is still on its way would arrive after its undo. One that failed has
    // put the card back itself.
    if (await done) undo.mutate(dismissal);
  };

  return (
    <CardMenuContext.Provider value={open}>
      {children}
      {menu ? (
        <ChoiceDialog
          testId="card-menu"
          label={cardTitle(menu.item)}
          title={cardTitle(menu.item)}
          choices={menu.entries.map(({ label, action }) => ({
            key: `card-menu:${label}`,
            label: t(label),
            icon: icon(action),
            onSelect: () => choose(menu.item, menu.play, action),
          }))}
          onClose={() => setMenu(null)}
        />
      ) : null}
      {forgetting ? (
        <ChoiceDialog
          testId="history-remove"
          label={cardTitle(forgetting)}
          title={t(clearsShow(forgetting) ? 'history.remove.titleShow' : 'history.remove.title')}
          description={t(
            clearsShow(forgetting) ? 'history.remove.bodyShow' : 'history.remove.body',
          )}
          choices={[
            {
              key: 'history-remove:cancel',
              label: t('history.remove.cancel'),
              onSelect: () => setForgetting(null),
            },
            {
              key: 'history-remove:confirm',
              label: t('history.remove.confirm'),
              onSelect: () => forget(forgetting),
            },
          ]}
          onClose={() => setForgetting(null)}
        />
      ) : null}
      {removed ? (
        <ActionNotice
          key={removed.dismissal.item.content_id}
          text={t(removedText(removed.dismissal))}
          label={t('home.remove.undo')}
          place={removed.place}
          onAction={() => void undoRemoval(removed)}
          onClose={() => setRemoved(null)}
        />
      ) : null}
    </CardMenuContext.Provider>
  );
}

/**
 * The `onHold` of a screen's cards. It changes only with the server's first word on Watch Parties,
 * so the memoised rows and cards that get it are not drawn again; `play` may be a new function on
 * every render. `list` as in `cardEntries`.
 */
export function useCardMenu(play: PlayItem, list?: PersonalList): OpenMenu {
  const open = useContext(CardMenuContext);
  if (!open) throw new Error('A card menu needs a CardMenuProvider');
  const latest = useRef(play);
  useLayoutEffect(() => {
    latest.current = play;
  });
  return useMemo(
    () => (item, playable) =>
      open(item, (...request) => latest.current(...request), playable, list),
    [open, list],
  );
}
