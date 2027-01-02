import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import type { ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Session } from '../../api/session';
import type { components } from '../../api/generated/schema';
import { account, BASE_URL } from '../../test/apiFixtures';
import { library } from '../../test/flowFixtures';
import { KEY, pressKey } from '../../test/keys';
import { memoryStorage, newQueryClient, renderWithSilo } from '../../test/renderFlow';
import { selectSection } from '../../test/selectSection';
import {
  serveLayeredSettings,
  serveLibraryList,
  serveSettings,
  type SettingsServe,
} from '../../test/settingsFixtures';
import { PROFILE_SETTINGS } from './profileSettings';
import { SettingsScreen } from './SettingsScreen';
import { launchProps } from '../../test/launchFixtures';

type UserLibrary = components['schemas']['UserLibrary'];

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => {
  window.localStorage.clear();
});

const SAVE_FAILED = 'This setting could not be saved. Try again.';
const PROFILE_SCOPE = 'Applies to this profile on all devices';

const signedIn = () => {
  const session = new Session(memoryStorage());
  session.set({
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  return session;
};

interface Open {
  profile?: Record<string, unknown>;
  serve?: SettingsServe;
  libraries?: UserLibrary[] | 'fail';
  libraryGate?: Promise<void> | (() => Promise<void> | undefined);
  queryClient?: QueryClient;
  lang?: 'de' | 'en';
  /** Something rendered next to the screen, such as a page that holds a read. */
  extra?: ReactNode;
  /** Show another section first, so the Home section is not the one on show. */
  firstSection?: string;
}

/** Opens the screen on the Home & Libraries section, against a server with a profile layer. */
async function openSection(options: Open = {}) {
  const list = serveLibraryList(server, {
    libraries: options.libraries,
    gate: options.libraryGate,
  });
  const fake = serveLayeredSettings(server, { profile: options.profile, serve: options.serve });
  const view = renderWithSilo(
    <>
      <SettingsScreen onBack={() => undefined} {...launchProps()} />
      {options.extra}
    </>,
    { lang: options.lang, session: signedIn(), queryClient: options.queryClient },
  );
  const german = options.lang === 'de';
  const name = options.firstSection ?? (german ? 'Start & Mediatheken' : 'Home & Libraries');
  const nav = await screen.findByRole('button', { name });
  await selectSection(nav);
  return { ...fake, list, nav, ...view };
}

const row = (id: string) => screen.getByTestId(id);
const rowBox = (id: string) => row(id).closest('.settings-row')!;
const radio = (id: string, name: string) => within(row(id)).getByRole('radio', { name });
const marked = (id: string) =>
  within(row(id))
    .getAllByRole('radio')
    .filter((pill) => pill.getAttribute('aria-checked') === 'true')
    .map((pill) => pill.textContent);
const labels = (id: string) =>
  within(row(id))
    .getAllByRole('radio')
    .map((pill) => pill.textContent);
const click = (id: string, name: string) => fireEvent.click(radio(id, name));
const failureLines = () => screen.queryAllByText(SAVE_FAILED);
const focusKey = () => document.activeElement?.getAttribute('data-focus-key');
const press = async (...keys: number[]) => {
  for (const key of keys) await pressKey(key);
};
const sections = () =>
  within(screen.getByRole('navigation'))
    .getAllByRole('button')
    .map((button) => button.textContent);
const headings = () =>
  Array.from(document.querySelectorAll('.settings-pane .settings-group')).map(
    (heading) => heading.textContent,
  );
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));

/** Runs `body` with the manifest revision that introduced `key` set to `revision`. */
async function introducedAt(
  key: keyof typeof PROFILE_SETTINGS,
  revision: number,
  body: () => Promise<void>,
) {
  const def = PROFILE_SETTINGS[key] as { introducedIn: number };
  const before = def.introducedIn;
  def.introducedIn = revision;
  try {
    await body();
  } finally {
    def.introducedIn = before;
  }
}

