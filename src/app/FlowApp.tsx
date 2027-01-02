import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getDeviceIdentity, type DeviceIdentity } from '../api/deviceIdentity';
import type { Session } from '../api/session';
import { getPlatform, type KeyValueStore } from '../platform';
import { PasswordScreen } from '../features/auth/PasswordScreen';
import { SignInScreen } from '../features/auth/SignInScreen';
import { ProfileLanguage } from '../features/settings/ProfileLanguage';
import { ProfileReadability } from '../features/settings/ProfileReadability';
import { ProfileSettingsSync } from '../features/settings/profileSettings';
import { AccentTheme, BrandBackdrop, BrandHeader } from '../features/branding/components';
import { BoxSetMemory, type BoxSetTarget } from '../features/boxset/boxSetMemory';
import { BoxSetScreen } from '../features/boxset/BoxSetScreen';
import {
  DetailMemory,
  restoreViewedEpisode,
  type DetailTarget,
} from '../features/detail/detailMemory';
import { BadgesScreen } from '../features/cardBadges/BadgesScreen';
import { CardMenuProvider } from '../features/cardMenu/CardMenu';
import { DetailScreen } from '../features/detail/DetailScreen';
import { PersonMemory, type PersonTarget } from '../features/person/personMemory';
import { PersonScreen } from '../features/person/PersonScreen';
import { ProfileLaunchPrefs } from '../features/profiles/launchPrefs';
import { ProfilesScreen } from '../features/profiles/ProfilesScreen';
import type { RequestTarget } from '../features/requests/queries';
import { RequestTitleScreen } from '../features/requests/RequestTitleScreen';
import { ServerScreen } from '../features/server/ServerScreen';
import { ServerListScreen } from '../features/servers/ServerListScreen';
import { SectionGridScreen } from '../features/home/SectionGridScreen';
import { CollectionScreen } from '../features/library/CollectionScreen';
import type { CollectionTarget, ExploreTarget } from '../features/library/targets';
import { PlayerScreen } from '../playback/PlayerScreen';
import type { StartIntent } from '../playback/resume';
import type { ShufflePlay } from '../playback/shuffle';
import type { SleepTimer } from '../playback/sleepTimer';
import { MoodScreen } from '../features/watchTonight/MoodScreen';
import type { WatchTonightMode } from '../features/watchTonight/queries';
import { SuggestionScreen } from '../features/watchTonight/SuggestionScreen';
import { PartyConnection, PartyProvider } from '../features/watchParty/party';
import { PartyPlayer } from '../features/watchParty/PartyPlayer';
import { PartyRoomScreen } from '../features/watchParty/PartyRoomScreen';
import { PickerMemory } from '../features/watchParty/picker/pickerMemory';
import { PickerScreen } from '../features/watchParty/picker/PickerScreen';
import { SeriesScreen } from '../features/watchParty/picker/SeriesScreen';
import { TitleScreen } from '../features/watchParty/picker/TitleScreen';
import { StartPartyProvider, type PartyTitle } from '../features/watchParty/startParty';
import { WatchPartyScreen } from '../features/watchParty/WatchPartyScreen';
import { HomeRowsScreen } from '../features/homeRows/HomeRowsScreen';
import { SettingsScreen } from '../features/settings/SettingsScreen';
import { CardPrefsProvider } from '../ui/media';
import { parseLaunch, type Launch } from './launch';
import { KeepOkRepeats, Navigator, useNavigator, type NavApi } from './nav';
import { NoticeProvider, QuietNotices } from './notice';
import { ServerRegistry } from './servers';
import { ShellMemory, ShellScreen } from './shell';
import { SiloProvider, useSilo } from './SiloContext';
import { watchProfile } from './watchProfile';

