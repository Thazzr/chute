import { act, screen, waitFor } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Session } from '../../api/session';
import { account } from '../../test/apiFixtures';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
import { serveSettings } from '../../test/settingsFixtures';
import { BarClock } from './BarClock';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  server.resetHandlers();
});
afterAll(() => server.close());

const at = (h: number, m: number, s = 0) => new Date(2026, 11, 23, h, m, s);
const clock = () => screen.getByTestId('topbar-clock');

/** Shows the clock at a moment. Without a profile no settings are read, so the format is `auto`. */
function show(now: Date, options: { lang?: 'de' | 'en' } = {}) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now });
  return renderWithSilo(<BarClock />, { ...options, cardPrefs: false });
}
/**
 * Puts the local time five and a half hours ahead of UTC, whatever zone the machine is in (CI runs on
 * UTC). A `TZ` set at run time would not reach a test that runs in a worker thread.
 */
function liveInKolkata() {
  const local = (date: Date) => new Date(date.getTime() + 5.5 * 3600_000);
  vi.spyOn(Date.prototype, 'getHours').mockImplementation(function (this: Date) {
    return local(this).getUTCHours();
  });
  vi.spyOn(Date.prototype, 'getMinutes').mockImplementation(function (this: Date) {
    return local(this).getUTCMinutes();
  });
}
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('BarClock: what it shows', () => {
  it.each([
    ['de', '14:05'],
    ['en', '2:05 PM'],
  ] as const)('follows the app language (%s) without a chosen format', (lang, text) => {
    show(at(14, 5), { lang });
    expect(clock()).toHaveTextContent(text);
  });

  it.each([
    ['en', '24h', '2:05 PM', '14:05'],
    ['de', '12h', '14:05', '2:05 PM'],
  ] as const)(
    'in %s with the profile on %s: the language decides until the settings are read, then the profile',
    async (lang, format, before, after) => {
      let answer = () => {};
      const effectiveGate = new Promise<void>((resolve) => {
        answer = resolve;
      });
      serveSettings(server, { values: { 'ui.time_format': format }, effectiveGate });
      vi.useFakeTimers({ toFake: ['Date'], now: at(14, 5) });
      const session = new Session(memoryStorage());
      session.set({
        accessToken: 'a',
        refreshToken: 'r',
        expiresAt: Date.now() + 3600_000,
        user: account,
        profileId: 'p1',
      });
      renderWithSilo(<BarClock />, { lang, session, cardPrefs: false });
      expect(clock()).toHaveTextContent(before);
      answer();
      await waitFor(() => expect(clock()).toHaveTextContent(after));
    },
  );

  it('is a time element with a machine-readable time, no control and no live region', () => {
    show(at(14, 5), { lang: 'en' });
    expect(clock().tagName).toBe('TIME');
    expect(clock()).toHaveAttribute('datetime', '14:05');
    expect(clock()).toHaveTextContent('2:05 PM');
    for (const name of ['data-focus-key', 'tabindex', 'role', 'aria-live']) {
      expect(clock()).not.toHaveAttribute(name);
    }
  });

  it('gives the local time in both its text and its datetime, not UTC', () => {
    liveInKolkata();
    show(new Date(Date.UTC(2026, 11, 23, 8, 35)), { lang: 'en' });
    expect(clock()).toHaveTextContent('2:05 PM');
    expect(clock()).toHaveAttribute('datetime', '14:05');
  });
});

describe('BarClock: when it changes', () => {
  it('turns at the full minute to the millisecond', async () => {
    show(new Date(2026, 11, 23, 14, 5, 59, 500), { lang: 'de' });
    await pass(499);
    expect(clock()).toHaveTextContent('14:05');
    await pass(1);
    expect(clock()).toHaveTextContent('14:06');
  });

  it('turns with the minute, not before, and goes on doing so', async () => {
    show(at(14, 5, 58), { lang: 'de' });
    await pass(1999);
    expect(clock()).toHaveTextContent('14:05');
    await pass(1);
    expect(clock()).toHaveTextContent('14:06');
    expect(clock()).toHaveAttribute('datetime', '14:06');
    await pass(59_999);
    expect(clock()).toHaveTextContent('14:06');
    await pass(1);
    expect(clock()).toHaveTextContent('14:07');
  });

  it('shows the right time after a timer that was held back, and turns with the minute again', async () => {
    show(at(14, 5, 58), { lang: 'de' });
    // The clock runs on in the background while the timer does not.
    vi.setSystemTime(at(14, 10, 30));
    await pass(2000);
    expect(clock()).toHaveTextContent('14:10');
    // It is 14:10:32 now.
    await pass(27_999);
    expect(clock()).toHaveTextContent('14:10');
    await pass(1);
    expect(clock()).toHaveTextContent('14:11');
  });

  it('waits for the minute after the one it shows, even when the clock turned while it was being drawn', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: at(14, 5, 59) });
    // Drawing the rest of the bar takes two seconds.
    const Slow = () => {
      vi.setSystemTime(at(14, 6, 1));
      return null;
    };
    renderWithSilo(
      <>
        <BarClock />
        <Slow />
      </>,
      { lang: 'de', cardPrefs: false },
    );
    await pass(1);
    expect(clock()).toHaveTextContent('14:06');
  });

  it('leaves no timer behind when it goes', async () => {
    const view = show(at(14, 5, 58), { lang: 'de' });
    // What the screen around it had to do is done; the clock's own timer is the one that waits.
    await pass(500);
    expect(vi.getTimerCount()).toBe(1);
    view.unmount();
    await pass(500);
    expect(vi.getTimerCount()).toBe(0);
  });
});
