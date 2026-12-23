import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getPlatform } from '../../platform';
import { KEY } from '../../test/keys';
import {
  Focusable,
  destroyNavigation,
  focusFromPointer,
  getCurrentFocusKey,
  HOLD_OK_MS,
  setFocus,
} from '.';
import { startHoldTracking } from './hold';

const YELLOW = 405;

/** A key event the way the remote sends it: to the element with the DOM focus. */
const target = () => document.activeElement ?? document.body;
/** False when the browser's own action (Enter clicks a focused button) was cancelled. */
const down = (keyCode: number, repeat = false) => fireEvent.keyDown(target(), { keyCode, repeat });
const up = (keyCode: number) => fireEvent.keyUp(target(), { keyCode });
/** Lets time pass, and the navigation's promises run. */
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

interface Options {
  onHold?: () => void;
  disabled?: boolean;
  shown?: boolean;
  /** Another element that can be held ("other"), without the focus. */
  other?: boolean;
}

/** "card" can be held and has the focus; "plain" below it cannot. Time stands still from here. */
async function setup(initial: Options = {}) {
  vi.useFakeTimers();
  const onCard = vi.fn();
  const onPlain = vi.fn();
  const onHold = vi.fn();
  const ui = ({ onHold: hold = onHold, disabled, shown = true, other }: Options) => (
    <main>
      {shown ? (
        <Focusable focusKey="card" autoFocus disabled={disabled} onClick={onCard} onHold={hold}>
          card
        </Focusable>
      ) : null}
      <Focusable focusKey="plain" onClick={onPlain}>
        plain
      </Focusable>
      {other ? (
        <Focusable focusKey="other" onHold={hold}>
          other
        </Focusable>
      ) : null}
    </main>
  );
  const view = render(ui(initial));
  await pass(50);
  expect(getCurrentFocusKey()).toBe('card');
  return {
    onCard,
    onPlain,
    onHold,
    update: (options: Options) => view.rerender(ui(options)),
    view,
  };
}

afterEach(() => vi.useRealTimers());