describe('the Home & Libraries section', () => {
  it('sits between Appearance and This TV, titled Home & Libraries', async () => {
    await openSection();
    expect(sections()).toEqual([
      'Playback',
      'Language & Subtitles',
      'Appearance',
      'Home & Libraries',
      'This TV',
      'About Chute',
    ]);
    expect(screen.getByRole('heading', { level: 2, name: 'Home & Libraries' })).toBeInTheDocument();
    expect(screen.getByTestId('settings-pane-home')).toBeInTheDocument();
  });

  it('is called Start & Mediatheken in German', async () => {
    await openSection({ lang: 'de' });
    expect(sections()).toContain('Start & Mediatheken');
    expect(screen.getByRole('heading', { level: 2, name: 'Start & Mediatheken' })).toBeVisible();
  });

  it('has the groups Home and Libraries, in that order', async () => {
    await openSection();
    await screen.findByTestId('settings-libraries-all');
    expect(headings()).toEqual(['Home', 'Libraries']);
  });

  it('has the groups in German', async () => {
    await openSection({ lang: 'de' });
    await screen.findByTestId('settings-libraries-all');
    expect(headings()).toEqual(['Start', 'Mediatheken']);
  });

  it('is gone when the server knows none of its keys', async () => {
    const { calls } = await (async () => {
      const fake = serveLayeredSettings(server, { serve: { manifestRevision: 0 } });
      renderWithSilo(<SettingsScreen onBack={() => undefined} {...launchProps()} />, {
        lang: undefined,
        session: signedIn(),
      });
      await screen.findByRole('button', { name: 'This TV' });
      return fake;
    })();
    await waitFor(() => expect(calls.capabilities).toHaveLength(1));
    await settle();
    expect(sections()).toEqual(['This TV', 'About Chute']);
  });

  it('shows only the rows whose keys the server knows', async () => {
    // Revision 11 knows Next up episodes and the libraries (1), not Hide watched (12) or New episodes first (18).
    await openSection({
      serve: { manifestRevision: 11 },
      profile: { 'ui.next_up_new_releases_first': true },
    });
    await screen.findByTestId('settings-libraries-all');
    expect(screen.queryByTestId('settings-new-episodes-first-reset')).toBeNull();
    expect(screen.getByTestId('settings-next-up-mode')).toBeInTheDocument();
    expect(screen.queryByTestId('settings-hide-watched')).toBeNull();
    expect(screen.queryByTestId('settings-new-episodes-first')).toBeNull();
    cleanup();
    await openSection({ serve: { manifestRevision: 12 } });
    await screen.findByTestId('settings-hide-watched');
    expect(screen.queryByTestId('settings-new-episodes-first')).toBeNull();
    // The list has been read too, so no request is left to land in the next test.
    await screen.findByTestId('settings-libraries-all');
  });

  it('shows no Libraries group when the server does not know the hidden libraries key', async () => {
    await introducedAt('ui.disabled_library_ids', 99, async () => {
      const { list } = await openSection();
      await screen.findByTestId('settings-next-up-mode');
      await settle();
      expect(headings()).toEqual(['Home']);
      expect(screen.queryByTestId('settings-libraries-all')).toBeNull();
      expect(list.requests).toHaveLength(0);
    });
  });

  it('shows no Home group when the server knows only the libraries', async () => {
    const defs = ['ui.next_up_mode', 'ui.next_up_new_releases_first', 'home.hide_watched_items'];
    const before = defs.map(
      (key) =>
        (PROFILE_SETTINGS[key as keyof typeof PROFILE_SETTINGS] as { introducedIn: number })
          .introducedIn,
    );
    for (const key of defs) {
      (
        PROFILE_SETTINGS[key as keyof typeof PROFILE_SETTINGS] as { introducedIn: number }
      ).introducedIn = 99;
    }
    try {
      await openSection();
      await screen.findByTestId('settings-libraries-all');
      expect(headings()).toEqual(['Libraries']);
    } finally {
      defs.forEach((key, index) => {
        (
          PROFILE_SETTINGS[key as keyof typeof PROFILE_SETTINGS] as { introducedIn: number }
        ).introducedIn = before[index]!;
      });
    }
  });

  it('walks down through every row and the controls of a library, with Back on the way', async () => {
    await openSection({
      profile: { 'ui.next_up_mode': 'separate', 'ui.next_up_new_releases_first': true },
    });
    await screen.findByTestId('settings-library-3');
    await waitFor(() => expect(screen.getByTestId('settings-next-up-mode-reset')).toBeVisible());
    const focusedRow = () =>
      document.activeElement?.closest('[data-testid^="settings-"]')?.getAttribute('data-testid');
    await press(KEY.right);
    await waitFor(() => expect(focusedRow()).toBe('settings-next-up-mode'));
    // The first row is entered on its marked pill; Right goes on to the other one and then stays.
    expect(document.activeElement).toHaveTextContent('Separate row');
    await press(KEY.right);
    expect(document.activeElement).toHaveTextContent('Separate row');
    const walked: (string | null | undefined)[] = [focusedRow()];
    for (let i = 0; i < 8; i += 1) {
      await press(KEY.down);
      walked.push(focusedRow());
    }
    expect(walked).toEqual([
      'settings-next-up-mode',
      'settings-next-up-mode-reset',
      'settings-new-episodes-first',
      'settings-new-episodes-first-reset',
      'settings-hide-watched',
      'settings-libraries-all',
      'settings-library-1',
      'settings-library-2',
      'settings-library-3',
    ]);
    // The last row stays.
    await press(KEY.down);
    expect(focusedRow()).toBe('settings-library-3');
    // Back returns to the list.
    await press(KEY.back);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Home & Libraries' })).toHaveFocus(),
    );
  });

  it('reaches the libraries from the last pill row of the Home group, on the button that does something', async () => {
    await openSection();
    await screen.findByTestId('settings-library-3');
    await press(KEY.right);
    await waitFor(() => expect(focusKey()).toBe('settings-next-up-mode-combined'));
    await press(KEY.down, KEY.down);
    expect(focusKey()).toMatch(/^settings-hide-watched-/);
    // Nothing is hidden, so Show all would change nothing and the row is entered on Hide all.
    await press(KEY.down);
    expect(focusKey()).toBe('settings-libraries-all-hide');
    await press(KEY.right);
    expect(focusKey()).toBe('settings-libraries-all-hide');
    await press(KEY.down);
    expect(focusKey()).toBe('settings-library-1-show');
    await press(KEY.down);
    expect(focusKey()).toBe('settings-library-2-show');
  });

  it('enters the first row of the group on Show all once something is hidden', async () => {
    await openSection({ profile: { 'ui.disabled_library_ids': [2] } });
    await screen.findByTestId('settings-library-3');
    await waitFor(() =>
      expect(screen.getByTestId('settings-library-2-state')).toHaveTextContent('Hidden'),
    );
    await press(KEY.right, KEY.down, KEY.down, KEY.down);
    expect(focusKey()).toBe('settings-libraries-all-show');
    await press(KEY.right);
    expect(focusKey()).toBe('settings-libraries-all-hide');
    await press(KEY.left);
    expect(focusKey()).toBe('settings-libraries-all-show');
  });

  it('walks the five controls of a library with Left and Right', async () => {
    await openSection();
    await screen.findByTestId('settings-library-2');
    await press(KEY.right, KEY.down, KEY.down, KEY.down, KEY.down, KEY.down);
    expect(focusKey()).toBe('settings-library-2-show');
    const walked: (string | null | undefined)[] = [focusKey()];
    for (let i = 0; i < 5; i += 1) {
      await press(KEY.right);
      walked.push(focusKey());
    }
    expect(walked).toEqual([
      'settings-library-2-show',
      'settings-library-2-hide',
      'settings-library-2-up',
      'settings-library-2-down',
      'settings-library-2-languages',
      'settings-library-2-languages',
    ]);
    await press(KEY.left, KEY.left, KEY.left, KEY.left);
    expect(focusKey()).toBe('settings-library-2-show');
    // Left past the first control goes back to the list.
    await press(KEY.left);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Home & Libraries' })).toHaveFocus(),
    );
  });

  it('passes over the buttons that would move a library past an end of the list', async () => {
    await openSection();
    await screen.findByTestId('settings-library-3');
    // The first library has no Up to go to, the last one no Down.
    await press(KEY.right, KEY.down, KEY.down, KEY.down, KEY.down);
    expect(focusKey()).toBe('settings-library-1-show');
    await press(KEY.right, KEY.right);
    expect(focusKey()).toBe('settings-library-1-down');
    await press(KEY.left);
    expect(focusKey()).toBe('settings-library-1-hide');
    await press(KEY.down, KEY.down, KEY.right, KEY.right);
    expect(focusKey()).toBe('settings-library-3-up');
    await press(KEY.right);
    expect(focusKey()).toBe('settings-library-3-languages');
  });
});

/** The two rows that show the server's default while nothing is stored, and can go back to it. */
interface ServerDefaultCase {
  id: string;
  key: 'ui.next_up_mode' | 'ui.next_up_new_releases_first';
  title: string;
  hint: string;
  de: { title: string; hint: string; note: string; reset: string };
  pills: string[];
  values: (string | boolean)[];
  /** What the server's default of an administrator marks, as the pill and the written value. */
  defaultValue: string | boolean;
  defaultPill: string;
  otherValue: string | boolean;
  otherPill: string;
}

const SERVER_DEFAULT_ROWS: ServerDefaultCase[] = [
  {
    id: 'settings-next-up-mode',
    key: 'ui.next_up_mode',
    title: 'Next up episodes',
    hint: 'Keeps the next episode of a show you are watching in Continue Watching, or gives them a row of their own.',
    de: {
      title: 'Nächste Folgen',
      hint: 'Lässt die nächste Folge einer Serie, die du schaust, bei „Weiterschauen“ oder gibt ihnen eine eigene Reihe.',
      note: 'Es gilt der Standard des Servers (Eigene Reihe).',
      reset: 'Standard des Servers verwenden',
    },
    pills: ['With Continue Watching', 'Separate row'],
    values: ['combined', 'separate'],
    defaultValue: 'combined',
    defaultPill: 'With Continue Watching',
    otherValue: 'separate',
    otherPill: 'Separate row',
  },
  {
    id: 'settings-new-episodes-first',
    key: 'ui.next_up_new_releases_first',
    title: 'Show new episodes first',
    hint: 'Moves a show you have caught up on to the front of Continue Watching and Next Up when a new episode or season arrives.',
    de: {
      title: 'Neue Folgen zuerst',
      hint: 'Stellt eine Serie, bei der du auf dem Stand bist, in „Weiterschauen“ und „Nächste Folgen“ nach vorn, wenn eine neue Folge oder Staffel kommt.',
      note: 'Es gilt der Standard des Servers (An).',
      reset: 'Standard des Servers verwenden',
    },
    pills: ['On', 'Off'],
    values: [true, false],
    defaultValue: false,
    defaultPill: 'Off',
    otherValue: true,
    otherPill: 'On',
  },
];

