import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Session } from '../../api/session';
import { account } from '../../test/apiFixtures';
import { KEY as REMOTE, pressKey } from '../../test/keys';
import { launchProps } from '../../test/launchFixtures';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
import { selectSection } from '../../test/selectSection';
import { serveLayeredSettings, type SettingsServe } from '../../test/settingsFixtures';
import { languageOptions } from './languageChoices';
import { SettingsScreen } from './SettingsScreen';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const KEY = 'catalog.metadata_language_overrides';
const SAVE_FAILED = 'This setting could not be saved. Try again.';

/** Opens Language & Subtitles for a profile with these exceptions. */
async function openExceptions(exceptions: unknown, serve?: SettingsServe) {
  const session = new Session(memoryStorage());
  session.set({
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  const fake = serveLayeredSettings(server, { profile: { [KEY]: exceptions }, serve });
  renderWithSilo(<SettingsScreen onBack={() => undefined} {...launchProps()} />, { session });
  await selectSection(await screen.findByRole('button', { name: 'Language & Subtitles' }));
  await screen.findByTestId('settings-subtitle-mode');
  return fake;
}

const row = () => within(screen.getByTestId('settings-language-exceptions'));
const pills = () =>
  row()
    .getAllByRole('button')
    .map((pill) => pill.textContent);
/** Opens the list of one exception and presses what has this name there. */
const change = async (exception: string, role: 'radio' | 'button', name: string) => {
  fireEvent.click(row().getByRole('button', { name: exception }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole(role, { name }));
};

describe('the exceptions to the metadata language', () => {
  it('ignores what is no exception, and changes one without touching the others', async () => {
    const { writes } = await openExceptions({
      ja: 'en',
      fr: 'x-silo-original',
      ko: 'pt-BR',
      fil: 'de',
      Norwegian: 'de',
      sv: 7,
      da: 'not a language',
    });
    expect(pills()).toEqual([
      'FIL → German',
      'French → Original language',
      'Japanese → English',
      'Korean → Portuguese (Brazil)',
      'Add exception',
    ]);
    await change('Japanese → English', 'radio', 'Italian');
    await row().findByRole('button', { name: 'Japanese → Italian' });
    expect(writes.puts).toMatchObject([
      { scope: 'profile', value: { ja: 'it', fr: 'x-silo-original', ko: 'pt-BR', fil: 'de' } },
    ]);
  });

  it('offers a language once and without a region, and writes only what both lists have chosen', async () => {
    const { writes } = await openExceptions(
      { eng: 'de' },
      { suggested: { 'catalog.metadata_language': ['pt-BR'] } },
    );
    const add = row().getByRole('button', { name: 'Add exception' });
    fireEvent.click(add);
    const sources = within(await screen.findByRole('dialog'));
    expect(sources.queryByRole('radio', { name: 'English' })).toBeNull();
    expect(sources.queryByRole('radio', { name: 'Portuguese (Brazil)' })).toBeNull();
    fireEvent.click(sources.getByRole('radio', { name: 'Portuguese' }));
    await screen.findByRole('dialog', { name: 'Metadata language for Portuguese' });
    await pressKey(REMOTE.back);
    expect(screen.queryByRole('dialog')).toBeNull();

    let answer!: () => void;
    writes.putGate = new Promise((resolve) => (answer = resolve));
    await change('English → German', 'radio', 'Italian');
    // While it is written a press opens nothing.
    fireEvent.click(row().getByRole('button', { name: 'English → German' }));
    fireEvent.click(add);
    expect(screen.queryByRole('dialog')).toBeNull();
    answer();
    await row().findByRole('button', { name: 'English → Italian' });
    expect(writes.puts.map(({ value }) => value)).toEqual([{ eng: 'it' }]);
  });

  it('keeps them after a write or a removal that fails, and says so until one works', async () => {
    const { writes } = await openExceptions({ ja: 'en' });
    writes.putStatus = 500;
    await change('Japanese → English', 'radio', 'Italian');
    await screen.findByText(SAVE_FAILED);
    expect(pills()).toEqual(['Japanese → English', 'Add exception']);
    writes.putStatus = 200;
    await change('Japanese → English', 'radio', 'Italian');
    await row().findByRole('button', { name: 'Japanese → Italian' });
    await waitFor(() => expect(screen.queryByText(SAVE_FAILED)).toBeNull());
    writes.deleteStatus = 500;
    await change('Japanese → Italian', 'button', 'Remove exception');
    await screen.findByText(SAVE_FAILED);
    expect(pills()).toEqual(['Japanese → Italian', 'Add exception']);
  });

  it('offers no more once every language has one, and the button hands on the focus', async () => {
    const all = languageOptions({ stored: null, regional: false, suggested: [], lang: 'en' });
    const allButGerman = all.filter(({ tag }) => tag !== 'de').map(({ tag }) => [tag, 'de']);
    await openExceptions(Object.fromEntries(allButGerman));
    const add = row().getByRole('button', { name: 'Add exception' });
    add.focus();
    fireEvent.click(add);
    const sources = within(await screen.findByRole('dialog'));
    expect(sources.getAllByRole('radio').map((one) => one.textContent)).toEqual(['German']);
    fireEvent.click(sources.getByRole('radio'));
    const targets = within(
      await screen.findByRole('dialog', { name: 'Metadata language for German' }),
    );
    fireEvent.click(targets.getByRole('radio', { name: 'Original language' }));
    await row().findByRole('button', { name: 'German → Original language' });
    expect(row().queryByRole('button', { name: 'Add exception' })).toBeNull();
    // At once: the library would do it too, but later, and until then no key works.
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    expect(row().getByRole('button', { name: 'Arabic → German' })).toHaveFocus();
  });

  it('has no row on a server below revision 3', async () => {
    await openExceptions({}, { manifestRevision: 2 });
    expect(screen.getByTestId('settings-metadata-language')).toBeVisible();
    expect(screen.queryByTestId('settings-language-exceptions')).toBeNull();
  });
});