describe('OK on an element with onHold', () => {
  it('clicks once on a release before the hold time, not on key-down', async () => {
    const { onCard, onHold } = await setup();
    expect(down(KEY.enter)).toBe(false);
    await pass(HOLD_OK_MS - 1);
    expect(onCard).not.toHaveBeenCalled();
    up(KEY.enter);
    expect(onCard).toHaveBeenCalledTimes(1);
    await pass(HOLD_OK_MS);
    expect(onHold).not.toHaveBeenCalled();
  });

  it('runs onHold once at the hold time, and the release does not click', async () => {
    const { onCard, onHold } = await setup();
    down(KEY.enter);
    await pass(HOLD_OK_MS);
    expect(onHold).toHaveBeenCalledTimes(1);
    await pass(HOLD_OK_MS * 3);
    up(KEY.enter);
    expect(onHold).toHaveBeenCalledTimes(1);
    expect(onCard).not.toHaveBeenCalled();
  });

  it('is not released by another key', async () => {
    const { onCard, onHold } = await setup();
    down(KEY.enter);
    up(YELLOW);
    expect(onCard).not.toHaveBeenCalled();
    await pass(HOLD_OK_MS);
    expect(onHold).toHaveBeenCalledTimes(1);
  });

  it('swallows the repeats of the press, on the element and on one that took the focus', async () => {
    const onHold = vi.fn(() => void setFocus('plain'));
    const { onCard, onPlain } = await setup({ onHold });
    down(KEY.enter);
    expect(down(KEY.enter, true)).toBe(false);
    await pass(HOLD_OK_MS);
    expect(getCurrentFocusKey()).toBe('plain');
    expect(down(KEY.enter, true)).toBe(false);
    await pass(HOLD_OK_MS);
    expect(down(KEY.enter, true)).toBe(false);
    up(KEY.enter);
    expect(onHold).toHaveBeenCalledTimes(1);
    expect(onCard).not.toHaveBeenCalled();
    expect(onPlain).not.toHaveBeenCalled();
    // The press is over: the next one is an ordinary OK on the element that has the focus.
    down(KEY.enter);
    await pass(0);
    expect(onPlain).toHaveBeenCalledTimes(1);
  });

  it('does not start a press with the repeat of one that began on another element', async () => {
    const { onCard, onHold } = await setup();
    await act(() => setFocus('plain'));
    down(KEY.enter);
    await act(() => setFocus('card'));
    expect(down(KEY.enter, true)).toBe(false);
    await pass(HOLD_OK_MS);
    up(KEY.enter);
    expect(onCard).not.toHaveBeenCalled();
    expect(onHold).not.toHaveBeenCalled();
  });

  it('is dropped when an arrow key takes the focus away, also when the focus comes back', async () => {
    const { onCard, onPlain, onHold } = await setup();
    down(KEY.enter);
    await pass(100);
    down(KEY.down);
    await pass(100);
    expect(getCurrentFocusKey()).toBe('plain');
    // Its repeats are still those of the dropped press.
    expect(down(KEY.enter, true)).toBe(false);
    down(KEY.up);
    await pass(HOLD_OK_MS);
    expect(getCurrentFocusKey()).toBe('card');
    up(KEY.enter);
    expect(onHold).not.toHaveBeenCalled();
    expect(onCard).not.toHaveBeenCalled();
    expect(onPlain).not.toHaveBeenCalled();
  });

  it('is dropped when the pointer takes the focus away', async () => {
    const { onCard, onPlain, onHold, view } = await setup();
    down(KEY.enter);
    fireEvent.mouseMove(view.getByText('plain'));
    await pass(HOLD_OK_MS);
    expect(getCurrentFocusKey()).toBe('plain');
    up(KEY.enter);
    expect(onHold).not.toHaveBeenCalled();
    expect(onCard).not.toHaveBeenCalled();
    expect(onPlain).not.toHaveBeenCalled();
  });

  it.each([
    ['is gone', { shown: false }],
    ['is disabled', { disabled: true }],
  ])('is dropped when the element %s during the press', async (_name, options) => {
    const { onCard, onHold, update } = await setup();
    down(KEY.enter);
    update(options);
    await pass(HOLD_OK_MS);
    up(KEY.enter);
    expect(onHold).not.toHaveBeenCalled();
    expect(onCard).not.toHaveBeenCalled();
  });

  it('goes on when another element that can be held leaves during the press', async () => {
    const { onHold, update } = await setup({ other: true });
    down(KEY.enter);
    update({ other: false });
    await pass(HOLD_OK_MS);
    expect(onHold).toHaveBeenCalledTimes(1);
  });

  it('cannot be held once it is disabled, though it still has the focus', async () => {
    const { onCard, onHold, update } = await setup();
    update({ disabled: true });
    expect(getCurrentFocusKey()).toBe('card');
    down(YELLOW);
    down(KEY.enter);
    await pass(HOLD_OK_MS);
    up(KEY.enter);
    expect(onHold).not.toHaveBeenCalled();
    expect(onCard).not.toHaveBeenCalled();
  });

  it('takes a fresh key-down as a new press when the release never came', async () => {
    const { onCard, onHold } = await setup();
    down(KEY.enter);
    await pass(HOLD_OK_MS - 100);
    // No key-up. The new press starts its own time, and the old one never becomes a hold.
    down(KEY.enter);
    await pass(HOLD_OK_MS - 1);
    expect(onHold).not.toHaveBeenCalled();
    up(KEY.enter);
    expect(onCard).toHaveBeenCalledTimes(1);
  });

  it('leaves OK working elsewhere when the release never came', async () => {
    const { onPlain } = await setup({ onHold: () => void setFocus('plain') });
    down(KEY.enter);
    await pass(HOLD_OK_MS);
    down(KEY.enter);
    await pass(0);
    expect(onPlain).toHaveBeenCalledTimes(1);
    // The new press belongs to "plain", where OK acts on every key-down as it always did.
    down(KEY.enter, true);
    await pass(0);
    expect(onPlain).toHaveBeenCalledTimes(2);
  });

  it('calls the latest onHold when it changed during the press', async () => {
    const { onHold, update } = await setup();
    const later = vi.fn();
    down(KEY.enter);
    await pass(HOLD_OK_MS / 2);
    update({ onHold: later });
    await pass(HOLD_OK_MS / 2);
    expect(later).toHaveBeenCalledTimes(1);
    expect(onHold).not.toHaveBeenCalled();
  });

  it('still tells the rest of the app that a key was pressed (the pointer is forgotten)', async () => {
    const { view } = await setup();
    const heard = vi.fn();
    window.addEventListener('keydown', heard, true);
    try {
      await act(() => setFocus('plain'));
      fireEvent.mouseMove(view.getByText('card'));
      await pass(50);
      expect(focusFromPointer()).toBe(true);
      down(KEY.enter);
      expect(focusFromPointer()).toBe(false);
      expect(heard).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('keydown', heard, true);
    }
  });

  it('leaves a click without a press alone', async () => {
    const { onCard, onHold, view } = await setup();
    fireEvent.click(view.getByText('card'));
    expect(onCard).toHaveBeenCalledTimes(1);
    expect(onHold).not.toHaveBeenCalled();
  });
});

