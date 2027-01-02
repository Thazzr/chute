import type { QueryClient } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { components } from '../../api/generated/schema';
import { Session } from '../../api/session';
import { BASE_URL, account, problemResponse } from '../../test/apiFixtures';
import {
  branding,
  catalogItem,
  library,
  profile,
  profileCollection,
} from '../../test/flowFixtures';
import { serveForYou } from '../../test/forYouFixtures';
import { homeSection, serveHome } from '../../test/homeFixtures';
import { serveLibrary, type LibraryCalls } from '../../test/libraryFixtures';
import { cardFocusKey } from '../../ui/media';
import { restoreDelayPassed } from '../../test/focusRestore';
import { KEY, pressKey } from '../../test/keys';
import { pickFromGroup } from '../../test/topBar';
import { matches, serveSearch } from '../../test/searchFixtures';
import { getCurrentFocusKey, setFocus } from '../nav';
import { createQueryClient } from '../queryClient';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
import type { LaunchMode } from '../../features/profiles/launchPrefs';
import { BAR_LINGER_MS } from './ShellBar';
import { ShellScreen, type ShellScreenProps } from './ShellScreen';
import { ShellMemory, type TabId } from './tabs';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const DELAY = 400;
const sleep = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

const homeTitles = [
  catalogItem({ content_id: 'h1', title: 'Home One' }),
  catalogItem({ content_id: 'h2', title: 'Home Two' }),
  catalogItem({ content_id: 'h3', title: 'Home Three' }),
];
const movieTitles = [
  catalogItem({ content_id: 'f1', title: 'Film One' }),
  catalogItem({ content_id: 'f2', title: 'Film Two' }),
];
const seriesTitles = [catalogItem({ content_id: 's1', title: 'Show One', type: 'series' })];

interface Calls {
  library: LibraryCalls;
  logout: string[];
}

/** The libraries whose sections were read, in order. */
const sectionReads = (calls: Calls) => calls.library.sections.map((read) => read.id);

