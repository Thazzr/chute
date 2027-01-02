import { QueryClient } from '@tanstack/react-query';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Session } from '../../api/session';
import { BASE_URL, account } from '../../test/apiFixtures';
import { KEY, pressKey } from '../../test/keys';
import { memoryStorage, newQueryClient, renderWithSilo } from '../../test/renderFlow';
import { BUFFERING_FEATURE } from '../../playback/session/bufferingQuality';
import { selectSection } from '../../test/selectSection';
import {
  serveLearnedLimit,
  serveSettingWrites,
  serveSettings,
  type LearnedLimitServe,
} from '../../test/settingsFixtures';
import { PROFILE_SETTINGS } from './profileSettings';
import { SettingsScreen } from './SettingsScreen';
import { launchProps } from '../../test/launchFixtures';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  vi.restoreAllMocks();
  server.resetHandlers();
});
afterAll(() => server.close());
beforeEach(() => {
  window.localStorage.clear();
});

/** Noon on a day of October on this machine's calendar: noon UTC is the next day in Auckland. */
const octoberNoon = (day: number) => new Date(2026, 9, day, 12).toISOString();
const LIMIT = { kbps: 4567, observed_at: octoberNoon(17) };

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

interface Open extends LearnedLimitServe {
  values?: Record<string, unknown>;
  lang?: 'de' | 'en';
  queryClient?: QueryClient;
}

async function renderPlayback(options: Open = {}) {
  const stored: Record<string, unknown> = { ...options.values };
  serveSettings(server, { values: stored });
  serveSettingWrites(server, stored);
  const calls = serveLearnedLimit(server, { limit: LIMIT, ...options });
  renderWithSilo(<SettingsScreen onBack={() => undefined} {...launchProps()} />, {
    lang: options.lang,
    queryClient: options.queryClient,
    session: signedIn(),
  });
  const nav = await screen.findByRole('button', {
    name: options.lang === 'de' ? 'Wiedergabe' : 'Playback',
  });
  await selectSection(nav);
  return calls;
}

async function openPlayback(options: Open = {}) {
  const calls = await renderPlayback(options);
  await screen.findByTestId('settings-buffering');
  return calls;
}

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 80)));
const limitButton = () => screen.queryByTestId('settings-learned-limit');
const title = () => screen.queryByTestId('settings-learned-limit-title');

/** Focus on the Reset button: Right enters the rows, Down walks to it (quality and bitrate, each with its button, and buffering). */
async function focusReset() {
  await pressKey(KEY.right);
  for (let i = 0; i < 5; i += 1) await pressKey(KEY.down);
  await waitFor(() => expect(limitButton()).toHaveFocus());
}

/** Puts the local time 13 hours ahead of UTC. `process.env.TZ` would not reach a worker thread. */
function liveInAuckland() {
  for (const part of ['FullYear', 'Month', 'Date'] as const) {
    vi.spyOn(Date.prototype, `get${part}`).mockImplementation(function (this: Date) {
      return new Date(this.getTime() + 13 * 3600_000)[`getUTC${part}`]();
    });
  }
}

