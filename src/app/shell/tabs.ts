import {
  Bell,
  CalendarDays,
  Clock,
  Heart,
  List,
  Send,
  Sparkles,
  UsersRound,
  type LucideIcon,
} from 'lucide-react';
import type { MessageKey } from '../../i18n';
import { CalendarMemory } from '../../features/calendar/calendarMemory';
import { LibraryMemory } from '../../features/library/libraryMemory';
import { LIST_LABELS, PERSONAL_LISTS, type PersonalList } from '../../features/lists/lists';
import { ListsMemory } from '../../features/lists/listsMemory';
import { NotificationsMemory } from '../../features/notifications/notificationsMemory';
import { RequestsMemory } from '../../features/requests/requestsMemory';
import { SearchMemory } from '../../features/search/searchMemory';
import { WatchTonightMemory } from '../../features/watchTonight/watchTonightMemory';
import { FocusIndexMemory } from '../../ui/media/scroll';

/** The pages the shell can show. */
export type TabId =
  | 'home'
  | 'movies'
  | 'series'
  | 'live'
  | 'forYou'
  | 'requests'
  | 'calendar'
  | 'notifications'
  | 'yourStuff'
  | 'watchParty'
  | 'search';

/** One line of a group's menu: the page it shows and, for the viewer's lists, the one it opens on. */
export interface GroupEntry {
  page: TabId;
  list?: PersonalList;
  label: MessageKey;
  icon: LucideIcon;
}

export type GroupId = 'discover' | 'yourStuff';

const LIST_ICONS: Record<PersonalList, LucideIcon> = {
  favorites: Heart,
  watchlist: List,
  history: Clock,
};

/** The tabs that open a menu instead of a page, with their entries. A new entry is a line here. */
const GROUPS: Record<GroupId, readonly GroupEntry[]> = {
  discover: [
    { page: 'forYou', label: 'shell.tab.forYou', icon: Sparkles },
    { page: 'requests', label: 'shell.tab.requests', icon: Send },
    { page: 'calendar', label: 'shell.tab.calendar', icon: CalendarDays },
    { page: 'notifications', label: 'shell.tab.notifications', icon: Bell },
  ],
  // The Watch Party stands before the history.
  yourStuff: PERSONAL_LISTS.flatMap((list): GroupEntry[] => {
    const entry = {
      page: 'yourStuff',
      list,
      label: LIST_LABELS[list],
      icon: LIST_ICONS[list],
    } as const;
    return list === 'history'
      ? [{ page: 'watchParty', label: 'watchParty.title', icon: UsersRound }, entry]
      : [entry];
  }),
};

/** The tabs of the top bar, in their order. */
export const BAR_TABS = ['home', 'movies', 'series', 'live', 'discover', 'yourStuff'] as const;
/** What the bar can have selected: a tab, or the magnifier of the search. */
export type BarTab = (typeof BAR_TABS)[number] | 'search';

export const isGroup = (tab: BarTab): tab is GroupId => tab in GROUPS;

/** A group's entries without those whose page the server does not have. */
export const entriesOf = (group: GroupId, missing: readonly TabId[]): readonly GroupEntry[] =>
  GROUPS[group].filter(({ page }) => !missing.includes(page));

const groupOf = (page: TabId): GroupId | undefined =>
  BAR_TABS.filter(isGroup).find((group) => GROUPS[group].some((entry) => entry.page === page));

export const TAB_LABELS: Record<BarTab, MessageKey> = {
  home: 'shell.tab.home',
  movies: 'shell.tab.movies',
  series: 'shell.tab.series',
  live: 'shell.tab.live',
  discover: 'shell.tab.discover',
  yourStuff: 'shell.tab.yourStuff',
  search: 'shell.tab.search',
};

/** Focus keys of the shell's own elements; everything else inside the shell is content. */
const TAB_KEY_PREFIX = 'shell-tab-';
export const AVATAR_KEY = 'shell-avatar';

/** The floating top bar's height in px: --bar-h in src/styles/tokens.css (a test keeps them equal). */
export const BAR_HEIGHT = 141;

/** The focus key of the tab a page belongs to: its own, or its group's. */
export const tabKey = (page: TabId): string => barTabKey(groupOf(page) ?? page);

export const barTabKey = (tab: BarTab | TabId): string => `${TAB_KEY_PREFIX}${tab}`;

export const isTabKey = (focusKey: string): boolean => focusKey.startsWith(TAB_KEY_PREFIX);

/**
 * What the shell remembers while another screen (the player) is on top of it: the selected tab
 * and, per tab, the content element that had the focus. The screen stack unmounts the shell
 * then, so this lives with the flow, not in the shell. The flow makes a new one for every profile
 * that opens, so whatever is kept in here ends with the visit.
 */
export class ShellMemory {
  tab: TabId = 'home';
  private readonly focus: Partial<Record<TabId, string>> = {};
  private readonly lastPages: Partial<Record<GroupId, TabId>> = {};
  /** The focused card of every Home row; the rows read it when they are shown again. */
  readonly rows = new FocusIndexMemory();
  /** The same for the rows of For You. */
  readonly forYou = new FocusIndexMemory();
  /** The view of the Requests page and the place in each. */
  readonly requests = new RequestsMemory();
  /** The week, day and focused cards of the Calendar. */
  readonly calendar = new CalendarMemory();
  private inbox = new NotificationsMemory();
  /** The library, sub-view, Browse choices and focus of the Movies and Series tabs. */
  readonly library = new LibraryMemory();
  /** The shown list, the sorts, types and focused cards of the viewer's own lists. */
  readonly lists = new ListsMemory();
  /** The text, segment and focused cards of the search. */
  readonly search = new SearchMemory();
  /** The genres and the suggestion of Watch Tonight, which opens over For You. */
  readonly watchTonight = new WatchTonightMemory();
  /** Where the focus was in the grids that open over the shell: a row's full list, a collection. */
  readonly grids = new FocusIndexMemory();

  private fromRequests = false;

  /** The search was opened from the Requests page, which Back leads to until another page is picked. */
  get searchFromRequests(): boolean {
    return this.fromRequests;
  }

  noteSearchFromRequests(): void {
    this.fromRequests = true;
  }

  selectTab(tab: TabId): void {
    this.fromRequests = false;
    if (tab !== this.tab) {
      this.lists.endVisit();
      // What is new stands at the top, so the page starts anew there.
      this.inbox = new NotificationsMemory();
      delete this.focus.notifications;
    }
    this.tab = tab;
    const group = groupOf(tab);
    if (group) this.lastPages[group] = tab;
  }

  /** The filter, the place and the unfolded series of the Notifications, for one stay on the page. */
  get notifications(): NotificationsMemory {
    return this.inbox;
  }

  /** The entry a group's menu opens on: the one that was shown last, else the first. */
  lastEntry(group: GroupId, entries: readonly GroupEntry[]): GroupEntry | undefined {
    const shown = ({ page, list }: GroupEntry) =>
      page === this.lastPages[group] && (list === undefined || list === this.lists.view);
    return entries.find(shown) ?? entries[0];
  }

  rememberFocus(tab: TabId, focusKey: string): void {
    this.focus[tab] = focusKey;
  }

  focusOf(tab: TabId): string | undefined {
    return this.focus[tab];
  }
}
