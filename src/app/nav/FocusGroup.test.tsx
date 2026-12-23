import { act, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { KEY, pressKey } from '../../test/keys';
import {
  FocusGroup,
  Focusable,
  Navigator,
  getCurrentFocusKey,
  moveFocusTo,
  type ArrowHandler,
} from '.';

function setup(onFocusWithin: (within: boolean) => void) {
  render(
    <Navigator
      initial="home"
      renderScreen={() => (
        <main>
          <Focusable focusKey="above" autoFocus>
            above
          </Focusable>
          <FocusGroup focusKey="group" enterable onFocusWithin={onFocusWithin}>
            <Focusable focusKey="inside-1">one</Focusable>
            <Focusable focusKey="inside-2">two</Focusable>
          </FocusGroup>
          <FocusGroup focusKey="other" enterable>
            <Focusable focusKey="outside">outside</Focusable>
          </FocusGroup>
        </main>
      )}
    />,
  );
}

describe('FocusGroup: onFocusWithin', () => {
  it('says true when the focus enters the group, stays true inside it, and says false when it leaves', async () => {
    const onFocusWithin = vi.fn<(within: boolean) => void>();
    setup(onFocusWithin);
    await waitFor(() => expect(screen.getByText('above')).toHaveFocus());
    expect(onFocusWithin).not.toHaveBeenCalledWith(true);

    await pressKey(KEY.down);
    expect(screen.getByText('one')).toHaveFocus();
    await waitFor(() => expect(onFocusWithin).toHaveBeenLastCalledWith(true));
    const callsInside = onFocusWithin.mock.calls.length;

    await pressKey(KEY.down);
    expect(screen.getByText('two')).toHaveFocus();
    // Moving on inside the group is not a change.
    expect(onFocusWithin.mock.calls.length).toBe(callsInside);

    await pressKey(KEY.down);
    expect(screen.getByText('outside')).toHaveFocus();
    await waitFor(() => expect(onFocusWithin).toHaveBeenLastCalledWith(false));
  });
});

describe('FocusGroup: a changed onFocusWithin', () => {
  it('calls the one it was last given, not the one it had when it mounted', async () => {
    const first = vi.fn<(within: boolean) => void>();
    const second = vi.fn<(within: boolean) => void>();
    const swap: { to: () => void } = { to: () => undefined };
    function Screen() {
      const [callback, setCallback] = useState(() => first);
      useEffect(() => {
        swap.to = () => setCallback(() => second);
      }, []);
      return (
        <main>
          <Focusable focusKey="above" autoFocus>
            above
          </Focusable>
          <FocusGroup focusKey="group" enterable onFocusWithin={callback}>
            <Focusable focusKey="inside">inside</Focusable>
          </FocusGroup>
        </main>
      );
    }
    render(<Navigator initial="home" renderScreen={() => <Screen />} />);
    await waitFor(() => expect(screen.getByText('above')).toHaveFocus());
    act(() => swap.to());
    await pressKey(KEY.down);
    expect(screen.getByText('inside')).toHaveFocus();
    await waitFor(() => expect(second).toHaveBeenLastCalledWith(true));
    expect(first).not.toHaveBeenCalledWith(true);
  });
});

describe('FocusGroup: the chain of arrow handlers and a boundary', () => {
  /** A group inside a group whose handler takes every press to `outside`. */
  function nested(inner: { boundary?: boolean; onArrow?: ArrowHandler }) {
    const outer = vi.fn<ArrowHandler>(() => moveFocusTo('outside'));
    render(
      <FocusGroup focusKey="outer" onArrow={outer}>
        <FocusGroup focusKey="inner" {...inner}>
          <Focusable focusKey="inside" autoFocus>
            inside
          </Focusable>
        </FocusGroup>
        <Focusable focusKey="outside">outside</Focusable>
      </FocusGroup>,
    );
    return outer;
  }
  const ARROWS = [KEY.left, KEY.right, KEY.up, KEY.down];

  it('does not hand a press its own handler declines to the group above, and that handler hears them all', async () => {
    const own = vi.fn<ArrowHandler>(() => false);
    const outer = nested({ boundary: true, onArrow: own });
    for (const key of ARROWS) {
      await pressKey(key);
      expect(getCurrentFocusKey()).toBe('inside');
    }
    expect(own.mock.calls).toEqual([
      ['left', 'inside'],
      ['right', 'inside'],
      ['up', 'inside'],
      ['down', 'inside'],
    ]);
    expect(outer).not.toHaveBeenCalled();
  });

  it('does not hand a press to the group above when the boundary has no handler of its own', async () => {
    const outer = nested({ boundary: true });
    for (const key of ARROWS) {
      await pressKey(key);
      expect(getCurrentFocusKey()).toBe('inside');
    }
    expect(outer).not.toHaveBeenCalled();
  });

  it('hands a declined press on to the group above without a boundary', async () => {
    const own = vi.fn<ArrowHandler>(() => false);
    const outer = nested({ onArrow: own });
    await pressKey(KEY.left);
    expect(own).toHaveBeenCalledWith('left', 'inside');
    expect(outer).toHaveBeenCalledWith('left', 'inside');
    expect(getCurrentFocusKey()).toBe('outside');
  });

  it('ends the chain of a group inside the boundary at the boundary’s own handler', async () => {
    const outer = vi.fn<ArrowHandler>(() => moveFocusTo('outside'));
    const own = vi.fn<ArrowHandler>(() => false);
    const innermost = vi.fn<ArrowHandler>(() => false);
    render(
      <FocusGroup focusKey="outer" onArrow={outer}>
        <FocusGroup focusKey="dialog" boundary onArrow={own}>
          <FocusGroup focusKey="row" onArrow={innermost}>
            <Focusable focusKey="inside" autoFocus>
              inside
            </Focusable>
          </FocusGroup>
        </FocusGroup>
        <Focusable focusKey="outside">outside</Focusable>
      </FocusGroup>,
    );
    await pressKey(KEY.down);
    expect(innermost).toHaveBeenCalledWith('down', 'inside');
    expect(own).toHaveBeenCalledWith('down', 'inside');
    expect(outer).not.toHaveBeenCalled();
    expect(getCurrentFocusKey()).toBe('inside');
  });
});