/** Home lists the first video library (movies here); Series has a library of its own. */
function serve(
  extra: {
    branding?: ReturnType<typeof branding> | 'fail';
    profiles?: ReturnType<typeof profile>[];
  } = {},
): Calls {
  const calls: Calls = {
    library: serveLibrary(server, {
      libraries: [
        library({ id: 'lib-film', name: 'Films', type: 'movies' }),
        library({ id: 'lib-show', name: 'Shows', type: 'series' }),
      ],
      sections: {
        'lib-film': [homeSection('film-rec', 0, { items: movieTitles, total_count: 2 })],
        'lib-show': [homeSection('show-rec', 0, { items: seriesTitles, total_count: 1 })],
      },
    }),
    logout: [],
  };
  // Home shows one title per row, so Up and Down walk the titles like a list.
  serveHome(server, {
    sections: homeTitles.map((item, i) =>
      homeSection(`r${i + 1}`, 0, { items: [item], total_count: 1 }),
    ),
  });
  server.use(
    http.get(`${BASE_URL}/api/v2/profiles`, () =>
      HttpResponse.json(profileCollection(extra.profiles ?? [profile({ id: 'p1', name: 'Alex' })])),
    ),
    http.get(`${BASE_URL}/api/v2/theme/branding`, () =>
      extra.branding === 'fail'
        ? HttpResponse.error()
        : HttpResponse.json(extra.branding ?? branding()),
    ),
    http.post(`${BASE_URL}/api/v2/auth/logout`, ({ request }) => {
      calls.logout.push(request.headers.get('Authorization') ?? '');
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return calls;
}

function signedIn(profileId = 'p1') {
  const session = new Session(memoryStorage());
  session.set({
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId,
  });
  return session;
}

function setup(
  options: {
    memory?: ShellMemory;
    launchMode?: LaunchMode;
    offer?: ShellScreenProps['offer'];
    profileId?: string;
    queryClient?: QueryClient;
  } = {},
) {
  const memory = options.memory ?? new ShellMemory();
  const onPlay = vi.fn();
  const onOpenDetail = vi.fn();
  const onSwitchProfile = vi.fn();
  const onSwitchServer = vi.fn();
  const onLaunchMode = vi.fn();
  const onOpenSettings = vi.fn();
  const session = signedIn(options.profileId);
  const view = renderWithSilo(
    <ShellScreen
      memory={memory}
      onPlay={onPlay}
      onOpenDetail={onOpenDetail}
      onExploreSection={() => undefined}
      onWatchTonight={() => undefined}
      onOpenRequest={() => undefined}
      onOpenCollection={() => undefined}
      onOpenPerson={() => undefined}
      onOpenBoxSet={() => undefined}
      onEnterRoom={() => undefined}
      onSwitchProfile={onSwitchProfile}
      onSwitchServer={onSwitchServer}
      onOpenSettings={onOpenSettings}
      launchMode={options.launchMode ?? 'every'}
      onLaunchMode={onLaunchMode}
      offer={options.offer}
    />,
    { session, queryClient: options.queryClient },
  );
  return {
    memory,
    onPlay,
    onOpenDetail,
    onSwitchProfile,
    onSwitchServer,
    onLaunchMode,
    onOpenSettings,
    ...view,
  };
}

const tab = (name: string) => screen.getByRole('button', { name });
const avatar = () => screen.getByRole('button', { name: /Profile menu for/ });
const shown = () =>
  (
    ['home', 'movies', 'series', 'live', 'forYou', 'calendar', 'yourStuff', 'search'] as TabId[]
  ).find((id) => screen.queryByTestId(`tab-${id}`) !== null);

async function ready() {
  await waitFor(() => expect(tab('Home')).toHaveFocus());
  await screen.findByTestId('row-r1');
}

/**
 * Presses a key that must move the focus and waits until it did. pressKey alone waits one task,
 * which a loaded machine can overrun: the next key would then start from the old focus.
 */
async function move(key: number) {
  const before = document.activeElement;
  await pressKey(key);
  await waitFor(() => expect(document.activeElement).not.toBe(before));
}

/** Moves to a tab with Right/Left, activates it with OK and waits until its content shows. */
async function goToTab(key: number, times: number, id: TabId) {
  for (let i = 0; i < times; i++) await move(key);
  await pressKey(KEY.enter);
  await waitFor(() => expect(shown()).toBe(id), { timeout: 3000 });
}

describe('ShellScreen keys', () => {
  it('opens with the Home tab focused and selected; the magnifier stands before the five tabs, the clock and the avatar after them', async () => {
    serve();
    setup();
    await ready();
    const tabs = screen.getByRole('navigation', { name: 'Sections' });
    expect(
      within(tabs)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label') ?? b.textContent),
    ).toEqual(['Search', 'Home', 'Movies', 'Series', 'Discover', 'Your Stuff']);
    expect(Array.from(tabs.nextElementSibling!.children)).toEqual([
      screen.getByTestId('topbar-clock'),
      avatar(),
    ]);
    expect(tab('Home')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByTestId('avatar')).toHaveTextContent('A');
    // The list does not steal the focus from the bar.
    expect(screen.getByRole('button', { name: /Home One/ })).not.toHaveFocus();
  });

  it('Left and Right move across the magnifier, the tabs and the avatar, pass the clock, and stop at both ends', async () => {
    serve();
    setup();
    await ready();
    for (const name of ['Movies', 'Series', 'Discover', 'Your Stuff']) {
      await pressKey(KEY.right);
      expect(tab(name)).toHaveFocus();
    }
    await pressKey(KEY.right);
    expect(avatar()).toHaveFocus();
    await pressKey(KEY.right);
    expect(avatar()).toHaveFocus();
    for (const name of ['Your Stuff', 'Discover', 'Series', 'Movies', 'Home', 'Search']) {
      await pressKey(KEY.left);
      expect(tab(name)).toHaveFocus();
    }
    await pressKey(KEY.left);
    expect(tab('Search')).toHaveFocus();
    await pressKey(KEY.right);
    expect(tab('Home')).toHaveFocus();
  });

  it('Down enters the content and Up from the first row returns to the selected tab', async () => {
    serve();
    setup();
    await ready();
    await pressKey(KEY.down);
    expect(screen.getByRole('button', { name: /Home One/ })).toHaveFocus();
    await pressKey(KEY.down);
    expect(screen.getByRole('button', { name: /Home Two/ })).toHaveFocus();
    await pressKey(KEY.up);
    await pressKey(KEY.up);
    expect(tab('Home')).toHaveFocus();
  });

  it('Up from the content goes to the selected tab, not to the one that was merely focused', async () => {
    serve();
    setup();
    await ready();
    // Series is focused but not activated: Home is still selected and shown.
    await pressKey(KEY.right);
    await pressKey(KEY.right);
    expect(tab('Series')).toHaveFocus();
    await pressKey(KEY.down);
    expect(screen.getByRole('button', { name: /Home One/ })).toHaveFocus();
    expect(shown()).toBe('home');
    await pressKey(KEY.up);
    expect(tab('Home')).toHaveFocus();
  });

  it('Back in the content moves the focus to the selected tab, without the exit popup', async () => {
    serve();
    setup();
    await ready();
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    expect(screen.getByRole('button', { name: /Home Two/ })).toHaveFocus();
    await pressKey(KEY.back);
    expect(tab('Home')).toHaveFocus();
    expect(screen.queryByTestId('exit-dialog')).not.toBeInTheDocument();
  });

  it('Back on the tab bar of another tab goes to Home; on Home it opens the exit popup', async () => {
    serve();
    setup();
    await ready();
    await goToTab(KEY.right, 1, 'movies');
    await pressKey(KEY.back);
    expect(tab('Home')).toHaveFocus();
    await waitFor(() => expect(shown()).toBe('home'));
    expect(screen.queryByTestId('exit-dialog')).not.toBeInTheDocument();
    await pressKey(KEY.back);
    expect(await screen.findByTestId('exit-dialog')).toBeInTheDocument();
    // Cancel keeps the shell as it was.
    await pressKey(KEY.back);
    await waitFor(() => expect(screen.queryByTestId('exit-dialog')).not.toBeInTheDocument());
    expect(tab('Home')).toHaveFocus();
  });

  it('Back on the avatar goes to the Home tab', async () => {
    serve();
    setup();
    await ready();
    for (let i = 0; i < 7; i++) await pressKey(KEY.right);
    expect(avatar()).toHaveFocus();
    await pressKey(KEY.back);
    expect(tab('Home')).toHaveFocus();
    expect(screen.queryByTestId('exit-dialog')).not.toBeInTheDocument();
  });

  it('every tab remembers its own focused element', async () => {
    serve();
    setup();
    await ready();
    // Home: the third title.
    await move(KEY.down);
    await move(KEY.down);
    await move(KEY.down);
    await waitFor(() => expect(screen.getByRole('button', { name: /Home Three/ })).toHaveFocus());
    await move(KEY.back);
    // The series tab has its own content: Down reaches its pills, and Down again its first card.
    await goToTab(KEY.right, 2, 'series');
    await screen.findByRole('button', { name: /Show One/ });
    await move(KEY.down);
    await move(KEY.down);
    await waitFor(() => expect(screen.getByRole('button', { name: /Show One/ })).toHaveFocus());
    await move(KEY.up);
    await move(KEY.up);
    await waitFor(() => expect(tab('Series')).toHaveFocus());
    // Back to Home: Down lands on the third title again, not on the first.
    await goToTab(KEY.left, 2, 'home');
    await screen.findByRole('button', { name: /Home Three/ });
    await move(KEY.down);
    await waitFor(() => expect(screen.getByRole('button', { name: /Home Three/ })).toHaveFocus());
  });

  it('Down within a tab returns to the element focused there before Up', async () => {
    serve();
    setup();
    await ready();
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    await pressKey(KEY.up);
    await pressKey(KEY.up);
    expect(tab('Home')).toHaveFocus();
    await pressKey(KEY.down);
    expect(screen.getByRole('button', { name: /Home One/ })).toHaveFocus();
  });
});

describe('ShellScreen tab activation', () => {
  const settle = () =>
    act(async () => {
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
    });

  it('arrow keys across the tabs never switch the content, however long the focus rests', async () => {
    const calls = serve();
    setup();
    await ready();
    const before = sectionReads(calls).length;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      for (let i = 0; i < 2; i += 1) {
        await act(async () => {
          fireEvent.keyDown(window, { keyCode: KEY.right });
          for (let n = 0; n < 20; n += 1) await Promise.resolve();
        });
      }
      expect(tab('Series')).toHaveFocus();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
      // Home stays shown and selected; Series is only highlighted.
      expect(shown()).toBe('home');
      expect(tab('Home')).toHaveAttribute('data-selected', 'true');
      expect(tab('Series')).toHaveAttribute('data-selected', 'false');
      expect(sectionReads(calls).length).toBe(before);
    } finally {
      vi.useRealTimers();
    }
  });

  it('OK on a tab shows its content and marks the tab as selected', async () => {
    const calls = serve();
    setup();
    await ready();
    await pressKey(KEY.right);
    await pressKey(KEY.right);
    expect(shown()).toBe('home');
    await pressKey(KEY.enter);
    await waitFor(() => expect(shown()).toBe('series'));
    expect(tab('Series')).toHaveAttribute('aria-current', 'page');
    await screen.findByRole('button', { name: /Show One/ });
    expect(sectionReads(calls)).toContain('lib-show');
  });

  it('a pointer click switches at once; hovering the tab only moves the highlight', async () => {
    serve();
    setup();
    await ready();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await act(async () => {
        fireEvent.mouseMove(tab('Movies'));
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
      });
      expect(tab('Movies')).toHaveFocus();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
      expect(shown()).toBe('home');
      expect(tab('Home')).toHaveAttribute('data-selected', 'true');
      await act(async () => {
        fireEvent.click(tab('Movies'));
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
      });
      expect(shown()).toBe('movies');
    } finally {
      vi.useRealTimers();
    }
    await settle();
  });

  it('Down from a focused tab that is not selected enters the content that is shown', async () => {
    serve();
    setup();
    await ready();
    await move(KEY.right);
    expect(tab('Movies')).toHaveFocus();
    await move(KEY.down);
    expect(screen.getByRole('button', { name: /Home One/ })).toHaveFocus();
    await sleep(DELAY + 200);
    expect(shown()).toBe('home');
    expect(tab('Home')).toHaveAttribute('data-selected', 'true');
    expect(tab('Movies')).toHaveAttribute('data-selected', 'false');
  });

  it('Up from the content lands on the selected tab, not on the one that was merely focused', async () => {
    serve();
    setup();
    await ready();
    await move(KEY.right);
    await move(KEY.right);
    expect(tab('Series')).toHaveFocus();
    await move(KEY.down);
    await move(KEY.up);
    expect(tab('Home')).toHaveFocus();
  });
});

describe('ShellScreen tab content', () => {
  it('Home shows the home rows, Movies the first movie library, Series the first series library', async () => {
    const calls = serve();
    setup();
    await ready();
    expect(screen.getAllByTestId('row-title').map((el) => el.textContent)).toEqual([
      'Row r1',
      'Row r2',
      'Row r3',
    ]);
    await goToTab(KEY.right, 1, 'movies');
    expect(await screen.findByRole('button', { name: /Film One/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Recommended' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await goToTab(KEY.right, 1, 'series');
    expect(await screen.findByRole('button', { name: /Show One/ })).toBeInTheDocument();
    expect(sectionReads(calls)).toEqual(['lib-film', 'lib-show']);
  });

  it('hands a selected title to onOpenDetail', async () => {
    serve();
    const { onOpenDetail } = setup();
    await ready();
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    await pressKey(KEY.enter);
    expect(onOpenDetail).toHaveBeenCalledWith({ itemId: 'h2' });
  });

  it('keeps the selected tab and its focus in the memory for the next visit', async () => {
    serve();
    const memory = new ShellMemory();
    const first = setup({ memory });
    await ready();
    await goToTab(KEY.right, 2, 'series');
    await screen.findByRole('button', { name: /Show One/ });
    await move(KEY.down);
    await move(KEY.down);
    const card = cardFocusKey('lib-show/show-rec', 's1');
    await waitFor(() => expect(memory.focusOf('series')).toBe(card));
    first.unmount();
    expect(memory.tab).toBe('series');
    expect(memory.focusOf('series')).toBe(card);
    setup({ memory });
    await waitFor(() => expect(tab('Series')).toHaveFocus());
    expect(tab('Series')).toHaveAttribute('aria-current', 'page');
    await screen.findByRole('button', { name: /Show One/ });
  });
});

describe('ShellScreen avatar menu', () => {
  async function openMenu() {
    for (let i = 0; i < 7; i++) await pressKey(KEY.right);
    expect(avatar()).toHaveFocus();
    await pressKey(KEY.enter);
    await screen.findByTestId('avatar-menu');
  }

  it('opens on OK with the focus trapped inside, and Back closes it onto the avatar', async () => {
    serve();
    // Walking to the avatar passes the tabs; their pending switch must not run during the test.
    setup();
    await ready();
    await openMenu();
    const items = screen.getAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual([
      'Switch profile',
      'Profile at launchEvery time',
      'Settings',
      'Switch server',
      'Sign out',
    ]);
    await waitFor(() => expect(items[0]).toHaveFocus());
    // Arrow keys cannot leave the menu.
    await pressKey(KEY.up);
    expect(items[0]).toHaveFocus();
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    expect(items[4]).toHaveFocus();
    await pressKey(KEY.down);
    await pressKey(KEY.right);
    expect(items[4]).toHaveFocus();
    await pressKey(KEY.back);
    await waitFor(() => expect(screen.queryByTestId('avatar-menu')).not.toBeInTheDocument());
    expect(avatar()).toHaveFocus();
    await restoreDelayPassed();
    expect(avatar()).toHaveFocus();
    // Back closed the menu only: no exit popup, the shell is as it was.
    expect(screen.queryByTestId('exit-dialog')).not.toBeInTheDocument();
    expect(shown()).toBe('home');
  });

  it('marks the open menu as one that keeps the focus, for the reachability audit', async () => {
    serve();
    setup();
    await ready();
    await openMenu();
    expect(screen.getByTestId('avatar-menu')).toHaveAttribute('data-focus-trap');
  });

  it('Settings opens the settings screen', async () => {
    serve();
    const { onOpenSettings } = setup();
    await ready();
    await openMenu();
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    expect(screen.getByRole('menuitem', { name: 'Settings' })).toHaveFocus();
    await pressKey(KEY.enter);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('names the profile and the server in its header', async () => {
    serve({ branding: branding({ server_name: 'Movie Barn' }) });
    setup();
    await ready();
    await openMenu();
    const menu = screen.getByTestId('avatar-menu');
    expect(menu).toHaveTextContent('Alex');
    await waitFor(() => expect(menu).toHaveTextContent('Movie Barn'));
  });

  it('Switch profile calls the profile list handler', async () => {
    serve();
    const { onSwitchProfile, onSwitchServer } = setup();
    await ready();
    await openMenu();
    await pressKey(KEY.enter);
    expect(onSwitchProfile).toHaveBeenCalledTimes(1);
    expect(onSwitchServer).not.toHaveBeenCalled();
  });

  it('Switch server calls the server handler and leaves the session alone', async () => {
    const calls = serve();
    const { onSwitchServer, session } = setup();
    await ready();
    await openMenu();
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    await pressKey(KEY.enter);
    expect(onSwitchServer).toHaveBeenCalledTimes(1);
    expect(session.get()).not.toBeNull();
    expect(calls.logout).toHaveLength(0);
  });

  async function askSignOut() {
    await ready();
    await openMenu();
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    await pressKey(KEY.enter);
    await screen.findByTestId('signout-dialog');
  }

  it('Sign out asks first, names the server, and has Cancel focused', async () => {
    const calls = serve({ branding: branding({ server_name: 'Movie Barn' }) });
    const { session } = setup();
    await askSignOut();
    await waitFor(() =>
      expect(screen.getByRole('dialog')).toHaveTextContent('Sign out of Movie Barn?'),
    );
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus());
    expect(session.get()).not.toBeNull();
    expect(calls.logout).toHaveLength(0);
  });

  it('Cancel keeps the session and sends no logout; the menu stays open', async () => {
    const calls = serve();
    const { session } = setup();
    await askSignOut();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByTestId('signout-dialog')).not.toBeInTheDocument());
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(screen.getByTestId('avatar-menu')).toBeInTheDocument();
    expect(session.get()).not.toBeNull();
    expect(calls.logout).toHaveLength(0);
  });

  it('Back closes the dialog first, then the menu, and keeps the session', async () => {
    const calls = serve();
    const { session } = setup();
    await askSignOut();
    await pressKey(KEY.back);
    await waitFor(() => expect(screen.queryByTestId('signout-dialog')).not.toBeInTheDocument());
    expect(screen.getByTestId('avatar-menu')).toBeInTheDocument();
    expect(screen.queryByTestId('exit-dialog')).not.toBeInTheDocument();
    // The focus stays on the menu's entry, not on the tab bar behind the open menu.
    await restoreDelayPassed();
    expect(screen.getByRole('menuitem', { name: 'Sign out' })).toHaveFocus();
    await pressKey(KEY.back);
    await waitFor(() => expect(screen.queryByTestId('avatar-menu')).not.toBeInTheDocument());
    expect(session.get()).not.toBeNull();
    expect(calls.logout).toHaveLength(0);
  });

  it('confirming calls logout with the token and clears the session', async () => {
    const calls = serve();
    const { session } = setup();
    await askSignOut();
    fireEvent.click(
      within(screen.getByTestId('signout-dialog')).getByRole('button', { name: 'Sign out' }),
    );
    await waitFor(() => expect(session.get()).toBeNull());
    expect(calls.logout).toEqual(['Bearer a']);
  });

  it('a click outside the menu closes it onto the avatar', async () => {
    serve();
    setup();
    await ready();
    await openMenu();
    fireEvent.click(document.querySelector('.menu-backdrop')!);
    expect(screen.queryByTestId('avatar-menu')).not.toBeInTheDocument();
    await restoreDelayPassed();
    expect(avatar()).toHaveFocus();
  });
});

describe('ShellScreen menu of a tab', () => {
  it.each([
    ['Back', () => pressKey(KEY.back)],
    ['a click beside it', async () => fireEvent.click(document.querySelector('.menu-backdrop')!)],
  ])('closes with %s onto its tab', async (_, close) => {
    serve();
    setup();
    await ready();
    fireEvent.click(tab('Discover'));
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'For You' })).toHaveFocus());
    await close();
    expect(screen.queryByRole('menu')).toBeNull();
    await restoreDelayPassed();
    expect(tab('Discover')).toHaveFocus();
  });

  it('opens on the page shown last, and Up from either page lands on the tab', async () => {
    serve();
    serveForYou(server);
    server.use(http.get(`${BASE_URL}/api/v2/calendar`, () => HttpResponse.json({ events: [] })));
    setup();
    await ready();
    for (const [name, id] of [
      ['For You', 'forYou'],
      ['Calendar', 'calendar'],
    ] as const) {
      await pickFromGroup('Discover', name);
      const page = await screen.findByTestId(`tab-${id}`);
      await restoreDelayPassed();
      await move(KEY.down);
      expect(page).toContainElement(document.activeElement as HTMLElement);
      while (page.contains(document.activeElement)) await move(KEY.up);
      expect(tab('Discover')).toHaveFocus();
      await pressKey(KEY.enter);
      await waitFor(() => expect(screen.getByRole('menuitem', { name })).toHaveFocus());
      await pressKey(KEY.back);
    }
  });
});