describe('the learned limit row', () => {
  it.each([
    ['YYYY-MM-DD', 'Limited to 4.5 Mbps after buffering on 2026-10-17'],
    ['DD/MM/YYYY', 'Limited to 4.5 Mbps after buffering on 17 Oct'],
  ])('writes the date by the date format %s', async (format, text) => {
    await openPlayback({ values: { 'ui.date_format': format } });
    await screen.findByTestId('settings-learned-limit');
    await waitFor(() => expect(title()).toHaveTextContent(text));
  });

  it.each([
    ['auto', '2026-12-31T20:00:00.000Z', 'Limited to 4.5 Mbps after buffering on Jan 1'],
    ['YYYY-MM-DD', '2026-12-31T20:00:00.000Z', 'Limited to 4.5 Mbps after buffering on 2027-01-01'],
  ])('writes the day and year of this TV’s calendar: %s at %s', async (format, observed, text) => {
    liveInAuckland();
    await openPlayback({
      values: { 'ui.date_format': format },
      limit: { kbps: 4567, observed_at: observed },
    });
    await screen.findByTestId('settings-learned-limit');
    await waitFor(() => expect(title()).toHaveTextContent(text));
  });

  it('shows under the buffering row, with its text, scope line and a Reset button', async () => {
    await openPlayback();
    await screen.findByTestId('settings-learned-limit');
    expect(title()).toHaveTextContent('Limited to 4.5 Mbps after buffering on Oct 17');
    const row = title()!.closest('.settings-row')!;
    expect(row.previousElementSibling).toContainElement(screen.getByTestId('settings-buffering'));
    expect(row).toHaveTextContent(
      'Auto plays up to this rate on this TV until the limit runs out or you reset it.',
    );
    expect(limitButton()).toHaveTextContent('Reset');
    expect(limitButton()).toHaveAttribute('aria-disabled', 'false');
    // The group's heading stays on its first row.
    expect(
      screen.getByText('Quality', { selector: '.settings-group' }).closest('.settings-row'),
    ).toContainElement(screen.getByTestId('settings-quality'));
  });

  it.each([
    [999, 'en', 'Limited to 999 kbps after buffering on Oct 17'],
    [1000, 'en', 'Limited to 1 Mbps after buffering on Oct 17'],
    [4567, 'en', 'Limited to 4.5 Mbps after buffering on Oct 17'],
    [9999, 'en', 'Limited to 9.9 Mbps after buffering on Oct 17'],
    [10000, 'en', 'Limited to 10 Mbps after buffering on Oct 17'],
    [25999, 'en', 'Limited to 25 Mbps after buffering on Oct 17'],
    [999, 'de', 'Begrenzt auf 999 kbps nach Pufferung am 17. Okt.'],
    [1000, 'de', 'Begrenzt auf 1 Mbps nach Pufferung am 17. Okt.'],
    [4567, 'de', 'Begrenzt auf 4,5 Mbps nach Pufferung am 17. Okt.'],
    [9999, 'de', 'Begrenzt auf 9,9 Mbps nach Pufferung am 17. Okt.'],
    [10000, 'de', 'Begrenzt auf 10 Mbps nach Pufferung am 17. Okt.'],
    [25999, 'de', 'Begrenzt auf 25 Mbps nach Pufferung am 17. Okt.'],
  ] as const)('writes %s kbit/s floored (%s)', async (kbps, lang, text) => {
    await openPlayback({ lang, limit: { ...LIMIT, kbps } });
    await screen.findByTestId('settings-learned-limit');
    expect(title()).toHaveTextContent(text);
  });

  it('reads in German, with the decimal comma and the short German date', async () => {
    await openPlayback({ lang: 'de', limit: { ...LIMIT, kbps: 4567 } });
    await screen.findByTestId('settings-learned-limit');
    expect(title()).toHaveTextContent('Begrenzt auf 4,5 Mbps nach Pufferung am 17. Okt.');
    expect(limitButton()).toHaveTextContent('Zurücksetzen');
    expect(title()!.closest('.settings-row')).toHaveTextContent(
      'Auto spielt auf diesem TV höchstens mit dieser Rate, bis das Limit abläuft oder du es zurücksetzt.',
    );
  });

  it('is not shown when the server does not know the buffering setting', async () => {
    const def = PROFILE_SETTINGS['playback.buffering_quality_mode'] as { introducedIn: number };
    const before = def.introducedIn;
    def.introducedIn = 99;
    try {
      const calls = await renderPlayback();
      await screen.findByTestId('settings-quality');
      await settle();
      expect(limitButton()).toBeNull();
      // The capabilities are read for every section that depends on a feature, not for this row only.
      expect(calls.capabilities).toHaveLength(1);
    } finally {
      def.introducedIn = before;
    }
  });

  it('is not shown when the buffering mode is never, although the server holds a limit', async () => {
    const calls = await openPlayback({ values: { 'playback.buffering_quality_mode': 'never' } });
    await settle();
    // The connection is read all the same: the speed test's line shows it in this mode too.
    expect(calls.connection).toHaveLength(1);
    expect(limitButton()).toBeNull();
  });

  it('is not shown when the server lacks buffering_quality_v1, and the connection is not read', async () => {
    const calls = await openPlayback({ features: ['playback_plan_v3'] });
    await settle();
    expect(limitButton()).toBeNull();
    expect(calls.capabilities).toHaveLength(1);
    expect(calls.connection).toHaveLength(0);
  });

  it('is not shown when the connection has no learned limit', async () => {
    const calls = await openPlayback({ limit: null });
    await waitFor(() => expect(calls.connection).toHaveLength(1));
    await settle();
    expect(limitButton()).toBeNull();
  });

  it('is not shown when the capabilities read fails', async () => {
    const calls = await openPlayback({ capabilities: 'fail' });
    await waitFor(() => expect(calls.capabilities).toHaveLength(1));
    await settle();
    expect(limitButton()).toBeNull();
    expect(calls.connection).toHaveLength(0);
  });

  it('is not shown when the connection read fails', async () => {
    const calls = await openPlayback({ connection: 'fail' });
    await waitFor(() => expect(calls.connection).toHaveLength(1));
    await settle();
    expect(limitButton()).toBeNull();
  });

  it('is not shown while the connection read is pending', async () => {
    let release: () => void = () => undefined;
    const calls = await renderPlayback({
      connectionGate: new Promise<void>((resolve) => (release = resolve)),
    });
    await screen.findByTestId('settings-buffering');
    await waitFor(() => expect(calls.connection).toHaveLength(1));
    expect(limitButton()).toBeNull();
    release();
    await screen.findByTestId('settings-learned-limit');
  });
});

