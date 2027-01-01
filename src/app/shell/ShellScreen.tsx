import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { StartIntent } from '../../playback/resume';
import type { ShufflePlay } from '../../playback/shuffle';
import { useBranding } from '../../features/branding/queries';
import type { DetailTarget } from '../../features/detail/detailMemory';
import { CalendarScreen } from '../../features/calendar/CalendarScreen';
import { ForYouScreen } from '../../features/forYou/ForYouScreen';
import { HomeScreen } from '../../features/home/HomeScreen';
import {
  useTVCapabilities,
  type TVChannel,
  type TVHomeRow,
} from '../../features/live/capabilities';
import { LiveGuide } from '../../features/live/guide/LiveGuide';
import { rowFilter, type Filter } from '../../features/live/guide/queries';
import { LivePlayer } from '../../features/live/player/LivePlayer';
import { keepAtOrigin } from '../../ui/media';
import { LibraryScreen } from '../../features/library/LibraryScreen';
import { ListsScreen } from '../../features/lists/ListsScreen';
import type { CollectionTarget, ExploreTarget } from '../../features/library/targets';
import type { BoxSetTarget } from '../../features/boxset/boxSetMemory';
import type { PersonTarget } from '../../features/person/personMemory';
import { SEARCH_KEYBOARD_KEY } from '../../features/search/arrows';
import { NotificationsScreen } from '../../features/notifications/NotificationsScreen';
import { useUnreadCount } from '../../features/notifications/queries';
import { useRequestAccess, type RequestTarget } from '../../features/requests/queries';
import { RequestsScreen } from '../../features/requests/RequestsScreen';
import { SearchScreen } from '../../features/search/SearchScreen';
import { useSignOut, type CatalogItem } from '../../features/library/queries';
import { useProfiles } from '../../features/profiles/queries';
import { PlaybackFeaturesAhead } from '../../features/settings/learnedLimit';
import { WatchPartyScreen } from '../../features/watchParty/WatchPartyScreen';
import {
  FocusGroup,
  FocusTrackerContext,
  doesFocusableExist,
  getCurrentFocusKey,
  isInside,
  returnFocusTo,
  setFocus,
  useBackHandler,
  useNavigator,
} from '../nav';
import { useSilo } from '../SiloContext';
import type { LaunchMode } from '../../features/profiles/launchPrefs';
import { AvatarMenu, type MenuView } from './AvatarMenu';
import { SignOutDialog } from '../../features/profiles/SignOutDialog';
import { GROUP_MENU_KEY, GroupMenu } from './GroupMenu';
import { LaunchOfferDialog } from './LaunchOfferDialog';
import { useMissingPages } from './missingPages';
import { ShellBackContext, type ContentBack } from './ShellBack';
import { BarAwayStore, ShellBarContext } from './ShellBar';
import { TopBar } from './TopBar';
import {
  AVATAR_KEY,
  BAR_HEIGHT,
  ShellMemory,
  entriesOf,
  isTabKey,
  tabKey,
  type GroupEntry,
  type GroupId,
  type TabId,
} from './tabs';

export interface ShellScreenProps {
  memory: ShellMemory;
  /** Opens the player for a title; the screen stack keeps the shell underneath. */
  onPlay: (item: CatalogItem, intent?: StartIntent, shuffle?: ShufflePlay) => void;
  /** Opens the detail page of a movie or series; the screen stack keeps the shell underneath. */
  onOpenDetail: (target: DetailTarget) => void;
  /** Opens the full list of a row ("Explore all") as a screen of its own. */
  onExploreSection: (section: ExploreTarget) => void;
  /** Opens Watch Tonight, one suggestion at a time (For You). */
  onWatchTonight: () => void;
  /** Opens the page of a title the library does not have (Requests, a search result). */
  onOpenRequest: (target: RequestTarget) => void;
  /** Opens a collection as a screen of its own. */
  onOpenCollection: (target: CollectionTarget) => void;
  /** Opens the page of a person (a search result). */
  onOpenPerson: (target: PersonTarget) => void;
  /** Opens the page of a box set (a search result). */
  onOpenBoxSet: (target: BoxSetTarget) => void;
  /** Opens the room of a Watch Party that was created or joined. */
  onEnterRoom: (roomId: string) => void;
  onSwitchProfile: () => void;
  onSwitchServer: () => void;
  /** Opens the device settings as a screen of its own. */
  onOpenSettings: () => void;
  /** The device setting "Profile at launch" of this server, and its change from the menu. */
  launchMode: LaunchMode;
  onLaunchMode: (mode: LaunchMode) => void;
  /** "Open {name} automatically?", asked once after the first pick; null when there is no question. */
  offer?: { name: string; onAnswer: (automatic: boolean) => void } | null;
}

