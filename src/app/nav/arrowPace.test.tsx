import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KEY } from '../../test/keys';
import {
  FocusGroup,
  Focusable,
  destroyNavigation,
  getCurrentFocusKey,
  HELD_STEP_MS,
  whenNavIdle,
} from '.';
import { admitArrowStep } from './arrowPace';

// Only the clock the pace rule reads is faked, so the library's promises and timers run for real.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(1_000_000);
});
afterEach(() => vi.useRealTimers());

/** A key event the way the browser sends it: `repeat` is true from the second keydown of a hold. */
async function press(keyCode: number, repeat = false, after = 0) {
  vi.setSystemTime(Date.now() + after);
  await act(async () => {
    fireEvent.keyDown(window, { keyCode, repeat });
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

/** Lets the focusables register and the first one take the focus. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

// Left to right: the fake layout would stack them top to bottom without a rectangle.
async function row(onArrow?: () => boolean) {
  render(
    <FocusGroup focusKey="g" onArrow={onArrow}>
      <Focusable focusKey="a" data-rect="0,0,50,50" autoFocus>
        a
      </Focusable>
      <Focusable focusKey="b" data-rect="100,0,50,50">
        b
      </Focusable>
      <Focusable focusKey="c" data-rect="200,0,50,50">
        c
      </Focusable>
      <Focusable focusKey="d" data-rect="300,0,50,50">
        d
      </Focusable>
    </FocusGroup>,
  );
  await settle();
}

describe('a held arrow key', () => {
  it('moves the focus at most once per HELD_STEP_MS', async () => {
    await row();
    await press(KEY.right);
    expect(getCurrentFocusKey()).toBe('b');
    await press(KEY.right, true, 30);
    await press(KEY.right, true, 30);
    expect(getCurrentFocusKey()).toBe('b');
    await press(KEY.right, true, HELD_STEP_MS - 60);
    expect(getCurrentFocusKey()).toBe('c');
  });

  it('measures the step from the last move that was let through, not from a dropped repeat', async () => {
    await row();
    await press(KEY.right);
    await press(KEY.right, true, 60);
    // 60 ms after the move: dropped. 60 more ms is 120 after the move, 60 after the drop.
    expect(getCurrentFocusKey()).toBe('b');
    await press(KEY.right, true, 60);
    expect(getCurrentFocusKey()).toBe('c');
  });

  it('never limits a fresh press, however soon it follows a move', async () => {
    await row();
    await press(KEY.right);
    await press(KEY.right, false, 10);
    expect(getCurrentFocusKey()).toBe('c');
    await press(KEY.right, false, 10);
    expect(getCurrentFocusKey()).toBe('d');
  });

  it('steps at exactly HELD_STEP_MS: a repeat 74 ms after a move is dropped, one at 75 ms moves', async () => {
    await row();
    await press(KEY.right);
    await press(KEY.right, true, 74);
    expect(getCurrentFocusKey()).toBe('b');
    await press(KEY.right, true, 1);
    expect(getCurrentFocusKey()).toBe('c');
    expect(HELD_STEP_MS).toBe(75);
  });

  it("a held key on the TV's remote steps steadily", async () => {
    render(
      <FocusGroup focusKey="g">
        {Array.from({ length: 60 }, (_, i) => (
          <Focusable
            key={i}
            focusKey={`k${i}`}
            data-rect={`${i * 100},0,50,50`}
            autoFocus={i === 0}
          >
            {i}
          </Focusable>
        ))}
      </FocusGroup>,
    );
    await settle();
    // Gaps between the keydowns of one held Right, recorded on the TV's remote.
    // prettier-ignore
    const gaps = [503, 58, 42, 51, 50, 51, 50, 50, 52, 49, 51, 50, 56, 46, 48, 52, 51, 53, 49, 49, 49, 53, 53, 49, 49, 51, 52, 49, 50, 51, 51, 50, 51, 52, 50, 53, 50, 49, 50, 56, 47, 50, 51, 49, 54, 48, 51, 49, 57, 47, 49, 50, 50, 55, 55];
    const moveTimes: number[] = [];
    let last = getCurrentFocusKey();
    const record = () => {
      const now = getCurrentFocusKey();
      if (now !== last) moveTimes.push(Date.now());
      last = now;
    };
    await press(KEY.right);
    record();
    for (const gap of gaps) {
      await press(KEY.right, true, gap);
      record();
    }
    expect(moveTimes).toHaveLength(29);
    const distances = moveTimes.slice(2).map((t, i) => t - moveTimes[i + 1]!);
    expect(Math.min(...distances)).toBeGreaterThanOrEqual(90);
    expect(Math.max(...distances)).toBeLessThanOrEqual(115);
  });

  it('never limits a fresh Up press that follows a held Down', async () => {
    render(
      <FocusGroup focusKey="g">
        <Focusable focusKey="a" autoFocus>
          a
        </Focusable>
        <Focusable focusKey="b">b</Focusable>
        <Focusable focusKey="c">c</Focusable>
      </FocusGroup>,
    );
    await settle();
    await press(KEY.down);
    await press(KEY.down, true, HELD_STEP_MS);
    expect(getCurrentFocusKey()).toBe('c');
    await press(KEY.up, false, 10);
    expect(getCurrentFocusKey()).toBe('b');
    await press(KEY.up, true, 30);
    expect(getCurrentFocusKey()).toBe('b');
  });

  it('limits Up and Down like Left and Right', async () => {
    render(
      <FocusGroup focusKey="g">
        <Focusable focusKey="a" autoFocus>
          a
        </Focusable>
        <Focusable focusKey="b">b</Focusable>
        <Focusable focusKey="c">c</Focusable>
      </FocusGroup>,
    );
    await settle();
    await press(KEY.down);
    await press(KEY.down, true, 30);
    expect(getCurrentFocusKey()).toBe('b');
    await press(KEY.down, true, HELD_STEP_MS);
    expect(getCurrentFocusKey()).toBe('c');
    await press(KEY.up, true, 30);
    expect(getCurrentFocusKey()).toBe('c');
    await press(KEY.up, true, HELD_STEP_MS);
    expect(getCurrentFocusKey()).toBe('b');
  });

  it('is limited while a group without focusable children holds the focus', async () => {
    render(
      <>
        <Focusable focusKey="a" data-rect="0,0,50,50" autoFocus>
          a
        </Focusable>
        <FocusGroup focusKey="empty" enterable data-rect="100,0,50,50">
          nothing to focus
        </FocusGroup>
        <Focusable focusKey="x" data-rect="200,0,50,50">
          x
        </Focusable>
      </>,
    );
    await settle();
    await press(KEY.right);
    expect(getCurrentFocusKey()).toBe('empty');
    await press(KEY.right, true, 30);
    expect(getCurrentFocusKey()).toBe('empty');
    await press(KEY.right, true, HELD_STEP_MS);
    expect(getCurrentFocusKey()).toBe('x');
  });

  it('calls no group handler for a dropped repeat', async () => {
    const onArrow = vi.fn(() => false);
    await row(onArrow);
    await press(KEY.right);
    expect(onArrow).toHaveBeenCalledTimes(1);
    await press(KEY.right, true, 30);
    expect(onArrow).toHaveBeenCalledTimes(1);
    await press(KEY.right, true, HELD_STEP_MS);
    expect(onArrow).toHaveBeenCalledTimes(2);
  });
});

describe('the arrow pace listener', () => {
  it('stops with the navigation: a held key afterwards no longer changes the decision', () => {
    fireEvent.keyDown(window, { keyCode: KEY.right });
    expect(admitArrowStep()).toBe(true);
    destroyNavigation();
    fireEvent.keyDown(window, { keyCode: KEY.right, repeat: true });
    // A repeat 0 ms after the last step would be dropped if the listener still saw it.
    expect(admitArrowStep()).toBe(true);
  });

  it('stops with the navigation: a key afterwards no longer restarts a wait', () => {
    vi.useRealTimers();
    vi.useFakeTimers();
    const done = vi.fn();
    whenNavIdle(450, done);
    destroyNavigation();
    vi.advanceTimersByTime(400);
    fireEvent.keyDown(window, { keyCode: KEY.down });
    vi.advanceTimersByTime(50);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('is decided with the repeat flag of its own press, not the one before (it listens before the library)', async () => {
    await row();
    await press(KEY.right);
    // The first press of a key after a held one is never limited: it needs its own flag.
    await press(KEY.right, true, HELD_STEP_MS);
    await press(KEY.right, false, 5);
    expect(getCurrentFocusKey()).toBe('d');
  });

  it('does not count Left and Right typed in a text field: they move a caret, not the focus', () => {
    vi.useRealTimers();
    vi.useFakeTimers();
    const done = vi.fn();
    render(<input aria-label="field" />);
    const input = document.querySelector('input')!;
    whenNavIdle(450, done);
    vi.advanceTimersByTime(400);
    fireEvent.keyDown(input, { keyCode: KEY.left });
    fireEvent.keyDown(input, { keyCode: KEY.right });
    vi.advanceTimersByTime(50);
    expect(done).toHaveBeenCalledTimes(1);
  });
});

describe('whenNavIdle', () => {
  beforeEach(() => {
    vi.useRealTimers();
    vi.useFakeTimers();
  });

  it('calls back once after the arrow keys were quiet for the time', () => {
    const done = vi.fn();
    whenNavIdle(450, done);
    vi.advanceTimersByTime(449);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(done).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5000);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('restarts the wait on every arrow press, repeats included, and ignores other keys', () => {
    const done = vi.fn();
    whenNavIdle(450, done);
    vi.advanceTimersByTime(400);
    fireEvent.keyDown(window, { keyCode: KEY.down });
    vi.advanceTimersByTime(400);
    fireEvent.keyDown(window, { keyCode: KEY.left, repeat: true });
    vi.advanceTimersByTime(400);
    fireEvent.keyDown(window, { keyCode: KEY.enter });
    vi.advanceTimersByTime(49);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('calls back once: a later press and a later pause do not call it again', () => {
    const done = vi.fn();
    whenNavIdle(450, done);
    vi.advanceTimersByTime(450);
    fireEvent.keyDown(window, { keyCode: KEY.down });
    vi.advanceTimersByTime(450);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('restarts the wait on Up too', () => {
    const done = vi.fn();
    whenNavIdle(450, done);
    vi.advanceTimersByTime(400);
    fireEvent.keyDown(window, { keyCode: KEY.up });
    vi.advanceTimersByTime(400);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(50);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('does nothing once cancelled', () => {
    const done = vi.fn();
    const cancel = whenNavIdle(450, done);
    cancel();
    vi.advanceTimersByTime(1000);
    expect(done).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { keyCode: KEY.down });
    vi.advanceTimersByTime(1000);
    expect(done).not.toHaveBeenCalled();
  });
});
