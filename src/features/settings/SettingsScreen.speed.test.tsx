import { QueryClient } from '@tanstack/react-query';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { useState, type ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setTransportMode } from '../../api/transport';
import { Session } from '../../api/session';
import { BASE_URL, account } from '../../test/apiFixtures';
import { launchProps } from '../../test/launchFixtures';
import { KEY, pressKey } from '../../test/keys';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
import { selectSection } from '../../test/selectSection';
import {
  serveLearnedLimit,
  serveSettings,
  serveSpeedResults,
  type LearnedLimitServe,
  type SpeedResultsServe,
} from '../../test/settingsFixtures';
import { getPlatform, setPlatformForTests, type NetworkTransport } from '../../platform';
import { BUFFERING_FEATURE } from '../../playback/session/bufferingQuality';
import { usePlaybackFeatures } from './learnedLimit';
import { useProfileSettings } from './profileSettings';
import { SettingsScreen } from './SettingsScreen';
import { measureDownload, type DownloadOutcome } from './speedRun';

// The download itself is tested in `speedRun.test.ts`; here the row's handling of its outcomes is.
vi.mock('./speedRun', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./speedRun')>()),
  measureDownload: vi.fn(),
}));

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  server.resetHandlers();
  cleanup();
  vi.useRealTimers();
  setPlatformForTests(null);
  setTransportMode('direct');
  vi.mocked(measureDownload).mockReset();
});
afterAll(() => server.close());
beforeEach(() => {
  window.localStorage.clear();
});

const SPEED_FEATURE = 'connection_speed_v1';
const FEATURES = ['playback_plan_v3', BUFFERING_FEATURE, SPEED_FEATURE];
const NOW = Date.parse('2026-06-01T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();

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

const MEASURED: DownloadOutcome = {
  kind: 'measured',
  result: { kbps: 4321, lowerBound: true, bytes: 1_620_375, durationMs: 3000 },
  receipt: 'receipt-1',
};

interface Open extends LearnedLimitServe {
  values?: Record<string, unknown>;
  lang?: 'de' | 'en';
  queryClient?: QueryClient;
  results?: SpeedResultsServe;
}

/**
 * Opens the settings once both reads that decide the list of sections are in, as the shell has them
 * in the app. Left to race, capabilities that answer last leave Connection out for the whole visit.
 */
function AfterShellReads({ children }: { children: ReactNode }) {
  const features = usePlaybackFeatures();
  const { known } = useProfileSettings();
  const [opened, setOpened] = useState(false);
  if (features && known && !opened) setOpened(true);
  return opened ? children : null;
}

async function openSettings(options: Open = {}) {
  serveSettings(server, { values: options.values });
  const calls = serveLearnedLimit(server, { features: FEATURES, ...options });
  const results = serveSpeedResults(server, options.results);
  const view = renderWithSilo(
    <AfterShellReads>
      <SettingsScreen onBack={() => undefined} {...launchProps()} />
    </AfterShellReads>,
    { lang: options.lang, queryClient: options.queryClient, session: signedIn() },
  );
  const connection = await screen.findByRole('button', {
    name: options.lang === 'de' ? 'Verbindung' : 'Connection',
  });
  return { calls, results, view, connection };
}

async function openConnection(options: Open = {}) {
  const { connection, ...opened } = await openSettings(options);
  await selectSection(connection);
  await screen.findByTestId('settings-speed-test');
  return opened;
}

const reading = () => screen.getByTestId('settings-speed-reading');
const auto = () => screen.queryByTestId('settings-speed-auto');
const status = () => screen.queryByTestId('settings-speed-status');
const button = () => screen.getByTestId('settings-speed-test');
const sections = () =>
  within(screen.getByRole('navigation'))
    .getAllByRole('button')
    .map((b) => b.textContent);
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 80)));

/**
 * The connection reads made so far, once the opening ones are in: the screen reads it, and the row
 * reads it again when its section is shown.
 */
async function connectionReads(calls: { connection: Request[] }) {
  await waitFor(() => expect(calls.connection.length).toBeGreaterThan(0));
  await settle();
  return calls.connection.length;
}

/** The platform reports `transport`; the calls of its read are recorded in `reads`. */
function reportTransport(transport: NetworkTransport) {
  const reads: string[] = [];
  setPlatformForTests({
    ...getPlatform(),
    readNetworkTransport: () => {
      reads.push('transport');
      return Promise.resolve(transport);
    },
  });
  return reads;
}

