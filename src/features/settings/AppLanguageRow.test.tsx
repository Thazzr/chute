import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Session } from '../../api/session';
import { setProfileLanguage } from '../../i18n/appLanguage';
import { account } from '../../test/apiFixtures';
import { KEY, pressKey } from '../../test/keys';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
import { serveSettingWrites, serveSettings } from '../../test/settingsFixtures';
import { ProfileLanguage } from './ProfileLanguage';
import { SettingsScreen } from './SettingsScreen';
import { launchProps } from '../../test/launchFixtures';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const SETTING = 'ui.app_language';
const SAVE_FAILED = 'This setting could not be saved. Try again.';

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  act(() => setProfileLanguage(null));
  vi.restoreAllMocks();
  window.localStorage.clear();
});

function signedIn(): Session {
  const session = new Session(memoryStorage());
  session.set({
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  return session;
}

interface Serve {
  values?: Record<string, unknown>;
  sources?: Record<string, string>;
  manifestRevision?: number;
  tv?: string;
}

/** Opens Settings as the app does (with the profile's language in effect) and waits for the row. */
async function open(options: Serve = {}) {
  if (options.tv) vi.spyOn(window.navigator, 'language', 'get').mockReturnValue(options.tv);
  const stored: Record<string, unknown> = { ...options.values };
  const calls = serveSettings(server, {
    values: stored,
    sources: options.sources,
    manifestRevision: options.manifestRevision,
  });
  const writes = serveSettingWrites(server, stored);
  renderWithSilo(
    <>
      <ProfileLanguage />
      <SettingsScreen onBack={() => undefined} {...launchProps()} />
    </>,
    { lang: undefined, session: signedIn() },
  );
  const nav = await screen.findByRole('button', {
    name: /^(Language|Sprache) & (Subtitles|Untertitel)$/,
  });
  fireEvent.mouseMove(nav);
  await waitFor(() => expect(nav).toHaveAttribute('aria-current', 'true'));
  await screen.findByTestId('settings-language');
  return { stored, calls, writes };
}

const row = () => screen.getByTestId('settings-language');
const pills = () => within(row()).getAllByRole('radio');
const marked = () =>
  pills()
    .filter((pill) => pill.getAttribute('aria-checked') === 'true')
    .map((pill) => pill.textContent);
const pill = (name: string) => within(row()).getByRole('radio', { name });

describe('the app language row', () => {
  it('has the pills Match device, Deutsch and English, in that order, each name in its own language', async () => {
    await open();
    expect(pills().map((p) => p.textContent)).toEqual(['Match device', 'Deutsch', 'English']);
  });

  it('is titled, explained and scoped in English', async () => {
    await open();
    const block = row().closest('.settings-row')!;
    expect(within(block as HTMLElement).getByText('App language')).toBeInTheDocument();
    expect(
      within(block as HTMLElement).getByText(
        "The language of the app's menus and messages, saved for this profile. Match device follows the TV's language.",
      ),
    ).toBeInTheDocument();
    expect(block).toHaveTextContent('Applies to this profile on all devices');
    expect(screen.queryByTestId('settings-language-notice')).toBeNull();
  });

  it('is titled, explained and named in German', async () => {
    await open({ tv: 'de-DE', values: { [SETTING]: 'de' } });
    await waitFor(() => expect(pill('Wie der Fernseher')).toBeInTheDocument());
    const block = row().closest('.settings-row') as HTMLElement;
    expect(within(block).getByText('Sprache der App')).toBeInTheDocument();
    expect(
      within(block).getByText(
        'Die Sprache der Menüs und Meldungen, gespeichert für dieses Profil. „Wie der Fernseher“ folgt der Sprache des TVs.',
      ),
    ).toBeInTheDocument();
    expect(pills().map((p) => p.textContent)).toEqual(['Wie der Fernseher', 'Deutsch', 'English']);
  });

  it.each([
    [null, 'Match device'],
    ['de', 'Deutsch'],
    ['de-AT', 'Deutsch'],
    ['en', 'English'],
    ['en-GB', 'English'],
  ])('marks the pill for the stored value %j', async (stored, name) => {
    await open({ values: { [SETTING]: stored } });
    await waitFor(() => expect(marked()).toEqual([name]));
    expect(screen.queryByTestId('settings-language-notice')).toBeNull();
  });

  it('marks no pill for a language the app lacks, and says which one and what is shown instead', async () => {
    await open({ values: { [SETTING]: 'fr' }, tv: 'en-US' });
    const notice = await screen.findByTestId('settings-language-notice');
    expect(notice).toHaveTextContent(
      'This profile uses French. Chute does not have it yet and shows English.',
    );
    expect(marked()).toEqual([]);
  });

  it('puts the notice between the hint and the scope line', async () => {
    await open({ values: { [SETTING]: 'zh-Hans' } });
    const notice = await screen.findByTestId('settings-language-notice');
    expect(notice).toHaveTextContent('Chinese (Simplified)');
    expect(notice.previousElementSibling).toHaveTextContent('The language of the app');
    expect(notice.nextElementSibling).toHaveClass('settings-scope');
  });

  it.each([
    ['Match device', null],
    ['Deutsch', 'de'],
    ['English', 'en'],
  ])('writes %s as %j for the profile', async (name, value) => {
    // The stored value differs from the pick, so the press is a change; it starts English unless English is picked.
    const { writes } = await open({ values: { [SETTING]: value === 'en' ? 'de' : 'en' } });
    await waitFor(() => expect(marked()).toHaveLength(1));
    fireEvent.click(pill(name));
    await waitFor(() => expect(writes.puts).toEqual([{ key: SETTING, scope: 'profile', value }]));
    await waitFor(() => expect(marked()).toEqual([name]));
    expect(writes.deletes).toEqual([]);
  });

  it('drops this TV’s own value after the save when that was the effective one', async () => {
    const { writes } = await open({
      values: { [SETTING]: 'de' },
      sources: { [SETTING]: 'profile_device' },
    });
    await waitFor(() => expect(marked()).toEqual(['Deutsch']));
    fireEvent.click(pill('English'));
    await waitFor(() => expect(writes.deletes).toHaveLength(1));
    expect(writes.puts).toEqual([{ key: SETTING, scope: 'profile', value: 'en' }]);
    expect(writes.deletes).toEqual([{ key: SETTING, scope: 'profile_device' }]);
  });

  it('leaves this TV’s value alone when the profile’s was the effective one', async () => {
    const { writes } = await open({ values: { [SETTING]: 'de' } });
    await waitFor(() => expect(marked()).toEqual(['Deutsch']));
    fireEvent.click(pill('English'));
    await waitFor(() => expect(marked()).toEqual(['English']));
    expect(writes.deletes).toEqual([]);
  });

  it('switches the texts of the app once the write has succeeded', async () => {
    await open({ tv: 'en-US' });
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    fireEvent.click(pill('Deutsch'));
    await screen.findByRole('heading', { level: 1, name: 'Einstellungen' });
    expect(screen.getAllByText('Gilt für dieses Profil auf allen Geräten').length).toBeGreaterThan(
      0,
    );
    fireEvent.click(pill('Wie der Fernseher'));
    await screen.findByRole('heading', { level: 1, name: 'Settings' });
  });

  it('keeps the texts and shows the failure line when the write fails', async () => {
    const { writes } = await open({ tv: 'en-US', values: { [SETTING]: 'en' } });
    await waitFor(() => expect(marked()).toEqual(['English']));
    writes.putStatus = 500;
    fireEvent.click(pill('Deutsch'));
    await waitFor(() => expect(writes.puts).toHaveLength(1));
    expect(await screen.findByText(SAVE_FAILED)).toBeInTheDocument();
    expect(marked()).toEqual(['English']);
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
  });

  it('is busy while a write runs: a second press does nothing', async () => {
    let release = () => {};
    const { writes } = await open({ values: { [SETTING]: 'en' } });
    writes.putGate = new Promise<void>((resolve) => (release = resolve));
    fireEvent.click(pill('Deutsch'));
    await waitFor(() => expect(writes.puts).toHaveLength(1));
    expect(row()).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(pill('Match device'));
    release();
    await waitFor(() => expect(row()).toHaveAttribute('aria-busy', 'false'));
    expect(writes.puts).toHaveLength(1);
  });

  it('is hidden when the server does not know the key, and the app follows the TV', async () => {
    vi.spyOn(window.navigator, 'language', 'get').mockReturnValue('de-DE');
    serveSettings(server, { manifestRevision: 27, values: { [SETTING]: 'en' } });
    renderWithSilo(
      <>
        <ProfileLanguage />
        <SettingsScreen onBack={() => undefined} {...launchProps()} />
      </>,
      { lang: undefined, session: signedIn() },
    );
    const nav = await screen.findByRole('button', { name: 'Sprache & Untertitel' });
    fireEvent.mouseMove(nav);
    await screen.findByTestId('settings-audio-language');
    expect(screen.getByRole('heading', { level: 1, name: 'Einstellungen' })).toBeInTheDocument();
    expect(screen.queryByTestId('settings-language')).toBeNull();
  });

  it('is the first row of the Language group, ahead of the spoken language', async () => {
    await open();
    const pane = screen.getByTestId('settings-pane-language');
    const order = Array.from(
      pane.querySelectorAll('.settings-group, .settings-row > [data-testid]'),
    ).map((el) => el.getAttribute('data-testid') ?? el.textContent);
    expect(order.slice(0, 3)).toEqual(['Language', 'settings-language', 'settings-audio-language']);
  });

  it('is operated by keyboard: Right walks the pills, OK writes the pick, Down goes on to the next row', async () => {
    const { writes } = await open({ values: { [SETTING]: 'en' } });
    await waitFor(() => expect(marked()).toEqual(['English']));
    await pressKey(KEY.right);
    await waitFor(() => expect(pill('English')).toHaveFocus());
    await pressKey(KEY.left);
    await waitFor(() => expect(pill('Deutsch')).toHaveFocus());
    await pressKey(KEY.left);
    await waitFor(() => expect(pill('Match device')).toHaveFocus());
    await pressKey(KEY.enter);
    await waitFor(() =>
      expect(writes.puts).toEqual([{ key: SETTING, scope: 'profile', value: null }]),
    );
    await waitFor(() => expect(marked()).toEqual(['Match device']));
    expect(pill('Match device')).toHaveFocus();
    await pressKey(KEY.down);
    await waitFor(() => expect(screen.getByTestId('settings-audio-language')).toHaveFocus());
  });
});
