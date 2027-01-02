// What the menu of a card offers, as a pure function of the card's item. The rows of the detail page
// (an episode, a season) are brought to that item first, so that one rule decides for every card.
import type { MessageKey } from '../../i18n';
import { cardTitle, type CatalogItem } from '../../ui/media';
import { watchedLabel } from '../detail/actions';
import type { Episode, Season } from '../detail/info';
import type { UserFlag } from '../detail/itemActions';
import { playTarget } from '../home/openItem';
import { partyTitle, type PartyTitle } from '../watchParty/startParty';
import type { PersonalList } from '../lists/lists';
import { dismissSurface, dropsShow, type Dismissal, type DismissSurface } from '../home/queries';

export type CardAction =
  /** Plays the item, from where it was left. */
  | { kind: 'play'; target: CatalogItem }
  | { kind: 'beginning'; target: CatalogItem }
  /** Starts a Watch Party for what Play would play. */
  | { kind: 'party'; title: PartyTitle }
  | { kind: 'watched'; played: boolean }
  | { kind: 'flag'; flag: UserFlag; on: boolean }
  /** Removes the card from Continue Watching or Next Up. */
  | { kind: 'remove'; surface: DismissSurface }
  /** Takes the title off the history, after a question. */
  | { kind: 'forget' };

export interface CardEntry {
  label: MessageKey;
  action: CardAction;
}

/**
 * What an episode and a season have in common as a card's item, under the title their card shows.
 * One without watch data counts as not watched, as in the web. Neither says whether it is on a list;
 * the web's episode card names it on none, too, so the menu offers no removal from one.
 */
const rowItem = (row: Episode | Season, title: string) => ({
  content_id: row.content_id,
  title,
  genres: [],
  status: '',
  user_state: {
    played: row.user_data?.played ?? false,
    is_favorite: false,
    in_watchlist: false,
    not_interested: false,
  },
});

export const episodeItem = (episode: Episode, title: string): CatalogItem => ({
  ...rowItem(episode, title),
  type: 'episode',
  position_seconds: episode.user_data?.position_seconds,
});

export const seasonItem = (season: Season, title: string): CatalogItem => ({
  ...rowItem(season, title),
  type: 'season',
  play_content_id: season.play_content_id,
});

const FLAG_LABELS: Record<UserFlag, { on: MessageKey; off: MessageKey }> = {
  is_favorite: { on: 'card.menu.addToFavorites', off: 'card.menu.removeFromFavorites' },
  in_watchlist: { on: 'detail.addToWatchlist', off: 'detail.removeFromWatchlist' },
  not_interested: { on: 'detail.notInterested', off: 'detail.showInRecommendations' },
};

/**
 * The entries of a card's menu in their order, each only when it applies, as Silo's web app decides
 * it for its card menu; the first two stand for the web card's play button. A card without
 * `user_state` says nothing about lists, so it offers none of their entries. `playable` is false for a
 * card that cannot play although it names what it stands for (an episode without a readable file).
 * `list` is the viewer's own list the card stands in, if any, and `parties` whether one can be started.
 */
export function cardEntries(
  item: CatalogItem,
  playable = true,
  list?: PersonalList,
  parties = false,
): CardEntry[] {
  const type = item.type.trim().toLowerCase();
  const single = type === 'movie' || type === 'episode';
  const listed = type === 'movie' || type === 'series';
  const state = item.user_state;
  // A series or a season has no position of its own: it plays its next episode.
  const started = type !== 'series' && type !== 'season' && (item.position_seconds ?? 0) > 0;
  const target = playable ? playTarget(item) : undefined;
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

  const title = partyTitle(type, target?.content_id, cardTitle(item));
  if (parties && title)
    entries.push({ label: 'watchParty.start.fromTitle', action: { kind: 'party', title } });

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
  if (list === 'history') {
    entries.push({ label: 'card.menu.removeFromHistory', action: { kind: 'forget' } });
  }
  return entries;
}

/** Whether taking the card off the history clears its whole show: a series or a season does. */
export function clearsShow(item: CatalogItem): boolean {
  return ['series', 'season'].includes(item.type.trim().toLowerCase());
}

/** What the notice about a removed card says: where it left, as Silo's web app decides it. */
export function removedText({ surface, item }: Dismissal): MessageKey {
  if (dropsShow(item)) return 'home.remove.removedFromBoth';
  return surface === 'next_up'
    ? 'home.remove.removedFromNextUp'
    : 'home.remove.removedFromContinueWatching';
}