describe('ShellScreen kids profile', () => {
  async function openMenu() {
    for (let i = 0; i < 7; i++) await pressKey(KEY.right);
    await pressKey(KEY.enter);
    await screen.findByTestId('avatar-menu');
  }

  it('offers no Switch server and no Sign out in a kids profile, but Switch profile stays', async () => {
    serve({ profiles: [profile({ id: 'p1', name: 'Mia', is_child: true, is_primary: false })] });
    setup();
    await ready();
    await waitFor(() => expect(avatar()).toHaveAccessibleName('Profile menu for Mia'));
    await openMenu();
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual([
      'Switch profile',
      'Profile at launchEvery time',
      'Settings',
    ]);
    expect(screen.queryByRole('menuitem', { name: 'Switch server' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Sign out' })).not.toBeInTheDocument();
    expect(screen.getByTestId('menu-profile')).toHaveTextContent('Mia');
  });

  it('shows Switch server and Sign out in a profile that is not a kids profile', async () => {
    serve({ profiles: [profile({ id: 'p1', name: 'Alex', is_child: false })] });
    setup();
    await ready();
    await waitFor(() => expect(avatar()).toHaveAccessibleName('Profile menu for Alex'));
    await openMenu();
    expect(screen.getByRole('menuitem', { name: 'Switch server' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument();
  });

  it('holds back Switch server and Sign out until the profile is known', async () => {
    serve();
    server.use(
      http.get(`${BASE_URL}/api/v2/profiles`, async () => {
        await new Promise((resolve) => setTimeout(resolve, 400));
        return HttpResponse.json(
          profileCollection([profile({ id: 'p1', name: 'Mia', is_child: true })]),
        );
      }),
    );
    setup();
    await ready();
    await openMenu();
    expect(screen.queryByRole('menuitem', { name: 'Sign out' })).not.toBeInTheDocument();
  });
});

describe('ShellScreen profile at launch', () => {
  async function openMenu() {
    for (let i = 0; i < 7; i++) await pressKey(KEY.right);
    await pressKey(KEY.enter);
    await screen.findByTestId('avatar-menu');
  }
  const optionNames = () => screen.getAllByRole('menuitemradio').map((i) => i.textContent);

  it('shows the current mode in the menu entry', async () => {
    serve();
    setup({ launchMode: 'hour' });
    await ready();
    await openMenu();
    expect(screen.getByTestId('launch-value')).toHaveTextContent('After 1 hour');
  });

  it('opens a chooser with the four options and marks the current one', async () => {
    serve();
    setup({ launchMode: 'halfday' });
    await ready();
    await openMenu();
    await pressKey(KEY.down);
    await pressKey(KEY.enter);
    expect(optionNames()).toEqual(['Automatic', 'Every time', 'After 1 hour', 'After 12 hours✓']);
    const radios = screen.getAllByRole('menuitemradio');
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual([
      'false',
      'false',
      'false',
      'true',
    ]);
    // The focus starts on the current option.
    await waitFor(() => expect(radios[3]).toHaveFocus());
  });

  it('marks the menu as one that keeps the focus in the chooser too', async () => {
    serve();
    setup();
    await ready();
    await openMenu();
    await pressKey(KEY.down);
    await pressKey(KEY.enter);
    await screen.findAllByRole('menuitemradio');
    expect(screen.getByTestId('avatar-menu')).toHaveAttribute('data-focus-trap');
  });

  it('Back in the chooser returns to the menu on its entry; Back again closes the menu', async () => {
    serve();
    setup();
    await ready();
    await openMenu();
    await pressKey(KEY.down);
    await pressKey(KEY.enter);
    await screen.findAllByRole('menuitemradio');
    await pressKey(KEY.back);
    await waitFor(() => expect(screen.queryAllByRole('menuitemradio')).toHaveLength(0));
    expect(screen.getByTestId('avatar-menu')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('menuitem', { name: /Profile at launch/ })).toHaveFocus(),
    );
    await pressKey(KEY.back);
    await waitFor(() => expect(screen.queryByTestId('avatar-menu')).not.toBeInTheDocument());
  });

  it('choosing an option reports it and returns to the menu', async () => {
    serve();
    const { onLaunchMode } = setup();
    await ready();
    await openMenu();
    await pressKey(KEY.down);
    await pressKey(KEY.enter);
    await screen.findAllByRole('menuitemradio');
    await waitFor(() =>
      expect(screen.getByRole('menuitemradio', { name: /Every time/ })).toHaveFocus(),
    );
    await pressKey(KEY.up);
    expect(screen.getByRole('menuitemradio', { name: /Automatic/ })).toHaveFocus();
    await pressKey(KEY.enter);
    expect(onLaunchMode).toHaveBeenCalledWith('automatic');
    await waitFor(() => expect(screen.queryAllByRole('menuitemradio')).toHaveLength(0));
    expect(screen.getByTestId('avatar-menu')).toBeInTheDocument();
  });

  it('a kids profile can still reach the chooser', async () => {
    serve({ profiles: [profile({ id: 'p1', name: 'Mia', is_child: true })] });
    setup();
    await ready();
    await waitFor(() => expect(avatar()).toHaveAccessibleName('Profile menu for Mia'));
    await openMenu();
    await pressKey(KEY.down);
    await pressKey(KEY.enter);
    expect(optionNames()).toHaveLength(4);
  });
});

describe('ShellScreen automatic-profile offer', () => {
  it('asks "Open {name} automatically next time?" with Yes focused', async () => {
    serve();
    const onAnswer = vi.fn();
    setup({ offer: { name: 'Alex', onAnswer } });
    const dialog = await screen.findByTestId('launch-offer');
    expect(dialog).toHaveTextContent('Open Alex automatically next time?');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Yes' })).toHaveFocus());
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it('Yes answers true and No answers false', async () => {
    serve();
    const yes = vi.fn();
    const first = setup({ offer: { name: 'Alex', onAnswer: yes } });
    await screen.findByTestId('launch-offer');
    fireEvent.click(screen.getByRole('button', { name: 'Yes' }));
    expect(yes).toHaveBeenCalledWith(true);
    first.unmount();

    const no = vi.fn();
    setup({ offer: { name: 'Alex', onAnswer: no } });
    await screen.findByTestId('launch-offer');
    fireEvent.click(screen.getByRole('button', { name: 'No' }));
    expect(no).toHaveBeenCalledWith(false);
  });

  it('Back answers No, and the arrow keys cannot leave the dialog', async () => {
    serve();
    const onAnswer = vi.fn();
    setup({ offer: { name: 'Alex', onAnswer } });
    await screen.findByTestId('launch-offer');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Yes' })).toHaveFocus());
    await pressKey(KEY.up);
    await pressKey(KEY.left);
    expect(screen.getByRole('button', { name: 'Yes' })).toHaveFocus();
    await pressKey(KEY.back);
    expect(onAnswer).toHaveBeenCalledWith(false);
    expect(screen.queryByTestId('exit-dialog')).not.toBeInTheDocument();
  });

  it('shows no dialog without an offer', async () => {
    serve();
    setup();
    await ready();
    expect(screen.queryByTestId('launch-offer')).not.toBeInTheDocument();
  });
});

describe('ShellScreen branding', () => {
  it('shows the server mark and name from the branding', async () => {
    serve({
      branding: branding({
        server_name: 'Movie Barn',
        mark_url: '/api/v2/branding/assets/mark?v=1',
      }),
    });
    setup();
    await ready();
    await waitFor(() => expect(screen.getByTestId('server-name')).toHaveTextContent('Movie Barn'));
    expect(screen.getByTestId('server-mark')).toHaveAttribute(
      'src',
      `${BASE_URL}/api/v2/branding/assets/mark?v=1`,
    );
  });

  it('falls back to the host and a neutral initial badge without branding', async () => {
    serve({ branding: 'fail' });
    setup();
    await ready();
    expect(screen.getByTestId('server-name')).toHaveTextContent('silo.example.test');
    expect(screen.getByTestId('server-badge')).toHaveTextContent('S');
    expect(screen.queryByTestId('server-mark')).not.toBeInTheDocument();
  });

  it('falls back to the badge when the mark cannot be loaded', async () => {
    serve({ branding: branding({ server_name: 'Movie Barn', mark_url: '/broken.png' }) });
    setup();
    await ready();
    const mark = await screen.findByTestId('server-mark');
    fireEvent.error(mark);
    expect(screen.queryByTestId('server-mark')).not.toBeInTheDocument();
    expect(screen.getByTestId('server-badge')).toHaveTextContent('M');
  });
});

describe('ShellScreen search', () => {
  async function openSearch() {
    await ready();
    await goToTab(KEY.left, 1, 'search');
  }

  it('OK on the magnifier opens the search and marks the magnifier, not a tab, as selected', async () => {
    serve();
    serveSearch(server, { capabilities: {} });
    setup();
    await ready();
    expect(tab('Search')).not.toHaveAttribute('aria-current');
    expect(tab('Search')).toHaveAttribute('data-selected', 'false');
    await move(KEY.left);
    expect(tab('Search')).toHaveFocus();
    // The focus alone opens nothing.
    expect(shown()).toBe('home');
    await pressKey(KEY.enter);
    await waitFor(() => expect(shown()).toBe('search'));
    expect(tab('Search')).toHaveAttribute('aria-current', 'page');
    expect(tab('Search')).toHaveAttribute('data-selected', 'true');
    expect(tab('Home')).not.toHaveAttribute('aria-current');
    expect(tab('Search')).toHaveFocus();
  });

  it('a click on the magnifier opens the search', async () => {
    serve();
    serveSearch(server, { capabilities: {} });
    setup();
    await ready();
    await act(async () => void fireEvent.click(tab('Search')));
    expect(shown()).toBe('search');
  });

  it('Down from the magnifier enters the content that is shown, and Up from there lands on the selected tab', async () => {
    serve();
    setup();
    await ready();
    await move(KEY.left);
    expect(tab('Search')).toHaveFocus();
    await move(KEY.down);
    expect(screen.getByRole('button', { name: /Home One/ })).toHaveFocus();
    await move(KEY.up);
    expect(tab('Home')).toHaveFocus();
  });

  it('is still shown, with the magnifier selected and focused, when the shell comes back from another screen', async () => {
    serve();
    serveSearch(server, { capabilities: {} });
    const memory = new ShellMemory();
    memory.selectTab('search');
    setup({ memory });
    await waitFor(() => expect(tab('Search')).toHaveFocus());
    expect(shown()).toBe('search');
    expect(tab('Search')).toHaveAttribute('aria-current', 'page');
  });

  it('Back on the magnifier goes to Home, without the exit popup', async () => {
    serve();
    serveSearch(server, { capabilities: {} });
    setup();
    await openSearch();
    await pressKey(KEY.back);
    await waitFor(() => expect(shown()).toBe('home'));
    expect(tab('Home')).toHaveFocus();
    expect(screen.queryByTestId('exit-dialog')).not.toBeInTheDocument();
  });

  it('shows the keyboard and the hint', async () => {
    serve();
    serveSearch(server, { capabilities: {} });
    setup();
    await openSearch();
    expect(screen.getByTestId('search-keyboard')).toBeInTheDocument();
    expect(await screen.findByText('Search Test Server')).toBeInTheDocument();
  });

  it('Down from the magnifier lands on "a" the first time and on the last key used later', async () => {
    serve();
    serveSearch(server, { capabilities: {} });
    setup();
    await openSearch();
    await pressKey(KEY.down);
    await waitFor(() => expect(getCurrentFocusKey()).toBe('osk:a'));
    await pressKey(KEY.down);
    await pressKey(KEY.right);
    await waitFor(() => expect(getCurrentFocusKey()).toBe('osk:i'));
    await pressKey(KEY.up);
    await pressKey(KEY.up);
    await waitFor(() => expect(tab('Search')).toHaveFocus());
    await pressKey(KEY.down);
    // The last key used: the second Up started on "b".
    await waitFor(() => expect(getCurrentFocusKey()).toBe('osk:b'));
  });

  it('opens on the last key of the memory when the tab is shown again', async () => {
    serve();
    serveSearch(server, { capabilities: {} });
    const memory = new ShellMemory();
    memory.search.rememberKey('x');
    setup({ memory });
    await openSearch();
    await pressKey(KEY.down);
    await waitFor(() => expect(getCurrentFocusKey()).toBe('osk:x'));
  });

  it('Down lands on the keyboard even when the focus was last in the results', async () => {
    serve();
    serveSearch(server, { capabilities: {}, titles: () => matches('Title', 3) });
    setup();
    await openSearch();
    await pressKey(KEY.down);
    fireEvent.click(screen.getByTestId('osk-s'));
    await screen.findAllByText('Title 1');
    await act(async () => void (await setFocus('gcard:search:title-1')));
    await pressKey(KEY.back);
    await waitFor(() => expect(getCurrentFocusKey()).toMatch(/^osk:/));
    await act(async () => void (await setFocus('shell-tab-search')));
    await pressKey(KEY.down);
    await waitFor(() => expect(getCurrentFocusKey()).toMatch(/^osk:/));
  });

  it('Back from the results goes to the keyboard, from the keyboard to the tab bar', async () => {
    serve();
    serveSearch(server, { capabilities: {}, titles: () => matches('Title', 3) });
    setup();
    await openSearch();
    await pressKey(KEY.down);
    fireEvent.click(screen.getByTestId('osk-s'));
    await screen.findAllByText('Title 1');
    await act(async () => void (await setFocus('gcard:search:title-2')));
    await pressKey(KEY.back);
    await waitFor(() => expect(getCurrentFocusKey()).toMatch(/^osk:/));
    await pressKey(KEY.back);
    await waitFor(() => expect(tab('Search')).toHaveFocus());
  });

  it('keeps the text in the memory while the shell is away', async () => {
    serve();
    serveSearch(server, { capabilities: {} });
    const memory = new ShellMemory();
    const first = setup({ memory });
    await openSearch();
    await pressKey(KEY.down);
    fireEvent.click(screen.getByTestId('osk-s'));
    fireEvent.click(screen.getByTestId('osk-a'));
    first.unmount();
    expect(memory.search.query).toBe('sa');
    setup({ memory });
    expect(await screen.findByTestId('search-text')).toHaveTextContent('sa');
  });
});

describe('ShellScreen floating top bar', () => {
  const bar = () => screen.getByTestId('topbar');
  const inRowsMode = () => document.querySelector('[data-rows="true"]') !== null;

  it('stays while the content is at its top and leaves with the rows, which move the page up', async () => {
    serve();
    setup();
    await ready();
    expect(bar()).toHaveAttribute('data-hidden', 'false');
    await move(KEY.down);
    await waitFor(() => expect(bar()).toHaveAttribute('data-hidden', 'true'));
    await move(KEY.up);
    expect(tab('Home')).toHaveFocus();
    await waitFor(() => expect(bar()).toHaveAttribute('data-hidden', 'false'));
  });

  it('comes back when a key moves the focus onto it, wherever the content is, and leaves again with it', async () => {
    serve();
    setup();
    await ready();
    await move(KEY.down);
    await move(KEY.down);
    await waitFor(() => expect(bar()).toHaveAttribute('data-hidden', 'true'));
    await move(KEY.back);
    expect(tab('Home')).toHaveFocus();
    expect(bar()).toHaveAttribute('data-hidden', 'false');
    await move(KEY.down);
    await waitFor(() => expect(bar()).toHaveAttribute('data-hidden', 'true'));
  });

  it('is brought back by a pointer in the top edge, and hover on a tab leaves the content where it is', async () => {
    serve();
    setup();
    await ready();
    await move(KEY.down);
    await waitFor(() => expect(bar()).toHaveAttribute('data-hidden', 'true'));
    expect(inRowsMode()).toBe(true);

    await act(async () => {
      fireEvent.mouseMove(screen.getByTestId('topbar-reveal'));
    });
    expect(bar()).toHaveAttribute('data-hidden', 'false');
    expect(screen.queryByTestId('topbar-reveal')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.mouseMove(tab('Movies'));
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
    });
    // The hovered tab has the focus, and the content is still in its rows mode.
    expect(tab('Movies')).toHaveFocus();
    expect(inRowsMode()).toBe(true);

    // The pointer leaves: the focus stays on the tab, but it was the pointer's, so the bar goes
    // once its grace period is over (ShellBar.linger.test.tsx).
    await act(async () => {
      fireEvent.mouseLeave(bar());
    });
    await waitFor(() => expect(bar()).toHaveAttribute('data-hidden', 'true'));
    expect(inRowsMode()).toBe(true);

    // With a tab's menu open it stays, however long the pointer has been gone.
    fireEvent.mouseMove(screen.getByTestId('topbar-reveal'));
    fireEvent.click(tab('Discover'));
    fireEvent.mouseLeave(bar());
    await sleep(BAR_LINGER_MS + 100);
    expect(bar()).toHaveAttribute('data-hidden', 'false');
    expect(tab('Discover')).toHaveAttribute('aria-expanded', 'true');
  });

  it('is not kept by a pointer that only rests on it: mouseenter alone does not count, and a key that moves the focus into the rows hides the bar', async () => {
    serve();
    setup();
    await ready();
    await act(async () => {
      fireEvent.mouseEnter(bar());
    });
    expect(bar()).toHaveAttribute('data-hidden', 'false');
    await move(KEY.down);
    await waitFor(() => expect(bar()).toHaveAttribute('data-hidden', 'true'));
  });

  it('is shown by a pointer moving over the reveal strip, and the next arrow key hides it again once the focus is in the content', async () => {
    serve();
    setup();
    await ready();
    await move(KEY.down);
    await waitFor(() => expect(bar()).toHaveAttribute('data-hidden', 'true'));
    await act(async () => {
      fireEvent.mouseEnter(screen.getByTestId('topbar-reveal'));
    });
    expect(bar()).toHaveAttribute('data-hidden', 'true');
    await act(async () => {
      fireEvent.mouseMove(screen.getByTestId('topbar-reveal'));
    });
    expect(bar()).toHaveAttribute('data-hidden', 'false');
    await move(KEY.down);
    expect(bar()).toHaveAttribute('data-hidden', 'true');
  });
});

describe('Live TV with the grouped top bar', () => {
  type TVCapabilities = components['schemas']['TVCapabilities'];
  const tvPath = BASE_URL + '/api/v2/tv/';
  const says = (state: TVCapabilities['state'], allowed: boolean) => (): Response =>
    HttpResponse.json({ state, allowed } satisfies Partial<TVCapabilities>);
  const refuses = (status: number) => () => problemResponse('refused', status);
  const unreachable = () => HttpResponse.error();

  // The tests skip the minutes of the guide's reads; the clock also runs by itself, for `waitFor`.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'], shouldAdvanceTime: true });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const minutesPass = (minutes: number) => vi.advanceTimersByTime(minutes * 60_000);
  const appComesBack = () =>
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));

  /** The server's answer to what the profile may use of Live TV, and how often it was asked. */
  function serveAccess(answer: () => Response) {
    const access = { answer, reads: 0 };
    server.use(
      http.get(tvPath + 'capabilities', () => {
        access.reads += 1;
        return access.answer();
      }),
    );
    /** Lets something happen that leads to so many reads of the access, and waits for the last. */
    const after = async (queryClient: QueryClient, happens: () => unknown, reads: number) => {
      const expected = access.reads + reads;
      await act(async () => void happens());
      await waitFor(() => expect(access.reads).toBeGreaterThanOrEqual(expected));
      await waitFor(() => expect(queryClient.isFetching({ queryKey: ['tv'] })).toBe(0));
      expect(access.reads).toBe(expected);
    };
    return Object.assign(access, { after });
  }

  it('starts at Home when a remembered Live page is not allowed', async () => {
    serve();
    server.use(http.get(tvPath + 'capabilities', says('available', false)));
    const memory = new ShellMemory();
    memory.selectTab('live');
    setup({ memory });
    await ready();
    expect(shown()).toBe('home');
    expect(screen.queryByRole('button', { name: 'Live' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('tab-live')).not.toBeInTheDocument();
  });

  it.each([
    ['fails', refuses(500), 2],
    ['does not get through', unreachable, 2],
    ['finds no such route', refuses(404), 1],
  ])('shows no Live when the first read %s, until the app comes back', async (_, first, tries) => {
    serve();
    const access = serveAccess(first);
    // The app's own client: it tries a failed read once more, the one of the tests does not.
    const { queryClient } = setup({ queryClient: createQueryClient() });
    await ready();
    await waitFor(() => expect(queryClient.isFetching({ queryKey: ['tv'] })).toBe(0));
    expect(access.reads).toBe(tries);
    expect(screen.queryByRole('button', { name: 'Live' })).not.toBeInTheDocument();
    access.answer = says('available', true);
    await access.after(queryClient, appComesBack, 1);
    expect(tab('Live')).toBeInTheDocument();
  });

  it.each([
    ['access is revoked', says('available', false)],
    ['TV is turned off', says('disabled', true)],
    ['the route is gone', refuses(404)],
  ])('keeps the focus while Live appears and reads fail, and goes Home once %s', async (_, no) => {
    serve();
    serveForYou(server);
    const access = serveAccess(says('available', false));
    let guideFails: (() => Response) | undefined;
    server.use(
      http.get(tvPath + 'guide', ({ request }) => {
        if (guideFails) return guideFails();
        const params = new URL(request.url).searchParams;
        const start = params.get('start')!;
        const end = params.get('end')!;
        return HttpResponse.json({
          start,
          end,
          server_time: start,
          timezone: 'UTC',
          utc_offsets: [],
          items: [
            {
              channel: { id: 'test', name: 'Test Channel', mode: 'live' },
              cells: [
                {
                  start_at: start,
                  end_at: end,
                  status: 'program',
                  program: {
                    id: 'test-show',
                    channel_id: 'test',
                    title: 'Test programme',
                    start_at: start,
                    end_at: end,
                  },
                },
              ],
            },
          ],
        });
      }),
    );
    const { queryClient } = setup();
    await ready();
    fireEvent.click(tab('Discover'));
    const menu = await screen.findByRole('menu', { name: 'Discover' });
    const menuItem = within(menu).getAllByRole('menuitem')[0]!;
    await waitFor(() => expect(menuItem).toHaveFocus());
    access.answer = says('available', true);
    await access.after(queryClient, appComesBack, 1);
    await waitFor(() =>
      expect(
        screen.getByTestId('topbar').querySelector('[data-focus-key=shell-tab-live]'),
      ).toBeInTheDocument(),
    );
    expect(menuItem).toHaveFocus();
    // Nobody asks again while the viewer stays on Home.
    await access.after(queryClient, () => minutesPass(5), 0);
    await pressKey(KEY.back);
    await act(async () => void (await setFocus('shell-tab-live')));
    expect(shown()).toBe('home');
    await pressKey(KEY.enter);
    const cell = await screen.findByRole('button', { name: /^Test programme/ });
    await act(async () => void (await setFocus('live:test:0')));
    expect(cell).toHaveFocus();
    // The guide reads every minute, and one failed read asks for the access once.
    for (const [guide, answer] of [
      [refuses(500), says('available', true)],
      [unreachable, unreachable],
    ] as const) {
      guideFails = guide;
      access.answer = answer;
      await access.after(queryClient, () => minutesPass(1), 1);
      expect(cell).toHaveFocus();
      expect(tab('Live')).toBeInTheDocument();
    }
    guideFails = refuses(404);
    access.answer = no;
    await access.after(queryClient, () => minutesPass(1), 1);
    await waitFor(() => expect(tab('Home')).toHaveFocus());
    expect(screen.queryByTestId('tab-live')).not.toBeInTheDocument();
    expect(shown()).toBe('home');
    // That was an answer: a read that fails now must not bring back the one before it.
    access.answer = refuses(500);
    await access.after(queryClient, appComesBack, 1);
    expect(screen.queryByRole('button', { name: 'Live' })).not.toBeInTheDocument();
  });
});

describe('ShellScreen without a page on the server', () => {
  it.each([
    ['forYou', 'Calendar', 'recommendations', 'recommendations/discover'],
    ['calendar', 'For You', 'calendar', 'calendar'],
  ] as const)(
    'drops the entry %s on a 404 (%s is left), moves a viewer who stands on it to Home, and does not ask again',
    async (id, left, read, path) => {
      serve();
      serveForYou(server);
      let reads = 0;
      server.use(
        http.get(`${BASE_URL}/api/v2/${path}`, () => {
          reads += 1;
          return problemResponse('not_found', 404);
        }),
      );
      const memory = new ShellMemory();
      memory.selectTab(id);
      const { queryClient } = setup({ memory });
      await waitFor(() => expect(tab('Home')).toHaveFocus());
      expect(shown()).toBe('home');
      await act(() => queryClient.invalidateQueries({ queryKey: [read] }));
      expect(reads).toBe(1);
      await pressKey(KEY.left);
      expect(tab('Search')).toHaveFocus();
      fireEvent.click(tab('Discover'));
      const entries = within(await screen.findByRole('menu', { name: 'Discover' }));
      expect(entries.getAllByRole('menuitem').map((e) => e.textContent)).toEqual([left]);
    },
  );

  it('hands the focus of an open menu to the entry that is left, and with the last one closes onto the selected tab', async () => {
    serve();
    serveForYou(server);
    const missing = (path: string) => {
      let answer = () => undefined as void;
      const answered = new Promise<void>((resolve) => (answer = resolve));
      server.use(
        http.get(`${BASE_URL}/api/v2/${path}`, async () => {
          await answered;
          return problemResponse('not_found', 404);
        }),
      );
      return () => act(async () => answer());
    };
    const dropForYou = missing('recommendations/discover');
    const dropCalendar = missing('calendar');
    const memory = new ShellMemory();
    memory.selectTab('movies');
    setup({ memory });
    await waitFor(() => expect(tab('Movies')).toHaveFocus());
    fireEvent.click(tab('Discover'));
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'For You' })).toHaveFocus());
    await dropForYou();
    await waitFor(() => expect(screen.queryByRole('menuitem', { name: 'For You' })).toBeNull());
    await restoreDelayPassed();
    expect(screen.getByRole('menuitem', { name: 'Calendar' })).toHaveFocus();
    await dropCalendar();
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    await restoreDelayPassed();
    expect(tab('Movies')).toHaveFocus();
    // The menu is really closed: Back is the bar's again.
    await pressKey(KEY.back);
    await waitFor(() => expect(tab('Home')).toHaveFocus());
  });

  it('shows no tab whose menu would be empty', async () => {
    serve();
    serveForYou(server, { rows: 404 });
    server.use(http.get(`${BASE_URL}/api/v2/calendar`, () => problemResponse('not_found', 404)));
    setup();
    await ready();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Discover' })).toBeNull());
    expect(tab('Your Stuff')).toBeInTheDocument();
  });

  it.each([
    ['forYou', 'recommendations/discover', 0],
    // Its controls stand without an answer: the focus walks over them to Retry, and waits on them.
    ['calendar', 'calendar', 3],
  ] as const)(
    'keeps the entry %s on any other error, and goes to Home when Retry finds no page',
    async (id, path, downs) => {
      serve();
      serveForYou(server);
      const refuse = (status: number) =>
        server.use(
          http.get(`${BASE_URL}/api/v2/${path}`, () => problemResponse('refused', status)),
        );
      refuse(500);
      const memory = new ShellMemory();
      memory.selectTab(id);
      setup({ memory });
      const retry = await screen.findByRole('button', { name: 'Try again' });
      for (let i = 0; i < downs; i++) await move(KEY.down);
      await waitFor(() => expect(retry).toHaveFocus());
      expect(tab('Discover')).toHaveAttribute('aria-current', 'page');
      refuse(404);
      await pressKey(KEY.enter);
      await waitFor(() => expect(shown()).toBe('home'));
      // With the page, not only once the navigation library restores a lost focus.
      await sleep(0);
      expect(tab('Home')).toHaveFocus();
      await restoreDelayPassed();
      expect(tab('Home')).toHaveFocus();
    },
  );
});