describe('the Connection section', () => {
  it('is listed between Home & Libraries and This TV when the server offers speed tests', async () => {
    await openConnection();
    expect(sections()).toEqual([
      'Playback',
      'Language & Subtitles',
      'Appearance',
      'Home & Libraries',
      'Connection',
      'This TV',
      'About Chute',
    ]);
    expect(screen.getByRole('heading', { level: 2, name: 'Connection' })).toBeVisible();
  });

  it('is called Verbindung in German', async () => {
    await openConnection({ lang: 'de' });
    expect(sections()).toContain('Verbindung');
    expect(screen.getByRole('heading', { level: 2, name: 'Verbindung' })).toBeVisible();
  });

  it('is not listed without the connection_speed_v1 feature', async () => {
    serveSettings(server);
    const calls = serveLearnedLimit(server, { features: ['playback_plan_v3', BUFFERING_FEATURE] });
    renderWithSilo(<SettingsScreen onBack={() => undefined} {...launchProps()} />, {
      session: signedIn(),
    });
    await screen.findByRole('button', { name: 'This TV' });
    await waitFor(() => expect(calls.capabilities).toHaveLength(1));
    await settle();
    expect(sections()).not.toContain('Connection');
  });

  it('is not listed under the service transport, which hands over whole answers', async () => {
    setTransportMode('service');
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
    });
    queryClient.setQueryData(['playback', 'capabilities', BASE_URL], FEATURES);
    renderWithSilo(<SettingsScreen onBack={() => undefined} {...launchProps()} />, {
      queryClient,
      session: signedIn(),
    });
    await screen.findByRole('button', { name: 'This TV' });
    await settle();
    expect(sections()).toEqual(['This TV', 'About Chute']);
  });

  it('is listed from the same cached capabilities under the direct transport', async () => {
    serveSettings(server);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
    });
    queryClient.setQueryData(['playback', 'capabilities', BASE_URL], FEATURES);
    serveLearnedLimit(server, { features: FEATURES });
    renderWithSilo(<SettingsScreen onBack={() => undefined} {...launchProps()} />, {
      queryClient,
      session: signedIn(),
    });
    await screen.findByRole('button', { name: 'Connection' });
  });

  it('is not listed while the capabilities cannot be read', async () => {
    serveSettings(server);
    const calls = serveLearnedLimit(server, { features: FEATURES, capabilities: 'fail' });
    renderWithSilo(<SettingsScreen onBack={() => undefined} {...launchProps()} />, {
      session: signedIn(),
    });
    await screen.findByRole('button', { name: 'This TV' });
    await waitFor(() => expect(calls.capabilities).toHaveLength(1));
    await settle();
    expect(sections()).not.toContain('Connection');
  });

  it('does not join the list the viewer is in when the capabilities answer late, and is there on the next visit', async () => {
    serveSettings(server);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
    });
    let answer: () => void = () => undefined;
    const calls = serveLearnedLimit(server, {
      features: FEATURES,
      capabilitiesGate: new Promise<void>((resolve) => (answer = resolve)),
    });
    const open = () =>
      renderWithSilo(<SettingsScreen onBack={() => undefined} {...launchProps()} />, {
        queryClient,
        session: signedIn(),
      });
    open();
    await screen.findByRole('button', { name: 'Home & Libraries' });
    await settle();
    const before = sections();
    answer();
    // The connection is read once the capabilities are in.
    await connectionReads(calls);
    expect(sections()).toEqual(before);
    cleanup();
    open();
    expect(sections()).toContain('Connection');
  });

  it('stays in the list when a later read of the capabilities fails', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { calls } = await openConnection({ queryClient });
    calls.failCapabilities = true;
    await act(() =>
      queryClient.invalidateQueries({ queryKey: ['playback', 'capabilities', BASE_URL] }),
    );
    await settle();
    expect(sections()).toContain('Connection');
  });

  it('is reached by keyboard: Down in the list, Right onto the button, Back to the list', async () => {
    const { calls, connection } = await openSettings();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Playback' })).toHaveFocus());
    const before = await connectionReads(calls);
    for (let i = 0; i < 4; i += 1) await pressKey(KEY.down);
    await waitFor(() => expect(connection).toHaveFocus());
    // The focus alone shows nothing and reads nothing; OK does both.
    await settle();
    expect(screen.queryByTestId('settings-speed-test')).toBeNull();
    expect(calls.connection).toHaveLength(before);
    await pressKey(KEY.enter);
    await waitFor(() => expect(calls.connection).toHaveLength(before + 1));
    await pressKey(KEY.right);
    await waitFor(() => expect(button()).toHaveFocus());
    await pressKey(KEY.back);
    await waitFor(() => expect(connection).toHaveFocus());
  });
});