/** Every tab clips and scrolls its own content; Home's reaches up behind the bar. */
const contentClass = (tab: TabId) =>
  `shell-content ${tab === 'home' ? 'shell-content-home' : 'shell-content-library'}`;

const contentKey = (tab: TabId) => `shell-content-${tab}`;

function TabContent({
  tab,
  memory,
  onPlay,
  onOpenDetail,
  onExploreSection,
  onWatchTonight,
  onOpenRequest,
  onOpenCollection,
  onOpenPerson,
  onOpenBoxSet,
  onEnterRoom,
  onLive,
  onSearchRequests,
}: {
  tab: Exclude<TabId, 'live'>;
  onLive?: (row: TVHomeRow, channel?: TVChannel) => void;
  onSearchRequests: () => void;
  memory: ShellMemory;
  onPlay: (item: CatalogItem, intent?: StartIntent, shuffle?: ShufflePlay) => void;
  onOpenDetail: (target: DetailTarget) => void;
  onExploreSection: (section: ExploreTarget) => void;
  onWatchTonight: () => void;
  onOpenRequest: (target: RequestTarget) => void;
  onOpenCollection: (target: CollectionTarget) => void;
  onOpenPerson: (target: PersonTarget) => void;
  onOpenBoxSet: (target: BoxSetTarget) => void;
  onEnterRoom: (roomId: string) => void;
}) {
  switch (tab) {
    case 'home':
      return (
        <HomeScreen
          onLive={onLive}
          rowMemory={memory.rows}
          onPlay={onPlay}
          onOpenDetail={onOpenDetail}
          onExploreSection={onExploreSection}
          onOpenCollection={onOpenCollection}
        />
      );
    case 'movies':
    case 'series':
      return (
        <LibraryScreen
          kind={tab === 'movies' ? 'movie' : 'series'}
          memory={memory.library}
          onPlay={onPlay}
          onOpenDetail={onOpenDetail}
          onExploreSection={onExploreSection}
          onOpenCollection={onOpenCollection}
        />
      );
    case 'forYou':
      return (
        <ForYouScreen
          memory={memory.forYou}
          onPlay={onPlay}
          onOpenDetail={onOpenDetail}
          onExploreSection={onExploreSection}
          onWatchTonight={onWatchTonight}
        />
      );
    case 'requests':
      return (
        <RequestsScreen
          memory={memory.requests}
          onSearch={onSearchRequests}
          onOpenDetail={onOpenDetail}
          onOpenRequest={onOpenRequest}
        />
      );
    case 'notifications':
      return (
        <NotificationsScreen
          memory={memory.notifications}
          onOpenDetail={onOpenDetail}
          onOpenRequest={onOpenRequest}
        />
      );
    case 'yourStuff':
      return <ListsScreen memory={memory.lists} onPlay={onPlay} onOpenDetail={onOpenDetail} />;
    case 'watchParty':
      return <WatchPartyScreen onEnterRoom={onEnterRoom} />;
    case 'search':
      return (
        <SearchScreen
          memory={memory.search}
          onPlay={onPlay}
          onOpenDetail={onOpenDetail}
          onOpenRequest={onOpenRequest}
          onOpenPerson={onOpenPerson}
          onOpenBoxSet={onOpenBoxSet}
        />
      );
    case 'calendar':
      return <CalendarScreen memory={memory.calendar} onOpenDetail={onOpenDetail} />;
  }
}

/**
 * The frame after a profile is chosen: a top bar with the tabs (some with a menu of pages), the
 * magnifier of the search and the avatar menu, and the content of the selected tab below it. The
 * search is a tab like the others here; only the bar draws it as a symbol.
 *
 * Focus rules: Down enters the content, Up from its first row returns to the selected tab. A tab
 * shows its content only when it is activated (OK or a click); focus and hover only move the
 * highlight, so the shown tab stays marked as selected. Each tab remembers its focused element (kept in `memory`, as
 * the stack unmounts the shell while the player is open). Back closes the menu, then leaves the
 * content for the tab bar, then the bar for Home, and on Home it asks to exit.
 */
