import { useCallback, useEffect, useRef, useState } from 'react';
import type { StartIntent } from '../../playback/resume';
import { useBranding } from '../../features/branding/queries';
import type { DetailTarget } from '../../features/detail/detailMemory';
import { ForYouScreen } from '../../features/forYou/ForYouScreen';
import { useForYouOffered } from '../../features/forYou/queries';
import { HomeScreen } from '../../features/home/HomeScreen';
import { keepAtOrigin } from '../../ui/media';
import { LibraryScreen } from '../../features/library/LibraryScreen';
import { ListsScreen } from '../../features/lists/ListsScreen';
import type { CollectionTarget, ExploreTarget } from '../../features/library/targets';
import type { BoxSetTarget } from '../../features/boxset/boxSetMemory';
import type { PersonTarget } from '../../features/person/personMemory';
import { SEARCH_KEYBOARD_KEY } from '../../features/search/arrows';
import { SearchScreen } from '../../features/search/SearchScreen';
import { useSignOut, type CatalogItem } from '../../features/library/queries';
import { useProfiles } from '../../features/profiles/queries';
import {
  FocusGroup,
  FocusTrackerContext,
  doesFocusableExist,
  getCurrentFocusKey,
  isInside,
  setFocus,
  useBackHandler,
  useNavigator,
} from '../nav';
import { useSilo } from '../SiloContext';
import type { LaunchMode } from '../../features/profiles/launchPrefs';
import { AvatarMenu, type MenuView } from './AvatarMenu';
import { ComingSoon } from './ComingSoon';
import { SignOutDialog } from '../../features/profiles/SignOutDialog';
import { LaunchOfferDialog } from './LaunchOfferDialog';
import { ShellBackContext, type ContentBack } from './ShellBack';
import { BarAwayStore, ShellBarContext } from './ShellBar';
import { TopBar } from './TopBar';
import {
  AVATAR_KEY,
  BAR_HEIGHT,
  MENU_KEY_PREFIX,
  ShellMemory,
  tabKey,
  tabOfKey,
  type TabId,
} from './tabs';