describe.each(SERVER_DEFAULT_ROWS)('the row $title', (c) => {
  const notice = () => screen.queryByTestId(`${c.id}-notice`);
  const resetButton = () => screen.queryByTestId(`${c.id}-reset`);
  /** A cached read of a page, held by a mounted component, and how often it was fetched. */
  const fetched = { count: 0 };
  function Page() {
    useQuery({ queryKey: ['page'], queryFn: () => ++fetched.count, staleTime: Infinity });
    return null;
  }

  it('has its title, hint and profile scope line, and its pills in order', async () => {
    await openSection();
    await screen.findByTestId(c.id);
    expect(rowBox(c.id)).toHaveTextContent(c.title);
    expect(rowBox(c.id)).toHaveTextContent(c.hint);
    expect(rowBox(c.id)).toHaveTextContent(PROFILE_SCOPE);
    expect(labels(c.id)).toEqual(c.pills);
  });

  it('has its title, hint and reset text in German', async () => {
    await openSection({ lang: 'de', profile: { [c.key]: c.otherValue } });
    await screen.findByTestId(c.id);
    expect(rowBox(c.id)).toHaveTextContent(c.de.title);
    expect(rowBox(c.id)).toHaveTextContent(c.de.hint);
    await waitFor(() => expect(resetButton()).toHaveTextContent(c.de.reset));
  });

  it.each([
    ['the contract’s default', undefined],
    ['an administrator’s default', c.otherValue],
  ])(
    'marks the server’s default (%s) while nothing is stored, and says so under the hint',
    async (_name, administrator) => {
      const value = administrator ?? c.defaultValue;
      const pill = administrator === undefined ? c.defaultPill : c.otherPill;
      await openSection({ serve: { defaults: { [c.key]: value } } });
      await screen.findByTestId(c.id);
      await waitFor(() => expect(marked(c.id)).toEqual([pill]));
      expect(notice()).toHaveTextContent(`Using the server's default (${pill}).`);
      // Under the hint, before the scope line.
      expect(notice()!.previousElementSibling).toHaveTextContent(c.hint);
      expect(resetButton()).toBeNull();
    },
  );

  it('says the server’s default in German, with the label of the marked pill', async () => {
    await openSection({ lang: 'de', serve: { defaults: { [c.key]: c.otherValue } } });
    await screen.findByTestId(c.id);
    await waitFor(() => expect(notice()).toHaveTextContent(c.de.note));
  });

  it('marks the stored value and shows no note but the reset row for a value of the profile', async () => {
    await openSection({
      profile: { [c.key]: c.otherValue },
      serve: { defaults: { [c.key]: c.defaultValue } },
    });
    await screen.findByTestId(c.id);
    await waitFor(() => expect(marked(c.id)).toEqual([c.otherPill]));
    expect(notice()).toBeNull();
    expect(resetButton()).toBeInTheDocument();
    expect(resetButton()).toHaveTextContent("Use the server's default");
  });

  it('writes a pick at the profile, then shows the stored value, no note and the reset row', async () => {
    const { writes, layers } = await openSection();
    await screen.findByTestId(c.id);
    click(c.id, c.otherPill);
    await waitFor(() => expect(writes.puts).toHaveLength(1));
    expect(writes.puts).toEqual([{ key: c.key, scope: 'profile', value: c.otherValue }]);
    expect(writes.deletes).toEqual([]);
    expect(layers.profile[c.key]).toBe(c.otherValue);
    await waitFor(() => expect(resetButton()).toBeInTheDocument());
    expect(marked(c.id)).toEqual([c.otherPill]);
    expect(notice()).toBeNull();
  });

  it('keeps the shown value and says so under its row when the write fails', async () => {
    const { writes } = await openSection();
    await screen.findByTestId(c.id);
    writes.putStatus = 500;
    click(c.id, c.otherPill);
    const line = await screen.findByText(SAVE_FAILED);
    expect(line.closest('.settings-row')).toBe(rowBox(c.id));
    expect(marked(c.id)).toEqual([c.defaultPill]);
    expect(resetButton()).toBeNull();
    expect(notice()).toBeInTheDocument();
  });

  it('does a second press while a write runs nothing, and disables the reset row', async () => {
    const { writes } = await openSection({ profile: { [c.key]: c.otherValue } });
    await screen.findByTestId(c.id);
    await waitFor(() => expect(resetButton()).toBeInTheDocument());
    let release!: () => void;
    writes.putGate = new Promise<void>((resolve) => (release = resolve));
    click(c.id, c.defaultPill);
    await waitFor(() => expect(writes.puts).toHaveLength(1));
    expect(row(c.id)).toHaveAttribute('aria-busy', 'true');
    expect(resetButton()).toHaveAttribute('aria-disabled', 'true');
    click(c.id, c.otherPill);
    fireEvent.click(resetButton()!);
    await settle();
    expect(writes.puts).toHaveLength(1);
    expect(writes.deletes).toEqual([]);
    await act(async () => release());
    await waitFor(() => expect(row(c.id)).toHaveAttribute('aria-busy', 'false'));
  });

  describe('use the server’s default', () => {
    it('deletes the value at the profile, reads the values again and brings back the note', async () => {
      const { writes, layers, calls } = await openSection({
        profile: { [c.key]: c.otherValue },
        serve: { defaults: { [c.key]: c.defaultValue } },
      });
      await screen.findByTestId(c.id);
      await waitFor(() => expect(resetButton()).toBeInTheDocument());
      const reads = calls.effective.length;
      fireEvent.click(resetButton()!);
      await waitFor(() => expect(resetButton()).toBeNull());
      expect(writes.deletes).toEqual([{ key: c.key, scope: 'profile' }]);
      expect(writes.puts).toEqual([]);
      expect(layers.profile[c.key]).toBeUndefined();
      expect(calls.effective.length).toBeGreaterThan(reads);
      expect(marked(c.id)).toEqual([c.defaultPill]);
      expect(notice()).toHaveTextContent(`Using the server's default (${c.defaultPill}).`);
    });

    it('counts a 404 as done', async () => {
      const { layers, sync } = await openSection({ profile: { [c.key]: c.otherValue } });
      await screen.findByTestId(c.id);
      await waitFor(() => expect(resetButton()).toBeInTheDocument());
      // Another device removed the value meanwhile: the server has nothing to delete.
      delete layers.profile[c.key];
      sync();
      fireEvent.click(resetButton()!);
      await waitFor(() => expect(resetButton()).toBeNull());
      expect(failureLines()).toHaveLength(0);
    });

    it('says so under the reset row and keeps it when the delete fails', async () => {
      const { writes } = await openSection({ profile: { [c.key]: c.otherValue } });
      await screen.findByTestId(c.id);
      await waitFor(() => expect(resetButton()).toBeInTheDocument());
      writes.deleteStatus = 500;
      fireEvent.click(resetButton()!);
      const line = await screen.findByText(SAVE_FAILED);
      expect(line.closest('.settings-row')).toBe(resetButton()!.closest('.settings-row'));
      expect(resetButton()).toBeInTheDocument();
      expect(marked(c.id)).toEqual([c.otherPill]);
      expect(failureLines()).toHaveLength(1);
    });

    it('sits directly under its setting’s row', async () => {
      await openSection({ profile: { [c.key]: c.otherValue } });
      await screen.findByTestId(c.id);
      await waitFor(() => expect(resetButton()).toBeInTheDocument());
      expect(rowBox(c.id).nextElementSibling).toBe(resetButton()!.closest('.settings-row'));
    });

    it('moves the focus to its setting’s row when it goes while it holds the focus', async () => {
      await openSection({ profile: { [c.key]: c.otherValue } });
      await screen.findByTestId(c.id);
      await waitFor(() => expect(resetButton()).toBeInTheDocument());
      await press(KEY.right);
      // Down walks to the reset row; the second setting's row is below the first one's.
      for (let i = 0; i < 3 && document.activeElement !== resetButton(); i += 1) {
        await press(KEY.down);
      }
      await waitFor(() => expect(resetButton()).toHaveFocus());
      await press(KEY.enter);
      await waitFor(() => expect(resetButton()).toBeNull());
      await waitFor(() =>
        expect(row(c.id)).toContainElement(document.activeElement as HTMLElement),
      );
    });

    it('leaves the focus alone when it goes while the focus is elsewhere', async () => {
      const { nav } = await openSection({ profile: { [c.key]: c.otherValue } });
      await screen.findByTestId(c.id);
      await waitFor(() => expect(resetButton()).toBeInTheDocument());
      await waitFor(() => expect(nav).toHaveFocus());
      fireEvent.click(resetButton()!);
      await waitFor(() => expect(resetButton()).toBeNull());
      expect(nav).toHaveFocus();
    });
  });

  describe('the pages follow the written value', () => {
    const open = (profile?: Record<string, unknown>) => openSection({ profile, extra: <Page /> });

    it('are read again after a pick, and after a reset', async () => {
      fetched.count = 0;
      await open();
      await screen.findByTestId(c.id);
      await waitFor(() => expect(fetched.count).toBe(1));
      click(c.id, c.otherPill);
      await waitFor(() => expect(fetched.count).toBe(2));
      await waitFor(() => expect(resetButton()).toBeInTheDocument());
      fireEvent.click(resetButton()!);
      await waitFor(() => expect(fetched.count).toBe(3));
    });

    it('are not read again after a pick or a reset that failed', async () => {
      fetched.count = 0;
      const { writes } = await open({ [c.key]: c.otherValue });
      await screen.findByTestId(c.id);
      await waitFor(() => expect(fetched.count).toBe(1));
      await waitFor(() => expect(resetButton()).toBeInTheDocument());
      writes.putStatus = 500;
      writes.deleteStatus = 500;
      click(c.id, c.defaultPill);
      await screen.findByText(SAVE_FAILED);
      fireEvent.click(resetButton()!);
      await waitFor(() => expect(writes.deletes).toHaveLength(1));
      await settle();
      expect(fetched.count).toBe(1);
    });
  });
});

