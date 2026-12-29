// The pure rules of the viewer's own lists: which lists there are, the sorts and media types Silo's
// web app offers for them, and how a sort and a type go together.
import type { components } from '../../api/generated/schema';
import type { MessageKey } from '../../i18n';

/** The viewer's own lists in their order; the names are the catalog's `source` values. */
export const PERSONAL_LISTS = ['favorites', 'watchlist', 'history'] as const;
export type PersonalList = (typeof PERSONAL_LISTS)[number];

export const LIST_LABELS: Record<PersonalList, MessageKey> = {
  favorites: 'lists.view.favorites',
  watchlist: 'lists.view.watchlist',
  history: 'lists.view.history',
};

/** The server's sort fields; `list` is the list's own order, which is asked for by naming none. */
const SORTS = [
  'list',
  'title',
  'added_at',
  'release_date',
  'last_air_date',
  'latest_episode_added',
  'year',
  'content_rating',
  'runtime',
  'rating_imdb',
  'rating_tmdb',
  'resolution',
  'bitrate',
] as const;
export type ListSort = (typeof SORTS)[number] | 'date_viewed';

/**
 * The sorts of a list, as on the web. Left out are the ones for books, and the two by Rotten
 * Tomatoes' scores: a server may hide those, and what it shows is not in the pinned specification.
 */
export function listSorts(list: PersonalList): readonly ListSort[] {
  return list === 'history' ? [...SORTS, 'date_viewed'] : SORTS;
}

export function sortLabels(list: PersonalList): Record<ListSort, MessageKey> {
  return {
    list: list === 'history' ? 'lists.sort.watchHistory' : 'lists.sort.listOrder',
    title: 'library.sort.title',
    added_at: 'library.sort.addedAt',
    release_date: 'library.sort.releaseDate',
    last_air_date: 'lists.sort.lastAirDate',
    latest_episode_added: 'lists.sort.latestEpisodeAdded',
    year: 'library.sort.year',
    content_rating: 'library.filter.contentRating',
    runtime: 'library.sort.runtime',
    rating_imdb: 'lists.sort.imdb',
    rating_tmdb: 'lists.sort.tmdb',
    resolution: 'lists.sort.resolution',
    bitrate: 'lists.sort.bitrate',
    date_viewed: 'lists.sort.dateViewed',
  };
}

/**
 * The media types to choose from. The web also has audiobooks, ebooks and manga, which the app cannot
 * open; `all` therefore means every type it can (see `OPENABLE`).
 */
export const LIST_TYPES = ['all', 'video', 'movie', 'series', 'episode'] as const;
export type ListType = (typeof LIST_TYPES)[number];

/**
 * What `all` asks for. The query takes a single media type or none, and none would bring the books
 * too, so the types the app can open are named as a rule.
 */
export const OPENABLE: components['schemas']['CatalogQueryGroup'] = {
  match: 'any',
  rules: ['movie', 'series', 'season', 'episode'].map((value) => ({
    field: 'type',
    op: 'is',
    value,
  })),
};

export const TYPE_LABELS: Record<ListType, MessageKey> = {
  all: 'lists.type.all',
  video: 'lists.type.video',
  movie: 'shell.tab.movies',
  series: 'shell.tab.series',
  episode: 'lists.type.episode',
};

export interface ListOrder {
  sort: ListSort;
  descending: boolean;
}

/** What a view shows of its list. */
export interface ListSelection extends ListOrder {
  type: ListType;
}

/** The list's own order; the history's is the time of watching, the newest first. */
export const OWN_ORDER: ListOrder = { sort: 'list', descending: false };

/**
 * The sort the server applied to a list, from its answer; undefined for one the app does not offer.
 * The history has no saved sort.
 */
export function appliedOrder(
  list: PersonalList,
  applied: components['schemas']['CatalogEffectiveSort'] | undefined,
): ListOrder | undefined {
  if (list === 'history' || !applied?.field) return OWN_ORDER;
  const sort = listSorts(list).find((offered) => offered === applied.field);
  return sort && { sort, descending: applied.order === 'desc' };
}

/** The types a sort means something for; a sort that is not named here goes with every type. */
const SORT_TYPES: Partial<Record<ListSort, readonly ListType[]>> = {
  last_air_date: ['series', 'episode'],
  latest_episode_added: ['series'],
};

/** The type a newly chosen sort brings with it, as on the web. */
function typeForSort(sort: ListSort, type: ListType): ListType {
  if (sort === 'last_air_date') return 'episode';
  if (sort === 'latest_episode_added' && (type === 'movie' || type === 'episode')) return 'series';
  return type;
}

/** Choosing the current sort again reverses it; another one starts in its usual direction. */
export function chooseSort(current: ListSelection, sort: ListSort): ListSelection {
  if (sort === 'list') return { ...OWN_ORDER, type: current.type };
  if (sort === current.sort) return { ...current, descending: !current.descending };
  return {
    sort,
    descending: sort !== 'title' && sort !== 'content_rating',
    type: typeForSort(sort, current.type),
  };
}

/** A sort that means nothing for the new type gives way to the title, as on the web. */
export function chooseType(current: ListSelection, type: ListType): ListSelection {
  const applies = SORT_TYPES[current.sort]?.includes(type) ?? true;
  return applies ? { ...current, type } : { sort: 'title', descending: false, type };
}