describe('the speed reading', () => {
  it('says "Not measured yet" when the server knows nothing', async () => {
    await openConnection();
    expect(reading()).toHaveTextContent(/^Not measured yet$/);
  });

  it('says "Noch nicht gemessen" in German', async () => {
    await openConnection({ lang: 'de' });
    expect(reading()).toHaveTextContent(/^Noch nicht gemessen$/);
  });

  it('shows a probe: the rate, when it was measured and on which connection', async () => {
    await openConnection({
      extras: {
        probe: {
          kbps: 45_678,
          lower_bound: false,
          measured_at: new Date().toISOString(),
          transport: 'wifi',
        },
      },
    });
    await waitFor(() =>
      expect(reading()).toHaveTextContent(/^45 Mbps · measured just now on Wi-Fi$/),
    );
  });

  it('writes the probe’s own rate, to the last kbit/s a display step can show', async () => {
    await openConnection({
      extras: {
        probe: {
          kbps: 9999,
          lower_bound: false,
          measured_at: new Date().toISOString(),
          transport: 'wifi',
        },
      },
    });
    await waitFor(() =>
      expect(reading()).toHaveTextContent(/^9\.9 Mbps · measured just now on Wi-Fi$/),
    );
  });

  it('writes a probe that only proved a bound as "Faster than"', async () => {
    await openConnection({
      extras: {
        probe: {
          kbps: 4567,
          lower_bound: true,
          measured_at: new Date().toISOString(),
          transport: 'ethernet',
        },
      },
    });
    await waitFor(() =>
      expect(reading()).toHaveTextContent(
        /^Faster than 4\.5 Mbps · measured just now on Ethernet$/,
      ),
    );
  });

  it('shows a probe in German', async () => {
    await openConnection({
      lang: 'de',
      extras: {
        probe: {
          kbps: 4567,
          lower_bound: false,
          measured_at: new Date().toISOString(),
          transport: 'wifi',
        },
      },
    });
    await waitFor(() =>
      expect(reading()).toHaveTextContent(/^4,5 Mbps · gemessen gerade eben über WLAN$/),
    );
  });

  it('writes a lower-bound probe in German', async () => {
    await openConnection({
      lang: 'de',
      extras: {
        probe: {
          kbps: 999,
          lower_bound: true,
          measured_at: new Date().toISOString(),
          transport: 'ethernet',
        },
      },
    });
    await waitFor(() =>
      expect(reading()).toHaveTextContent(
        /^Schneller als 999 kbps · gemessen gerade eben über Kabel$/,
      ),
    );
  });

  it('shows what playback saw when there is no probe', async () => {
    await openConnection({
      extras: { playback_sample: { kbps: 12_345, measured_at: new Date().toISOString() } },
    });
    await waitFor(() =>
      expect(reading()).toHaveTextContent(/^Faster than 12 Mbps · seen during playback just now$/),
    );
  });

  it('shows what playback saw in German', async () => {
    await openConnection({
      lang: 'de',
      extras: { playback_sample: { kbps: 12_345, measured_at: new Date().toISOString() } },
    });
    await waitFor(() =>
      expect(reading()).toHaveTextContent(
        /^Schneller als 12 Mbps · bei der Wiedergabe gesehen gerade eben$/,
      ),
    );
  });

  it('prefers the probe over the playback sample', async () => {
    await openConnection({
      extras: {
        probe: {
          kbps: 8000,
          lower_bound: false,
          measured_at: new Date().toISOString(),
          transport: 'wifi',
        },
        playback_sample: { kbps: 50_000, measured_at: new Date().toISOString() },
      },
    });
    await waitFor(() => expect(reading()).toHaveTextContent(/^8 Mbps · measured/));
  });

  it('asks no connection and says "Not measured yet" without buffering_quality_v1', async () => {
    const { calls } = await openConnection({
      features: ['playback_plan_v3', SPEED_FEATURE],
      extras: {
        probe: {
          kbps: 8000,
          lower_bound: false,
          measured_at: new Date().toISOString(),
          transport: 'wifi',
        },
      },
    });
    await settle();
    expect(calls.connection).toHaveLength(0);
    expect(reading()).toHaveTextContent(/^Not measured yet$/);
  });

  it.each([
    ['wifi', 'Wi-Fi', 'WLAN'],
    ['ethernet', 'Ethernet', 'Kabel'],
    ['cellular', 'cellular', 'Mobilfunk'],
    ['other', 'this connection', 'diese Verbindung'],
    ['satellite', 'this connection', 'diese Verbindung'],
  ])('names the transport %s', async (transport, en, de) => {
    const extras = {
      probe: { kbps: 8000, lower_bound: false, measured_at: new Date().toISOString(), transport },
    };
    await openConnection({ extras });
    await waitFor(() => expect(reading()).toHaveTextContent(`measured just now on ${en}`));
    cleanup();
    server.resetHandlers();
    await openConnection({ extras, lang: 'de' });
    await waitFor(() => expect(reading()).toHaveTextContent(`gerade eben über ${de}`));
  });
});

