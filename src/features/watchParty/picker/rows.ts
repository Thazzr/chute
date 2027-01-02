// Which rows the picker shows in a tab, and what stands in them, as pure functions.
import type { components } from '../../../api/generated/schema';
import type { MessageKey } from '../../../i18n';
import type { CatalogItem } from '../../../ui/media';
import type { HomeSection } from '../../home/queries';
import type { PickerShelf } from '../room/roomConnection';

type S = components['schemas'];
export type Picker = S['WatchTogetherPicker'];
/** A title, with the members of the room it has to do with. */
export type PickerEntry = S['WatchTogetherPickerEntry'];

export const PICKER_TABS = ['all', 'movies', 'series', 'together', 'watchlists', 'recent'] as const;
export type PickerTab = (typeof PICKER_TABS)[number];

export interface PickerRow {
  id: string;
  /** Where its titles can be hidden. */
  shelf?: PickerShelf;
  /** What the row is called: a text of ours, or the section of Home it is. */
  name: MessageKey | HomeSection;
  entries: PickerEntry[];
}

/** What a row is made of: `isPending` until it is read, `isLoadingError` when it could not be. */
export interface Read<T> {
  data: T | undefined;
  isPending: boolean;
  isLoadingError: boolean;
}

export interface PickerReads {
  picker: Read<Picker>;
  home: Read<HomeSection[]>;
  movies: Read<CatalogItem[]>;
  series: Read<CatalogItem[]>;
}

const PERSONAL = ['continue_watching', 'next_up', 'in_progress'];
const PERSONAL_SECTIONS = 2;
/**
 * The sections of Home that are no discovery: the picker has rows of its own for what they hold, or they
 * are about one person's taste and not the room's.
 */
const NO_DISCOVERY = [
  ...PERSONAL,
  'recently_added',
  'recently_released',
  'new_to_library',
  'next_in_series',
  'watchlist',
  'favorites',
  'requested_by_you',
  'profile_activity_feed',
  'because_you_watched',
  'recommended_for_you',
  'similar_users_liked',
  'taste_match',
  'forgotten_favorites',
];
const DISCOVERY_SECTIONS = 4;

const ofNobody = (item: CatalogItem): PickerEntry => ({ item, members: [] });
/** What the room has watched together. Where the server does not keep that, what several have begun. */
export const together = ({ shared_history: shared, continue_together: begun }: Picker) =>
  shared ?? begun;

/** A card of a row in which titles can be hidden. */
export interface PickerCardAt {
  shelf: PickerShelf;
  item: CatalogItem;
}
/** What the server hides as one of what was watched together: an episode with its series. */
const unitOf = (item: CatalogItem) => item.series_id ?? item.content_id;

/** Whether the picker says that the card is hidden. */
export const isHidden = (picker: Picker, { shelf, item }: PickerCardAt) =>
  shelf === 'personal'
    ? picker.hidden_personal?.includes(item.content_id) === true
    : !picker.shared_history?.some((one) => unitOf(one.item) === unitOf(item));

/** The picker as it is once the card is hidden. */
export const withoutCard = (picker: Picker, { shelf, item }: PickerCardAt): Picker =>
  shelf === 'personal'
    ? { ...picker, hidden_personal: [...(picker.hidden_personal ?? []), item.content_id] }
    : {
        ...picker,
        shared_history: picker.shared_history?.filter((one) => unitOf(one.item) !== unitOf(item)),
      };

/** What the viewer has begun, without what they have hidden here and what "Together" already shows. */
function personal(sections: readonly HomeSection[], picker: Picker | undefined): PickerEntry[] {
  const left = new Set(picker?.hidden_personal);
  const shared = new Map(
    picker?.shared_history?.map((one) => [one.item.content_id, one.resume_position_seconds ?? 0]),
  );
  return sections
    .filter(({ section_type }) => PERSONAL.includes(section_type))
    .slice(0, PERSONAL_SECTIONS)
    .flatMap(({ items }) => items)
    .filter(({ content_id: id, type, position_seconds: at = 0 }) => {
      if (!['movie', 'episode'].includes(type) || left.has(id) || shared.get(id) === at)
        return false;
      left.add(id);
      return true;
    })
    .map((item) => ({ ...ofNobody(item), resume_position_seconds: item.position_seconds }));
}

