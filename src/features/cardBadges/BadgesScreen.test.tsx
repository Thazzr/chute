import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { useState } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { BASE_URL } from '../../test/apiFixtures';
import { serverBadge } from '../../test/flowFixtures';
import { KEY, pressKey } from '../../test/keys';
import { launchProps } from '../../test/launchFixtures';
import { renderWithSilo } from '../../test/renderFlow';
import { selectSection } from '../../test/selectSection';
import { serveLayeredSettings, type SettingsServe } from '../../test/settingsFixtures';
import { signedInSession } from '../../test/spoilerFixtures';
import { useProfileSettings } from '../settings/profileSettings';
import { SettingsScreen } from '../settings/SettingsScreen';
import { BadgesScreen } from './BadgesScreen';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const entry = (enabled: boolean) => ({ enabled, position: 'top-left' });
const focusKey = () => document.activeElement?.getAttribute('data-focus-key');

/** The screen after the page, once the settings of the profile that is open then are read. */
function Left() {
  return useProfileSettings().answered ? <p>left</p> : null;
}

/** The page for a profile that has stored `profile`, once its badges are drawn. */
async function openPage(profile: Record<string, unknown>, serve: SettingsServe = {}) {
  const served = serveLayeredSettings(server, { profile, serve });
  // A server too old to tell which ratings it shows.
  server.use(
    http.get(
      `${BASE_URL}/api/v2/capabilities/ratings`,
      () => new HttpResponse(null, { status: 404 }),
    ),
  );
  const onOff = vi.fn();
  function Host() {
    const [open, setOpen] = useState(true);
    return (
      <>
        <button onClick={() => setOpen(!open)}>leave or return</button>
        {open ? <BadgesScreen onOff={onOff} /> : <Left />}
      </>
    );
  }
  const session = signedInSession();
  renderWithSilo(<Host />, { session });
  const resolution = await screen.findByTestId('badges-resolution');
  // In the app the settings have read everything before the page opens; here it starts without.
  onOff.mockClear();
  const leaveOrReturn = () => fireEvent.click(screen.getByText('leave or return'));
  return { ...served, session, onOff, leaveOrReturn, resolution };
}

const stored = (writes: { puts: { value: unknown }[] }, id: string) =>
  writes.puts.map(
    ({ value }) => (value as { items: Record<string, { enabled: boolean }> }).items[id]?.enabled,
  );

