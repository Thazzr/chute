import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Session } from '../../api/session';
import { BASE_URL, account } from '../../test/apiFixtures';
import { launchProps } from '../../test/launchFixtures';
import { KEY, pressKey } from '../../test/keys';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
import { serveSettings } from '../../test/settingsFixtures';
import { LAUNCH_MODES, ProfileLaunchPrefs, type LaunchMode } from '../profiles/launchPrefs';
import { SettingsScreen } from './SettingsScreen';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  server.resetHandlers();
  cleanup();
});
afterAll(() => server.close());

const OTHER = 'https://other.example';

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

async function openTv(
  options: { lang?: 'de' | 'en'; prefs?: ProfileLaunchPrefs; signedOut?: boolean } = {},
) {
  const prefs = options.prefs ?? new ProfileLaunchPrefs(memoryStorage());
  if (!options.signedOut) serveSettings(server);
  renderWithSilo(<SettingsScreen onBack={() => undefined} {...launchProps(prefs)} />, {
    lang: options.lang,
    ...(options.signedOut ? {} : { session: signedIn() }),
  });
  const tv = await screen.findByRole('button', {
    name: options.lang === 'de' ? 'Dieser TV' : 'This TV',
  });
  fireEvent.mouseMove(tv);
  await waitFor(() => expect(tv).toHaveAttribute('aria-current', 'true'));
  return { prefs };
}

const pane = () => screen.getByTestId('settings-pane-tv');
const pill = (name: string) =>
  within(screen.getByTestId('settings-launch')).getByRole('radio', { name });
const LABELS = ['Automatic', 'Every time', 'After 1 hour', 'After 12 hours'];

describe('the launch row in This TV', () => {
  it('is the first row, with its title, hint and scope line', async () => {
    await openTv();
    const first = pane().querySelector('.settings-row')!;
    expect(first).toContainElement(screen.getByTestId('settings-launch'));
    expect(first).toHaveTextContent('Profile at launch');
    expect(first).toHaveTextContent('When to ask who is watching.');
    expect(first).toHaveTextContent('Applies only to this TV');
  });

  it('is there without a signed-in profile, and in German', async () => {
    await openTv({ lang: 'de', signedOut: true });
    const first = pane().querySelector('.settings-row')!;
    expect(first).toHaveTextContent('Profil beim Start');
    expect(first).toContainElement(screen.getByTestId('settings-launch'));
  });

  it('offers the modes in the order of the avatar menu, with the same words', async () => {
    await openTv();
    expect(
      within(screen.getByTestId('settings-launch'))
        .getAllByRole('radio')
        .map((radio) => radio.textContent),
    ).toEqual(LABELS);
    expect(LAUNCH_MODES).toHaveLength(LABELS.length);
  });

  it('has the words in German', async () => {
    await openTv({ lang: 'de' });
    expect(
      within(screen.getByTestId('settings-launch'))
        .getAllByRole('radio')
        .map((radio) => radio.textContent),
    ).toEqual(['Automatisch', 'Jedes Mal', 'Nach 1 Stunde', 'Nach 12 Stunden']);
  });

  it.each(LAUNCH_MODES.map((mode, index) => [mode, LABELS[index]!] as const))(
    'marks %s when that is the stored mode, and no other pill',
    async (mode, label) => {
      const prefs = new ProfileLaunchPrefs(memoryStorage());
      prefs.setMode(BASE_URL, mode);
      await openTv({ prefs });
      for (const other of LABELS) {
        const marked = other === label;
        expect(pill(other)).toHaveAttribute('aria-checked', String(marked));
        expect(pill(other).classList.contains('selected')).toBe(marked);
      }
    },
  );

  it('marks Every time on a TV that never chose', async () => {
    await openTv();
    expect(pill('Every time')).toHaveAttribute('aria-checked', 'true');
  });

  it('stores a pick for the current server only and marks it at once', async () => {
    const prefs = new ProfileLaunchPrefs(memoryStorage());
    prefs.setMode(OTHER, 'hour');
    await openTv({ prefs });
    fireEvent.click(pill('After 12 hours'));
    expect(prefs.get(BASE_URL).mode).toBe('halfday');
    expect(prefs.get(OTHER).mode).toBe('hour');
    expect(pill('After 12 hours')).toHaveAttribute('aria-checked', 'true');
    expect(pill('After 12 hours')).toHaveClass('selected');
    expect(pill('Every time')).toHaveAttribute('aria-checked', 'false');
    expect(pill('Every time')).not.toHaveClass('selected');
  });

  it('answers the "Open automatically?" question too, as the avatar menu does', async () => {
    const prefs = new ProfileLaunchPrefs(memoryStorage());
    await openTv({ prefs });
    expect(prefs.get(BASE_URL).offered).toBe(false);
    fireEvent.click(pill('Automatic'));
    expect(prefs.get(BASE_URL)).toMatchObject({ mode: 'automatic', offered: true });
  });

  it('is operated by keyboard: Right to a pill, OK picks it', async () => {
    const prefs = new ProfileLaunchPrefs(memoryStorage());
    await openTv({ prefs });
    await pressKey(KEY.right);
    await waitFor(() => expect(pill('Every time')).toHaveFocus());
    await pressKey(KEY.right);
    await waitFor(() => expect(pill('After 1 hour')).toHaveFocus());
    await pressKey(KEY.enter);
    expect(prefs.get(BASE_URL).mode).toBe('hour');
    expect(pill('After 1 hour')).toHaveAttribute('aria-checked', 'true');
  });

  it.each(LAUNCH_MODES)(
    'shows a choice made elsewhere (the avatar menu): %s',
    async (mode: LaunchMode) => {
      const prefs = new ProfileLaunchPrefs(memoryStorage());
      prefs.setMode(BASE_URL, mode === 'automatic' ? 'hour' : 'automatic');
      await openTv({ prefs });
      act(() => prefs.setMode(BASE_URL, mode));
      const label = LABELS[LAUNCH_MODES.indexOf(mode)]!;
      expect(pill(label)).toHaveAttribute('aria-checked', 'true');
      expect(
        within(screen.getByTestId('settings-launch')).getAllByRole('radio', { checked: true }),
      ).toHaveLength(1);
    },
  );

  it('does not show a choice made for another server', async () => {
    const prefs = new ProfileLaunchPrefs(memoryStorage());
    await openTv({ prefs });
    act(() => prefs.setMode(OTHER, 'automatic'));
    expect(pill('Every time')).toHaveAttribute('aria-checked', 'true');
    expect(pill('Automatic')).toHaveAttribute('aria-checked', 'false');
  });
});