/** One entry of the screen stack. */
type FlowScreen =
  /** Type the address of a server to add. */
  | { name: 'add' }
  /** The saved servers. */
  | { name: 'servers' }
  /** `from` is the server that was active before: Back makes it the active one again. */
  | { name: 'signIn'; from?: string }
  | { name: 'password' }
  /** `autoSelect` is off after "Switch profile", so a single profile is still shown. */
  | { name: 'profiles'; autoSelect: boolean; resumeId?: string }
  | { name: 'shell' }
  /** The full list of a row of Home, of a library's Recommended view or of For You ("Explore all"). */
  | ({ name: 'sectionGrid' } & ExploreTarget)
  /** Watch Tonight: the question, and with a mode one suggestion at a time. */
  | { name: 'watchTonight'; mode?: WatchTonightMode }
  /** The start page of a Watch Party for a title, whose page or card led here. */
  | { name: 'partyStart'; title: PartyTitle }
  /** The room of a Watch Party, which a start page has entered. */
  | { name: 'partyRoom'; roomId: string }
  /** Over it, the way to a title for the room: the picker, the episodes of a series, and one title. */
  | { name: 'partyPicker'; roomId: string }
  | { name: 'partySeries'; roomId: string; seriesId: string }
  | { name: 'partyTitle'; roomId: string; contentId: string }
  /** And the player for what the room plays. */
  | { name: 'partyPlayer'; roomId: string }
  /** One collection, read-only. */
  | ({ name: 'collection' } & CollectionTarget)
  /** A movie, series, season or episode page. */
  | ({ name: 'detail' } & DetailTarget)
  /** A person (a cast member): portrait, biography and filmography. */
  | ({ name: 'person' } & PersonTarget)
  /** A box set of movies: the hero with Play, and its films. */
  | ({ name: 'boxSet' } & BoxSetTarget)
  /** A movie or series the library does not have: what TMDB says of it, and the button to ask for it. */
  | ({ name: 'requestTitle' } & RequestTarget)
  /**
   * The intent says how it starts; without one the player asks when there is something to resume.
   * `automatic`: a countdown opened it, not the viewer (see the player's still-watching gate).
   * `shuffle`: the shuffle the title was picked by, which says what plays after it.
   * `sleep`: the sleep timer still running from the title before; leaving the player ends it.
   */
  | {
      name: 'player';
      contentId: string;
      title: string;
      intent?: StartIntent;
      automatic?: boolean;
      shuffle?: ShufflePlay;
      sleep?: SleepTimer;
    }
  /** The device settings. */
  | { name: 'settings' }
  /** The rows of Home, to order, show and hide. */
  | { name: 'homeRows' }
  /** The badges on posters, each to turn on and off. */
  | { name: 'badges' };

export interface FlowAppProps {
  launch: Launch;
  /** Injected by tests; the app creates its own on `storage`. */
  registry?: ServerRegistry;
  device?: DeviceIdentity;
  storage?: KeyValueStore | null;
  /** Where sign-ins are stored; `main.tsx` passes the platform's secret store. Without it they live in `storage`. */
  secrets?: KeyValueStore | null;
  /** The clock of the "Profile at launch" timing; tests fake it. */
  now?: () => number;
}

/** How often the use of a server is stamped while a profile is open (the timed launch modes). */
const STAMP_INTERVAL_MS = 5 * 60_000;

/**
 * Where a server opens, from its session and the device's "Profile at launch" setting: the sign-in
 * without a session, else the profiles, with the one to reopen when the setting says so. The session
 * forgets its open profile and the PIN proof, so a PIN profile asks for its PIN again.
 */
function entryScreen(
  registry: ServerRegistry,
  prefs: ProfileLaunchPrefs,
  origin: string,
): FlowScreen {
  const session = registry.session(origin);
  const current = session.get();
  if (!current) return { name: 'signIn' };
  // The profile counts as open only once the list confirmed it (it may be gone or have a PIN now),
  // so the session starts without one either way.
  const resume =
    current.profileId &&
    current.profileId === prefs.get(origin).lastProfileId &&
    !prefs.shouldShowPicker(origin)
      ? current.profileId
      : undefined;
  if (current.profileId) session.update({ profileId: undefined, profileToken: undefined });
  return { name: 'profiles', autoSelect: true, resumeId: resume };
}

/** Where the app opens: the screen that follows from the saved servers and their sessions. */
function startScreen(
  launch: Launch,
  registry: ServerRegistry,
  prefs: ProfileLaunchPrefs,
): FlowScreen {
  const servers = registry.list();
  // A server given at launch is always shown (and checked) first.
  if (launch.server || servers.length === 0) return { name: 'add' };
  // Several servers always start at the list; a single one needs no list step.
  if (servers.length > 1) return { name: 'servers' };
  return entryScreen(registry, prefs, servers[0]!.origin);
}

