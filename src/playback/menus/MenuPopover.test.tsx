// The popover's focus claim: it comes one task after the mount, and not at all when the menu is
// gone by then.
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Session } from '../../api/session';
import { getCurrentFocusKey, setFocus } from '../../app/nav';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
import { MenuPopover, MenuRow } from './MenuPopover';

afterEach(() => cleanup());

const popover = (recall: () => string | null) => (
  <MenuPopover
    label="Menu"
    testId="t"
    rows={['row-a', 'row-b']}
    fallback="row-b"
    remember={() => {}}
    recall={recall}
    onSide={() => {}}
  >
    <MenuRow focusKey="row-a">A</MenuRow>
    <MenuRow focusKey="row-b">B</MenuRow>
  </MenuPopover>
);

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('the focus claim of a popover', () => {
  it('lands on the fallback row one task after it mounts', async () => {
    const recall = vi.fn(() => null);
    renderWithSilo(popover(recall), { session: new Session(memoryStorage()) });
    // Not in the same task: the key that opened the menu is still being handled.
    // Not in the same task: the key that opened the menu is still being handled.
    expect(getCurrentFocusKey()).not.toBe('row-b');
    await wait(50);
    expect(recall).toHaveBeenCalledTimes(1);
    expect(getCurrentFocusKey()).toBe('row-b');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('prefers the remembered row when it exists', async () => {
    renderWithSilo(
      popover(() => 'row-a'),
      { session: new Session(memoryStorage()) },
    );
    await wait(50);
    expect(getCurrentFocusKey()).toBe('row-a');
  });

  it('falls back when the remembered row is gone', async () => {
    renderWithSilo(
      popover(() => 'row-gone'),
      { session: new Session(memoryStorage()) },
    );
    await wait(50);
    expect(getCurrentFocusKey()).toBe('row-b');
  });

  it('does not claim the focus when it unmounts within the same task: no timer is left', () => {
    vi.useFakeTimers();
    try {
      const mounted = renderWithSilo(
        popover(() => null),
        // No card preferences: their queries keep timers of their own, and the count is the popover's.
        { session: new Session(memoryStorage()), cardPrefs: false },
      );
      mounted.unmount();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the marker of a popover', () => {
  it('names it as an overlay that keeps the focus, for the reachability audit', () => {
    renderWithSilo(
      popover(() => null),
      { session: new Session(memoryStorage()) },
    );
    // The selector is the one the audit uses (e2e/audit.ts).
    expect(document.querySelector('[data-focus-trap]')).toBe(screen.getByRole('dialog'));
  });
});

describe('the press that opened a menu', () => {
  it('presses no row, although the navigation holds the focus key of a row of the menu before', async () => {
    const pressed = vi.fn();
    const menu = (
      <MenuPopover
        label="Menu"
        testId="t"
        rows={['row-a', 'row-b']}
        fallback="row-a"
        remember={() => {}}
        recall={() => null}
        onSide={() => {}}
      >
        <MenuRow focusKey="row-a" onClick={() => pressed('a')}>
          A
        </MenuRow>
        <MenuRow focusKey="row-b" onClick={() => pressed('b')}>
          B
        </MenuRow>
      </MenuPopover>
    );
    // The first menu leaves its focus on row-b when it goes.
    const first = renderWithSilo(menu, { session: new Session(memoryStorage()) });
    await wait(50);
    await setFocus('row-b');
    expect(getCurrentFocusKey()).toBe('row-b');
    first.unmount();
    const second = renderWithSilo(menu, { session: new Session(memoryStorage()) });
    // The Enter that opened the menu arrives while the rows mount.
    fireEvent.keyDown(window, { keyCode: 13 });
    await wait(80);
    expect(pressed).not.toHaveBeenCalled();
    // Once the menu has its own focus a press acts.
    fireEvent.keyDown(window, { keyCode: 13 });
    await wait(80);
    expect(pressed).toHaveBeenCalledTimes(1);
    second.unmount();
  });
});
