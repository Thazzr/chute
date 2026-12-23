import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { describe, expect, it } from 'vitest';
import { restoreDelayPassed } from '../../test/focusRestore';
import { KEY, pressKey } from '../../test/keys';
import {
  Focusable,
  FocusGroup,
  getCurrentFocusKey,
  setFocus,
  useFocusHeir,
  useReturnFocus,
} from '.';

function Overlay({
  name,
  fallbackKeys,
  onClose,
}: {
  name: string;
  fallbackKeys: string[];
  onClose: () => void;
}) {
  useReturnFocus(...fallbackKeys);
  useEffect(() => {
    void setFocus(`${name}-close`);
  }, [name]);
  return (
    <FocusGroup focusKey={name} boundary autoRestoreFocus={false}>
      <Focusable focusKey={`${name}-close`} onClick={onClose}>
        close {name}
      </Focusable>
    </FocusGroup>
  );
}

type Shown = {
  overlay: 'first' | 'second' | null;
  opener: boolean;
  fallbackKeys?: string[];
  /** An element that comes with the close. */
  transient?: boolean;
};

let show: (next: Shown) => void;

/**
 * A page as a library tab is one: entering its group lands on the preferred child, which is where
 * the library's restore goes. `afterClose` is what the page shows once the first overlay closed.
 */
function Page({ afterClose }: { afterClose: Shown }) {
  const [shown, setShown] = useState<Shown>({ overlay: null, opener: true });
  useEffect(() => {
    show = setShown;
  }, []);
  const fallbackKeys = shown.fallbackKeys ?? [];
  return (
    <FocusGroup focusKey="page" saveLastFocusedChild={false} preferredChildFocusKey="preferred">
      <Focusable focusKey="preferred">preferred</Focusable>
      <Focusable focusKey="fallback">fallback</Focusable>
      <Focusable focusKey="other-fallback">other fallback</Focusable>
      {shown.opener ? (
        <Focusable focusKey="opener" onClick={() => setShown({ overlay: 'first', opener: true })}>
          opener
        </Focusable>
      ) : null}
      {shown.transient ? <Focusable focusKey="transient">transient</Focusable> : null}
      {shown.overlay === 'first' ? (
        <Overlay name="first" fallbackKeys={fallbackKeys} onClose={() => setShown(afterClose)} />
      ) : null}
      {shown.overlay === 'second' ? (
        <Overlay name="second" fallbackKeys={[]} onClose={() => undefined} />
      ) : null}
    </FocusGroup>
  );
}

async function openFirst(afterClose: Shown) {
  render(<Page afterClose={afterClose} />);
  await act(() => setFocus('opener'));
  await pressKey(KEY.enter);
  await waitFor(() => expect(screen.getByText('close first')).toHaveFocus());
}

const CLOSED: Shown = { overlay: null, opener: true };