/**
 * The query roots that outlive a profile: what the profile picker already shows when the rest is
 * dropped. Their keys carry no profile, and the answer is the same whichever profile asks.
 */
const KEPT_ROOTS: readonly unknown[] = [
  'branding', // The server's own face: its name, pictures and accent.
  'profiles', // The account's profile list.
];

/** The server no longer accepts the open profile's PIN proof: back to the picker, as on the web. */
function ProfileLockedWatcher({
  session,
  onLocked,
}: {
  session: Session | null;
  onLocked: () => void;
}) {
  const { reset } = useNavigator<FlowScreen>();
  useEffect(
    () =>
      session?.on('profileLocked', () => {
        onLocked();
        reset({ name: 'profiles', autoSelect: false });
      }),
    [session, reset, onLocked],
  );
  return null;
}

/** A refused refresh or a sign-out ends the session wherever the user is. */
function SignedOutWatcher({ session, onEnd }: { session: Session | null; onEnd: () => void }) {
  const queryClient = useQueryClient();
  const nav = useNavigator<FlowScreen>();
  const { reset } = nav;
  useEffect(
    () =>
      session?.on('signedOut', () => {
        queryClient.removeQueries();
        onEnd();
        reset({ name: 'signIn' });
      }),
    [session, queryClient, reset, onEnd],
  );
  return null;
}

/** A saved profile or a proof from device approval can precede the viewer's choice. */
function ProfileWatcher() {
  const silo = useSilo();
  const queryClient = useQueryClient();
  const { current } = useNavigator<FlowScreen>();
  const active = !['add', 'servers', 'signIn', 'password', 'profiles'].includes(current.name);
  useEffect(() => {
    if (active) return watchProfile(silo, queryClient);
  }, [active, silo, queryClient]);
  return null;
}

/**
 * The app is in the party whose room stands in the screen stack, whatever covers the room's page:
 * every way that takes the page off the stack leaves it. Of two rooms the later one counts. What the
 * room plays opens over its page, in place of whatever else is there; a player that is open turns to it
 * by itself.
 */
function PartyWatcher() {
  const nav = useNavigator<FlowScreen>();
  const room = nav.screens.findLast((screen) => screen.name === 'partyRoom');
  return room ? (
    <PartyConnection
      key={room.roomId}
      roomId={room.roomId}
      onShow={(playing) => {
        if (playing && nav.screens.at(-1)?.name === 'partyPlayer') return;
        backToRoom(nav);
        if (playing) nav.push({ name: 'partyPlayer', roomId: room.roomId });
      }}
    />
  ) : null;
}

/** Takes off what covers the page of the room, which has the focus back where it was, or on `focusKey`. */
function backToRoom({ backTo }: NavApi<FlowScreen>, focusKey?: string) {
  backTo(({ name }) => name === 'partyRoom', focusKey);
}

/** The app was launched again while it runs: the title that launch names goes to `onTitle`. */
function RelaunchWatcher({
  onTitle,
}: {
  onTitle: (nav: NavApi<FlowScreen>, itemId: string) => void;
}) {
  const nav = useNavigator<FlowScreen>();
  useEffect(
    () =>
      getPlatform().onRelaunch((params) => {
        const { title } = parseLaunch(params);
        if (title) onTitle(nav, title);
      }),
    [nav, onTitle],
  );
  return null;
}

/**
 * The app flow as a screen stack: add server or the server list → signIn (→ password) → profiles
 * → shell → player. Every saved server has its own session, so the sign-in screens, the profiles
 * and the shell always belong to the active server: the one used last.
 */