describe('the page of the single badges', () => {
  const custom_overlays = [
    serverBadge('oscars', { name: 'Oscars', default_enabled: false, sort_order: 2 }),
    serverBadge('top', { name: 'Top list', label: 'Top 250', description: 'The best 250.' }),
  ];

  it('names the combined badge that hides one, marks no style for the band, and keeps what a refused write did not change', async () => {
    const { writes, resolution } = await openPage({
      'ui.card_overlays': {
        version: 2,
        preset: 'band',
        order: [],
        items: { resolution: entry(true), resolution_hdr: entry(true) },
      },
    });
    expect(resolution).toHaveTextContent('combined badge “Resolution and HDR”');
    expect(screen.getByTestId('badges-rating_imdb')).toBeInTheDocument();
    expect(screen.queryByTestId('badges-rating_rt')).toBeNull();
    const styles = within(screen.getByRole('radiogroup', { name: 'Style' }));
    expect(styles.getAllByRole('radio')).toHaveLength(6);
    expect(styles.queryByRole('radio', { checked: true })).toBeNull();

    writes.putStatus = 403;
    fireEvent.click(resolution);
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be saved');
    expect(resolution).toHaveAttribute('aria-checked', 'true');
    writes.putStatus = 200;
    fireEvent.click(resolution);
    await waitFor(() => expect(resolution).toHaveAttribute('aria-checked', 'false'));
    expect(screen.queryByRole('alert')).toBeNull();
    // A badge that is off is hidden by none.
    expect(resolution).not.toHaveTextContent('combined badge');
  });

  it('writes one change for each press, in their order, and none for the repeats of a held OK or the style in effect', async () => {
    const { writes, resolution } = await openPage({});
    fireEvent.click(screen.getByRole('radio', { checked: true }));
    await pressKey(KEY.down);
    await waitFor(() => expect(resolution).toHaveFocus());
    fireEvent.keyDown(window, { keyCode: KEY.enter });
    for (let i = 0; i < 3; i += 1) fireEvent.keyDown(window, { keyCode: KEY.enter, repeat: true });
    fireEvent.keyUp(window, { keyCode: KEY.enter });
    // Both before the first is through.
    fireEvent.click(screen.getByTestId('badges-year'));
    fireEvent.click(resolution);
    await waitFor(() => expect(writes.puts).toHaveLength(3));
    expect(stored(writes, 'resolution')).toEqual([false, false, true]);
    expect(stored(writes, 'year')).toEqual([undefined, true, true]);
    await waitFor(() => expect(resolution).toHaveAttribute('aria-checked', 'true'));
  });

  it('writes nothing over settings that could not be read, and says so', async () => {
    const { writes, resolution } = await openPage(
      {},
      { effective: 'fail', overlayConfig: { custom_overlays } },
    );
    for (const row of [resolution, screen.getByTestId('badges-custom:top')]) {
      fireEvent.click(row);
      expect(await screen.findByRole('alert')).toHaveTextContent('could not be saved');
    }
    expect(writes.puts).toEqual([]);
  });

  it('does not write for the next profile what waited for the one before', async () => {
    const { writes, session, leaveOrReturn, resolution } = await openPage({});
    let answer = () => {};
    writes.putGate = new Promise((resolve) => (answer = resolve));
    fireEvent.click(resolution);
    fireEvent.click(screen.getByTestId('badges-year'));
    await waitFor(() => expect(writes.puts).toHaveLength(1));
    session.update({ profileId: 'p2' });
    leaveOrReturn();
    await screen.findByText('left');
    answer();
    expect(await screen.findByText(/could not be saved/)).toBeInTheDocument();
    expect(writes.puts).toHaveLength(1);
  });

  it('shows what another device has stored since, each time it opens', async () => {
    const { layers, sync, leaveOrReturn } = await openPage({});
    expect(screen.queryByTestId('badges-reset')).toBeNull();
    leaveOrReturn();
    layers.profile['ui.card_overlays'] = { version: 2, items: { resolution: entry(false) } };
    sync();
    leaveOrReturn();
    expect(await screen.findByTestId('badges-reset')).toBeInTheDocument();
    expect(screen.getByTestId('badges-resolution')).toHaveAttribute('aria-checked', 'false');
  });

  it('says it on the next screen when a write fails after the page was left', async () => {
    const { writes, leaveOrReturn, resolution } = await openPage({});
    let answer = () => {};
    writes.putGate = new Promise((resolve) => (answer = resolve));
    writes.putStatus = 500;
    fireEvent.click(resolution);
    await waitFor(() => expect(writes.puts).toHaveLength(1));
    leaveOrReturn();
    answer();
    expect(await screen.findByText(/could not be saved/)).toBeInTheDocument();
    expect(screen.getByText('left')).toBeInTheDocument();
  });

  it('asks before a reset, stays on the button when it fails, and goes to the styles when it drops everything', async () => {
    const { writes, layers, onOff } = await openPage({
      'ui.card_overlays': { version: 2, preset: 'pill', items: {} },
    });
    const reset = async () => {
      fireEvent.click(await screen.findByTestId('badges-reset'));
      await waitFor(() => expect(focusKey()).toBe('badges-reset-keep'));
      await pressKey(KEY.down);
      await pressKey(KEY.enter);
    };
    await waitFor(() => expect(screen.getByTestId('badges-reset')).toBeInTheDocument());
    act(() => screen.getByTestId('badges-reset').focus());
    writes.deleteStatus = 403;
    await reset();
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be saved');
    expect(focusKey()).toBe('badges-reset');
    for (const [key, at] of [
      [KEY.down, 'badges-style-pill'],
      [KEY.down, 'badges-resolution'],
      [KEY.left, 'badges-resolution'],
      [KEY.up, 'badges-style-pill'],
      [KEY.up, 'badges-reset'],
    ] as const) {
      await pressKey(key);
      expect(focusKey()).toBe(at);
    }

    writes.deleteStatus = 204;
    writes.deletes.length = 0;
    await reset();
    await waitFor(() => expect(focusKey()).toBe('badges-style-classic'));
    expect(layers.profile).toEqual({});
    expect(writes.deletes.map(({ key, scope }) => `${key} ${scope}`).sort()).toEqual([
      'ui.card_overlays profile',
      'ui.card_overlays_enabled profile',
      'ui.custom_card_overlays profile',
    ]);
    expect(onOff).not.toHaveBeenCalled();
  });

  it('closes after a reset that turns the badges off', async () => {
    const { onOff } = await openPage(
      { 'ui.card_overlays_enabled': true },
      { overlayConfig: { enabled: false } },
    );
    fireEvent.click(await screen.findByTestId('badges-reset'));
    const question = within(await screen.findByTestId('badges-reset-dialog'));
    fireEvent.click(question.getByRole('button', { name: 'Reset badges' }));
    await waitFor(() => expect(onOff).toHaveBeenCalled());
  });

  it("lists the server's own badges last, in the order they are drawn, and turns them on and off", async () => {
    const { writes } = await openPage({}, { overlayConfig: { custom_overlays } });
    const rows = screen.getAllByRole('switch').slice(-2);
    expect(rows.map((row) => row.textContent)).toEqual(['Top listThe best 250.', 'Oscars']);
    expect(rows.map((row) => row.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    fireEvent.click(rows[1]!);
    // It has neither a label nor a picture: a title's value stands for both.
    expect(await within(screen.getByTestId('badges-samples')).findAllByText('Oscars')).not.toEqual(
      [],
    );
    expect(writes.puts).toEqual([
      {
        key: 'ui.custom_card_overlays',
        scope: 'profile',
        value: { version: 1, items: { 'custom:oscars': { enabled: true } } },
      },
    ]);
  });

  it('has no group for them on a server that cannot store a choice, or that defines none', async () => {
    await openPage({}, { overlayConfig: { custom_overlays }, manifestRevision: 37 });
    expect(screen.queryByText('From your server')).toBeNull();
    cleanup();
    await openPage({});
    expect(screen.queryByText('From your server')).toBeNull();
  });
});

describe('the row that opens it', () => {
  /** The Appearance section, once every read has answered. */
  async function appearance(serve: SettingsServe) {
    serveLayeredSettings(server, { serve });
    const { queryClient } = renderWithSilo(
      <SettingsScreen onBack={() => undefined} {...launchProps()} />,
      {
        session: signedInSession(),
        cardPrefs: false,
      },
    );
    await selectSection(await screen.findByRole('button', { name: 'Appearance' }));
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  }

  it('follows the switch above it, the server default included', async () => {
    await appearance({ overlayConfig: { enabled: false } });
    expect(screen.queryByTestId('settings-choose-badges')).toBeNull();
    fireEvent.click(
      within(screen.getByTestId('settings-badges')).getByRole('radio', { name: 'On' }),
    );
    expect(await screen.findByTestId('settings-choose-badges')).toBeInTheDocument();
  });

  it.each<[string, SettingsServe]>([
    ['the defaults could not be read', { overlayConfig: 'fail' }],
    ["the profile's values could not be read", { effective: 'fail' }],
    ['the server is too old for the switch', { manifestRevision: 7 }],
  ])('is not there when %s', async (_why, serve) => {
    await appearance(serve);
    expect(screen.queryByTestId('settings-choose-badges')).toBeNull();
  });
});