describe('how long ago a reading is', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });

  const sample = (ms: number) => ({
    playback_sample: { kbps: 8000, measured_at: ago(ms) },
  });

  it.each([
    [-5000, 'just now', 'gerade eben'],
    [0, 'just now', 'gerade eben'],
    [59_999, 'just now', 'gerade eben'],
    [60_000, '1 minute ago', 'vor 1 Minute'],
    [119_999, '1 minute ago', 'vor 1 Minute'],
    [120_000, '2 minutes ago', 'vor 2 Minuten'],
    [3_599_999, '59 minutes ago', 'vor 59 Minuten'],
    [3_600_000, '1 hour ago', 'vor 1 Stunde'],
    [7_199_999, '1 hour ago', 'vor 1 Stunde'],
    [7_200_000, '2 hours ago', 'vor 2 Stunden'],
    [86_399_999, '23 hours ago', 'vor 23 Stunden'],
    [86_400_000, '1 day ago', 'vor 1 Tag'],
    [172_799_999, '1 day ago', 'vor 1 Tag'],
    [172_800_000, '2 days ago', 'vor 2 Tagen'],
    [40 * 86_400_000, '40 days ago', 'vor 40 Tagen'],
  ])('writes %i ms as "%s"', async (ms, en, de) => {
    await openConnection({ extras: sample(ms) });
    await waitFor(() => expect(reading()).toHaveTextContent(`seen during playback ${en}`));
    cleanup();
    server.resetHandlers();
    await openConnection({ extras: sample(ms), lang: 'de' });
    await waitFor(() => expect(reading()).toHaveTextContent(`bei der Wiedergabe gesehen ${de}`));
  });

  it('writes a probe time the same way', async () => {
    await openConnection({
      extras: {
        probe: {
          kbps: 8000,
          lower_bound: false,
          measured_at: ago(3 * 3_600_000),
          transport: 'wifi',
        },
      },
    });
    await waitFor(() => expect(reading()).toHaveTextContent('measured 3 hours ago on Wi-Fi'));
  });

  it('writes a time that is not a time as "just now"', async () => {
    await openConnection({ extras: { playback_sample: { kbps: 8000, measured_at: 'sometime' } } });
    await waitFor(() => expect(reading()).toHaveTextContent('seen during playback just now'));
  });
});

