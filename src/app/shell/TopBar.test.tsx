import { act, screen, waitFor } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { BASE_URL } from '../../test/apiFixtures';
import { branding } from '../../test/flowFixtures';
import { renderWithSilo } from '../../test/renderFlow';
import type * as Nav from '../nav';
import { Focusable, setFocus } from '../nav';
import { BarAwayStore, ShellBarContext } from './ShellBar';
import { TopBar } from './TopBar';

/** The focus keys of the bar's elements, once per render of each. */
const drawn = vi.hoisted(() => [] as string[]);
vi.mock('../nav', async (importOriginal) => {
  const nav = await importOriginal<typeof Nav>();
  return {
    ...nav,
    Focusable: (props: Nav.FocusableProps) => {
      drawn.push(props.focusKey);
      return <nav.Focusable {...props} />;
    },
  };
});

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  vi.useRealTimers();
  server.resetHandlers();
});
afterAll(() => server.close());

it('draws no tab and no button again when the minute turns', async () => {
  server.use(http.get(`${BASE_URL}/api/v2/theme/branding`, () => HttpResponse.json(branding())));
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    now: new Date(2026, 11, 23, 14, 5, 30),
  });
  renderWithSilo(
    <TopBar
      missing={[]}
      selected="home"
      initialTab="home"
      profileName="Alex"
      openMenu={null}
      onTabPick={() => undefined}
      onGroup={() => undefined}
      onAvatar={() => undefined}
    />,
    { lang: 'de', cardPrefs: false },
  );
  // The bar settles: the server's name arrives and the Home tab takes the focus.
  await act(() => vi.advanceTimersByTimeAsync(1000));
  await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Start' })).toHaveFocus());
  expect(screen.getByTestId('topbar-clock')).toHaveTextContent('14:05');
  expect(drawn).toContain('shell-tab-home');
  drawn.length = 0;
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(screen.getByTestId('topbar-clock')).toHaveTextContent('14:06');
  expect(drawn).toEqual([]);
});

it.each([
  [null, 'true'],
  ['discover', 'false'],
  ['avatar', 'false'],
] as const)('over scrolled content, with the menu %s open, is hidden: %s', async (menu, hidden) => {
  server.use(http.get(`${BASE_URL}/api/v2/theme/branding`, () => HttpResponse.json(branding())));
  const store = new BarAwayStore();
  store.report({}, true);
  renderWithSilo(
    <ShellBarContext.Provider value={store}>
      <TopBar
        missing={[]}
        selected="home"
        initialTab="home"
        profileName="Alex"
        openMenu={menu}
        onTabPick={() => undefined}
        onGroup={() => undefined}
        onAvatar={() => undefined}
      />
      <Focusable focusKey="elsewhere">Elsewhere</Focusable>
    </ShellBarContext.Provider>,
    { cardPrefs: false },
  );
  await act(() => setFocus('elsewhere'));
  await waitFor(() => expect(screen.getByTestId('topbar')).toHaveAttribute('data-hidden', hidden));
});