export function ShellScreen({
  memory,
  onPlay,
  onOpenDetail,
  onExploreSection,
  onWatchTonight,
  onOpenRequest,
  onOpenCollection,
  onOpenPerson,
  onOpenBoxSet,
  onEnterRoom,
  onSwitchProfile,
  onSwitchServer,
  onOpenSettings,
  launchMode,
  onLaunchMode,
  offer = null,
}: ShellScreenProps) {
  const nav = useNavigator();
  const { session } = useSilo();
  const branding = useBranding();
  const profiles = useProfiles();
  const signOut = useSignOut();
  const tv = useTVCapabilities();
  const missing = useMissingPages(!!tv, memory.tab);
  const mayRequest = useRequestAccess() === 'all';
  const unread = useUnreadCount(!missing.includes('notifications'));
  const [player, setPlayer] = useState<{ channel: TVChannel; initialFilter: Filter }>();
  if (!tv && player) setPlayer(undefined);
  const [liveRow, setLiveRow] = useState<TVHomeRow>();
  const stop = useCallback(() => setPlayer(undefined), []);

  // The tab that has the focus first; later changes of the selection must not move it.
  const [initialTab] = useState(() => (missing.includes(memory.tab) ? 'home' : memory.tab));
  const [selected, setSelected] = useState<TabId>(initialTab);
  const selectedRef = useRef<TabId>(initialTab);
  // The open menu of the bar: a part of the avatar's, or a group's below its tab.
  const [menu, setMenu] = useState<MenuView | { group: GroupId; left: number } | null>(null);
  // "Sign out of {server}?" over the open menu.
  const [signOutOpen, setSignOutOpen] = useState(false);
  const [rendered, setRendered] = useState(false);
  // The offer comes once the shell has rendered, so its focus does not fight the screen's own.
  useEffect(() => {
    const id = setTimeout(() => setRendered(true), 0);
    return () => clearTimeout(id);
  }, []);
  // Content with a way back of its own (a library's panel, Search's results) takes Back before the
  // shell does.
  const contentBack = useRef<ContentBack | null>(null);
  const registerContentBack = useCallback((handler: ContentBack | null) => {
    contentBack.current = handler;
  }, []);

  // The floating top bar leaves while any part of the content reports that it is away from its top.
  const [barStore] = useState(() => new BarAwayStore());

  const select = useCallback(
    (tab: TabId) => {
      if (tab !== 'live') {
        setLiveRow(undefined);
        setPlayer(undefined);
      }
      selectedRef.current = tab;
      memory.selectTab(tab);
      setSelected(tab);
    },
    [memory],
  );

  const openEntry = ({ page, list }: GroupEntry) => {
    if (list) memory.lists.show(list);
    select(page);
    setMenu(null);
  };

  /** Shows a page with the focus in it, where the page opens; its content has to be mounted for that. */
  const enter = (tab: TabId) => {
    flushSync(() => select(tab));
    void setFocus(contentKey(tab));
  };
  const searchRequests = () => {
    memory.search.setSegment('requests');
    enter('search');
    memory.noteSearchFromRequests();
  };

  // Every focusable of the content reports here.
  const report = useCallback(
    (focusKey: string) => memory.rememberFocus(selectedRef.current, focusKey),
    [memory],
  );

  const goHome = useCallback(() => {
    select('home');
    void setFocus(tabKey('home'));
  }, [select]);

  // The server turned out to lack a page: its entry goes, and what stood on it moves on, inside the
  // menu while that is open. A shell that opens without it leaves the focus to the screen, which has
  // yet to place it.
  const previousMissing = useRef(missing);
  // With its last page the menu goes too, before it could be drawn empty.
  if (menu && typeof menu === 'object' && entriesOf(menu.group, missing).length === 0) {
    setMenu(null);
  }
  useEffect(() => {
    const removed = missing.some((page) => !previousMissing.current.includes(page));
    previousMissing.current = missing;
    const shown = selectedRef.current;
    const gone = missing.includes(shown);
    const focused = getCurrentFocusKey();
    const lost =
      !doesFocusableExist(focused) ||
      (gone && (focused === tabKey(shown) || isInside(focused, contentKey(shown))));
    if (gone) select('home');
    if (removed && lost) {
      void setFocus(
        doesFocusableExist(GROUP_MENU_KEY) ? GROUP_MENU_KEY : tabKey(selectedRef.current),
      );
    }
  }, [missing, select]);

  const openLive = useCallback(
    (row: TVHomeRow, target?: TVChannel) => {
      if (target) {
        // Keep Home mounted so the player returns focus to its originating card.
        setPlayer({ channel: target, initialFilter: rowFilter(row) });
      } else {
        returnFocusTo(tabKey('live'));
        select('live');
        setLiveRow(row);
      }
    },
    [select],
  );

  useBackHandler(() => {
    if (offer) {
      // Back answers the question with No, like Cancel in the exit popup.
      offer.onAnswer(false);
      return;
    }
    if (signOutOpen) {
      setSignOutOpen(false);
      return;
    }
    if (menu) {
      setMenu(menu === 'launch' ? 'main' : null);
      return;
    }
    if (contentBack.current?.()) return;
    if (memory.searchFromRequests && mayRequest) {
      enter('requests');
      return;
    }
    const focused = getCurrentFocusKey();
    const onBar = isTabKey(focused) || focused === AVATAR_KEY;
    if (!onBar) {
      void setFocus(tabKey(selectedRef.current));
    } else if (focused === tabKey('home') && selectedRef.current === 'home') {
      nav.askExit();
    } else {
      goHome();
    }
  });

  const profile = profiles.data?.find((p) => p.id === session.get()?.profileId);
  const profileName = profile?.name ?? session.get()?.user?.username ?? '';
  // A kids profile cannot leave the server it was given. Until the profile is known, assume it may be one.
  const restricted = profiles.isPending || profile?.is_child === true;

  return (
    <ShellBackContext.Provider value={registerContentBack}>
      <ShellBarContext.Provider value={barStore}>
        <PlaybackFeaturesAhead />
        <main className="shell" data-testid="shell">
          <TopBar
            missing={missing}
            selected={selected}
            initialTab={initialTab}
            profileName={profileName}
            openMenu={typeof menu === 'string' ? 'avatar' : (menu?.group ?? null)}
            onTabPick={select}
            onGroup={(group, left) => setMenu({ group, left })}
            onAvatar={() => setMenu('main')}
          />
          {/* Keyed by tab: the content of another tab is a new group that starts at its memory. */}
          <FocusGroup
            key={selected}
            focusKey={contentKey(selected)}
            enterable
            className={contentClass(selected)}
            // A group with nothing focusable in it (still loading) takes no focus: the bar keeps it.
            onFocusSelf={() => void setFocus(tabKey(selectedRef.current))}
            // Search always opens on its keyboard (it remembers its last key itself); the others
            // reopen where the focus was.
            saveLastFocusedChild={selected !== 'search'}
            // Home clips its content; focus must not scroll that box (the rows scroll by transform).
            onScroll={keepAtOrigin}
            data-transform-scrolled="page"
            // The bar floats over the top of this group: the navigation measures it from below the bar.
            data-nav-inset-top={BAR_HEIGHT}
            preferredChildFocusKey={
              selected === 'search' ? SEARCH_KEYBOARD_KEY : memory.focusOf(selected)
            }
            data-testid={`tab-${selected}`}
          >
            <FocusTrackerContext.Provider value={report}>
              {selected === 'live' ? (
                tv && <LiveGuide capabilities={tv} initialFilter={liveRow} onTune={setPlayer} />
              ) : (
                <TabContent
                  tab={selected}
                  memory={memory}
                  onLive={tv?.home_rows ? openLive : undefined}
                  onSearchRequests={searchRequests}
                  onPlay={onPlay}
                  onOpenDetail={onOpenDetail}
                  onExploreSection={onExploreSection}
                  onWatchTonight={onWatchTonight}
                  onOpenRequest={onOpenRequest}
                  onOpenCollection={onOpenCollection}
                  onOpenPerson={onOpenPerson}
                  onOpenBoxSet={onOpenBoxSet}
                  onEnterRoom={onEnterRoom}
                />
              )}
            </FocusTrackerContext.Provider>
          </FocusGroup>
          {menu && typeof menu === 'object' ? (
            <GroupMenu
              group={menu.group}
              left={menu.left}
              entries={entriesOf(menu.group, missing)}
              unread={unread}
              first={memory.lastEntry(menu.group, entriesOf(menu.group, missing))}
              onPick={openEntry}
              onClose={() => setMenu(null)}
            />
          ) : null}
          {typeof menu === 'string' ? (
            <AvatarMenu
              view={menu}
              profileName={profileName}
              serverName={branding.serverName}
              restricted={restricted}
              launchMode={launchMode}
              signingOut={signOut.isPending}
              onClose={() => setMenu(null)}
              onSwitchProfile={onSwitchProfile}
              onSwitchServer={onSwitchServer}
              onSignOut={() => setSignOutOpen(true)}
              onOpenLaunch={() => setMenu('launch')}
              onOpenSettings={onOpenSettings}
              onChooseLaunch={(mode) => {
                onLaunchMode(mode);
                setMenu('main');
              }}
            />
          ) : null}
          {signOutOpen ? (
            <SignOutDialog
              server={branding.serverName}
              busy={signOut.isPending}
              onCancel={() => setSignOutOpen(false)}
              onConfirm={() => signOut.mutate()}
            />
          ) : null}
          {offer && rendered ? (
            <LaunchOfferDialog
              name={offer.name}
              fallbackFocusKey={tabKey(selected)}
              onAnswer={offer.onAnswer}
            />
          ) : null}
        </main>
        {tv && player ? (
          <LivePlayer
            capabilities={tv}
            {...player}
            onChannel={(channel) => setPlayer({ ...player, channel })}
            onClose={stop}
          />
        ) : null}
      </ShellBarContext.Provider>
    </ShellBackContext.Provider>
  );
}