describe('the reading is written again every minute', () => {
  it('moves on with the TV clock, one interval that goes with the row', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(NOW);
    const set = vi.spyOn(globalThis, 'setInterval');
    const clear = vi.spyOn(globalThis, 'clearInterval');
    const { view } = await openConnection({
      extras: { playback_sample: { kbps: 8000, measured_at: ago(30_000) } },
    });
    await waitFor(() => expect(reading()).toHaveTextContent('seen during playback just now'));
    // One interval of a minute, which stays until the row leaves. The row sets and clears it in a
    // passive effect, which can run a moment after the page shows the change. Not Testing Library's
    // waitFor: that one looks again on an interval, which is faked here.
    const minutes = await vi.waitFor(() => {
      const found = set.mock.calls.flatMap(([, ms], index) =>
        ms === 60_000 ? [set.mock.results[index]!.value as unknown] : [],
      );
      expect(found).toHaveLength(1);
      return found;
    }, 8000);
    expect(clear).not.toHaveBeenCalledWith(minutes[0]);
    act(() => vi.advanceTimersByTime(59_000));
    expect(reading()).toHaveTextContent('seen during playback just now');
    act(() => vi.advanceTimersByTime(1000));
    expect(reading()).toHaveTextContent('seen during playback 1 minute ago');
    act(() => vi.advanceTimersByTime(60_000));
    expect(reading()).toHaveTextContent('seen during playback 2 minutes ago');
    // Leaving the row clears that interval.
    fireEvent.click(screen.getByRole('button', { name: 'This TV' }));
    await waitFor(() => expect(screen.queryByTestId('settings-speed-test')).toBeNull());
    await vi.waitFor(() => expect(clear).toHaveBeenCalledWith(minutes[0]), 8000);
    view.unmount();
  });
});

describe('the Auto line', () => {
  const LIMIT = { kbps: 3000, observed_at: '2026-10-17T12:00:00.000Z' };

  it('says what Auto plays without converting, in both languages', async () => {
    await openConnection({ extras: { auto_budget_kbps: 4567 } });
    await waitFor(() =>
      expect(auto()).toHaveTextContent(
        /^Auto plays videos up to 4\.5 Mbps without converting them\.$/,
      ),
    );
    cleanup();
    server.resetHandlers();
    await openConnection({ extras: { auto_budget_kbps: 4567 }, lang: 'de' });
    await waitFor(() =>
      expect(auto()).toHaveTextContent(/^Auto spielt Videos bis 4,5 Mbps, ohne sie umzuwandeln\.$/),
    );
  });

  it('is hidden when the answer has no budget', async () => {
    const { calls } = await openConnection();
    await connectionReads(calls);
    expect(auto()).toBeNull();
  });

  it('is hidden while the mode is never and the answer holds a learned limit', async () => {
    const { calls } = await openConnection({
      values: { 'playback.buffering_quality_mode': 'never' },
      limit: LIMIT,
      extras: { auto_budget_kbps: 4567 },
    });
    await connectionReads(calls);
    expect(auto()).toBeNull();
  });

  it('is shown while the mode is never and there is no learned limit', async () => {
    await openConnection({
      values: { 'playback.buffering_quality_mode': 'never' },
      extras: { auto_budget_kbps: 4567 },
    });
    await waitFor(() => expect(auto()).toHaveTextContent('up to 4.5 Mbps'));
  });

  it.each(['ask', 'always'])('is shown in mode %s with a learned limit', async (mode) => {
    await openConnection({
      values: { 'playback.buffering_quality_mode': mode },
      limit: LIMIT,
      extras: { auto_budget_kbps: 4567 },
    });
    await waitFor(() => expect(auto()).toHaveTextContent('up to 4.5 Mbps'));
  });

  it('is shown for a budget of zero', async () => {
    await openConnection({ extras: { auto_budget_kbps: 0 } });
    await waitFor(() => expect(auto()).toHaveTextContent('up to 0 kbps'));
  });
});

describe('the row', () => {
  it('has its title, the scope line and a button', async () => {
    await openConnection();
    const row = button().closest('.settings-row')!;
    expect(row).toHaveTextContent('Connection speed');
    expect(row).toHaveTextContent('Applies only to this TV');
    expect(button()).toHaveTextContent('Test speed');
    expect(button()).toHaveAttribute('aria-disabled', 'false');
    expect(button()).toHaveClass('settings-pill');
  });

  it('is in German', async () => {
    await openConnection({ lang: 'de' });
    const row = button().closest('.settings-row')!;
    expect(row).toHaveTextContent('Verbindungsgeschwindigkeit');
    expect(row).toHaveTextContent('Gilt nur für diesen TV');
    expect(button()).toHaveTextContent('Geschwindigkeit testen');
  });

  it('is operated with OK', async () => {
    vi.mocked(measureDownload).mockReturnValue(new Promise(() => undefined));
    await openConnection();
    act(() => button().focus());
    await pressKey(KEY.right);
    await waitFor(() => expect(button()).toHaveFocus());
    await pressKey(KEY.enter);
    await waitFor(() => expect(measureDownload).toHaveBeenCalledTimes(1));
  });
});

