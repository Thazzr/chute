import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useQuery } from '@tanstack/react-query';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Session } from '../../api/session';
import { account } from '../../test/apiFixtures';
import { KEY, pressKey } from '../../test/keys';
import { launchProps } from '../../test/launchFixtures';
import { memoryStorage, newQueryClient, renderWithSilo } from '../../test/renderFlow';
import { selectSection } from '../../test/selectSection';
import { serveLayeredSettings, serveLibraryList } from '../../test/settingsFixtures';
import { LIBRARY_SETTING_KEYS, PROFILE_SETTINGS, ProfileSettingsSync } from './profileSettings';
import { SettingsScreen } from './SettingsScreen';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const AUDIO = 'playback.audio_language';
const SUBTITLES = 'playback.subtitle_language';
const MODE = 'playback.subtitle_mode';
const SAVE_FAILED = 'This setting could not be saved. Try again.';
const READ_FAILED = 'The languages could not be loaded. Press "Languages" to try again.';

const sessionOf = (profileId: string) => {
  const session = new Session(memoryStorage());
  session.set({
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId,
  });
  return session;
};

/**
 * Opens Home & Libraries against a server whose library 2 holds `own` and library 1 `others`, beside
 * a page that is in use.
 */
async function openLibraries({
  own = {},
  others = {},
  profile = {},
  readFails = false,
  profileId = 'p1',
  queryClient = newQueryClient(),
}: {
  own?: Record<string, unknown>;
  others?: Record<string, unknown>;
  /** What the profile holds. */
  profile?: Record<string, unknown>;
  readFails?: boolean;
  profileId?: string;
  queryClient?: ReturnType<typeof newQueryClient>;
} = {}) {
  serveLibraryList(server);
  const fake = serveLayeredSettings(server, {
    profile,
    libraries: { '1': others, '2': { ...own } },
  });
  fake.libraryReads.fail = readFails;
  const page = { reads: 0 };
  function PageInUse() {
    useQuery({ queryKey: ['detail', '1'], queryFn: () => ++page.reads, staleTime: Infinity });
    return null;
  }
  const view = renderWithSilo(
    <>
      <ProfileSettingsSync />
      <SettingsScreen onBack={() => undefined} {...launchProps()} />
      <PageInUse />
    </>,
    { session: sessionOf(profileId), queryClient },
  );
  await selectSection(await screen.findByRole('button', { name: 'Home & Libraries' }));
  await screen.findByTestId('settings-library-2');
  return { ...fake, page, ...view };
}

const state = () => screen.getByTestId('settings-library-2-state');
const pill = () =>
  within(screen.getByTestId('settings-library-2')).getByRole('button', { name: 'Languages' });
const dialog = () => screen.getByRole('dialog', { name: 'More Movies' });
const setting = (name: RegExp) => within(dialog()).getByRole('button', { name });
/** OK on the pill, from the keys. */
const okOnPill = async () => {
  act(() => pill().focus());
  await pressKey(KEY.enter);
};
const openDialog = async () => {
  await okOnPill();
  await screen.findByRole('dialog', { name: 'More Movies' });
};
/** Chooses in the list of one setting. */
const choose = async (row: RegExp, list: string, choice: string) => {
  fireEvent.click(setting(row));
  fireEvent.click(
    within(await screen.findByRole('dialog', { name: list })).getByRole('radio', { name: choice }),
  );
};
const comeBack = () => act(() => void document.dispatchEvent(new Event('visibilitychange')));
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));