export function FlowApp({
  launch,
  registry: injected,
  device: injectedDevice,
  storage,
  secrets,
  now,
}: FlowAppProps) {
  const queryClient = useQueryClient();
  const [registry] = useState(() => injected ?? new ServerRegistry(storage, undefined, secrets));
  const [device] = useState(() => injectedDevice ?? getDeviceIdentity());
  const [origin, setOrigin] = useState<string | null>(() => registry.current()?.origin ?? null);
  const [prefs] = useState(
    () => new ProfileLaunchPrefs(storage === undefined ? getPlatform().storage : storage, now),
  );
  const [initial] = useState(() => startScreen(launch, registry, prefs));
  /** "Open {name} automatically?", asked once after the first pick on this server. */
  const [offer, setOffer] = useState<{ origin: string; name: string } | null>(null);
  const clearOffer = useCallback(() => setOffer(null), []);
  const [shellMemory, setShellMemory] = useState(() => new ShellMemory());
  /** What each open detail page remembers (season, focused cards) while the player covers it. */
  const [detailMemory] = useState(() => new DetailMemory());
  /** What each open person page remembers (filter, focused card) while a title covers it. */
  const [personMemory] = useState(() => new PersonMemory());
  /** What each open box set page remembers (the focused film) while a film covers it. */
  const [boxSetMemory] = useState(() => new BoxSetMemory());
  /** What each open picker of a Watch Party remembers (tab, text, focused card) while a title covers it. */
  const [pickerMemory] = useState(() => new PickerMemory());
  /** The section an open settings screen comes back to from a page one of its rows opened. */
  const [settingsSections] = useState(() => new WeakMap<FlowScreen, string>());
  /** The server and profile whose reads the query cache holds. */
  const readsOwner = useRef<string | null>(null);
  const session = origin ? registry.session(origin) : null;
  const launchRecord = useSyncExternalStore(prefs.subscribe, () => prefs.get(origin ?? ''));

  // Under the timed modes the last use counts: stamp it while a profile is open.
  useEffect(() => {
    if (!origin) return;
    const id = setInterval(() => {
      if (registry.session(origin).get()?.profileId) prefs.touch(origin);
    }, STAMP_INTERVAL_MS);
    return () => clearInterval(id);
  }, [origin, registry, prefs]);

  /** The title a launch asked for, until a profile is open to show it. */
  const askedTitle = useRef(launch.title);
  /**
   * Opens the shell as the root of a fresh visit: Home selected, no focus remembered. The title a
   * launch asked for opens over it, so Back from there goes to Home. One the server does not know
   * opens too: its page says so, where Home alone would leave the viewer wondering.
   */
  const openShell = useCallback((nav: NavApi<FlowScreen>) => {
    setShellMemory(new ShellMemory());
    nav.reset({ name: 'shell' });
    const itemId = askedTitle.current;
    if (!itemId) return;
    askedTitle.current = undefined;
    nav.push({ name: 'detail', itemId });
  }, []);

  /** Without an open profile the title waits for one, whichever way the viewer gets there. */
  const openLaunchedTitle = useCallback(
    (nav: NavApi<FlowScreen>, itemId: string) => {
      askedTitle.current = itemId;
      if (session?.get()?.profileId) openShell(nav);
    },
    [session, openShell],
  );

  /** Makes a server the active one and goes on at the step its session allows. */
  const enter = useCallback(
    (nav: NavApi<FlowScreen>, target: string) => {
      setOrigin(target);
      const screen = entryScreen(registry, prefs, target);
      if (screen.name === 'signIn') nav.push({ ...screen, from: origin ?? undefined });
      else nav.reset(screen);
    },
    [registry, prefs, origin],
  );

  const renderScreen = (screen: FlowScreen, nav: NavApi<FlowScreen>) => {
    // An episode opened from a "More Episodes" card replaces the episode page it was opened from,
    // so walking through a season adds no pages; the page under it, if it shows the episode in a
    // grid, restores its focus on that episode's card.
    const openDetail = (target: DetailTarget) => {
      if (!target.fromSibling) {
        nav.push({ name: 'detail', ...target });
        return;
      }
      nav.replace({ name: 'detail', ...target }, (below) =>
        below.name === 'detail'
          ? restoreViewedEpisode(detailMemory.of(below), below.itemId, target.itemId)
          : null,
      );
    };
    const enterRoom = (roomId: string) => nav.push({ name: 'partyRoom', roomId });
    const openRequest = (target: RequestTarget) => nav.push({ name: 'requestTitle', ...target });
    // The server's branding is shown for the active server; without one there is nothing to ask.
    const provide = (content: ReactNode, branded?: 'signIn') => (
      <>
        <AccentTheme />
        <ProfileSettingsSync />
        {branded ? <BrandBackdrop /> : null}
        {branded ? <BrandHeader withSubtitle /> : null}
        {content}
      </>
    );

    // Every screen of an open profile also sets the app's language, text size, text weight and
    // contrast from the profile's settings.
    const provideProfile = (content: ReactNode) =>
      provide(
        <>
          <ProfileLanguage />
          <ProfileReadability />
          {content}
        </>,
      );

    // The screens that draw cards read the card preferences (badges, spoiler protection) once, and
    // share the menu a held OK opens on a card. A title on them can start a Watch Party.
    const provideCards = (content: ReactNode) =>
      provideProfile(
        <CardPrefsProvider>
          <StartPartyProvider onStart={(title) => nav.push({ name: 'partyStart', title })}>
            <CardMenuProvider>{content}</CardMenuProvider>
          </StartPartyProvider>
        </CardPrefsProvider>,
      );
    const providePlayer = (content: ReactNode) =>
      provideProfile(
        <>
          {/* The player has its own bar and notices where the app's would stand. */}
          <QuietNotices />
          <KeepOkRepeats />
          {content}
        </>,
      );
    switch (screen.name) {
      case 'servers':
        return (
          <ServerListScreen
            registry={registry}
            device={device}
            onChoose={(target) => {
              registry.touch(target);
              enter(nav, target);
            }}
            onAdd={() => nav.push({ name: 'add' })}
            onRemoved={(removed) => {
              prefs.clear(removed);
              const next = registry.current();
              if (!next) {
                setOrigin(null);
                nav.reset({ name: 'add' });
              } else if (removed === origin) {
                // The active server is gone and so are the screens below the list that belonged
                // to it; the most recently used server takes over.
                setOrigin(next.origin);
                nav.reset({ name: 'servers' });
              }
            }}
          />
        );
      case 'add':
        return (
          <ServerScreen
            initial={nav.depth === 1 ? launch.server : ''}
            device={device}
            onConnected={(connected) => {
              registry.add(connected);
              enter(nav, connected);
            }}
          />
        );
    }
    if (!origin || !session) return null;
    switch (screen.name) {
      case 'signIn':
        return provide(
          <SignInScreen
            onSignedIn={() => nav.reset({ name: 'profiles', autoSelect: true })}
            onPassword={() => nav.push({ name: 'password' })}
            onBack={() => {
              if (screen.from) {
                registry.touch(screen.from);
                setOrigin(screen.from);
              }
              // The sign-in screen is the root after a sign-out; Back then leads to the servers.
              if (nav.depth > 1) nav.pop();
              else nav.replace({ name: 'servers' });
            }}
          />,
          'signIn',
        );
      case 'password':
        return provide(
          <PasswordScreen
            onSignedIn={() => nav.reset({ name: 'profiles', autoSelect: true })}
            onBack={nav.pop}
          />,
        );
      case 'profiles':
        return provide(
          <ProfilesScreen
            autoSelect={screen.autoSelect}
            resumeId={screen.resumeId}
            initialFocusId={launchRecord.lastProfileId}
            skeletonTiles={launchRecord.pickerTiles}
            onTilesShown={(tiles) => prefs.setPickerTiles(origin, tiles)}
            onSelected={(picked, viaPicker) => {
              // Every profile opens here, whichever way led to it and whether or not the picker showed.
              const owner = `${origin} ${picked.id}`;
              if (readsOwner.current !== owner) {
                queryClient.removeQueries({
                  predicate: ({ queryKey }) => !KEPT_ROOTS.includes(queryKey[0]),
                });
                readsOwner.current = owner;
              }
              const before = prefs.get(origin);
              prefs.recordPick(origin, picked);
              // Asked once, after the first profile the viewer picks; a PIN profile never opens by
              // itself, so there is nothing to offer for it.
              if (viaPicker && !before.offered && before.mode === 'every' && !picked.has_pin) {
                prefs.markOffered(origin);
                setOffer({ origin, name: picked.name });
              }
              openShell(nav);
            }}
          />,
        );
      case 'shell':
        return provideCards(
          <ShellScreen
            memory={shellMemory}
            launchMode={launchRecord.mode}
            onLaunchMode={(mode) => {
              prefs.setMode(origin, mode);
              // Choosing in the menu answers the question too.
              setOffer(null);
            }}
            offer={
              offer && offer.origin === origin
                ? {
                    name: offer.name,
                    onAnswer: (automatic) => {
                      if (automatic) prefs.setMode(origin, 'automatic');
                      setOffer(null);
                    },
                  }
                : null
            }
            onPlay={(item, intent, shuffle) =>
              nav.push({
                name: 'player',
                contentId: item.content_id,
                title: item.title,
                intent,
                shuffle,
              })
            }
            onOpenDetail={openDetail}
            onExploreSection={(target) => nav.push({ name: 'sectionGrid', ...target })}
            onWatchTonight={() => nav.push({ name: 'watchTonight' })}
            onOpenRequest={openRequest}
            onOpenCollection={(target) => nav.push({ name: 'collection', ...target })}
            onOpenPerson={(target) => nav.push({ name: 'person', ...target })}
            onOpenBoxSet={(target) => nav.push({ name: 'boxSet', ...target })}
            onEnterRoom={enterRoom}
            onSwitchProfile={() => {
              session.update({ profileId: undefined, profileToken: undefined });
              setOffer(null);
              nav.reset({ name: 'profiles', autoSelect: false });
            }}
            // Every server keeps its own session; the list only changes which one is shown.
            onSwitchServer={() => nav.push({ name: 'servers' })}
            onOpenSettings={() => nav.push({ name: 'settings' })}
          />,
        );
      case 'sectionGrid':
        return provideCards(
          <SectionGridScreen
            target={screen}
            memory={shellMemory.grids}
            onPlay={(item, intent) =>
              nav.push({ name: 'player', contentId: item.content_id, title: item.title, intent })
            }
            onOpenDetail={openDetail}
            onBack={nav.pop}
          />,
        );
      case 'watchTonight':
        return provideCards(
          screen.mode ? (
            <SuggestionScreen
              mode={screen.mode}
              memory={shellMemory.watchTonight}
              onPlay={(item, intent) =>
                nav.push({ name: 'player', contentId: item.content_id, title: item.title, intent })
              }
              onOpenDetail={openDetail}
              onBack={nav.pop}
              // The question goes too: back to the page it was opened from.
              onMissing={() => {
                nav.pop();
                nav.pop();
              }}
            />
          ) : (
            <MoodScreen
              memory={shellMemory.watchTonight}
              onChoose={(mode) => nav.push({ name: 'watchTonight', mode })}
            />
          ),
        );
      case 'partyStart':
        return provideCards(
          <main className="party-page">
            <WatchPartyScreen title={screen.title} onEnterRoom={enterRoom} />
          </main>,
        );
      case 'partyRoom':
        return provideCards(
          <PartyRoomScreen
            roomId={screen.roomId}
            onPick={() => nav.push({ name: 'partyPicker', roomId: screen.roomId })}
            onWatch={() => nav.push({ name: 'partyPlayer', roomId: screen.roomId })}
            onLeave={nav.pop}
          />,
        );
      case 'partyPicker':
        return provideCards(
          <PickerScreen
            roomId={screen.roomId}
            memory={pickerMemory.of(screen)}
            onOpen={({ content_id: id, type }) =>
              nav.push(
                type === 'series'
                  ? { name: 'partySeries', roomId: screen.roomId, seriesId: id }
                  : { name: 'partyTitle', roomId: screen.roomId, contentId: id },
              )
            }
          />,
        );
      case 'partySeries':
        return provideCards(
          <SeriesScreen
            roomId={screen.roomId}
            seriesId={screen.seriesId}
            memory={detailMemory.of(screen).rows}
            onOpen={(contentId) =>
              nav.push({ name: 'partyTitle', roomId: screen.roomId, contentId })
            }
          />,
        );
      case 'partyTitle':
        return provideCards(
          <TitleScreen
            roomId={screen.roomId}
            contentId={screen.contentId}
            onChosen={(focusKey) => backToRoom(nav, focusKey)}
          />,
        );
      case 'collection':
        return provideCards(
          <CollectionScreen
            target={screen}
            memory={shellMemory.grids}
            onPlay={(item, intent, shuffle) =>
              nav.push({
                name: 'player',
                contentId: item.content_id,
                title: item.title,
                intent,
                shuffle,
              })
            }
            onOpenDetail={openDetail}
            onBack={nav.pop}
          />,
        );
      case 'detail':
        return provideCards(
          <DetailScreen
            target={screen}
            memory={detailMemory.of(screen)}
            onPlay={(request) => nav.push({ name: 'player', ...request })}
            onOpenDetail={openDetail}
            onOpenPerson={(target) => nav.push({ name: 'person', ...target })}
            onOpenBoxSet={(target) => nav.push({ name: 'boxSet', ...target })}
            onOpenCollection={(target) => nav.push({ name: 'collection', ...target })}
            onBack={nav.pop}
          />,
        );
      case 'person':
        return provideCards(
          <PersonScreen
            target={screen}
            memory={personMemory.of(screen)}
            onPlay={(item, intent) =>
              nav.push({ name: 'player', contentId: item.content_id, title: item.title, intent })
            }
            onOpenDetail={openDetail}
            onBack={nav.pop}
          />,
        );
      case 'boxSet':
        return provideCards(
          <BoxSetScreen
            target={screen}
            memory={boxSetMemory.of(screen)}
            onPlay={(item, intent) =>
              nav.push({ name: 'player', contentId: item.content_id, title: item.title, intent })
            }
            onOpenDetail={openDetail}
            onBack={nav.pop}
          />,
        );
      case 'requestTitle':
        return provideCards(
          <RequestTitleScreen
            target={screen}
            memory={detailMemory.of(screen).rows}
            onOpenDetail={openDetail}
            onOpenRequest={openRequest}
            onBack={nav.pop}
          />,
        );
      case 'settings':
        return provideProfile(
          <SettingsScreen
            onBack={nav.pop}
            onArrangeRows={() => {
              settingsSections.set(screen, 'home');
              nav.push({ name: 'homeRows' });
            }}
            onChooseBadges={() => {
              settingsSections.set(screen, 'appearance');
              nav.push({ name: 'badges' });
            }}
            initialSection={settingsSections.get(screen)}
            launchPrefs={prefs}
            origin={origin}
          />,
        );
      case 'homeRows':
        return provideProfile(<HomeRowsScreen />);
      case 'badges':
        return provideCards(
          // The row that led here is gone with the badges: the switch above it takes the focus.
          <BadgesScreen
            onOff={() => nav.backTo(({ name }) => name === 'settings', 'settings-badges-false')}
          />,
        );
      case 'partyPlayer':
        return providePlayer(<PartyPlayer roomId={screen.roomId} onExit={() => backToRoom(nav)} />);
      case 'player':
        return providePlayer(
          <PlayerScreen
            contentId={screen.contentId}
            title={screen.title}
            intent={screen.intent}
            automatic={screen.automatic}
            shuffle={screen.shuffle}
            sleep={screen.sleep}
            onExit={nav.pop}
            onOpenDetail={(itemId) => nav.replace({ name: 'detail', itemId })}
            // Back from the new episode goes where Back from this one would have gone.
            onEpisode={(episode) =>
              nav.replace({
                name: 'player',
                contentId: episode.contentId,
                title: episode.title,
                intent: { kind: episode.shuffle ? 'beginning' : 'resume' },
                automatic: episode.automatic,
                shuffle: episode.shuffle,
                sleep: episode.sleep,
              })
            }
          />,
        );
    }
  };

  return (
    <NoticeProvider>
      <SiloProvider baseUrl={origin} session={session} device={device}>
        <PartyProvider>
          <Navigator initial={initial} renderScreen={renderScreen}>
            <SignedOutWatcher session={session} onEnd={clearOffer} />
            <ProfileLockedWatcher session={session} onLocked={clearOffer} />
            <RelaunchWatcher onTitle={openLaunchedTitle} />
            {session ? <ProfileWatcher /> : null}
            <PartyWatcher />
          </Navigator>
        </PartyProvider>
      </SiloProvider>
    </NoticeProvider>
  );
}