/**
 * The rows of a tab from the top down to the first that is still being read (`waiting`), so that no row
 * is pushed down by one that comes later. A row without titles is left out, and `failed` tells of one
 * that could not be read.
 */
export function pickerRows(
  tab: PickerTab,
  { picker, home, movies, series }: PickerReads,
): { rows: PickerRow[]; waiting: boolean; failed: boolean } {
  const shared = (
    id: string,
    name: MessageKey,
    of: (data: Picker) => PickerEntry[],
    shelf?: PickerShelf,
  ) => ({
    from: [picker],
    rows: [{ id, shelf, name, entries: picker.data ? of(picker.data) : [] }],
  });
  const added = (id: string, name: MessageKey, read: PickerReads['movies']) => ({
    from: [read],
    rows: [{ id, name, entries: read.data?.map(ofNobody) ?? [] }],
  });
  const sections = home.data ?? [];
  const parts = {
    together: shared(
      'together',
      'watchParty.picker.together',
      together,
      picker.data?.shared_history && 'together',
    ),
    personal: {
      from: [home, picker],
      rows: [
        {
          id: 'personal',
          shelf: 'personal' as const,
          name: 'watchParty.picker.personal' as const,
          entries: personal(sections, picker.data),
        },
      ],
    },
    watchlists: shared(
      'watchlists',
      'watchParty.picker.watchlists',
      (data) => data.watchlist_union,
    ),
    discovery: {
      from: [home],
      rows: sections
        .filter(({ section_type }) => !NO_DISCOVERY.includes(section_type))
        .slice(0, DISCOVERY_SECTIONS)
        .map((section) => ({
          id: section.id,
          name: section,
          entries: section.items
            .filter(({ type }) => ['movie', 'series'].includes(type))
            .map(ofNobody),
        })),
    },
    movies: added('movies', 'watchParty.picker.movies', movies),
    series: added('series', 'watchParty.picker.series', series),
  };
  const { together: common, watchlists, discovery } = parts;
  const shown = {
    all: [common, parts.personal, watchlists, discovery, parts.movies, parts.series],
    movies: [parts.personal, discovery, parts.movies],
    series: [parts.personal, discovery, parts.series],
    together: [common],
    watchlists: [watchlists],
    recent: [parts.movies, parts.series],
  }[tab];
  const unread = shown.findIndex(({ from }) => from.some(({ isPending }) => isPending));
  const ofKind = ({ item }: PickerEntry) =>
    (tab !== 'movies' && tab !== 'series') || (item.type === 'movie') === (tab === 'movies');
  return {
    rows: shown
      .slice(0, unread < 0 ? undefined : unread)
      .flatMap(({ rows }): PickerRow[] => rows)
      .map((row) => ({ ...row, entries: row.entries.filter(ofKind) }))
      .filter(({ entries }) => entries.length > 0),
    waiting: unread >= 0,
    failed: shown.some(({ from }) => from.some(({ isLoadingError }) => isLoadingError)),
  };
}

/** How far the members are who watch a title together, 0 to 1: as far as the one furthest behind. */
export function sharedProgress({
  item,
  members,
  resume_position_seconds: resume,
}: PickerEntry): number | null {
  const total = item.duration_seconds ?? (item.runtime ?? 0) * 60;
  if (resume && total > 0) return Math.min(1, resume / total);
  const parts = members.flatMap(({ position_seconds: at, duration_seconds: length }) =>
    at && length ? [at / length] : [],
  );
  return parts.length > 0 ? Math.min(1, ...parts) : null;
}