describe('the languages of a library', () => {
  it('says when they could not be read, and OK reads again and opens them once they are there', async () => {
    const { libraryReads } = await openLibraries({ own: { [AUDIO]: 'ja' }, readFails: true });
    const box = within(pill().closest<HTMLElement>('.settings-row')!);
    await box.findByText(READ_FAILED);
    const before = libraryReads.requests.length;
    await okOnPill();
    await waitFor(() => expect(libraryReads.requests.length).toBe(before + 1));
    await settle();
    expect(box.getByText(READ_FAILED)).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(pill()).toHaveFocus();

    libraryReads.fail = false;
    await pressKey(KEY.enter);
    await screen.findByRole('dialog', { name: 'More Movies' });
    expect(setting(/^Spoken language/)).toHaveTextContent('Japanese');
    expect(box.queryByText(READ_FAILED)).toBeNull();
    await pressKey(KEY.back);
    await waitFor(() => expect(pill()).toHaveFocus());
  });

  it('does not open them when the viewer has moved on before they are there', async () => {
    const { libraryReads } = await openLibraries({ readFails: true });
    await screen.findAllByText(READ_FAILED);
    libraryReads.fail = false;
    let answer!: () => void;
    libraryReads.gate = new Promise((resolve) => (answer = resolve));
    await okOnPill();
    await pressKey(KEY.left);
    answer();
    await waitFor(() =>
      expect(
        within(pill().closest<HTMLElement>('.settings-row')!).queryByText(READ_FAILED),
      ).toBeNull(),
    );
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps what the server holds after a write or a reset that fails, and says so until one works', async () => {
    const { writes, libraries } = await openLibraries({
      own: { [AUDIO]: 'ja', [SUBTITLES]: 'de' },
      others: { [AUDIO]: 'ko', [SUBTITLES]: 'it' },
    });
    await waitFor(() => expect(state()).toHaveTextContent('Audio: Japanese · Subtitles: German'));
    await openDialog();
    writes.putStatus = 500;
    await choose(/^Spoken language/, 'Spoken language', 'French');
    await within(dialog()).findByText(SAVE_FAILED);
    expect(setting(/^Spoken language/)).toHaveTextContent('Japanese');
    writes.putStatus = 200;
    await choose(/^Spoken language/, 'Spoken language', 'French');
    await waitFor(() => expect(setting(/^Spoken language/)).toHaveTextContent('French'));
    await waitFor(() => expect(within(dialog()).queryByText(SAVE_FAILED)).toBeNull());

    // The reset gets as far as the spoken language.
    writes.failingDelete = SUBTITLES;
    fireEvent.click(setting(/^Reset/));
    await within(dialog()).findByText(SAVE_FAILED);
    expect(libraries['2']).toEqual({ [SUBTITLES]: 'de' });
    expect(setting(/^Spoken language/)).toHaveTextContent('Profile default (Original language)');
    expect(setting(/^Subtitle language/)).toHaveTextContent('German');

    // One setting alone goes back to the profile's the same way.
    await choose(/^Subtitle language/, 'Subtitle language', 'Profile default (None)');
    await settle();
    expect(setting(/^Subtitle language/)).toHaveTextContent('German');
    writes.failingDelete = undefined;
    // Another client has stored one since the dialog opened: the reset takes it along.
    libraries['2'] = { [SUBTITLES]: 'de', [MODE]: 'always' };
    fireEvent.click(setting(/^Reset/));
    await waitFor(() =>
      expect(setting(/^Subtitle language/)).toHaveTextContent('Profile default (None)'),
    );
    await waitFor(() => expect(screen.queryByText(SAVE_FAILED)).toBeNull());
    expect(within(dialog()).queryByRole('button', { name: /^Reset/ })).toBeNull();
    expect(libraries['2']).toEqual({});
    // None of it reached the library beside it.
    expect(screen.getByTestId('settings-library-1-state')).toHaveTextContent(
      /^Shown · Audio: Korean · Subtitles: Italian$/,
    );
  });

  it('tells a stored "None" from the default, which is the value the profile has now', async () => {
    await openLibraries({ own: { [SUBTITLES]: null }, profile: { [AUDIO]: 'fr' } });
    await waitFor(() => expect(state()).toHaveTextContent('Subtitles: None'));
    await openDialog();
    expect(setting(/^Spoken language/)).toHaveTextContent('Profile default (French)');
    fireEvent.click(setting(/^Subtitle language/));
    const list = within(await screen.findByRole('dialog', { name: 'Subtitle language' }));
    const checked = list.getAllByRole('radio', { checked: true });
    expect(checked.map((choice) => choice.textContent)).toEqual(['None']);
    await waitFor(() => expect(checked[0]).toHaveFocus());
  });

  it('shows every stored form, and a change of one setting leaves the others alone', async () => {
    const { writes } = await openLibraries({
      own: { [AUDIO]: 'x-silo-original', [SUBTITLES]: 'ca', [MODE]: 'no such mode' },
    });
    await waitFor(() =>
      expect(state()).toHaveTextContent(/^Shown · Audio: Original language · Subtitles: Catalan$/),
    );
    await openDialog();
    fireEvent.click(setting(/^Subtitle language/));
    const list = within(await screen.findByRole('dialog', { name: 'Subtitle language' }));
    expect(list.getByRole('radio', { checked: true })).toHaveTextContent('Catalan');
    await pressKey(KEY.back);
    let answer!: () => void;
    writes.putGate = new Promise((resolve) => (answer = resolve));
    await choose(/^Subtitle behavior/, 'Subtitle behavior', 'Always on');
    // While it is written a press opens no list and resets nothing.
    fireEvent.click(setting(/^Spoken language/));
    fireEvent.click(setting(/^Reset/));
    await settle();
    expect(screen.getAllByRole('dialog')).toEqual([dialog()]);
    answer();
    await waitFor(() => expect(state()).toHaveTextContent('Subtitle behavior: Always on'));
    expect(writes.puts).toEqual([
      { key: MODE, scope: 'profile_library', library: '2', value: 'always' },
    ]);
    expect(writes.deletes).toEqual([]);
  });

  it('has a page in use read again after a write and after a removal', async () => {
    const { page } = await openLibraries({ own: { [SUBTITLES]: null } });
    await waitFor(() => expect(state()).toHaveTextContent('Subtitles: None'));
    expect(page.reads).toBe(1);
    await openDialog();
    await choose(/^Spoken language/, 'Spoken language', 'Japanese');
    await waitFor(() => expect(page.reads).toBe(2));
    await choose(/^Spoken language/, 'Spoken language', 'Profile default (Original language)');
    await waitFor(() => expect(page.reads).toBe(3));
  });

  it('reads them again when the app comes back to the foreground', async () => {
    const { libraries } = await openLibraries({ own: { [AUDIO]: 'ja' } });
    await waitFor(() => expect(state()).toHaveTextContent('Audio: Japanese'));
    libraries['2'] = { [AUDIO]: 'ko' };
    comeBack();
    await waitFor(() => expect(state()).toHaveTextContent('Audio: Korean'));
  });

  it('never shows one profile those of another', async () => {
    const queryClient = newQueryClient();
    queryClient.setDefaultOptions({ queries: { retry: false, gcTime: Infinity } });
    const first = await openLibraries({ own: { [AUDIO]: 'ja' }, queryClient });
    await waitFor(() => expect(state()).toHaveTextContent('Audio: Japanese'));
    first.unmount();
    await openLibraries({ readFails: true, profileId: 'p2', queryClient });
    await screen.findAllByText(READ_FAILED);
    expect(state()).toHaveTextContent(/^Shown$/);
  });

  it.each(LIBRARY_SETTING_KEYS)(
    'are not offered, nor read, by a server without %s',
    async (key) => {
      const def = PROFILE_SETTINGS[key] as { introducedIn: number };
      const before = def.introducedIn;
      def.introducedIn = 99;
      try {
        const { libraryReads } = await openLibraries();
        await settle();
        expect(screen.queryByRole('button', { name: 'Languages' })).toBeNull();
        expect(libraryReads.requests).toHaveLength(0);
      } finally {
        def.introducedIn = before;
      }
    },
  );
});
