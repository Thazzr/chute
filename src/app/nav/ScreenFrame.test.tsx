import { act, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { restoreDelayPassed } from '../../test/focusRestore';
import { Focusable, FocusGroup, setFocus, useFocusHeir } from '.';
import { ScreenFrame } from './ScreenFrame';

function Plain({ id, autoFocus }: { id: string; autoFocus?: boolean }) {
  return (
    <Focusable focusKey={id} autoFocus={autoFocus}>
      {id}
    </Focusable>
  );
}

/** An element that names a neighbour for when it leaves with the focus. */
function Item({ id }: { id: string }) {
  const noteFocus = useFocusHeir(id);
  return (
    <Focusable focusKey={id} onFocused={noteFocus}>
      {id}
    </Focusable>
  );
}

/** Shows a screen the viewer comes back to on `restoreKey`; the returned function changes what is on it. */
function open(restoreKey: string | null, content: ReactNode) {
  const frame = (children: ReactNode) => (
    <ScreenFrame entryId={1} restoreKey={restoreKey} blocked={false}>
      {children}
    </ScreenFrame>
  );
  const { rerender } = render(frame(content));
  const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  return async (next: ReactNode) => {
    rerender(frame(next));
    await settle();
  };
}

const expectFocusOn = (id: string) => expect(screen.getByText(id)).toHaveFocus();

describe('the focus when the element that has it leaves', () => {
  it('goes to the neighbour the element names, not to one that appears at the end of the list', async () => {
    /** Draws three of its items. */
    const list = (preferred: string, ids: string[]) => (
      <>
        <Plain id="heading" />
        <FocusGroup
          focusKey="list"
          enterable
          saveLastFocusedChild={false}
          preferredChildFocusKey={preferred}
        >
          {ids.map((id) => (
            <Item key={id} id={id} />
          ))}
        </FocusGroup>
      </>
    );
    const show = open('b', list('b', ['a', 'b', 'c']));
    await restoreDelayPassed();
    expectFocusOn('b');
    // The one the viewer came back to, then one they went to from there.
    await show(list('c', ['a', 'c', 'd']));
    expectFocusOn('c');
    await act(() => setFocus('d'));
    await show(list('c', ['a', 'c', 'e']));
    expectFocusOn('c');
    await restoreDelayPassed();
    expectFocusOn('c');

    // An element that asks for the focus gets it all the same.
    await show([<Plain key="1" id="other" />, <Plain key="2" id="retry" autoFocus />]);
    expectFocusOn('retry');

    // Without a neighbour the next element that appears gets it.
    await show(<Item id="alone" />);
    expectFocusOn('alone');
    await show(null);
    await show(<Plain id="late" />);
    expectFocusOn('late');
  });

  it('goes to what appears in its place or later when the element names nobody', async () => {
    const back = <Plain key="back" id="back" />;
    const show = open(null, [back, <Plain key="retry" id="retry" autoFocus />]);
    await restoreDelayPassed();
    expectFocusOn('retry');
    // Loading again: the focus waits on what is left, which the viewer has not chosen.
    await show([back]);
    await restoreDelayPassed();
    expectFocusOn('back');
    await show([back, <Plain key="play" id="play" autoFocus />, <Item key="card" id="card" />]);
    expectFocusOn('play');
    // The card leaves too, but the focus was not on it.
    await show(<Plain id="message" />);
    expectFocusOn('message');
    await show(null);
    await show(<Plain id="content" />);
    expectFocusOn('content');
  });
});
