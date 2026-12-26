import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { Session } from '../../api/session';
import { account } from '../../test/apiFixtures';
import { KEY, pressKey } from '../../test/keys';
import { launchProps } from '../../test/launchFixtures';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
import { selectSection } from '../../test/selectSection';
import { serveLayeredSettings } from '../../test/settingsFixtures';
import { ProfileReadability } from './ProfileReadability';
import { SettingsScreen } from './SettingsScreen';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => window.localStorage.clear());

const SIZE = 'settings-text-size';
const WEIGHT = 'settings-text-weight';
const CONTRAST = 'settings-contrast';
const ALL = 'settings-readability-all';
const PROFILE = 'settings-readability-profile';

/** What the root element tells the stylesheets: text scale, text weight, contrast. */
const applied = () => {
  const root = document.documentElement;
  return [
    root.style.getPropertyValue('--text-scale'),
    root.getAttribute('data-text-weight'),
    root.getAttribute('data-high-contrast'),
  ];
};
const DEFAULTS = ['', null, null];

/** The Appearance section of an open profile that can be left with a button. */
function Profile() {
  const [open, setOpen] = useState(true);
  if (!open) return null;
  return (
    <>
      <ProfileReadability />
      <SettingsScreen onBack={() => undefined} {...launchProps()} />
      <button onClick={() => setOpen(false)}>leave</button>
    </>
  );
}

async function openSection(stored: Parameters<typeof serveLayeredSettings>[1]) {
  const fake = serveLayeredSettings(server, stored);
  const session = new Session(memoryStorage());
  session.set({
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  renderWithSilo(<Profile />, { lang: undefined, session });
  await selectSection(await screen.findByRole('button', { name: 'Appearance' }));
  return fake;
}

const pick = (id: string, name: string) =>
  fireEvent.click(within(screen.getByTestId(id)).getByRole('radio', { name }));
const marked = () =>
  [SIZE, WEIGHT, CONTRAST].map(
    (id) => within(screen.getByTestId(id)).getByRole('radio', { checked: true }).textContent,
  );
const actions = () => [ALL, PROFILE].filter((id) => screen.queryByTestId(id) !== null);

it("draws the app in the profile's values, follows a choice written for this TV, and forgets them when the profile is left", async () => {
  const { writes } = await openSection({
    profile: { 'ui.text_scale': 'x-large' },
  });
  await waitFor(() => expect(applied()).toEqual(['1.25', null, null]));
  expect(marked()).toEqual(['Extra large', 'Default', 'Standard']);
  expect(actions()).toEqual([]);

  pick(SIZE, 'Large');
  await waitFor(() => expect(applied()).toEqual(['1.125', null, null]));
  pick(WEIGHT, 'Bolder');
  await waitFor(() => expect(applied()).toEqual(['1.125', 'strong', null]));
  pick(CONTRAST, 'High');
  await waitFor(() => expect(applied()).toEqual(['1.125', 'strong', 'true']));
  expect(marked()).toEqual(['Large', 'Bolder', 'High']);
  expect(actions()).toEqual([ALL, PROFILE]);
  expect(writes.puts).toEqual([
    { key: 'ui.text_scale', scope: 'profile_device', value: 'large' },
    { key: 'ui.text_weight', scope: 'profile_device', value: 'strong' },
    { key: 'ui.high_contrast', scope: 'profile_device', value: true },
  ]);

  fireEvent.click(screen.getByRole('button', { name: 'leave' }));
  expect(applied()).toEqual(DEFAULTS);
});

it("applies this TV's look to all devices: the three values go to the profile and this TV keeps none", async () => {
  const { layers, writes } = await openSection({
    profile: { 'ui.text_scale': 'large', 'ui.high_contrast': true },
    device: { 'ui.text_scale': 'x-large', 'ui.text_weight': 'strong', 'ui.high_contrast': false },
  });
  const all = await screen.findByTestId(ALL);
  fireEvent.mouseMove(all);
  await waitFor(() => expect(all).toHaveFocus());
  await pressKey(KEY.enter);

  await waitFor(() => expect(actions()).toEqual([]));
  expect(layers).toEqual({
    profile: { 'ui.text_scale': 'x-large', 'ui.text_weight': 'strong', 'ui.high_contrast': false },
    device: {},
  });
  // The profile holds the values before this TV gives its own up.
  expect(writes.order.lastIndexOf('PUT profile')).toBeLessThan(
    writes.order.indexOf('DELETE profile_device'),
  );
  expect(applied()).toEqual(['1.25', 'strong', null]);
  // The row that held the focus is gone.
  await waitFor(() =>
    expect(screen.getByTestId(SIZE)).toContainElement(document.activeElement as HTMLElement),
  );
});

it("goes back to the profile's values by dropping this TV's own", async () => {
  const { layers, writes } = await openSection({
    profile: { 'ui.text_scale': 'large' },
    device: { 'ui.text_scale': 'x-large', 'ui.high_contrast': true },
  });
  fireEvent.click(await screen.findByTestId(PROFILE));
  await waitFor(() => expect(applied()).toEqual(['1.125', null, null]));
  expect(actions()).toEqual([]);
  expect(layers).toEqual({ profile: { 'ui.text_scale': 'large' }, device: {} });
  expect(writes.puts).toEqual([]);
});

it('stops at a step that fails, says so at the row that was used and leaves the look as it is', async () => {
  const { writes } = await openSection({ device: { 'ui.text_scale': 'x-large' } });
  await screen.findByTestId(ALL);
  const failedRows = () =>
    screen
      .queryAllByText('This setting could not be saved. Try again.')
      .map((line) => line.closest('.settings-row')!);
  writes.putStatus = 500;
  fireEvent.click(screen.getByTestId(ALL));
  await waitFor(() => expect(failedRows()).toHaveLength(1));
  expect(failedRows()[0]).toContainElement(screen.getByTestId(ALL));
  expect(writes.order).toEqual(['PUT profile']);

  pick(SIZE, 'Large');
  await waitFor(() => expect(failedRows()[0]).toContainElement(screen.getByTestId(SIZE)));
  expect(marked()[0]).toBe('Extra large');
  expect(applied()).toEqual(['1.25', null, null]);
});