describe('a test', () => {
  const pending = () => vi.mocked(measureDownload).mockReturnValue(new Promise(() => undefined));

  it('reads "Testing…" and refuses a second press while it runs', async () => {
    pending();
    await openConnection();
    fireEvent.click(button());
    await waitFor(() => expect(button()).toHaveTextContent('Testing…'));
    expect(button()).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(button());
    fireEvent.click(button());
    await settle();
    expect(measureDownload).toHaveBeenCalledTimes(1);
  });

  it('reads "Teste …" in German', async () => {
    pending();
    await openConnection({ lang: 'de' });
    fireEvent.click(button());
    await waitFor(() => expect(button()).toHaveTextContent('Teste …'));
  });

  it('gives the download the client and a signal that is not aborted', async () => {
    pending();
    await openConnection();
    fireEvent.click(button());
    await waitFor(() => expect(measureDownload).toHaveBeenCalledTimes(1));
    const [client, signal] = vi.mocked(measureDownload).mock.calls[0]!;
    expect(typeof client.GET).toBe('function');
    expect(signal.aborted).toBe(false);
  });

  it('saves the result with every field, the receipt and the connection the TV reports', async () => {
    reportTransport('wifi');
    vi.mocked(measureDownload).mockResolvedValue(MEASURED);
    const { results } = await openConnection();
    fireEvent.click(button());
    await waitFor(() => expect(results.bodies).toHaveLength(1));
    expect(results.bodies[0]).toEqual({
      kbps: 4321,
      lower_bound: true,
      bytes: 1_620_375,
      duration_ms: 3000,
      transport: 'wifi',
      manual: true,
      connection_receipt: 'receipt-1',
    });
    await waitFor(() => expect(button()).toHaveAttribute('aria-disabled', 'false'));
  });

  it.each(['wifi', 'ethernet', 'other'] as const)('names the connection %s', async (transport) => {
    reportTransport(transport);
    vi.mocked(measureDownload).mockResolvedValue({ ...MEASURED, receipt: null });
    const { results } = await openConnection();
    fireEvent.click(button());
    await waitFor(() => expect(results.bodies).toHaveLength(1));
    expect(results.bodies[0]).toMatchObject({ transport });
    // Without a receipt from the download, none is sent.
    expect(results.bodies[0]).not.toHaveProperty('connection_receipt');
  });

  it('asks the TV for its connection once per test, after the download and before saving', async () => {
    const order: string[] = [];
    const reads = reportTransport('ethernet');
    vi.mocked(measureDownload).mockImplementation(async () => {
      order.push(`download after ${reads.length} reads`);
      return MEASURED;
    });
    const { results } = await openConnection();
    expect(reads).toHaveLength(0);
    fireEvent.click(button());
    await waitFor(() => expect(results.bodies).toHaveLength(1));
    expect(order).toEqual(['download after 0 reads']);
    expect(reads).toHaveLength(1);
    await waitFor(() => expect(button()).toHaveAttribute('aria-disabled', 'false'));
    fireEvent.click(button());
    await waitFor(() => expect(results.bodies).toHaveLength(2));
    expect(reads).toHaveLength(2);
  });

  it('reads the connection again after saving and shows the server’s reading', async () => {
    vi.mocked(measureDownload).mockResolvedValue(MEASURED);
    const { calls, results } = await openConnection();
    const before = await connectionReads(calls);
    expect(reading()).toHaveTextContent(/^Not measured yet$/);
    calls.extras = {
      probe: {
        kbps: 4321,
        lower_bound: true,
        measured_at: new Date().toISOString(),
        transport: 'wifi',
      },
    };
    fireEvent.click(button());
    await waitFor(() => expect(results.bodies).toHaveLength(1));
    await waitFor(() => expect(calls.connection).toHaveLength(before + 1));
    await waitFor(() =>
      expect(reading()).toHaveTextContent('Faster than 4.3 Mbps · measured just now on Wi-Fi'),
    );
    expect(status()).toBeNull();
    // Busy until that read is in.
    expect(button()).toHaveAttribute('aria-disabled', 'false');
  });

  it('stays busy until the connection read has come back', async () => {
    vi.mocked(measureDownload).mockResolvedValue(MEASURED);
    let release: () => void = () => undefined;
    const { calls, results } = await openConnection();
    const before = await connectionReads(calls);
    calls.connectionGate = new Promise<void>((resolve) => (release = resolve));
    fireEvent.click(button());
    await waitFor(() => expect(calls.connection).toHaveLength(before + 1));
    expect(results.bodies).toHaveLength(1);
    expect(button()).toHaveAttribute('aria-disabled', 'true');
    expect(button()).toHaveTextContent('Testing…');
    release();
    await waitFor(() => expect(button()).toHaveAttribute('aria-disabled', 'false'));
    expect(button()).toHaveTextContent('Test speed');
  });

  it.each([
    [{ kind: 'failed' }, "Couldn't measure the connection speed. Try again."],
    [{ kind: 'limited', retryAfterSeconds: 5 }, 'Try again in 5 seconds.'],
    [{ kind: 'limited', retryAfterSeconds: 1 }, 'Try again in 1 second.'],
  ] as const)('says %j under the button, in a status line', async (outcome, text) => {
    vi.mocked(measureDownload).mockResolvedValue(outcome);
    const { results } = await openConnection();
    fireEvent.click(button());
    await waitFor(() => expect(status()).toHaveTextContent(text));
    expect(status()).toHaveAttribute('role', 'status');
    expect(results.bodies).toHaveLength(0);
    expect(button()).toHaveAttribute('aria-disabled', 'false');
    expect(button().closest('.settings-row')).toContainElement(status());
  });

  it.each([
    [
      { kind: 'failed' },
      'Die Geschwindigkeit konnte nicht gemessen werden. Versuch es noch einmal.',
    ],
    [{ kind: 'limited', retryAfterSeconds: 5 }, 'Versuch es in 5 Sekunden noch einmal.'],
    [{ kind: 'limited', retryAfterSeconds: 1 }, 'Versuch es in 1 Sekunde noch einmal.'],
  ] as const)('says %j in German', async (outcome, text) => {
    vi.mocked(measureDownload).mockResolvedValue(outcome);
    await openConnection({ lang: 'de' });
    fireEvent.click(button());
    await waitFor(() => expect(status()).toHaveTextContent(text));
  });

  it.each([
    ['failed', MEASURED, 'settings-error'],
    ['not saved', MEASURED, 'settings-error'],
    ['retry', { kind: 'limited', retryAfterSeconds: 5 } as DownloadOutcome, 'settings-hint'],
  ])('draws the %s line in the class %s', async (name, outcome, className) => {
    vi.mocked(measureDownload).mockResolvedValue(name === 'failed' ? { kind: 'failed' } : outcome);
    await openConnection({ results: { status: name === 'not saved' ? 500 : 204 } });
    fireEvent.click(button());
    await waitFor(() => expect(status()).not.toBeNull());
    expect(status()).toHaveClass(className);
    expect(status()).not.toHaveClass(
      className === 'settings-error' ? 'settings-hint' : 'settings-error',
    );
  });

  it('leaves the line of a later test alone when the seconds of an earlier retry are up', async () => {
    vi.mocked(measureDownload).mockResolvedValueOnce({ kind: 'limited', retryAfterSeconds: 30 });
    vi.mocked(measureDownload).mockResolvedValueOnce({ kind: 'failed' });
    await openConnection();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    fireEvent.click(button());
    await pass(0);
    expect(status()).toHaveTextContent('Try again in 30 seconds.');
    fireEvent.click(button());
    await pass(0);
    expect(status()).toHaveTextContent("Couldn't measure");
    await pass(30_000);
    expect(status()).toHaveTextContent("Couldn't measure");
  });

  it('takes the retry line away after the seconds it named', async () => {
    vi.mocked(measureDownload).mockResolvedValue({ kind: 'limited', retryAfterSeconds: 1 });
    await openConnection();
    fireEvent.click(button());
    await waitFor(() => expect(status()).toHaveTextContent('Try again in 1 second.'));
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 700)));
    expect(status()).not.toBeNull();
    await waitFor(() => expect(status()).toBeNull(), { timeout: 1500 });
  });

  it('says "Couldn\'t save" when the server refuses the result, and reads nothing again', async () => {
    vi.mocked(measureDownload).mockResolvedValue(MEASURED);
    const { calls, results } = await openConnection({ results: { status: 422 } });
    const before = await connectionReads(calls);
    fireEvent.click(button());
    await waitFor(() =>
      expect(status()).toHaveTextContent("Couldn't save the speed test. Try again."),
    );
    expect(results.bodies).toHaveLength(1);
    await settle();
    expect(calls.connection).toHaveLength(before);
    expect(button()).toHaveAttribute('aria-disabled', 'false');
  });

  it('says it in German', async () => {
    vi.mocked(measureDownload).mockResolvedValue(MEASURED);
    await openConnection({ lang: 'de', results: { status: 500 } });
    fireEvent.click(button());
    await waitFor(() =>
      expect(status()).toHaveTextContent(
        'Der Test konnte nicht gespeichert werden. Versuch es noch einmal.',
      ),
    );
  });

  it('clears the line of the last test when a new one starts, and after a success', async () => {
    vi.mocked(measureDownload).mockResolvedValueOnce({ kind: 'failed' });
    const { results } = await openConnection();
    fireEvent.click(button());
    await waitFor(() => expect(status()).not.toBeNull());
    let release: () => void = () => undefined;
    vi.mocked(measureDownload).mockReturnValueOnce(
      new Promise((resolve) => (release = () => resolve(MEASURED))),
    );
    fireEvent.click(button());
    await waitFor(() => expect(status()).toBeNull());
    release();
    await waitFor(() => expect(results.bodies).toHaveLength(1));
    await waitFor(() => expect(button()).toHaveAttribute('aria-disabled', 'false'));
    expect(status()).toBeNull();
  });

  it('can be run again after a failure', async () => {
    vi.mocked(measureDownload).mockResolvedValueOnce({ kind: 'failed' });
    vi.mocked(measureDownload).mockResolvedValueOnce(MEASURED);
    const { results } = await openConnection();
    fireEvent.click(button());
    await waitFor(() => expect(status()).not.toBeNull());
    fireEvent.click(button());
    await waitFor(() => expect(results.bodies).toHaveLength(1));
  });
});

