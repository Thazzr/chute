import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BAR_LINGER_MS,
  BarAwayStore,
  ShellBarContext,
  useBarAway,
  useBarHidden,
  useBarHold,
  useBarPointer,
  useContentAway,
  useReportBarHidden,
} from './ShellBar';
import { FocusGroup, Focusable, setFocus } from '../nav';
import { BAR_HEIGHT } from './tabs';

function Part({ away }: { away: boolean }) {
  useBarAway(away);
  return null;
}

/** What the top bar sees of the store. */
function Bar() {
  return <p data-testid="bar">{useContentAway() ? 'away' : 'shown'}</p>;
}

function shell(store: BarAwayStore, away: boolean, part = true) {
  return (
    <ShellBarContext.Provider value={store}>
      <Bar />
      {part ? <Part away={away} /> : null}
    </ShellBarContext.Provider>
  );
}

describe('useBarAway', () => {
  it('turns the bar away while the content reports that it is away, and back when it is at the top', () => {
    const store = new BarAwayStore();
    const view = render(shell(store, false));
    expect(screen.getByTestId('bar')).toHaveTextContent('shown');
    view.rerender(shell(store, true));
    expect(screen.getByTestId('bar')).toHaveTextContent('away');
    view.rerender(shell(store, false));
    expect(screen.getByTestId('bar')).toHaveTextContent('shown');
  });

  it('keeps the bar away while any part is away', () => {
    const store = new BarAwayStore();
    const first = {};
    const second = {};
    render(shell(store, false));
    act(() => {
      store.report(first, true);
      store.report(second, true);
    });
    expect(screen.getByTestId('bar')).toHaveTextContent('away');
    act(() => store.report(first, false));
    expect(screen.getByTestId('bar')).toHaveTextContent('away');
    act(() => store.report(second, false));
    expect(screen.getByTestId('bar')).toHaveTextContent('shown');
  });

  it('counts a part that goes away as back at the top', () => {
    const store = new BarAwayStore();
    const view = render(shell(store, true));
    expect(screen.getByTestId('bar')).toHaveTextContent('away');
    view.rerender(shell(store, true, false));
    expect(screen.getByTestId('bar')).toHaveTextContent('shown');
  });

  it('tells a listener only when the bar has to change', () => {
    const store = new BarAwayStore();
    const listener = vi.fn();
    const stop = store.subscribe(listener);
    const first = {};
    store.report(first, true);
    store.report({}, true);
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    store.report(first, false);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('does no harm outside the shell', () => {
    expect(() => render(<Part away />)).not.toThrow();
  });
});

describe('useBarHidden', () => {
  function Follower() {
    return <p data-testid="follower">{useBarHidden() ? 'hidden' : 'shown'}</p>;
  }

  it('follows what the top bar reports, and tells a listener only when that changes', () => {
    const store = new BarAwayStore();
    const listener = vi.fn();
    store.subscribe(listener);
    render(
      <ShellBarContext.Provider value={store}>
        <Follower />
      </ShellBarContext.Provider>,
    );
    expect(screen.getByTestId('follower')).toHaveTextContent('shown');
    act(() => store.reportBarHidden(true));
    expect(screen.getByTestId('follower')).toHaveTextContent('hidden');
    act(() => store.reportBarHidden(true));
    expect(listener).toHaveBeenCalledTimes(1);
    act(() => store.reportBarHidden(false));
    expect(screen.getByTestId('follower')).toHaveTextContent('shown');
  });

  it('is held while any holder holds, and tells a listener only when that changes', () => {
    const store = new BarAwayStore();
    const listener = vi.fn();
    store.subscribe(listener);
    const first = {};
    const second = {};
    store.hold(first, true);
    expect(store.isHeld()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    store.hold(second, true);
    expect(store.isHeld()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    store.hold(first, false);
    expect(store.isHeld()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    store.hold(second, false);
    expect(store.isHeld()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('lingers once however often the pointer is reported gone, and a return keeps it held', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const store = new BarAwayStore();
      const listener = vi.fn();
      store.subscribe(listener);
      const bar = {};
      store.pointerOver(bar);
      store.pointerLeft();
      store.pointerLeft();
      store.pointerOver({});
      vi.advanceTimersByTime(BAR_LINGER_MS);
      expect(store.isHeld()).toBe(true);
      // One place after the other is one hold: nobody is told of a change in between.
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is shown outside the shell', () => {
    render(<Follower />);
    expect(screen.getByTestId('follower')).toHaveTextContent('shown');
  });
});

describe('useReportBarHidden', () => {
  function Reporter({ hidden }: { hidden: boolean }) {
    useReportBarHidden(hidden);
    return null;
  }

  it('reports the bar as hidden while mounted, and as shown once it is gone', () => {
    const store = new BarAwayStore();
    const view = render(
      <ShellBarContext.Provider value={store}>
        <Reporter hidden />
      </ShellBarContext.Provider>,
    );
    expect(store.isBarHidden()).toBe(true);
    view.unmount();
    expect(store.isBarHidden()).toBe(false);
  });
});

describe('useBarHold', () => {
  afterEach(() => vi.useRealTimers());
  function Header({ store, shown = true }: { store: BarAwayStore; shown?: boolean }) {
    return (
      <ShellBarContext.Provider value={store}>
        <PointerBar />
        {shown ? <Holder /> : null}
      </ShellBarContext.Provider>
    );
  }
  function PointerBar() {
    return <div data-testid="pointer-bar" {...useBarPointer()} />;
  }
  function Holder() {
    const hold = useBarHold(1);
    return (
      <div data-testid="header" {...hold}>
        <FocusGroup focusKey="hold-group">
          <Focusable focusKey="hold-a" onKeyDown={(e) => e.stopPropagation()}>
            first
          </Focusable>
          <Focusable focusKey="hold-b">second</Focusable>
        </FocusGroup>
      </div>
    );
  }
  const focusKey = (key: string) => act(async () => void (await setFocus(key)));

  it('forgets the pointer on a key press that an element on the way stops', () => {
    const store = new BarAwayStore();
    render(<Header store={store} />);
    fireEvent.mouseMove(screen.getByTestId('header'));
    expect(store.isHeld()).toBe(true);
    fireEvent.keyDown(screen.getByText('first'), { key: 'ArrowDown' });
    expect(store.isHeld()).toBe(false);
  });

  it('keeps the pointer and the focus apart: leaving holds through the focus, a key lets go of the pointer only', async () => {
    const store = new BarAwayStore();
    render(<Header store={store} />);
    await focusKey('hold-a');
    expect(store.isHeld()).toBe(true);
    fireEvent.mouseMove(screen.getByTestId('header'));
    fireEvent.mouseLeave(screen.getByTestId('header'));
    expect(store.isHeld()).toBe(true);
    fireEvent.mouseMove(screen.getByTestId('header'));
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(store.isHeld()).toBe(true);
    fireEvent.focusOut(screen.getByText('first'), { relatedTarget: null });
    expect(store.isHeld()).toBe(false);
  });

  it('does not hold for a focus that the pointer caused', async () => {
    const store = new BarAwayStore();
    render(<Header store={store} />);
    await act(async () => {
      fireEvent.mouseMove(screen.getByText('second'));
    });
    expect(store.isHeld()).toBe(true);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.mouseLeave(screen.getByTestId('header'));
    act(() => vi.advanceTimersByTime(BAR_LINGER_MS));
    expect(store.isHeld()).toBe(false);
  });

  it('keeps the hold without a gap while the focus moves between two controls inside', async () => {
    const store = new BarAwayStore();
    const listener = vi.fn();
    render(<Header store={store} />);
    await focusKey('hold-a');
    store.subscribe(listener);
    fireEvent.focusOut(screen.getByText('first'), { relatedTarget: screen.getByText('second') });
    expect(store.isHeld()).toBe(true);
    expect(listener).not.toHaveBeenCalled();
  });

  it('lets go of a pointer hold when it unmounts', () => {
    const store = new BarAwayStore();
    const view = render(<Header store={store} />);
    fireEvent.mouseMove(screen.getByTestId('header'));
    expect(store.isHeld()).toBe(true);
    view.rerender(<Header store={store} shown={false} />);
    expect(store.isHeld()).toBe(false);
  });

  it('ends the grace period of a pointer that left it when it unmounts', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const store = new BarAwayStore();
    const view = render(<Header store={store} />);
    const before = vi.getTimerCount();
    fireEvent.mouseMove(screen.getByTestId('header'));
    fireEvent.mouseLeave(screen.getByTestId('header'));
    expect(store.isHeld()).toBe(true);
    expect(vi.getTimerCount()).toBe(before + 1);
    view.rerender(<Header store={store} shown={false} />);
    expect(store.isHeld()).toBe(false);
    expect(vi.getTimerCount()).toBe(before);
  });

  it('ends the grace period of a pointer that left the bar when the shell unmounts', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const store = new BarAwayStore();
    const view = render(<Header store={store} />);
    const listener = vi.fn();
    const before = vi.getTimerCount();
    fireEvent.mouseMove(screen.getByTestId('pointer-bar'));
    fireEvent.mouseLeave(screen.getByTestId('pointer-bar'));
    expect(vi.getTimerCount()).toBe(before + 1);
    view.unmount();
    expect(store.isHeld()).toBe(false);
    expect(vi.getTimerCount()).toBe(before);
    store.subscribe(listener);
    vi.advanceTimersByTime(BAR_LINGER_MS);
    expect(listener).not.toHaveBeenCalled();
  });

  it('listens for no key, no wheel and no movement once the bar has unmounted', () => {
    const store = new BarAwayStore();
    render(<Header store={store} />).unmount();
    store.pointerOver({});
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    fireEvent.wheel(window, { deltaY: 100 });
    expect(store.isHeld()).toBe(true);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.mouseMove(window);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('is told of a header of its own rows only while that is mounted', () => {
    const store = new BarAwayStore();
    const view = render(<Header store={store} />);
    expect(store.getHeadRows()).toBe(1);
    view.rerender(<Header store={store} shown={false} />);
    expect(store.getHeadRows()).toBe(0);
  });

  it('leaves a pointer that has moved on to the bar alone when it unmounts', () => {
    const store = new BarAwayStore();
    const view = render(<Header store={store} />);
    fireEvent.mouseMove(screen.getByTestId('header'));
    fireEvent.mouseLeave(screen.getByTestId('header'));
    fireEvent.mouseMove(screen.getByTestId('pointer-bar'));
    view.rerender(<Header store={store} shown={false} />);
    expect(store.isHeld()).toBe(true);
  });

  it('lets go of a focus hold when it unmounts', async () => {
    const store = new BarAwayStore();
    const view = render(<Header store={store} />);
    await focusKey('hold-b');
    expect(store.isHeld()).toBe(true);
    view.unmount();
    expect(store.isHeld()).toBe(false);
  });
});

describe('the size of the top bar', () => {
  it('is what the stylesheet gives --bar-h, which the navigation leaves out of the content group', () => {
    const tokens = readFileSync(resolve(process.cwd(), 'src/styles/tokens.css'), 'utf-8');
    const px = (name: string) => Number(new RegExp(`${name}: (\\d+)px`).exec(tokens)?.[1]);
    expect(tokens).toContain('--bar-h: calc(var(--safe-y) + var(--target) + 12px)');
    expect(BAR_HEIGHT).toBe(px('--safe-y') + px('--target') + 12);
  });
});

describe('the gradient behind the top bar', () => {
  // The text of the tabs (26 px, centred at y 91.5) and of the server name (y 77.5 to 105.5) lies
  // between these two lines; the web's rule is 4.5:1 for secondary text over a white picture,
  // which white text needs black at 0.533 or more over.
  const TEXT_TOP = 75;
  const TEXT_BOTTOM = 108;
  const MIN_ALPHA = 0.54;

  /** The black alpha of the stylesheet's gradient at `y`, interpolated between its stops. */
  function alphaAt(y: number): number {
    const css = readFileSync(resolve(process.cwd(), 'src/styles.css'), 'utf-8');
    const rule = /\.topbar::before \{[^}]*\}/.exec(css)![0];
    const height = Number(/height: (\d+)px/.exec(rule)![1]);
    const stops = [...rule.matchAll(/rgba\(0, 0, 0, ([\d.]+)\) (0|\d+px|100%)/g)].map((m) => ({
      at: m[2] === '100%' ? height : Number.parseInt(m[2]!, 10),
      alpha: Number(m[1]),
    }));
    const after = stops.findIndex((stop) => stop.at >= y);
    const from = stops[after - 1]!;
    const to = stops[after]!;
    return from.alpha + ((to.alpha - from.alpha) * (y - from.at)) / (to.at - from.at);
  }

  it('keeps the black at 0.54 or more over the whole text of the tabs and the server name', () => {
    expect(alphaAt(TEXT_TOP)).toBeGreaterThanOrEqual(MIN_ALPHA);
    expect(alphaAt(TEXT_BOTTOM)).toBeGreaterThanOrEqual(MIN_ALPHA);
  });

  it('starts at 0.72 at the top edge and ends transparent at its foot', () => {
    expect(alphaAt(1)).toBeCloseTo(0.72, 1);
    expect(alphaAt(240)).toBe(0);
  });
});

describe('the layer of the top bar', () => {
  it('keeps a permanent compositor layer for transform and opacity, so it moves without a repaint', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles.css'), 'utf-8');
    const rule = /^\.topbar \{[^}]*\}/m.exec(css)![0];
    expect(rule).toMatch(/will-change:\s*transform,\s*opacity/);
  });
});
