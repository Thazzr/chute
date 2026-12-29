import { act, screen, waitFor } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Session } from '../../api/session';
import { getCurrentFocusKey } from '../../app/nav';
import { account, BASE_URL } from '../../test/apiFixtures';
import { homeSection, serveHome } from '../../test/homeFixtures';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
import { cardFocusKey, FocusIndexMemory, ROW_IDLE_MS } from '../../ui/media';
import { HomeScreen } from './HomeScreen';

// On a TV the first answer takes seconds: by then the arrow keys have long been quiet.
const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const ROWS = ['r0', 'r1', 'r2', 'r3', 'r4', 'r5'];

const inPage = (focusKey: string) =>
  document.querySelector(`[data-focus-key="${focusKey}"]`) !== null;
const builtRows = () => ROWS.filter((row) => inPage(cardFocusKey(row, `${row}-1`)));

/** Home with a sections answer that comes when the test releases it. */
function setup() {
  serveHome(server);
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  server.use(
    http.get(`${BASE_URL}/api/v2/home/sections`, async () => {
      await gate;
      return HttpResponse.json({ sections: ROWS.map((id) => homeSection(id, 3)) });
    }),
  );
  const session = new Session(memoryStorage());
  session.set({
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  renderWithSilo(
    <HomeScreen
      rowMemory={new FocusIndexMemory()}
      onPlay={vi.fn()}
      onOpenDetail={vi.fn()}
      onExploreSection={vi.fn()}
      onOpenCollection={vi.fn()}
    />,
    { session },
  );
  return { release };
}

/** What `builtRows` says at the first change of the page that shows the rows. */
function builtWhenRowsAppear(): Promise<string[]> {
  return new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      if (!screen.queryByText('Row r0')) return;
      observer.disconnect();
      resolve(builtRows());
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
}

describe('HomeScreen: rows that arrive after the arrow keys have been quiet', () => {
  it('have their cards in the render in which they appear, and the first card takes the focus', async () => {
    const { release } = setup();
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, ROW_IDLE_MS + 100)));
    expect(screen.getByTestId('home-loading')).toBeTruthy();

    const built = builtWhenRowsAppear();
    release();
    expect(await built).toEqual(['r0', 'r1', 'r2']);
    await waitFor(() => expect(getCurrentFocusKey()).toBe(cardFocusKey('r0', 'r0-1')));
  });
});