describe('leaving the row while a test runs', () => {
  /** A download that only ends when it is abandoned, or with the outcome the test gives it. */
  function abandonable() {
    const seen: AbortSignal[] = [];
    let finish: (outcome: DownloadOutcome) => void = () => undefined;
    vi.mocked(measureDownload).mockImplementation(
      (_client, signal) =>
        new Promise<DownloadOutcome>((resolve) => {
          seen.push(signal);
          finish = resolve;
          signal.addEventListener('abort', () => resolve({ kind: 'abandoned' }));
        }),
    );
    return { seen, finish: (outcome: DownloadOutcome) => finish(outcome) };
  }

  it('abandons it when the settings close, and saves and says nothing', async () => {
    const download = abandonable();
    const { results, view } = await openConnection();
    fireEvent.click(button());
    await waitFor(() => expect(download.seen).toHaveLength(1));
    view.unmount();
    expect(download.seen[0]!.aborted).toBe(true);
    await settle();
    expect(results.bodies).toHaveLength(0);
  });

  it('abandons it when another section is shown', async () => {
    const download = abandonable();
    const { results } = await openConnection();
    fireEvent.click(button());
    await waitFor(() => expect(download.seen).toHaveLength(1));
    const other = screen.getByRole('button', { name: 'This TV' });
    await selectSection(other);
    await waitFor(() => expect(screen.queryByTestId('settings-speed-test')).toBeNull());
    // The row aborts in a passive effect, which can run a moment after the page shows the change.
    await waitFor(() => expect(download.seen[0]!.aborted).toBe(true));
    await settle();
    expect(results.bodies).toHaveLength(0);
  });

  it('does not abandon a test that is not running', async () => {
    const download = abandonable();
    const { view } = await openConnection();
    view.unmount();
    expect(download.seen).toHaveLength(0);
  });

  it('saves nothing when the row leaves while the TV’s connection is being read', async () => {
    let release: (transport: NetworkTransport) => void = () => undefined;
    setPlatformForTests({
      ...getPlatform(),
      readNetworkTransport: () => new Promise((resolve) => (release = resolve)),
    });
    vi.mocked(measureDownload).mockResolvedValue(MEASURED);
    const { results, view } = await openConnection();
    fireEvent.click(button());
    await waitFor(() => expect(measureDownload).toHaveBeenCalledTimes(1));
    await settle();
    view.unmount();
    release('wifi');
    await settle();
    expect(results.bodies).toHaveLength(0);
  });
});
