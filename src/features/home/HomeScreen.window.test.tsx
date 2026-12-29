import { act, screen, waitFor } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Session } from '../../api/session';
import { getCurrentFocusKey, setFocus } from '../../app/nav';
import { account } from '../../test/apiFixtures';
import { homeSection, serveHome } from '../../test/homeFixtures';
import { KEY, pressKey } from '../../test/keys';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
import { cardFocusKey, FocusIndexMemory, ROW_IDLE_MS, type CatalogItem } from '../../ui/media';
import { prefetchImage } from '../../ui/media/prefetch';
import { HomeScreen } from './HomeScreen';

vi.mock('../../ui/media/prefetch', () => ({ prefetchImage: vi.fn() }));

// Which rows have their cards while the focus moves and while it rests.
const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => vi.mocked(prefetchImage).mockClear());

const sleep = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));
const ROWS = ['r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8', 'r9'];

function setup(featured = false) {
  serveHome(server, {
    sections: [
      ...(featured ? [homeSection('feat', 5, { featured: true, item_limit: 5 })] : []),
      ...ROWS.map((id) => homeSection(id, 3)),
    ],
  });
  const session = new Session(memoryStorage());
  session.set({
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  return renderWithSilo(
    <HomeScreen
      rowMemory={new FocusIndexMemory()}
      onPlay={vi.fn<(item: CatalogItem) => void>()}
      onOpenDetail={vi.fn()}
      onExploreSection={vi.fn()}
      onOpenCollection={vi.fn()}
    />,
    { session },
  );
}

const built = (row: string) =>
  document.querySelector(`[data-focus-key="${cardFocusKey(row, `${row}-1`)}"]`) !== null;
const builtRows = () => ROWS.filter(built);

async function down(times: number) {
  for (let i = 0; i < times; i += 1) await pressKey(KEY.down);
}

describe('HomeScreen: the rows that have cards', () => {
  it('builds 1 above to 2 below the focused row at once, and 2 above to 3 below once the keys rest', async () => {
    setup();
    await waitFor(() => expect(getCurrentFocusKey()).toBe(cardFocusKey('r0', 'r0-1')));
    expect(builtRows()).toEqual(['r0', 'r1', 'r2']);
    await sleep(ROW_IDLE_MS + 100);
    expect(builtRows()).toEqual(['r0', 'r1', 'r2', 'r3']);
  });

  it('keeps a row that fell out of the window while the focus moves, and takes it down at rest', async () => {
    setup();
    await waitFor(() => expect(getCurrentFocusKey()).toBe(cardFocusKey('r0', 'r0-1')));
    await sleep(ROW_IDLE_MS + 100);
    await down(4);
    await waitFor(() => expect(getCurrentFocusKey()).toBe(cardFocusKey('r4', 'r4-1')));
    // The window of row 4 is r3..r6, but r0 and r1 were built and stay while the keys run.
    expect(builtRows()).toEqual(['r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6']);
    vi.mocked(prefetchImage).mockClear();
    await sleep(ROW_IDLE_MS + 100);
    expect(builtRows()).toEqual(['r2', 'r3', 'r4', 'r5', 'r6', 'r7']);
    // The rows next to the built ones: r1 was taken down just now, r8 is the next one down.
    const urls = vi.mocked(prefetchImage).mock.calls.map(([url]) => String(url));
    expect(urls.some((url) => url.includes('r1-1-poster'))).toBe(true);
    expect(urls.some((url) => url.includes('r8-1-poster'))).toBe(true);
  });

  it('keeps the first three rows built under a featured carousel, outside the window and the maximum', async () => {
    setup(true);
    await screen.findByTestId('hero-carousel');
    await act(async () => void (await setFocus(cardFocusKey('r0', 'r0-1'))));
    await down(7);
    await waitFor(() => expect(getCurrentFocusKey()).toBe(cardFocusKey('r7', 'r7-1')));
    await sleep(ROW_IDLE_MS + 100);
    // Rows 5..9 are the window of r7; the carousel's rows r0..r2 stay as well.
    expect(builtRows()).toEqual(['r0', 'r1', 'r2', 'r5', 'r6', 'r7', 'r8', 'r9']);
  });

  it('fetches the pictures of the rows next to the mounted ones', async () => {
    setup();
    await waitFor(() => expect(getCurrentFocusKey()).toBe(cardFocusKey('r0', 'r0-1')));
    vi.mocked(prefetchImage).mockClear();
    await sleep(ROW_IDLE_MS + 100);
    // Built r0..r3: nothing above, and r4 below (r3 was the one ahead before it was built).
    const urls = vi.mocked(prefetchImage).mock.calls.map(([url]) => String(url));
    expect(urls.some((url) => url.includes('r4-1-poster'))).toBe(true);
    expect(urls.some((url) => url.includes('r5-1-poster'))).toBe(false);
    expect(urls.some((url) => url.includes('r3-1-poster'))).toBe(false);
  });
});