describe('the yellow key', () => {
  it('runs onHold at once, and not again while it stays down', async () => {
    const { onCard, onHold } = await setup();
    expect(down(YELLOW)).toBe(false);
    expect(onHold).toHaveBeenCalledTimes(1);
    down(YELLOW, true);
    up(YELLOW);
    expect(onHold).toHaveBeenCalledTimes(1);
    expect(onCard).not.toHaveBeenCalled();
  });

  it('decides a press of OK that is still open', async () => {
    const { onCard, onHold } = await setup();
    down(KEY.enter);
    down(YELLOW);
    await pass(HOLD_OK_MS);
    up(KEY.enter);
    expect(onHold).toHaveBeenCalledTimes(1);
    expect(onCard).not.toHaveBeenCalled();
  });

  it('does nothing on an element without onHold', async () => {
    const { onPlain, onHold } = await setup();
    await act(() => setFocus('plain'));
    expect(down(YELLOW)).toBe(true);
    expect(onHold).not.toHaveBeenCalled();
    expect(onPlain).not.toHaveBeenCalled();
  });
});

/** The pointer's events the way Chromium sends them: with the button that went down or up. */
const press = (el: Element, button = 0) => fireEvent.mouseDown(el, { button });
const release = (el: Element, button = 0) => fireEvent.mouseUp(el, { button });
/** A whole click elsewhere: true when it reached the element's handlers uncancelled. */
const tapOn = (el: Element) => {
  press(el);
  release(el);
  return fireEvent.click(el);
};