describe('the row Hide watched items', () => {
  const id = 'settings-hide-watched';
  const fetched = { count: 0 };
  function Page() {
    useQuery({ queryKey: ['page'], queryFn: () => ++fetched.count, staleTime: Infinity });
    return null;
  }

  it('has its title, hint, profile scope line and On and Off pills', async () => {
    await openSection();
    await screen.findByTestId(id);
    expect(rowBox(id)).toHaveTextContent('Hide watched items');
    expect(rowBox(id)).toHaveTextContent(
      'Removes titles you have finished from Home’s ordinary rows. The banner and the rows of your watch history keep them.'.replace(
        '’',
        "'",
      ),
    );
    expect(rowBox(id)).toHaveTextContent(PROFILE_SCOPE);
    expect(labels(id)).toEqual(['On', 'Off']);
  });

  it('has its title and hint in German', async () => {
    await openSection({ lang: 'de' });
    await screen.findByTestId(id);
    expect(rowBox(id)).toHaveTextContent('Gesehenes ausblenden');
    expect(rowBox(id)).toHaveTextContent(
      'Nimmt fertig gesehene Titel aus den gewöhnlichen Reihen von Home. Das Banner und die Reihen deines Verlaufs behalten sie.',
    );
  });

  it('marks Off while nothing is stored, and has no note and no reset row', async () => {
    await openSection();
    await screen.findByTestId(id);
    expect(marked(id)).toEqual(['Off']);
    expect(screen.queryByTestId(`${id}-notice`)).toBeNull();
    expect(screen.queryByTestId(`${id}-reset`)).toBeNull();
  });

  it('marks a stored On, and still has no note and no reset row', async () => {
    await openSection({ profile: { 'home.hide_watched_items': true } });
    await screen.findByTestId(id);
    await waitFor(() => expect(marked(id)).toEqual(['On']));
    expect(screen.queryByTestId(`${id}-notice`)).toBeNull();
    expect(screen.queryByTestId(`${id}-reset`)).toBeNull();
  });

  it('writes the picked value at the profile, without a delete, and marks it', async () => {
    const { writes } = await openSection();
    await screen.findByTestId(id);
    click(id, 'On');
    await waitFor(() => expect(marked(id)).toEqual(['On']));
    expect(writes.puts).toEqual([
      { key: 'home.hide_watched_items', scope: 'profile', value: true },
    ]);
    expect(writes.deletes).toEqual([]);
  });

  it('keeps the shown value and says so when the write fails', async () => {
    const { writes } = await openSection();
    await screen.findByTestId(id);
    writes.putStatus = 500;
    click(id, 'On');
    const line = await screen.findByText(SAVE_FAILED);
    expect(line.closest('.settings-row')).toBe(rowBox(id));
    expect(marked(id)).toEqual(['Off']);
  });

  it('reads the pages again after a write, and not after one that failed', async () => {
    fetched.count = 0;
    const { writes } = await openSection({ extra: <Page /> });
    await screen.findByTestId(id);
    await waitFor(() => expect(fetched.count).toBe(1));
    writes.putStatus = 500;
    click(id, 'On');
    await screen.findByText(SAVE_FAILED);
    await settle();
    expect(fetched.count).toBe(1);
    writes.putStatus = 200;
    click(id, 'On');
    await waitFor(() => expect(fetched.count).toBe(2));
  });
});

const lib = (id: string, name: string, type = 'movies') =>
  library({ id, name, type, sort_order: Number(id) });
const THREE = [lib('1', 'Movies'), lib('2', 'More Movies'), lib('3', 'Shows', 'series')];

