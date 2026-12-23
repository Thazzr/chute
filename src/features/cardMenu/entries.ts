// What the menu of a title card offers, as a pure function of the card's item.
import type { MessageKey } from '../../i18n';
import type { CatalogItem } from '../../ui/media';
import { watchedLabel } from '../detail/actions';
import type { UserFlag } from '../detail/itemActions';
import { playTarget } from '../home/openItem';
import { dismissSurface, dropsShow, type Dismissal, type DismissSurface } from '../home/queries';

export type CardAction =
  /** Plays the item, from where it was left. */
  | { kind: 'play'; target: CatalogItem }
  | { kind: 'beginning'; target: CatalogItem }
  | { kind: 'watched'; played: boolean }
  | { kind: 'flag'; flag: UserFlag; on: boolean }
  /** Removes the card from Continue Watching or Next Up. */
  | { kind: 'remove'; surface: DismissSurface };

export interface CardEntry {
  label: MessageKey;
  action: CardAction;
}

const FLAG_LABELS: Record<UserFlag, { on: MessageKey; off: MessageKey }> = {
  is_favorite: { on: 'card.menu.addToFavorites', off: 'card.menu.removeFromFavorites' },
  in_watchlist: { on: 'detail.addToWatchlist', off: 'detail.removeFromWatchlist' },
  not_interested: { on: 'detail.notInterested', off: 'detail.showInRecommendations' },
};

/**
 * The entries of a card's menu in their order, each only when it applies, as Silo's web app decides
 * it for its card menu; the first two stand for the web card's play button. A card without
 * `user_state` says nothing about lists, so it offers none of their entries.
 */
export function cardEntries(item: CatalogItem): CardEntry[] {
  const type = item.type.trim().toLowerCase();
  const single = type === 'movie' || type === 'episode';
  const listed = type === 'movie' || type === 'series';
  const state = item.user_state;
  // A series or a season has no position of its own: it plays its next episode.
  const started = type !== 'series' && type !== 'season' && (item.position_seconds ?? 0) > 0;
  const target = playTarget(item);
  const entries: CardEntry[] = [];

  if (target) {
    entries.push({
      label: started ? 'detail.resume' : 'detail.play',
      action: { kind: 'play', target },
    });
    if (single && (started || state?.played)) {
      entries.push({ label: 'detail.playFromBeginning', action: { kind: 'beginning', target } });
    }
  }

  // A title in progress gets both: one records a play, the other also clears the position.
  const watched = (played: boolean) =>
    entries.push({ label: watchedLabel(type, played), action: { kind: 'watched', played } });
  if (single && started) {
    if (state) watched(true);
    watched(false);
  } else if (state) {
    watched(!state.played);
  }

  if (state) {
    const flag = (name: UserFlag) => {
      const on = !state[name];
      entries.push({
        label: FLAG_LABELS[name][on ? 'on' : 'off'],
        action: { kind: 'flag', flag: name, on },
      });
    };
    // A season or an episode cannot be added to a list, but may be on one from elsewhere.
    if (listed || state.is_favorite) flag('is_favorite');
    if (listed || state.in_watchlist) flag('in_watchlist');
    if (listed) flag('not_interested');
  }

  const surface = dismissSurface(item);
  if (surface) {
    entries.push({
      label:
        surface === 'next_up'
          ? 'card.menu.removeFromNextUp'
          : 'card.menu.removeFromContinueWatching',
      action: { kind: 'remove', surface },
    });
  }
  return entries;
}

/** What the notice about a removed card says: where it left, as Silo's web app decides it. */
export function removedText({ surface, item }: Dismissal): MessageKey {
  if (dropsShow(item)) return 'home.remove.removedFromBoth';
  return surface === 'next_up'
    ? 'home.remove.removedFromNextUp'
    : 'home.remove.removedFromContinueWatching';
}