describe('the pointer on an element with onHold', () => {
  it('runs onHold once at the hold time, and the release does not click', async () => {
    const { onCard, onHold, view } = await setup();
    const card = view.getByText('card');
    press(card);
    await pass(HOLD_OK_MS - 1);
    expect(onHold).not.toHaveBeenCalled();
    await pass(1);
    expect(onHold).toHaveBeenCalledTimes(1);
    await pass(HOLD_OK_MS * 3);
    release(card);
    expect(fireEvent.click(card)).toBe(false);
    expect(onHold).toHaveBeenCalledTimes(1);
    expect(onCard).not.toHaveBeenCalled();
  });

  it('swallows the click of the release on what lies under the cursor by then, and only that one', async () => {
    const { onPlain, onHold, view } = await setup();
    const plain = view.getByText('plain');
    press(view.getByText('card'));
    await pass(HOLD_OK_MS);
    expect(onHold).toHaveBeenCalledTimes(1);
    release(plain);
    fireEvent.click(plain);
    expect(onPlain).not.toHaveBeenCalled();
    // Without a press of its own, so that only the swallowed click can have ended the wait.
    fireEvent.click(plain);
    expect(onPlain).toHaveBeenCalledTimes(1);
  });

  it('leaves the next click elsewhere alone when no click followed the hold (the TV)', async () => {
    const { onPlain, view } = await setup();
    press(view.getByText('card'));
    await pass(HOLD_OK_MS);
    release(view.getByText('card'));
    expect(tapOn(view.getByText('plain'))).toBe(true);
    expect(onPlain).toHaveBeenCalledTimes(1);
  });

  it('leaves OK of the keys alone when no click followed the hold', async () => {
    const { onCard, view } = await setup();
    press(view.getByText('card'));
    await pass(HOLD_OK_MS);
    release(view.getByText('card'));
    // A tap of OK clicks the element from code: a click without a press of the button.
    down(KEY.enter);
    up(KEY.enter);
    expect(onCard).toHaveBeenCalledTimes(1);
  });

  it('leaves a tap to the browser: one click, and no hold afterwards', async () => {
    const { onCard, onHold, view } = await setup();
    const card = view.getByText('card');
    expect(press(card)).toBe(true);
    await pass(HOLD_OK_MS - 1);
    expect(release(card)).toBe(true);
    expect(onCard).not.toHaveBeenCalled();
    expect(fireEvent.click(card)).toBe(true);
    expect(onCard).toHaveBeenCalledTimes(1);
    await pass(HOLD_OK_MS);
    expect(onHold).not.toHaveBeenCalled();
  });

  it('holds the element under the cursor, also by its content and without the focus', async () => {
    const onCardHold = vi.fn();
    const onPictureHold = vi.fn();
    vi.useFakeTimers();
    const view = render(
      <main>
        <Focusable focusKey="card" autoFocus onHold={onCardHold}>
          card
        </Focusable>
        <Focusable focusKey="picture" onHold={onPictureHold}>
          <span>art</span>
        </Focusable>
      </main>,
    );
    await pass(50);
    expect(getCurrentFocusKey()).toBe('card');
    press(view.getByText('art'));
    // The cursor trembles on the pressed element, which does not have the focus yet.
    fireEvent.mouseMove(view.getByText('art'));
    await pass(HOLD_OK_MS);
    expect(onPictureHold).toHaveBeenCalledTimes(1);
    expect(onCardHold).not.toHaveBeenCalled();
  });

  it('ignores the other buttons, and a hold goes on when one of them is released', async () => {
    const { onHold, view } = await setup();
    const card = view.getByText('card');
    press(card, 2);
    await pass(HOLD_OK_MS);
    release(card, 2);
    expect(onHold).not.toHaveBeenCalled();
    press(card);
    release(card, 2);
    await pass(HOLD_OK_MS);
    expect(onHold).toHaveBeenCalledTimes(1);
  });

  it.each(['plain', 'other'])('is dropped when the cursor moves to "%s"', async (name) => {
    const { onHold, view } = await setup({ other: true });
    press(view.getByText('card'));
    await pass(100);
    fireEvent.mouseMove(view.getByText(name));
    await pass(HOLD_OK_MS);
    expect(getCurrentFocusKey()).toBe(name);
    expect(onHold).not.toHaveBeenCalled();
  });

  it('is dropped when the cursor moves off the element into empty space, where the focus stays', async () => {
    const { onHold, view } = await setup();
    press(view.getByText('card'));
    fireEvent.mouseMove(view.getByRole('main'));
    await pass(HOLD_OK_MS);
    expect(getCurrentFocusKey()).toBe('card');
    expect(onHold).not.toHaveBeenCalled();
  });

  it('goes on while the cursor moves on the element, and through mouseleave and pointercancel', async () => {
    const { onHold, view } = await setup();
    const card = view.getByText('card');
    press(card);
    fireEvent.mouseMove(card);
    fireEvent.mouseLeave(card);
    fireEvent.pointerCancel(card);
    await pass(HOLD_OK_MS);
    expect(onHold).toHaveBeenCalledTimes(1);
  });

  it('is dropped when an arrow key takes the focus away', async () => {
    const { onHold, view } = await setup();
    press(view.getByText('card'));
    down(KEY.down);
    await pass(HOLD_OK_MS);
    expect(getCurrentFocusKey()).toBe('plain');
    expect(onHold).not.toHaveBeenCalled();
  });

  it('starts anew when the release never came', async () => {
    const { onHold, view } = await setup();
    press(view.getByText('card'));
    await pass(HOLD_OK_MS - 100);
    press(view.getByText('card'));
    await pass(HOLD_OK_MS - 1);
    expect(onHold).not.toHaveBeenCalled();
    await pass(1);
    expect(onHold).toHaveBeenCalledTimes(1);
  });

  it('leaves an element without onHold as it was', async () => {
    const { onPlain, onHold, view } = await setup();
    const plain = view.getByText('plain');
    expect(press(plain)).toBe(true);
    await pass(HOLD_OK_MS);
    release(plain);
    expect(fireEvent.click(plain)).toBe(true);
    expect(onPlain).toHaveBeenCalledTimes(1);
    expect(onHold).not.toHaveBeenCalled();
  });
});