describe('the Libraries group', () => {
  const summary = () => screen.getByTestId('settings-libraries-summary').textContent;
  const names = () =>
    Array.from(document.querySelectorAll('[data-testid^="settings-library-"][role="group"]')).map(
      (group) => group.getAttribute('data-testid'),
    );
  const state = (id: string) => screen.getByTestId(`settings-library-${id}-state`).textContent;
  const button = (key: string) => document.querySelector<HTMLElement>(`[data-focus-key="${key}"]`)!;
  const orderIds = (writes: { puts: { key: string; value: unknown }[] }) =>
    writes.puts.filter((put) => put.key === 'ui.library_order').map((put) => put.value);

  describe('the list', () => {
    it('is asked for with include_hidden once the section is selected, not when the focus passes it', async () => {
      const { list } = await openSection({ firstSection: 'Playback' });
      await press(KEY.down, KEY.down, KEY.down);
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Home & Libraries' })).toHaveFocus(),
      );
      await press(KEY.down);
      await settle();
      expect(list.requests).toHaveLength(0);
      await selectSection(screen.getByRole('button', { name: 'Home & Libraries' }));
      await screen.findByTestId('settings-libraries-all');
      expect(list.requests).toHaveLength(1);
      expect(new URL(list.requests[0]!.url).searchParams.get('include_hidden')).toBe('true');
    });

    it('lists every library in the server’s order, hidden ones included', async () => {
      await openSection({ profile: { 'ui.disabled_library_ids': [2] } });
      await screen.findByTestId('settings-library-3');
      expect(names()).toEqual(['settings-library-1', 'settings-library-2', 'settings-library-3']);
      expect(screen.getByTestId('settings-library-2')).toBeInTheDocument();
    });

    it('lists them in the profile’s order, with the libraries it does not name after those', async () => {
      await openSection({ profile: { 'ui.library_order': [3, 99, 2] } });
      await screen.findByTestId('settings-library-3');
      expect(names()).toEqual(['settings-library-3', 'settings-library-2', 'settings-library-1']);
    });

    it('shows each library’s name, its state line, the marked pill and the arrows’ labels', async () => {
      await openSection({ profile: { 'ui.disabled_library_ids': [2] } });
      await screen.findByTestId('settings-library-3');
      const box = rowBox('settings-library-1');
      expect(box).toHaveTextContent('Movies');
      expect(state('1')).toBe('Shown');
      expect(state('2')).toBe('Hidden');
      expect(labels('settings-library-1')).toEqual(['Show', 'Hide']);
      expect(marked('settings-library-1')).toEqual(['Show']);
      await waitFor(() => expect(marked('settings-library-2')).toEqual(['Hide']));
      expect(rowBox('settings-library-2')).toHaveTextContent('More Movies');
      expect(
        within(row('settings-library-2')).getByRole('button', { name: 'Move More Movies up' }),
      ).toBeInTheDocument();
      expect(
        within(row('settings-library-2')).getByRole('button', { name: 'Move More Movies down' }),
      ).toBeInTheDocument();
    });

    it('has its texts in German', async () => {
      await openSection({ lang: 'de', profile: { 'ui.disabled_library_ids': [2] } });
      await screen.findByTestId('settings-library-3');
      expect(summary()).toBe('2 von 3 Mediatheken sichtbar');
      expect(state('1')).toBe('Sichtbar');
      await waitFor(() => expect(state('2')).toBe('Ausgeblendet'));
      expect(labels('settings-library-1')).toEqual(['Zeigen', 'Ausblenden']);
      expect(
        within(row('settings-library-1')).getByRole('button', { name: 'Movies nach oben' }),
      ).toBeInTheDocument();
      expect(
        within(row('settings-library-1')).getByRole('button', { name: 'Movies nach unten' }),
      ).toBeInTheDocument();
      expect(
        within(row('settings-libraries-all'))
          .getAllByRole('button')
          .map((b) => b.textContent),
      ).toEqual(['Alle zeigen', 'Alle ausblenden']);
    });

    it('shows a skeleton of three rows while the list loads', async () => {
      let release!: () => void;
      await openSection({ libraryGate: new Promise<void>((resolve) => (release = resolve)) });
      await waitFor(() =>
        expect(screen.getAllByTestId('settings-library-skeleton')).toHaveLength(3),
      );
      expect(screen.queryByTestId('settings-libraries-all')).toBeNull();
      await act(async () => release());
      await screen.findByTestId('settings-libraries-all');
      expect(screen.queryAllByTestId('settings-library-skeleton')).toHaveLength(0);
    });

    it('says that no libraries are available', async () => {
      await openSection({ libraries: [] });
      expect(await screen.findByTestId('settings-libraries-none')).toHaveTextContent(
        'No libraries are available for this profile.',
      );
      expect(screen.queryByTestId('settings-libraries-all')).toBeNull();
    });

    it('says so in German when there is none', async () => {
      await openSection({ libraries: [], lang: 'de' });
      expect(await screen.findByTestId('settings-libraries-none')).toHaveTextContent(
        'Für dieses Profil gibt es keine Mediatheken.',
      );
    });

    it('shows the error line with Retry when the read failed, and the list after a retry', async () => {
      const { list } = await openSection({ libraries: 'fail' });
      expect(await screen.findByText('The libraries could not be loaded.')).toBeInTheDocument();
      const retry = screen.getByTestId('settings-libraries-retry');
      expect(retry).toHaveTextContent('Try again');
      list.libraries = THREE;
      fireEvent.click(retry);
      await screen.findByTestId('settings-libraries-all');
      expect(screen.queryByText('The libraries could not be loaded.')).toBeNull();
      expect(list.requests).toHaveLength(2);
    });

    it('says so in German when the read failed', async () => {
      await openSection({ libraries: 'fail', lang: 'de' });
      expect(
        await screen.findByText('Die Mediatheken konnten nicht geladen werden.'),
      ).toBeVisible();
    });

    it('moves the focus to the first row when Retry goes while it holds the focus', async () => {
      const { list } = await openSection({ libraries: 'fail' });
      await screen.findByTestId('settings-libraries-retry');
      // Down from the last pill row of the Home group reaches Retry.
      await press(KEY.right, KEY.down, KEY.down, KEY.down);
      await waitFor(() => expect(focusKey()).toBe('settings-libraries-retry'));
      list.libraries = THREE;
      await press(KEY.enter);
      await waitFor(() => expect(focusKey()).toBe('settings-libraries-all-hide'));
    });
  });

  describe('the first row', () => {
    it('says how many libraries are shown, with the scope line and the two buttons', async () => {
      await openSection({ profile: { 'ui.disabled_library_ids': [2] } });
      await screen.findByTestId('settings-library-3');
      await waitFor(() => expect(summary()).toBe('2 of 3 libraries shown'));
      expect(rowBox('settings-libraries-all')).toHaveTextContent(PROFILE_SCOPE);
      expect(
        within(row('settings-libraries-all'))
          .getAllByRole('button')
          .map((b) => b.textContent),
      ).toEqual(['Show all', 'Hide all']);
    });

    it('counts all of them when none is hidden', async () => {
      await openSection();
      await screen.findByTestId('settings-library-3');
      expect(summary()).toBe('3 of 3 libraries shown');
    });

    it('does not count a hidden id that matches no library', async () => {
      await openSection({ profile: { 'ui.disabled_library_ids': [99] } });
      await screen.findByTestId('settings-library-3');
      await settle();
      expect(summary()).toBe('3 of 3 libraries shown');
    });

    it('uses the singular for one library', async () => {
      await openSection({ libraries: [lib('1', 'Movies')] });
      await screen.findByTestId('settings-library-1');
      expect(summary()).toBe('1 of 1 library shown');
    });

    it('uses the singular in German too, and says none shown when all are hidden', async () => {
      await openSection({
        libraries: [lib('1', 'Movies')],
        lang: 'de',
        profile: { 'ui.disabled_library_ids': [1] },
      });
      await screen.findByTestId('settings-library-1');
      await waitFor(() => expect(summary()).toBe('0 von 1 Mediathek sichtbar'));
    });

    it('Show all writes an empty list, never a delete', async () => {
      const { writes } = await openSection({ profile: { 'ui.disabled_library_ids': [1, 2] } });
      await screen.findByTestId('settings-library-3');
      await waitFor(() => expect(summary()).toBe('1 of 3 libraries shown'));
      fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
      await waitFor(() => expect(summary()).toBe('3 of 3 libraries shown'));
      expect(writes.puts).toEqual([
        { key: 'ui.disabled_library_ids', scope: 'profile', value: [] },
      ]);
      expect(writes.deletes).toEqual([]);
    });

    it('Hide all writes every listed id in the server’s order, not the profile’s', async () => {
      const { writes } = await openSection({
        libraries: [lib('4', 'Four'), lib('2', 'Two'), lib('9', 'Nine')],
        profile: { 'ui.library_order': [9, 2, 4] },
      });
      await screen.findByTestId('settings-library-9');
      fireEvent.click(screen.getByRole('button', { name: 'Hide all' }));
      await waitFor(() => expect(summary()).toBe('0 of 3 libraries shown'));
      expect(writes.puts).toEqual([
        { key: 'ui.disabled_library_ids', scope: 'profile', value: [4, 2, 9] },
      ]);
    });

    it('disables Show all while nothing is hidden, and does nothing on a press', async () => {
      const { writes } = await openSection();
      await screen.findByTestId('settings-library-3');
      const showAll = screen.getByRole('button', { name: 'Show all' });
      expect(showAll).toHaveAttribute('aria-disabled', 'true');
      expect(screen.getByRole('button', { name: 'Hide all' })).toHaveAttribute(
        'aria-disabled',
        'false',
      );
      fireEvent.click(showAll);
      await settle();
      expect(writes.puts).toEqual([]);
    });

    it('disables Hide all while everything is hidden, and does nothing on a press', async () => {
      const { writes } = await openSection({
        profile: { 'ui.disabled_library_ids': [1, 2, 3] },
      });
      await screen.findByTestId('settings-library-3');
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Hide all' })).toHaveAttribute(
          'aria-disabled',
          'true',
        ),
      );
      expect(screen.getByRole('button', { name: 'Show all' })).toHaveAttribute(
        'aria-disabled',
        'false',
      );
      fireEvent.click(screen.getByRole('button', { name: 'Hide all' }));
      await settle();
      expect(writes.puts).toEqual([]);
    });

    it('says so under the row when its write fails', async () => {
      const { writes } = await openSection();
      await screen.findByTestId('settings-library-3');
      writes.putStatus = 500;
      fireEvent.click(screen.getByRole('button', { name: 'Hide all' }));
      const line = await screen.findByText(SAVE_FAILED);
      expect(line.closest('.settings-row')).toBe(rowBox('settings-libraries-all'));
      expect(failureLines()).toHaveLength(1);
      expect(summary()).toBe('3 of 3 libraries shown');
    });
  });

  describe('a library row', () => {
    it('Hide writes the hidden list with this library, in the server’s order', async () => {
      const { writes } = await openSection({ profile: { 'ui.disabled_library_ids': [3] } });
      await screen.findByTestId('settings-library-3');
      await waitFor(() => expect(state('3')).toBe('Hidden'));
      click('settings-library-1', 'Hide');
      await waitFor(() => expect(state('1')).toBe('Hidden'));
      expect(writes.puts).toEqual([
        { key: 'ui.disabled_library_ids', scope: 'profile', value: [1, 3] },
      ]);
      expect(marked('settings-library-1')).toEqual(['Hide']);
      expect(summary()).toBe('1 of 3 libraries shown');
    });

    it('Show writes the hidden list without this library', async () => {
      const { writes } = await openSection({ profile: { 'ui.disabled_library_ids': [1, 2, 3] } });
      await screen.findByTestId('settings-library-3');
      await waitFor(() => expect(state('2')).toBe('Hidden'));
      click('settings-library-2', 'Show');
      await waitFor(() => expect(state('2')).toBe('Shown'));
      expect(writes.puts).toEqual([
        { key: 'ui.disabled_library_ids', scope: 'profile', value: [1, 3] },
      ]);
    });

    it('drops a hidden id of a library the server no longer lists when it writes', async () => {
      const { writes } = await openSection({ profile: { 'ui.disabled_library_ids': [99, 2] } });
      await screen.findByTestId('settings-library-3');
      await waitFor(() => expect(state('2')).toBe('Hidden'));
      click('settings-library-1', 'Hide');
      await waitFor(() => expect(state('1')).toBe('Hidden'));
      expect(writes.puts[0]!.value).toEqual([1, 2]);
    });

    it('Up writes the ids of all listed libraries, hidden ones included, in the new order', async () => {
      const { writes } = await openSection({ profile: { 'ui.disabled_library_ids': [2] } });
      await screen.findByTestId('settings-library-3');
      fireEvent.click(
        within(row('settings-library-3')).getByRole('button', { name: 'Move Shows up' }),
      );
      await waitFor(() =>
        expect(names()).toEqual(['settings-library-1', 'settings-library-3', 'settings-library-2']),
      );
      expect(writes.puts).toEqual([
        { key: 'ui.library_order', scope: 'profile', value: [1, 3, 2] },
      ]);
      expect(writes.deletes).toEqual([]);
    });

    it('Down writes the new order, starting from the profile’s own', async () => {
      const { writes } = await openSection({ profile: { 'ui.library_order': [3, 1, 2] } });
      await screen.findByTestId('settings-library-3');
      await waitFor(() => expect(names()[0]).toBe('settings-library-3'));
      fireEvent.click(
        within(row('settings-library-3')).getByRole('button', { name: 'Move Shows down' }),
      );
      await waitFor(() =>
        expect(names()).toEqual(['settings-library-1', 'settings-library-3', 'settings-library-2']),
      );
      expect(orderIds(writes)).toEqual([[1, 3, 2]]);
    });

    it('does not write the order for a hide, nor the hidden list for a move', async () => {
      const { writes } = await openSection();
      await screen.findByTestId('settings-library-3');
      click('settings-library-1', 'Hide');
      await waitFor(() => expect(state('1')).toBe('Hidden'));
      expect(orderIds(writes)).toEqual([]);
    });

    it('disables the first library’s Up and the last one’s Down, and does nothing on a press', async () => {
      const { writes } = await openSection();
      await screen.findByTestId('settings-library-3');
      const up = within(row('settings-library-1')).getByRole('button', { name: 'Move Movies up' });
      const down = within(row('settings-library-3')).getByRole('button', {
        name: 'Move Shows down',
      });
      expect(up).toHaveAttribute('aria-disabled', 'true');
      expect(down).toHaveAttribute('aria-disabled', 'true');
      expect(
        within(row('settings-library-1')).getByRole('button', { name: 'Move Movies down' }),
      ).toHaveAttribute('aria-disabled', 'false');
      fireEvent.click(up);
      fireEvent.click(down);
      await settle();
      expect(writes.puts).toEqual([]);
    });

    it('keeps the focus on the same button of the same library after a move in the middle', async () => {
      await openSection();
      await screen.findByTestId('settings-library-3');
      await press(KEY.right, KEY.down, KEY.down, KEY.down, KEY.down, KEY.down);
      expect(focusKey()).toBe('settings-library-2-show');
      await press(KEY.right, KEY.right, KEY.right);
      expect(focusKey()).toBe('settings-library-2-down');
      await press(KEY.enter);
      await waitFor(() =>
        expect(names()).toEqual(['settings-library-1', 'settings-library-3', 'settings-library-2']),
      );
      await waitFor(() => expect(focusKey()).toBe('settings-library-2-down'));
      expect(document.activeElement).toBe(button('settings-library-2-down'));
      // The library is at the bottom now: its Down is disabled, and keeps the focus.
      expect(document.activeElement).toHaveAttribute('aria-disabled', 'true');
    });

    it('keeps the focus on Up when the library reaches the top, where Up is disabled now', async () => {
      const { writes } = await openSection();
      await screen.findByTestId('settings-library-3');
      await press(KEY.right, KEY.down, KEY.down, KEY.down, KEY.down, KEY.down);
      await press(KEY.right, KEY.right);
      expect(focusKey()).toBe('settings-library-2-up');
      await press(KEY.enter);
      await waitFor(() => expect(names()[0]).toBe('settings-library-2'));
      await waitFor(() => expect(document.activeElement).toBe(button('settings-library-2-up')));
      expect(document.activeElement).toHaveAttribute('aria-disabled', 'true');
      // A second press on the disabled button does nothing.
      await press(KEY.enter);
      await settle();
      expect(orderIds(writes)).toEqual([[2, 1, 3]]);
      expect(document.activeElement).toBe(button('settings-library-2-up'));
    });

    it('keeps the focus on the pill when a library is hidden or shown', async () => {
      await openSection();
      await screen.findByTestId('settings-library-3');
      await press(KEY.right, KEY.down, KEY.down, KEY.down, KEY.down, KEY.down);
      await press(KEY.right, KEY.enter);
      await waitFor(() => expect(state('2')).toBe('Hidden'));
      expect(focusKey()).toBe('settings-library-2-hide');
    });

    it('enters a row on the pill of its state', async () => {
      await openSection({ profile: { 'ui.disabled_library_ids': [2] } });
      await screen.findByTestId('settings-library-3');
      await waitFor(() => expect(state('2')).toBe('Hidden'));
      await press(KEY.right, KEY.down, KEY.down, KEY.down, KEY.down, KEY.down);
      expect(focusKey()).toBe('settings-library-2-hide');
    });

    it('lets one write run at a time across all rows', async () => {
      const { writes } = await openSection();
      await screen.findByTestId('settings-library-3');
      let release!: () => void;
      writes.putGate = new Promise<void>((resolve) => (release = resolve));
      click('settings-library-1', 'Hide');
      await waitFor(() => expect(writes.puts).toHaveLength(1));
      for (const id of ['settings-libraries-all', 'settings-library-1', 'settings-library-3']) {
        expect(row(id)).toHaveAttribute('aria-busy', 'true');
      }
      click('settings-library-2', 'Hide');
      fireEvent.click(
        within(row('settings-library-3')).getByRole('button', { name: 'Move Shows up' }),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Hide all' }));
      await settle();
      expect(writes.puts).toHaveLength(1);
      await act(async () => release());
      await waitFor(() => expect(row('settings-library-1')).toHaveAttribute('aria-busy', 'false'));
      expect(writes.puts).toHaveLength(1);
    });

    it('lets the next write through once the first has ended, and clears an earlier failure', async () => {
      const { writes } = await openSection();
      await screen.findByTestId('settings-library-3');
      writes.putStatus = 500;
      click('settings-library-1', 'Hide');
      await screen.findByText(SAVE_FAILED);
      writes.putStatus = 200;
      click('settings-library-1', 'Hide');
      await waitFor(() => expect(failureLines()).toHaveLength(0));
      expect(state('1')).toBe('Hidden');
    });

    it('says so under the row that was used, and shows what the server holds, when the write fails', async () => {
      const { writes } = await openSection();
      await screen.findByTestId('settings-library-3');
      writes.putStatus = 500;
      click('settings-library-2', 'Hide');
      const line = await screen.findByText(SAVE_FAILED);
      expect(line.closest('.settings-row')).toBe(rowBox('settings-library-2'));
      expect(state('2')).toBe('Shown');
      expect(failureLines()).toHaveLength(1);
      fireEvent.click(
        within(row('settings-library-3')).getByRole('button', { name: 'Move Shows up' }),
      );
      await waitFor(() =>
        expect(screen.getByText(SAVE_FAILED).closest('.settings-row')).toBe(
          rowBox('settings-library-3'),
        ),
      );
      expect(names()).toEqual(['settings-library-1', 'settings-library-2', 'settings-library-3']);
    });
  });
});