describe('resetting the learned limit', () => {
  it('sends one DELETE, reads the connection again, and the row leaves', async () => {
    const calls = await openPlayback();
    await screen.findByTestId('settings-learned-limit');
    fireEvent.click(limitButton()!);
    await waitFor(() => expect(limitButton()).toBeNull());
    expect(calls.resets).toHaveLength(1);
    expect(calls.connection).toHaveLength(2);
    expect(title()).toBeNull();
    // The rest of the group stays.
    expect(screen.getByTestId('settings-buffering')).toBeInTheDocument();
  });

  it('puts the focus on the buffering row when the row leaves under it', async () => {
    await openPlayback();
    await screen.findByTestId('settings-learned-limit');
    await focusReset();
    await pressKey(KEY.enter);
    await waitFor(() => expect(limitButton()).toBeNull());
    await waitFor(() =>
      expect(
        within(screen.getByTestId('settings-buffering')).getByRole('radio', {
          name: 'Automatically',
        }),
      ).toHaveFocus(),
    );
  });

  it('keeps the focus where it is when the row leaves from elsewhere', async () => {
    await openPlayback();
    await screen.findByTestId('settings-learned-limit');
    await pressKey(KEY.right);
    await waitFor(() =>
      expect(
        within(screen.getByTestId('settings-quality')).getByRole('radio', { name: 'Auto' }),
      ).toHaveFocus(),
    );
    // The mouse presses Reset: the focus does not take the row's leaving as a reason to move.
    fireEvent.click(limitButton()!);
    await waitFor(() => expect(limitButton()).toBeNull());
    await settle();
    expect(
      within(screen.getByTestId('settings-quality')).getByRole('radio', { name: 'Auto' }),
    ).toHaveFocus();
  });

  it('disables the button while the delete runs, and a second OK sends nothing', async () => {
    let release: () => void = () => undefined;
    const calls = await openPlayback({
      resetGate: new Promise<void>((resolve) => (release = resolve)),
    });
    await screen.findByTestId('settings-learned-limit');
    await focusReset();
    await pressKey(KEY.enter);
    await waitFor(() => expect(limitButton()).toHaveAttribute('aria-disabled', 'true'));
    await pressKey(KEY.enter);
    fireEvent.click(limitButton()!);
    await settle();
    expect(calls.resets).toHaveLength(1);
    release();
    await waitFor(() => expect(limitButton()).toBeNull());
    expect(calls.resets).toHaveLength(1);
  });

  it('keeps the row and says so when the delete fails, and the next try clears the message', async () => {
    const calls = await openPlayback({ resetStatus: 500 });
    await screen.findByTestId('settings-learned-limit');
    fireEvent.click(limitButton()!);
    const message = await screen.findByText("Couldn't reset the limit. Try again.");
    expect(message).toHaveAttribute('role', 'alert');
    // Under the title, above the scope line.
    expect(title()!.nextElementSibling).toBe(message);
    expect(limitButton()).toHaveAttribute('aria-disabled', 'false');
    expect(title()).toHaveTextContent('Limited to 4.5 Mbps');
    expect(calls.connection).toHaveLength(1);

    let release: () => void = () => undefined;
    calls.resetGate = new Promise<void>((resolve) => (release = resolve));
    fireEvent.click(limitButton()!);
    await waitFor(() => expect(limitButton()).toHaveAttribute('aria-disabled', 'true'));
    expect(screen.queryByText("Couldn't reset the limit. Try again.")).toBeNull();
    release();
    await screen.findByText("Couldn't reset the limit. Try again.");
    expect(calls.resets).toHaveLength(2);
  });

  it('says so in German', async () => {
    await openPlayback({ lang: 'de', resetStatus: 500 });
    await screen.findByTestId('settings-learned-limit');
    fireEvent.click(limitButton()!);
    await screen.findByText('Das Limit ließ sich nicht zurücksetzen. Versuch es noch einmal.');
  });
});