export interface ShellScreenProps {
  memory: ShellMemory;
  /** Opens the player for a title; the screen stack keeps the shell underneath. */
  onPlay: (item: CatalogItem, intent?: StartIntent) => void;
  /** Opens the detail page of a movie or series; the screen stack keeps the shell underneath. */
  onOpenDetail: (target: DetailTarget) => void;
  /** Opens the full list of a row ("Explore all") as a screen of its own. */
  onExploreSection: (section: ExploreTarget) => void;
  /** Opens a collection of a library as a screen of its own. */
  onOpenCollection: (target: CollectionTarget) => void;
  /** Opens the page of a person (a search result). */
  onOpenPerson: (target: PersonTarget) => void;
  /** Opens the page of a box set (a search result). */
  onOpenBoxSet: (target: BoxSetTarget) => void;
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

/** Home, the library tabs, For You, the viewer's lists and Search clip and scroll their own content; the others flow with the page. */
const CONTENT_CLASS: Partial<Record<TabId, string>> = {
  home: 'shell-content shell-content-home',
  movies: 'shell-content shell-content-library',
  series: 'shell-content shell-content-library',
  forYou: 'shell-content shell-content-library',
  yourStuff: 'shell-content shell-content-library',
  search: 'shell-content shell-content-library',
};

const contentKey = (tab: TabId) => `shell-content-${tab}`;

function TabContent({
  tab,
  memory,
  onPlay,
  onOpenDetail,
  onExploreSection,
  onOpenCollection,
  onOpenPerson,
  onOpenBoxSet,
  onHome,
}: {
  tab: TabId;
  memory: ShellMemory;
  onPlay: (item: CatalogItem, intent?: StartIntent) => void;
  onOpenDetail: (target: DetailTarget) => void;
  onExploreSection: (section: ExploreTarget) => void;
  onOpenCollection: (target: CollectionTarget) => void;
  onOpenPerson: (target: PersonTarget) => void;
  onOpenBoxSet: (target: BoxSetTarget) => void;
  onHome: () => void;
}) {
  switch (tab) {
    case 'home':
      return (
        <HomeScreen
          rowMemory={memory.rows}
          onPlay={onPlay}
          onOpenDetail={onOpenDetail}
          onExploreSection={onExploreSection}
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
        />
      );
    case 'yourStuff':
      return <ListsScreen memory={memory.lists} onPlay={onPlay} onOpenDetail={onOpenDetail} />;
    case 'search':
      return (
        <SearchScreen
          memory={memory.search}
          onPlay={onPlay}
          onOpenDetail={onOpenDetail}
          onOpenPerson={onOpenPerson}
          onOpenBoxSet={onOpenBoxSet}
        />
      );
    case 'calendar':
      return <ComingSoon onHome={onHome} />;
  }
}

/**
 * The frame after a profile is chosen: a top bar with the tabs, the magnifier of the search and the
 * avatar menu, and the content of the selected tab below it. The search is a tab like the others
 * here; only the bar draws it as a symbol.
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
  onOpenCollection,
  onOpenPerson,
  onOpenBoxSet,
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

  // The tab that has the focus first; later changes of the selection must not move it.
  const [initialTab] = useState(memory.tab);
  // Back from Settings lands on the avatar; the flag is spent once the shell has shown.
  const [avatarFirst] = useState(memory.returnToAvatar);
  useEffect(() => {
    memory.expectAvatarReturn(true);
  }, [memory]);
  const [selected, setSelected] = useState<TabId>(memory.tab);
  const selectedRef = useRef<TabId>(memory.tab);
  // Which part of the avatar menu is open; null while it is closed.
  const [menu, setMenu] = useState<MenuView | null>(null);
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
  // A page that scrolls natively (the placeholder tab) is away from its top once it has scrolled.
  useEffect(() => {
    const page = {};
    const onScroll = () => barStore.report(page, window.scrollY > 0);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      barStore.report(page, false);
    };
  }, [barStore]);

  const select = useCallback(
    (tab: TabId) => {
      selectedRef.current = tab;
      memory.selectTab(tab);
      setSelected(tab);
    },
    [memory],
  );

  // Every focusable below the shell reports here; only the content matters for the memory.
  const report = useCallback(
    (focusKey: string) => {
      if (tabOfKey(focusKey) !== null || focusKey === AVATAR_KEY) return;
      if (focusKey.startsWith(MENU_KEY_PREFIX)) return;
      memory.rememberFocus(selectedRef.current, focusKey);
    },
    [memory],
  );

  const goHome = useCallback(() => {
    select('home');
    void setFocus(tabKey('home'));
  }, [select]);

  // The server turned out to have no For You page: its tab goes, and what stood on it moves on. A
  // shell that opens without the tab leaves the focus to the screen, which has yet to place it.
  const forYouOffered = useForYouOffered();
  const [forYouAtFirst] = useState(forYouOffered);
  useEffect(() => {
    if (forYouOffered) return;
    const focused = getCurrentFocusKey();
    const lost = !doesFocusableExist(focused) || isInside(focused, contentKey('forYou'));
    if (selectedRef.current === 'forYou') select('home');
    if (forYouAtFirst && lost) void setFocus(tabKey(selectedRef.current));
  }, [forYouOffered, forYouAtFirst, select]);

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
    const focused = getCurrentFocusKey();
    const onBar = (focused !== null && tabOfKey(focused) !== null) || focused === AVATAR_KEY;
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
        <FocusTrackerContext.Provider value={report}>
          <main className="shell" data-testid="shell">
            <TopBar
              selected={selected}
              initialTab={initialTab}
              focusAvatar={avatarFirst}
              profileName={profileName}
              onTabPick={select}
              onAvatar={() => setMenu('main')}
            />
            {/* Keyed by tab: the content of another tab is a new group that starts at its memory. */}
            <FocusGroup
              key={selected}
              focusKey={contentKey(selected)}
              enterable
              className={CONTENT_CLASS[selected] ?? 'shell-content'}
              // A group with nothing focusable in it (still loading) takes no focus: the bar keeps it.
              onFocusSelf={() => void setFocus(tabKey(selectedRef.current))}
              // Search always opens on its keyboard (it remembers its last key itself); the others
              // reopen where the focus was.
              saveLastFocusedChild={selected !== 'search'}
              // Home clips its content; focus must not scroll that box (the rows scroll by transform).
              onScroll={keepAtOrigin}
              data-transform-scrolled={CONTENT_CLASS[selected] ? 'page' : undefined}
              // The bar floats over the top of this group: the navigation measures it from below the bar.
              data-nav-inset-top={BAR_HEIGHT}
              preferredChildFocusKey={
                selected === 'search' ? SEARCH_KEYBOARD_KEY : memory.focusOf(selected)
              }
              data-testid={`tab-${selected}`}
            >
              <TabContent
                tab={selected}
                memory={memory}
                onPlay={onPlay}
                onOpenDetail={onOpenDetail}
                onExploreSection={onExploreSection}
                onOpenCollection={onOpenCollection}
                onOpenPerson={onOpenPerson}
                onOpenBoxSet={onOpenBoxSet}
                onHome={goHome}
              />
            </FocusGroup>
            {menu ? (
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
                onOpenSettings={() => {
                  memory.expectAvatarReturn();
                  onOpenSettings();
                }}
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
        </FocusTrackerContext.Provider>
      </ShellBarContext.Provider>
    </ShellBackContext.Provider>
  );
}