describe('the Home & Libraries section, counter-tests', () => {
  const state = (id: string) => screen.getByTestId(`settings-library-${id}-state`);
  const control = (key: string) =>
    document.querySelector<HTMLElement>(`[data-focus-key="${key}"]`)!;
  const summaryButtons = () => within(row('settings-libraries-all')).getAllByRole('button');

  it('Hide all writes every listed id even when one is hidden already', async () => {
    const { writes } = await openSection({ profile: { 'ui.disabled_library_ids': [2] } });
    await screen.findByTestId('settings-library-3');
    await waitFor(() => expect(state('2')).toHaveTextContent('Hidden'));
    fireEvent.click(screen.getByRole('button', { name: 'Hide all' }));
    await waitFor(() => expect(writes.puts).toHaveLength(1));
    expect(writes.puts[0]!.value).toEqual([1, 2, 3]);
  });

  it('keeps the settings’ list apart from the app’s own list in the cache', async () => {
    const queryClient = newQueryClient();
    queryClient.setDefaultOptions({ queries: { gcTime: Infinity, retry: false } });
    const app = [lib('1', 'Movies'), lib('2', 'More Movies')];
    queryClient.setQueryData(['libraries', BASE_URL, 'p1'], app);
    await openSection({ queryClient });
    await screen.findByTestId('settings-library-3');
    // Only the include_hidden answer holds the third library, and the app's list is untouched.
    expect(queryClient.getQueryData(['libraries', BASE_URL, 'p1'])).toBe(app);
  });

  describe('a pick waits for the effective values to be read again', () => {
    it('keeps the row busy and the reset row away until the read answered', async () => {
      const hold: { gate?: Promise<void> } = {};
      let release!: () => void;
      const { writes, calls } = await openSection({
        serve: { effectiveGate: () => hold.gate },
      });
      await screen.findByTestId('settings-next-up-mode');
      hold.gate = new Promise<void>((resolve) => (release = resolve));
      const reads = calls.effective.length;
      click('settings-next-up-mode', 'Separate row');
      await waitFor(() => expect(calls.effective.length).toBeGreaterThan(reads));
      expect(writes.puts).toHaveLength(1);
      expect(row('settings-next-up-mode')).toHaveAttribute('aria-busy', 'true');
      expect(screen.queryByTestId('settings-next-up-mode-reset')).toBeNull();
      await act(async () => release());
      await waitFor(() =>
        expect(screen.getByTestId('settings-next-up-mode-reset')).toBeInTheDocument(),
      );
      expect(row('settings-next-up-mode')).toHaveAttribute('aria-busy', 'false');
    });
  });

  describe.each(SERVER_DEFAULT_ROWS)('the failure line of $title', (c) => {
    it('goes after a later pick that went through', async () => {
      const { writes } = await openSection();
      await screen.findByTestId(c.id);
      writes.putStatus = 500;
      click(c.id, c.otherPill);
      await screen.findByText(SAVE_FAILED);
      writes.putStatus = 200;
      click(c.id, c.otherPill);
      await waitFor(() => expect(failureLines()).toHaveLength(0));
    });

    it('under the reset row goes after a later pick that went through', async () => {
      const { writes } = await openSection({ profile: { [c.key]: c.otherValue } });
      await screen.findByTestId(c.id);
      const reset = await screen.findByTestId(`${c.id}-reset`);
      writes.deleteStatus = 500;
      fireEvent.click(reset);
      await screen.findByText(SAVE_FAILED);
      click(c.id, c.defaultPill);
      await waitFor(() => expect(failureLines()).toHaveLength(0));
      expect(screen.getByTestId(`${c.id}-reset`)).toBeInTheDocument();
    });

    it('counts only a value of the profile as stored, whatever else the server names as the source', async () => {
      serveLibraryList(server);
      serveSettings(server, {
        values: { [c.key]: c.otherValue },
        sources: { [c.key]: 'account' },
      });
      renderWithSilo(<SettingsScreen onBack={() => undefined} {...launchProps()} />, {
        session: signedIn(),
      });
      const nav = await screen.findByRole('button', { name: 'Home & Libraries' });
      await selectSection(nav);
      await screen.findByTestId(c.id);
      await waitFor(() => expect(marked(c.id)).toEqual([c.otherPill]));
      expect(screen.getByTestId(`${c.id}-notice`)).toBeInTheDocument();
      expect(screen.queryByTestId(`${c.id}-reset`)).toBeNull();
    });
  });

  describe('the libraries’ error line', () => {
    it('leaves while the focus is elsewhere without moving it', async () => {
      const { list } = await openSection({ libraries: 'fail' });
      await screen.findByTestId('settings-libraries-retry');
      await press(KEY.right, KEY.down, KEY.down, KEY.down);
      await waitFor(() => expect(focusKey()).toBe('settings-libraries-retry'));
      await press(KEY.up);
      expect(focusKey()).toMatch(/^settings-hide-watched-/);
      const before = focusKey();
      list.libraries = THREE;
      fireEvent.click(screen.getByTestId('settings-libraries-retry'));
      await screen.findByTestId('settings-libraries-all');
      await settle();
      expect(focusKey()).toBe(before);
    });

    it('stays with its focused Retry button until a slow second answer arrives', async () => {
      const hold: { gate?: Promise<void> } = {};
      let release!: () => void;
      const { list } = await openSection({
        libraries: 'fail',
        libraryGate: () => hold.gate,
      });
      await screen.findByTestId('settings-libraries-retry');
      await press(KEY.right, KEY.down, KEY.down, KEY.down);
      await waitFor(() => expect(focusKey()).toBe('settings-libraries-retry'));
      list.libraries = THREE;
      hold.gate = new Promise<void>((resolve) => (release = resolve));
      await press(KEY.enter);
      await waitFor(() => expect(list.requests).toHaveLength(2));
      expect(screen.getByText('The libraries could not be loaded.')).toBeInTheDocument();
      expect(screen.queryAllByTestId('settings-library-skeleton')).toHaveLength(0);
      expect(screen.getByTestId('settings-libraries-retry')).toHaveFocus();
      await act(async () => release());
      await screen.findByTestId('settings-libraries-all');
      expect(screen.queryByText('The libraries could not be loaded.')).toBeNull();
    });
  });

  it('keeps the rows on show while a list that is read again has not answered', async () => {
    const hold: { gate?: Promise<void> } = {};
    let release!: () => void;
    const { list } = await openSection({ libraryGate: () => hold.gate });
    await screen.findByTestId('settings-library-3');
    await selectSection(screen.getByRole('button', { name: 'Playback' }));
    hold.gate = new Promise<void>((resolve) => (release = resolve));
    await selectSection(screen.getByRole('button', { name: 'Home & Libraries' }));
    await waitFor(() => expect(list.requests).toHaveLength(2));
    expect(screen.getByTestId('settings-library-3')).toBeInTheDocument();
    expect(screen.queryAllByTestId('settings-library-skeleton')).toHaveLength(0);
    await act(async () => release());
  });

  it('marks the pill of the state with the look of a marked pill', async () => {
    await openSection({ profile: { 'ui.disabled_library_ids': [2] } });
    await screen.findByTestId('settings-library-3');
    await waitFor(() => expect(state('2')).toHaveTextContent('Hidden'));
    const selected = (key: string) => control(key).classList.contains('selected');
    expect([selected('settings-library-1-show'), selected('settings-library-1-hide')]).toEqual([
      true,
      false,
    ]);
    expect([selected('settings-library-2-show'), selected('settings-library-2-hide')]).toEqual([
      false,
      true,
    ]);
  });

  it.each([
    ['English', undefined, 'Hide watched items', 'Removes titles you have finished'],
    ['German', 'de' as const, 'Gesehenes ausblenden', 'Nimmt fertig gesehene Titel'],
  ])(
    'puts the title of Hide watched items in the name and the hint in the hint (%s)',
    async (_n, lang, title, hint) => {
      await openSection({ lang });
      await screen.findByTestId('settings-hide-watched');
      const box = rowBox('settings-hide-watched');
      expect(box.querySelector('.settings-name')!.textContent).toBe(title);
      expect(box.querySelector('.settings-hint')!.textContent!.startsWith(hint)).toBe(true);
    },
  );

  describe('while a write of the group runs', () => {
    it('disables the summary’s buttons and every control of a library row', async () => {
      const { writes } = await openSection({ profile: { 'ui.disabled_library_ids': [3] } });
      await screen.findByTestId('settings-library-3');
      await waitFor(() => expect(state('3')).toHaveTextContent('Hidden'));
      // Both summary buttons and the middle row's controls would do something now.
      for (const button of summaryButtons())
        expect(button).toHaveAttribute('aria-disabled', 'false');
      const middle = ['show', 'hide', 'up', 'down'].map((n) => `settings-library-2-${n}`);
      for (const key of middle) expect(control(key)).toHaveAttribute('aria-disabled', 'false');
      let release!: () => void;
      writes.putGate = new Promise<void>((resolve) => (release = resolve));
      click('settings-library-1', 'Hide');
      await waitFor(() => expect(writes.puts).toHaveLength(1));
      for (const button of summaryButtons())
        expect(button).toHaveAttribute('aria-disabled', 'true');
      for (const key of middle) expect(control(key)).toHaveAttribute('aria-disabled', 'true');
      await act(async () => release());
      await waitFor(() => expect(control(middle[0]!)).toHaveAttribute('aria-disabled', 'false'));
    });
  });

  describe('Left and Right in the summary row', () => {
    it('does not move to Show all from Hide all when nothing is hidden', async () => {
      await openSection();
      await screen.findByTestId('settings-library-3');
      await press(KEY.right, KEY.down, KEY.down, KEY.down);
      expect(focusKey()).toBe('settings-libraries-all-hide');
      await press(KEY.left);
      // Show all would change nothing, so Left leaves the row, for the section list.
      expect(focusKey()).not.toBe('settings-libraries-all-show');
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Home & Libraries' })).toHaveFocus(),
      );
    });

    it('stays on Show all when everything is hidden', async () => {
      await openSection({ profile: { 'ui.disabled_library_ids': [1, 2, 3] } });
      await screen.findByTestId('settings-library-3');
      await waitFor(() => expect(state('3')).toHaveTextContent('Hidden'));
      await press(KEY.right, KEY.down, KEY.down, KEY.down);
      expect(focusKey()).toBe('settings-libraries-all-show');
      await press(KEY.right);
      expect(focusKey()).toBe('settings-libraries-all-show');
    });
  });

  it('writes the hidden list in the server’s order whatever order the profile chose', async () => {
    const { writes } = await openSection({
      profile: { 'ui.library_order': [3, 1, 2], 'ui.disabled_library_ids': [3] },
    });
    await screen.findByTestId('settings-library-3');
    await waitFor(() => expect(state('3')).toHaveTextContent('Hidden'));
    click('settings-library-2', 'Hide');
    await waitFor(() => expect(writes.puts).toHaveLength(1));
    expect(writes.puts[0]!.value).toEqual([2, 3]);
  });

  it('never writes a library whose id is no positive integer', async () => {
    const { writes } = await openSection({
      libraries: [lib('abc', 'Odd'), lib('1', 'Movies'), lib('2', 'More Movies')],
    });
    await screen.findByTestId('settings-library-abc');
    fireEvent.click(screen.getByRole('button', { name: 'Hide all' }));
    await waitFor(() => expect(writes.puts).toHaveLength(1));
    expect(writes.puts[0]!.value).toEqual([1, 2]);
    await waitFor(() => expect(row('settings-library-abc')).toHaveAttribute('aria-busy', 'false'));
    click('settings-library-abc', 'Hide');
    await waitFor(() => expect(writes.puts).toHaveLength(2));
    expect(writes.puts[1]!.value).toEqual([1, 2]);
  });
});

