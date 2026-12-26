import type { MessageKey } from '../../i18n';
import { CalendarMemory } from '../../features/calendar/calendarMemory';
import { LibraryMemory } from '../../features/library/libraryMemory';
import { ListsMemory } from '../../features/lists/listsMemory';
import { SearchMemory } from '../../features/search/searchMemory';
import { WatchTonightMemory } from '../../features/watchTonight/watchTonightMemory';
import { FocusIndexMemory } from '../../ui/media/scroll';

/** The places of the library: the tabs of the top bar, in their order. */
export const TAB_IDS = ['home', 'movies', 'series', 'forYou', 'calendar', 'yourStuff'] as const;
/** What the shell can show: one of the places, or the search behind the bar's magnifier. */
export type TabId = (typeof TAB_IDS)[number] | 'search';

export const TAB_LABELS: Record<TabId, MessageKey> = {
  home: 'shell.tab.home',
  movies: 'shell.tab.movies',
  series: 'shell.tab.series',
  forYou: 'shell.tab.forYou',
  calendar: 'shell.tab.calendar',
  yourStuff: 'shell.tab.yourStuff',
  search: 'shell.tab.search',
};

/** Focus keys of the shell's own elements; everything else inside the shell is content. */
export const TAB_KEY_PREFIX = 'shell-tab-';
export const AVATAR_KEY = 'shell-avatar';
export const MENU_KEY_PREFIX = 'avatar-menu-';

/** The floating top bar's height in px: --bar-h in src/styles/tokens.css (a test keeps them equal). */
export const BAR_HEIGHT = 141;

export const tabKey = (tab: TabId): string => `${TAB_KEY_PREFIX}${tab}`;

export function tabOfKey(focusKey: string): TabId | null {
  if (!focusKey.startsWith(TAB_KEY_PREFIX)) return null;
  const id = focusKey.slice(TAB_KEY_PREFIX.length);
  return id === 'search' || (TAB_IDS as readonly string[]).includes(id) ? (id as TabId) : null;
}

/**
 * What the shell remembers while another screen (the player) is on top of it: the selected tab
 * and, per tab, the content element that had the focus. The screen stack unmounts the shell
 * then, so this lives with the flow, not in the shell. The flow makes a new one for every profile
 * that opens, so whatever is kept in here ends with the visit.
 */
export class ShellMemory {
  tab: TabId = 'home';
  private avatarReturn = false;
  private readonly focus: Partial<Record<TabId, string>> = {};
  /** The focused card of every Home row; the rows read it when they are shown again. */
  readonly rows = new FocusIndexMemory();
  /** The same for the rows of For You. */
  readonly forYou = new FocusIndexMemory();
  /** The week, day and focused cards of the Calendar. */
  readonly calendar = new CalendarMemory();
  /** The library, sub-view, Browse choices and focus of the Movies and Series tabs. */
  readonly library = new LibraryMemory();
  /** The view, sorts, types and focused cards of the viewer's own lists. */
  readonly lists = new ListsMemory();
  /** The text, segment and focused cards of the search. */
  readonly search = new SearchMemory();
  /** The genres and the suggestion of Watch Tonight, which opens over For You. */
  readonly watchTonight = new WatchTonightMemory();
  /** Where the focus was in the grids that open over the shell: a row's full list, a collection. */
  readonly grids = new FocusIndexMemory();

  /** Whether the shell opens with the avatar focused (it does after the settings screen). */
  get returnToAvatar(): boolean {
    return this.avatarReturn;
  }

  /** Called when the settings screen opens over the shell: the next visit lands on the avatar. */
  expectAvatarReturn(spent = false): void {
    this.avatarReturn = !spent;
  }

  selectTab(tab: TabId): void {
    if (tab !== this.tab) this.lists.endVisit();
    this.tab = tab;
  }

  rememberFocus(tab: TabId, focusKey: string): void {
    this.focus[tab] = focusKey;
  }

  focusOf(tab: TabId): string | undefined {
    return this.focus[tab];
  }
}