describe('a key and the pointer pressed at once', () => {
  it('OK during a press of the pointer: one hold', async () => {
    const { onHold, view } = await setup();
    press(view.getByText('card'));
    await pass(100);
    down(KEY.enter);
    // The button's release says nothing about the key, which is the later press.
    release(view.getByText('card'));
    await pass(HOLD_OK_MS);
    up(KEY.enter);
    await pass(HOLD_OK_MS);
    expect(onHold).toHaveBeenCalledTimes(1);
  });

  it('a press of the pointer during OK: one hold, and the key released meanwhile does not click', async () => {
    const { onCard, onHold, view } = await setup();
    down(KEY.enter);
    await pass(100);
    press(view.getByText('card'));
    up(KEY.enter);
    expect(onCard).not.toHaveBeenCalled();
    await pass(HOLD_OK_MS * 2);
    expect(onHold).toHaveBeenCalledTimes(1);
  });

  it('a press of the pointer on nothing focusable during OK: neither a hold nor a click', async () => {
    const { onCard, onHold, view } = await setup();
    down(KEY.enter);
    press(view.getByRole('main'));
    await pass(HOLD_OK_MS);
    up(KEY.enter);
    expect(onHold).not.toHaveBeenCalled();
    expect(onCard).not.toHaveBeenCalled();
  });

  it('a cursor that moves elsewhere without taking the focus does not drop OK', async () => {
    const { onHold, view } = await setup();
    down(KEY.enter);
    fireEvent.mouseMove(view.getByRole('main'));
    await pass(HOLD_OK_MS);
    expect(onHold).toHaveBeenCalledTimes(1);
  });
});

describe('OK on an element without onHold', () => {
  it('acts on key-down and not on release', async () => {
    const { onPlain } = await setup();
    await act(() => setFocus('plain'));
    down(KEY.enter);
    expect(onPlain).toHaveBeenCalledTimes(1);
    await pass(HOLD_OK_MS);
    up(KEY.enter);
    expect(onPlain).toHaveBeenCalledTimes(1);
  });
});

describe('stopping the navigation', () => {
  it('ends a press that is under way and hears no key any more', async () => {
    const { onCard, onHold } = await setup();
    down(KEY.enter);
    destroyNavigation();
    await pass(HOLD_OK_MS);
    up(KEY.enter);
    expect(down(KEY.enter)).toBe(true);
    expect(down(YELLOW)).toBe(true);
    expect(onHold).not.toHaveBeenCalled();
    expect(onCard).not.toHaveBeenCalled();
  });

  it('ends a press of the pointer that is under way and hears the pointer no more', async () => {
    const { onHold, view } = await setup();
    press(view.getByText('card'));
    destroyNavigation();
    await pass(HOLD_OK_MS);
    press(view.getByText('card'));
    await pass(HOLD_OK_MS);
    expect(onHold).not.toHaveBeenCalled();
  });

  it('leaves no listener behind', async () => {
    const added = vi.spyOn(window, 'addEventListener');
    const removed = vi.spyOn(window, 'removeEventListener');
    try {
      const types = ['keydown', 'keyup', 'mousedown', 'mouseup', 'mousemove', 'click'];
      const stop = startHoldTracking();
      expect(added.mock.calls.map(([type]) => type)).toEqual(types);
      stop();
      expect(removed.mock.calls).toEqual(added.mock.calls);
    } finally {
      added.mockRestore();
      removed.mockRestore();
    }
  });

  it('leaves no key listener behind', async () => {
    await setup();
    const mapKey = vi.spyOn(getPlatform(), 'mapKey');
    down(KEY.enter);
    up(KEY.enter);
    expect(mapKey).toHaveBeenCalledTimes(2);
    destroyNavigation();
    down(KEY.enter);
    up(KEY.enter);
    expect(mapKey).toHaveBeenCalledTimes(2);
    mapKey.mockRestore();
  });
});