describe('the learned limit row with the keys', () => {
  it('is reached with Down from the buffering row and passed with Down and Up', async () => {
    await openPlayback();
    await screen.findByTestId('settings-learned-limit');
    await focusReset();
    await pressKey(KEY.down);
    await waitFor(() =>
      expect(
        within(screen.getByTestId('settings-intro-skip')).getByRole('radio', { name: 'Ask' }),
      ).toHaveFocus(),
    );
    await pressKey(KEY.up);
    await waitFor(() => expect(limitButton()).toHaveFocus());
    await pressKey(KEY.up);
    await waitFor(() =>
      expect(
        within(screen.getByTestId('settings-buffering')).getByRole('radio', {
          name: 'Automatically',
        }),
      ).toHaveFocus(),
    );
  });
});

/** A cache that outlives the screen and keeps what it read, as the app's does. */
const keepingClient = () =>
  new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 60_000, refetchOnWindowFocus: false } },
  });
const CONNECTION_KEY = ['playback', 'connection', BASE_URL];
const CAPABILITIES_KEY = ['playback', 'capabilities', BASE_URL];

describe('what the learned limit row asks and when it leaves', () => {
  it('stays hidden while the mode is never, even with the limit already cached', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(CAPABILITIES_KEY, ['playback_plan_v3', BUFFERING_FEATURE]);
    queryClient.setQueryData(CONNECTION_KEY, {
      connection: 'c1',
      learned_limit: { ...LIMIT, expires_at: '2099-01-01T00:00:00.000Z' },
    });
    await openPlayback({
      queryClient,
      values: { 'playback.buffering_quality_mode': 'never' },
    });
    await settle();
    expect(limitButton()).toBeNull();
  });

  it('leaves when the buffering row is set to Never while it shows', async () => {
    await openPlayback();
    await screen.findByTestId('settings-learned-limit');
    fireEvent.click(
      within(screen.getByTestId('settings-buffering')).getByRole('radio', { name: 'Never' }),
    );
    await waitFor(() => expect(limitButton()).toBeNull());
  });

  it('leaves when a later capabilities read fails, although the connection read is cached', async () => {
    const queryClient = newQueryClient();
    const calls = await openPlayback({ queryClient });
    await screen.findByTestId('settings-learned-limit');
    calls.failCapabilities = true;
    await act(() => queryClient.invalidateQueries({ queryKey: CAPABILITIES_KEY }));
    await waitFor(() => expect(limitButton()).toBeNull());
  });

  it('asks again on the next mount after a failed capabilities read, and then shows the row', async () => {
    const queryClient = keepingClient();
    const calls = await openPlayback({ queryClient, capabilities: 'fail' });
    await waitFor(() => expect(calls.capabilities).toHaveLength(1));
    await settle();
    expect(limitButton()).toBeNull();
    cleanup();
    const again = await openPlayback({ queryClient });
    await screen.findByTestId('settings-learned-limit');
    expect(again.capabilities).toHaveLength(1);
  });

  it('asks again on the next mount after a connection read that failed behind a reset', async () => {
    const queryClient = keepingClient();
    const calls = await openPlayback({ queryClient });
    await screen.findByTestId('settings-learned-limit');
    calls.failConnection = true;
    fireEvent.click(limitButton()!);
    await waitFor(() => expect(limitButton()).toBeNull());
    cleanup();
    // A server that still holds a limit (the failed read told the screen nothing about it).
    await openPlayback({ queryClient });
    await screen.findByTestId('settings-learned-limit');
  });
});

