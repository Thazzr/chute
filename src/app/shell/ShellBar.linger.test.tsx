import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Session } from '../../api/session';
import { BASE_URL, account } from '../../test/apiFixtures';
import { branding, profile, profileCollection } from '../../test/flowFixtures';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
import { Focusable, getCurrentFocusKey, setFocus } from '../nav';
import { BAR_LINGER_MS, useBarAway, useBarHidden, useBarHold } from './ShellBar';
import { ShellScreen } from './ShellScreen';
import { ShellMemory } from './tabs';

// The real shell and top bar over a stand-in for Home: content that is away from its top (or not),
// with a header that belongs to the bar, as a library tab has one.
const home = vi.hoisted(() => ({ away: true, draws: 0 }));
vi.mock('../../features/home/HomeScreen', () => {
  function Header() {
    return <div data-testid="header" data-away={useBarHidden()} {...useBarHold()} />;
  }
  function HomeScreen() {
    home.draws += 1;
    useBarAway(home.away);
    return (
      <>
        <Header />
        <Focusable focusKey="card-a">First card</Focusable>
        <Focusable focusKey="card-b">Second card</Focusable>
      </>
    );
  }
  return { HomeScreen };
});

const server = setupServer(
  http.get(`${BASE_URL}/api/v2/profiles`, () =>
    HttpResponse.json(profileCollection([profile({ id: 'p1', name: 'Alex' })])),
  ),
  http.get(`${BASE_URL}/api/v2/theme/branding`, () => HttpResponse.json(branding())),
);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => {
  home.away = true;
});
afterEach(() => vi.useRealTimers());
afterAll(() => server.close());

const bar = () => screen.getByTestId('topbar');
const strip = () => screen.getByTestId('topbar-reveal');
const header = () => screen.getByTestId('header');

/** The bar and the header that follows it say the same. */
function expectShown(shown: boolean) {
  expect(bar()).toHaveAttribute('data-hidden', String(!shown));
  expect(header()).toHaveAttribute('data-away', String(!shown));
}

const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));

/** The shell with the focus on a card; from here on the timers are the test's. */
async function open() {
  const session = new Session(memoryStorage());
  session.set({
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  const nothing = () => undefined;
  const view = renderWithSilo(
    <ShellScreen
      memory={new ShellMemory()}
      onPlay={nothing}
      onOpenDetail={nothing}
      onExploreSection={nothing}
      onOpenCollection={nothing}
      onOpenPerson={nothing}
      onOpenBoxSet={nothing}
      onSwitchProfile={nothing}
      onSwitchServer={nothing}
      onOpenSettings={nothing}
      launchMode="every"
      onLaunchMode={nothing}
    />,
    { session, cardPrefs: false },
  );
  await waitFor(() => expect(screen.getByRole('button', { name: 'Home' })).toHaveFocus());
  await screen.findByRole('button', { name: 'Profile menu for Alex' });
  await act(async () => void (await setFocus('card-b')));
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  return view;
}

/** The pointer comes to the top edge, moves on the bar and leaves it downwards. */
function visitBar() {
  fireEvent.mouseMove(strip());
  fireEvent.mouseMove(bar());
  fireEvent.mouseLeave(bar());
}

describe('the top bar after the pointer has left it', () => {
  it('stays for the grace period and hides when it ends', async () => {
    await open();
    expectShown(false);
    visitBar();
    await pass(BAR_LINGER_MS - 1);
    expectShown(true);
    await pass(1);
    expectShown(false);
  });

  it.each([
    ['the bar', bar],
    ['the header that belongs to it', header],
  ])(
    'stays when the pointer comes back onto %s, and a later leave starts a full period',
    async (_, place) => {
      await open();
      visitBar();
      await pass(BAR_LINGER_MS - 1);
      fireEvent.mouseMove(place());
      await pass(BAR_LINGER_MS * 3);
      expectShown(true);
      fireEvent.mouseLeave(place());
      await pass(BAR_LINGER_MS - 1);
      expectShown(true);
      await pass(1);
      expectShown(false);
    },
  );

  it('comes back through the strip once it has hidden, and lingers again', async () => {
    await open();
    visitBar();
    await pass(BAR_LINGER_MS);
    expectShown(false);
    visitBar();
    await pass(BAR_LINGER_MS - 1);
    expectShown(true);
    await pass(1);
    expectShown(false);
  });

  it('is not kept by a pointer that lies still: mouseenter and mouseover do not count', async () => {
    await open();
    visitBar();
    await pass(BAR_LINGER_MS - 1);
    for (const place of [header(), bar()]) {
      fireEvent.mouseEnter(place);
      fireEvent.mouseOver(place);
    }
    await pass(1);
    expectShown(false);
    // The layout under the resting cursor has changed: the strip is there again.
    for (const place of [strip(), header(), bar()]) {
      fireEvent.mouseEnter(place);
      fireEvent.mouseOver(place);
    }
    expectShown(false);
  });

  it('hides at once on a key press and leaves no timer behind', async () => {
    await open();
    const before = vi.getTimerCount();
    visitBar();
    expect(vi.getTimerCount()).toBe(before + 1);
    // A key that moves nothing and that no other part of the shell listens to.
    fireEvent.keyDown(window, { key: 'F24', keyCode: 135 });
    expectShown(false);
    expect(vi.getTimerCount()).toBe(before);
    // The bar goes from under a cursor that rests on it, which the browser reports as a leave.
    fireEvent.mouseLeave(bar());
    expect(vi.getTimerCount()).toBe(before);
  });

  it('hides at once when the wheel is turned down, before the turn makes a step', async () => {
    await open();
    const before = vi.getTimerCount();
    visitBar();
    fireEvent.wheel(header(), { deltaY: 10 });
    expectShown(false);
    expect(vi.getTimerCount()).toBe(before);
    // Also under a pointer that is still on the bar.
    fireEvent.mouseMove(strip());
    expectShown(true);
    fireEvent.wheel(bar(), { deltaY: 10 });
    expectShown(false);
  });

  it('is left as it is by the wheel turned up, though the turn presses Up', async () => {
    await open();
    visitBar();
    await act(async () => {
      fireEvent.wheel(header(), { deltaY: -100 });
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
    });
    expect(getCurrentFocusKey()).toBe('card-a');
    expectShown(true);
    await pass(BAR_LINGER_MS - 1);
    expectShown(true);
    await pass(1);
    expectShown(false);
  });

  it('stays when the content is at its top', async () => {
    home.away = false;
    await open();
    expectShown(true);
    fireEvent.mouseMove(bar());
    fireEvent.mouseLeave(bar());
    await pass(BAR_LINGER_MS * 2);
    expectShown(true);
  });

  it('draws the content no more often: neither the start nor the end of the period does', async () => {
    await open();
    home.draws = 0;
    visitBar();
    expectShown(true);
    await pass(BAR_LINGER_MS);
    expectShown(false);
    expect(home.draws).toBe(0);
  });
});