describe('the entry Arrange rows', () => {
  type Flags = components['schemas']['ProfileSectionFlags'];
  const FLAGS: Flags = {
    allow_profile_custom_sections: true,
    home_layout_baseline: true,
    scoped_override_replace: true,
  };
  /** Answers the flags once `gate` resolves, and counts the answers. */
  const serveFlags = (answer: () => Response, gate?: Promise<void>) => {
    const answers = { count: 0 };
    server.use(
      http.get(`${BASE_URL}/api/v2/profile/sections/flags`, async () => {
        await gate;
        answers.count += 1;
        return answer();
      }),
    );
    return answers;
  };

  it.each([
    [
      'cannot replace single rows',
      () => HttpResponse.json({ ...FLAGS, scoped_override_replace: false }),
    ],
    ['does not know the question', () => new HttpResponse(null, { status: 404 })],
    ['refuses it', () => new HttpResponse(null, { status: 403 })],
  ])('is missing when the server %s', async (_, answer) => {
    const answers = serveFlags(answer);
    await openSection();
    await waitFor(() => expect(answers.count).toBe(1));
    await settle();
    expect(screen.queryByTestId('settings-arrange-rows')).toBeNull();
    expect(screen.getByTestId('settings-next-up-mode')).toBeInTheDocument();
  });

  it('waits with an answer that comes while the focus is in the rows until the focus has left them', async () => {
    let arrive = () => {};
    const answers = serveFlags(
      () => HttpResponse.json(FLAGS),
      new Promise((resolve) => (arrive = resolve)),
    );
    const { nav } = await openSection();
    await press(KEY.right);
    await waitFor(() => expect(focusKey()).toBe('settings-next-up-mode-combined'));
    arrive();
    await waitFor(() => expect(answers.count).toBe(1));
    await settle();
    expect(screen.queryByTestId('settings-arrange-rows')).toBeNull();

    await press(KEY.left);
    await selectSection(screen.getByRole('button', { name: 'This TV' }));
    await selectSection(nav);
    // The rows are entered where the focus last was in them, with the new one above.
    await press(KEY.right, KEY.up);
    await waitFor(() => expect(focusKey()).toBe('settings-arrange-rows'));
  });
});