describe('the learned limit row while it resets', () => {
  it('stays disabled while the connection is read again, and a second OK sends no second DELETE', async () => {
    const calls = await openPlayback();
    await screen.findByTestId('settings-learned-limit');
    await focusReset();
    let release: () => void = () => undefined;
    calls.connectionGate = new Promise<void>((resolve) => (release = resolve));
    await pressKey(KEY.enter);
    await waitFor(() => expect(calls.connection).toHaveLength(2));
    expect(limitButton()).toHaveAttribute('aria-disabled', 'true');
    await pressKey(KEY.enter);
    await settle();
    expect(calls.resets).toHaveLength(1);
    release();
    await waitFor(() => expect(limitButton()).toBeNull());
    expect(calls.resets).toHaveLength(1);
  });

  it.each([204, 500])(
    'keeps the focus on the button while it runs and after it ends (%s)',
    async (status) => {
      let release: () => void = () => undefined;
      await openPlayback({
        resetStatus: status,
        resetGate: new Promise<void>((resolve) => (release = resolve)),
      });
      await screen.findByTestId('settings-learned-limit');
      await focusReset();
      await pressKey(KEY.enter);
      await waitFor(() => expect(limitButton()).toHaveAttribute('aria-disabled', 'true'));
      await settle();
      expect(limitButton()).toHaveFocus();
      release();
      if (status === 500) {
        await screen.findByText("Couldn't reset the limit. Try again.");
        await settle();
        expect(limitButton()).toHaveFocus();
      } else {
        await waitFor(() => expect(limitButton()).toBeNull());
      }
    },
  );

  it('shows the date text as sent when it is not a date', async () => {
    await openPlayback({ limit: { ...LIMIT, observed_at: 'sometime' } });
    await screen.findByTestId('settings-learned-limit');
    expect(title()!.textContent).toBe('Limited to 4.5 Mbps after buffering on sometime');
  });

  it.each([
    ['en', 'Limited to 4.5 Mbps after buffering on Oct 7'],
    ['de', 'Begrenzt auf 4,5 Mbps nach Pufferung am 7. Okt.'],
  ] as const)('writes a day below 10 without a leading zero (%s)', async (lang, text) => {
    await openPlayback({ lang, limit: { ...LIMIT, observed_at: octoberNoon(7) } });
    await screen.findByTestId('settings-learned-limit');
    expect(title()!.textContent).toBe(text);
  });
});
