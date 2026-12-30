// The popover's focus claim: it comes one task after the mount, and not at all when the menu is
// gone by then.
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Session } from '../../api/session';
import { Focusable, getCurrentFocusKey, setFocus } from '../../app/nav';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
import { MenuPopover, MenuRow, type MenuPopoverProps } from './MenuPopover';

afterEach(() => cleanup());

const popover = ({
  recall = () => null,
  remember = () => {},
}: Partial<Pick<MenuPopoverProps, 'recall' | 'remember'>> = {}) => (
  <MenuPopover
    label="Menu"
    testId="t"
    rows={['row-a', 'row-b']}
    fallback="row-b"
    remember={remember}
    recall={recall}
    onSide={() => {}}
  >
    <MenuRow focusKey="row-a">A</MenuRow>
    <MenuRow focusKey="row-b">B</MenuRow>
  </MenuPopover>
);

const focusOn = (key: string) => waitFor(() => expect(getCurrentFocusKey()).toBe(key));
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('the focus claim of a popover', () => {
  it('lands on the fallback row one task after it mounts', async () => {
    const recall = vi.fn(() => null);
    renderWithSilo(popover({ recall }), { session: new Session(memoryStorage()) });
    // Not in the same task: the key that opened the menu is still being handled.
    expect(getCurrentFocusKey()).not.toBe('row-b');
    await focusOn('row-b');
    expect(recall).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('prefers the remembered row when it exists', async () => {
    renderWithSilo(popover({ recall: () => 'row-a' }), { session: new Session(memoryStorage()) });
    await focusOn('row-a');
  });

  it('falls back when the remembered row is gone', async () => {
    renderWithSilo(popover({ recall: () => 'row-gone' }), {
      session: new Session(memoryStorage()),
    });
    await focusOn('row-b');
  });

  it('does not claim the focus when it unmounts within the same task: no timer is left', () => {
    vi.useFakeTimers();
    try {
      const mounted = renderWithSilo(
        popover(),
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
    renderWithSilo(popover(), { session: new Session(memoryStorage()) });
    // The selector is the one the audit uses (e2e/audit.ts).
    expect(document.querySelector('[data-focus-trap]')).toBe(screen.getByRole('dialog'));
  });
});

describe('a menu that closes', () => {
  it('leaves none of its rows with the navigation: opened again, it gives the focus to its own row alone', async () => {
    const focused: string[] = [];
    const remember = (key: string) => void focused.push(key);
    const session = new Session(memoryStorage());
    const first = renderWithSilo(popover({ remember }), { session });
    await focusOn('row-b');
    await setFocus('row-a');
    await waitFor(() => expect(focused).toEqual(['row-b', 'row-a']));
    first.unmount();
    expect(getCurrentFocusKey()).not.toBe('row-a');

    focused.length = 0;
    renderWithSilo(popover({ remember }), { session });
    await focusOn('row-b');
    await wait(80);
    expect(focused).toEqual(['row-b']);
  });

  it('leaves the focus where it went meanwhile', async () => {
    let close = () => {};
    function Screen() {
      const [open, setOpen] = useState(true);
      close = () => setOpen(false);
      return (
        <>
          {open ? popover() : null}
          <Focusable focusKey="beside">Beside</Focusable>
        </>
      );
    }
    renderWithSilo(<Screen />, { session: new Session(memoryStorage()) });
    await focusOn('row-b');
    await setFocus('beside');
    act(close);
    expect(screen.queryByRole('dialog')).toBeNull();
    await wait(80);
    expect(getCurrentFocusKey()).toBe('beside');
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
    await focusOn('row-a');
    await setFocus('row-b');
    expect(getCurrentFocusKey()).toBe('row-b');
    first.unmount();
    const second = renderWithSilo(menu, { session: new Session(memoryStorage()) });
    // The Enter that opened the menu arrives while the rows mount.
    fireEvent.keyDown(window, { keyCode: 13 });
    await focusOn('row-a');
    await wait(80);
    expect(pressed).not.toHaveBeenCalled();
    // Once the menu has its own focus a press acts.
    fireEvent.keyDown(window, { keyCode: 13 });
    await waitFor(() => expect(pressed).toHaveBeenCalled());
    await wait(80);
    expect(pressed).toHaveBeenCalledTimes(1);
    second.unmount();
  });
});