describe('useReturnFocus', () => {
  it('gives the focus back to the opener, and it stays there when a key press closed the overlay', async () => {
    await openFirst(CLOSED);
    await pressKey(KEY.enter);
    expect(screen.getByText('opener')).toHaveFocus();
    await restoreDelayPassed();
    expect(screen.getByText('opener')).toHaveFocus();
    expect(getCurrentFocusKey()).toBe('opener');
  });

  it('gives the focus back to the opener, and it stays there when the pointer closed the overlay', async () => {
    await openFirst(CLOSED);
    fireEvent.click(screen.getByText('close first'));
    await waitFor(() => expect(screen.getByText('opener')).toHaveFocus());
    await restoreDelayPassed();
    expect(screen.getByText('opener')).toHaveFocus();
  });

  it('leaves the focus to an overlay that opens in place of the closed one', async () => {
    await openFirst({ overlay: 'second', opener: true });
    await pressKey(KEY.enter);
    await waitFor(() => expect(screen.getByText('close second')).toHaveFocus());
    await restoreDelayPassed();
    expect(screen.getByText('close second')).toHaveFocus();
  });

  it('leaves a focus alone that moved on right after the close', async () => {
    await openFirst(CLOSED);
    await pressKey(KEY.enter);
    await act(() => setFocus('fallback'));
    await restoreDelayPassed();
    expect(screen.getByText('fallback')).toHaveFocus();
  });

  it('leaves it to the restore of the group above when the opener is gone', async () => {
    await openFirst(CLOSED);
    act(() => show({ overlay: 'first', opener: false }));
    act(() => show({ overlay: null, opener: false }));
    await waitFor(() => expect(screen.getByText('preferred')).toHaveFocus());
  });

  it('leaves it to the restore, too, when the opener goes in the commit that closes the overlay', async () => {
    await openFirst({ overlay: null, opener: false });
    // The press matters: the library queues the removals behind it, so the opener still counts as
    // there when the overlay's cleanup runs, and for some microtasks after.
    await pressKey(KEY.enter);
    expect(screen.queryByText('opener')).toBeNull();
    await waitFor(() => expect(screen.getByText('preferred')).toHaveFocus());
  });

  it('gives the focus to the fallback when the opener is gone, and it stays there', async () => {
    await openFirst(CLOSED);
    act(() => show({ overlay: 'first', opener: false, fallbackKeys: ['fallback'] }));
    act(() => show({ overlay: null, opener: false }));
    await waitFor(() => expect(screen.getByText('fallback')).toHaveFocus());
    await restoreDelayPassed();
    expect(screen.getByText('fallback')).toHaveFocus();
  });

  it('prefers the opener over the fallback', async () => {
    await openFirst(CLOSED);
    act(() => show({ overlay: 'first', opener: true, fallbackKeys: ['fallback'] }));
    act(() => show(CLOSED));
    await waitFor(() => expect(screen.getByText('opener')).toHaveFocus());
    await restoreDelayPassed();
    expect(screen.getByText('opener')).toHaveFocus();
  });

  it('keeps the focus in the open overlay when the fallback changes, and uses the latest one', async () => {
    await openFirst(CLOSED);
    act(() => show({ overlay: 'first', opener: false, fallbackKeys: ['fallback'] }));
    act(() => show({ overlay: 'first', opener: false, fallbackKeys: ['other-fallback'] }));
    await restoreDelayPassed();
    expect(screen.getByText('close first')).toHaveFocus();
    act(() => show({ overlay: null, opener: false }));
    await waitFor(() => expect(screen.getByText('other fallback')).toHaveFocus());
  });

  it('leaves it to the restore when neither the opener nor the fallback exists', async () => {
    await openFirst(CLOSED);
    act(() => show({ overlay: 'first', opener: false, fallbackKeys: ['nowhere'] }));
    act(() => show({ overlay: null, opener: false }));
    await waitFor(() => expect(screen.getByText('preferred')).toHaveFocus());
  });

  it('leaves it to the restore when the element that took the focus after the close is gone, too', async () => {
    await openFirst(CLOSED);
    await act(async () => {
      // Promise ticks only, so that all of it happens before the hook's delayed step runs.
      const settle = async () => {
        for (let i = 0; i < 50; i += 1) await Promise.resolve();
      };
      flushSync(() => show({ ...CLOSED, transient: true }));
      await settle();
      void setFocus('transient');
      await settle();
      expect(getCurrentFocusKey()).toBe('transient');
      flushSync(() => show(CLOSED));
    });
    await restoreDelayPassed();
    expect(screen.getByText('preferred')).toHaveFocus();
  });
});

describe('useFocusHeir', () => {
  function Item({ id }: { id: string }) {
    const noteFocus = useFocusHeir(id);
    return (
      <Focusable focusKey={id} onFocused={noteFocus}>
        {id}
      </Focusable>
    );
  }

  it('hands the focus to the list the element left, not to where its screen would start', async () => {
    const Lists = ({ second }: { second: string[] }) => (
      <FocusGroup focusKey="lists" saveLastFocusedChild={false} preferredChildFocusKey="first">
        <FocusGroup focusKey="first" enterable>
          <Item id="a1" />
        </FocusGroup>
        <FocusGroup focusKey="second" enterable>
          {second.map((id) => (
            <Item key={id} id={id} />
          ))}
        </FocusGroup>
      </FocusGroup>
    );
    const { rerender } = render(<Lists second={['b1', 'b2']} />);
    await act(() => setFocus('b1'));
    rerender(<Lists second={['b2']} />);
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    expect(screen.getByText('b2')).toHaveFocus();
    await restoreDelayPassed();
    expect(screen.getByText('b2')).toHaveFocus();
  });
});
