import { StrictMode, useEffect, useLayoutEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n';
import { restoreDelayPassed } from '../../test/focusRestore';
import { KEY, pressKey } from '../../test/keys';
import {
  Focusable,
  FocusGroup,
  Navigator,
  SelfFocusing,
  setFocus,
  useBackHandler,
  useNavigator,
  useReturnFocus,
  type NavApi,
} from '.';

type TestScreen = { name: 'home' } | { name: 'list' } | { name: 'detail'; id: string };

// The navigator of the current test, as seen from inside the tree.
const holder: { current: NavApi<TestScreen> | null } = { current: null };
const nav = () => holder.current!;
function Capture() {
  const api = useNavigator<TestScreen>();
  useLayoutEffect(() => {
    holder.current = api;
  });
  return null;
}

function Buttons({ prefix, count }: { prefix: string; count: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <Focusable key={i} focusKey={`${prefix}-${i}`} autoFocus={i === 0}>
          {`${prefix} ${i}`}
        </Focusable>
      ))}
    </>
  );
}

function Detail({ id, onBack }: { id: string; onBack?: () => void }) {
  useBackHandler(onBack);
  return (
    <main data-testid="detail">
      detail {id}
      <Buttons prefix="detail" count={2} />
    </main>
  );
}

function Menu({ entry, onPick }: { entry: string; onPick?: () => void }) {
  useReturnFocus();
  useEffect(() => {
    void setFocus(entry);
  }, [entry]);
  return (
    <FocusGroup focusKey={`${entry}-menu`} autoRestoreFocus={false}>
      <Focusable focusKey={entry} onClick={onPick}>
        {entry}
      </Focusable>
    </FocusGroup>
  );
}

function setup(detailBack?: () => void) {
  render(
    <I18nProvider lang="en">
      <Navigator<TestScreen>
        initial={{ name: 'home' }}
        renderScreen={(screen) => {
          switch (screen.name) {
            case 'home':
              return (
                <main data-testid="home">
                  <Buttons prefix="home" count={4} />
                </main>
              );
            case 'list':
              return (
                <main data-testid="list">
                  <Buttons prefix="list" count={3} />
                </main>
              );
            case 'detail':
              return <Detail id={screen.id} onBack={detailBack} />;
          }
        }}
      >
        <Capture />
      </Navigator>
    </I18nProvider>,
  );
}

const shown = () =>
  ['home', 'list', 'detail'].filter((id) => screen.queryByTestId(id) !== null) as string[];

describe('Navigator stack', () => {
  it('shows only the top screen: push opens one over the other and pop returns', () => {
    setup();
    expect(shown()).toEqual(['home']);
    expect(nav().depth).toBe(1);
    act(() => nav().push({ name: 'list' }));
    expect(shown()).toEqual(['list']);
    expect(nav().depth).toBe(2);
    act(() => nav().push({ name: 'detail', id: '7' }));
    expect(screen.getByTestId('detail')).toHaveTextContent('detail 7');
    expect(nav().depth).toBe(3);
    act(() => nav().pop());
    expect(shown()).toEqual(['list']);
    act(() => nav().pop());
    expect(shown()).toEqual(['home']);
  });

  it('pop on the root entry does nothing', () => {
    setup();
    act(() => nav().pop());
    expect(shown()).toEqual(['home']);
    expect(nav().depth).toBe(1);
  });

  it('replace swaps the top screen and keeps the ones below', () => {
    setup();
    act(() => nav().push({ name: 'list' }));
    act(() => nav().replace({ name: 'detail', id: '1' }));
    expect(shown()).toEqual(['detail']);
    expect(nav().depth).toBe(2);
    act(() => nav().pop());
    expect(shown()).toEqual(['home']);
  });

  it('replace restores the focus key the callback returns instead of the stored one', async () => {
    setup();
    await waitFor(() => expect(screen.getByText('home 0')).toHaveFocus());
    await pressKey(KEY.down);
    expect(screen.getByText('home 1')).toHaveFocus();
    act(() => nav().push({ name: 'detail', id: '1' }));
    await waitFor(() => expect(screen.getByText('detail 0')).toHaveFocus());
    act(() => nav().replace({ name: 'detail', id: '2' }, () => 'home-3'));
    await waitFor(() => expect(screen.getByText('detail 0')).toHaveFocus());
    act(() => nav().pop());
    await waitFor(() => expect(screen.getByText('home 3')).toHaveFocus());
  });

  it('replace keeps the stored focus of the screen below when the callback returns null', async () => {
    setup();
    await waitFor(() => expect(screen.getByText('home 0')).toHaveFocus());
    await pressKey(KEY.down);
    act(() => nav().push({ name: 'detail', id: '1' }));
    await waitFor(() => expect(screen.getByText('detail 0')).toHaveFocus());
    act(() => nav().replace({ name: 'detail', id: '2' }, () => null));
    act(() => nav().pop());
    await waitFor(() => expect(screen.getByText('home 1')).toHaveFocus());
  });

  it('backTo closes what covers the topmost match, which has the focus back where it was', async () => {
    setup();
    await waitFor(() => expect(screen.getByText('home 0')).toHaveFocus());
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    act(() => nav().push({ name: 'detail', id: '1' }));
    act(() => nav().push({ name: 'detail', id: '2' }));
    act(() => nav().push({ name: 'list' }));
    act(() => nav().push({ name: 'list' }));
    act(() => nav().backTo((entry) => entry.name === 'detail'));
    expect(screen.getByTestId('detail')).toHaveTextContent('detail 2');
    act(() => nav().backTo((entry) => entry.name === 'list'));
    expect(screen.getByTestId('detail')).toHaveTextContent('detail 2');
    expect(nav().depth).toBe(3);
    await waitFor(() => expect(screen.getByText('detail 0')).toHaveFocus());
    act(() => nav().backTo((entry) => entry.name === 'home'));
    await waitFor(() => expect(screen.getByText('home 2')).toHaveFocus());
  });

  it('replace on the root entry asks nobody', () => {
    setup();
    const asked = vi.fn(() => 'x');
    act(() => nav().replace({ name: 'list' }, asked));
    expect(asked).not.toHaveBeenCalled();
    expect(shown()).toEqual(['list']);
  });

  it('reset drops the whole stack', () => {
    setup();
    act(() => nav().push({ name: 'list' }));
    act(() => nav().push({ name: 'detail', id: '1' }));
    act(() => nav().reset({ name: 'list' }));
    expect(shown()).toEqual(['list']);
    expect(nav().depth).toBe(1);
    act(() => nav().pop());
    expect(shown()).toEqual(['list']);
  });

  it('stacks operations called in the same tick', () => {
    setup();
    act(() => {
      nav().push({ name: 'list' });
      nav().push({ name: 'detail', id: '2' });
    });
    expect(nav().depth).toBe(3);
    expect(shown()).toEqual(['detail']);
  });
});

describe('Navigator focus memory', () => {
  it('gives the focus back to the element the user came from, level by level', async () => {
    setup();
    await waitFor(() => expect(screen.getByText('home 0')).toHaveFocus());
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    expect(screen.getByText('home 2')).toHaveFocus();

    act(() => nav().push({ name: 'list' }));
    await waitFor(() => expect(screen.getByText('list 0')).toHaveFocus());
    await pressKey(KEY.down);
    expect(screen.getByText('list 1')).toHaveFocus();

    act(() => nav().push({ name: 'detail', id: '1' }));
    await waitFor(() => expect(screen.getByText('detail 0')).toHaveFocus());

    fireEvent.keyDown(window, { keyCode: KEY.back });
    await waitFor(() => expect(screen.getByText('list 1')).toHaveFocus());
    fireEvent.keyDown(window, { keyCode: KEY.back });
    await waitFor(() => expect(screen.getByText('home 2')).toHaveFocus());
  });

  it('restores the element the user came from over a key the page above held and this page registers too', async () => {
    // "shared" is in both pages (a person in the crew row of a season and of its episode). The
    // library gives the focus back to an element that appears under the key it already holds, which
    // would take it from the restored element when that element comes first in the tree.
    render(
      <I18nProvider lang="en">
        <Navigator<TestScreen>
          initial={{ name: 'home' }}
          renderScreen={(screen) =>
            screen.name === 'home' ? (
              <main data-testid="home">
                <Focusable focusKey="first" autoFocus>
                  first
                </Focusable>
                <Focusable focusKey="came-from">came from</Focusable>
                <Focusable focusKey="shared">shared</Focusable>
              </main>
            ) : (
              <main data-testid="list">
                <Focusable focusKey="shared" autoFocus>
                  shared
                </Focusable>
              </main>
            )
          }
        >
          <Capture />
        </Navigator>
      </I18nProvider>,
    );
    await waitFor(() => expect(screen.getByText('first')).toHaveFocus());
    await pressKey(KEY.down);
    expect(screen.getByText('came from')).toHaveFocus();
    act(() => nav().push({ name: 'list' }));
    await waitFor(() => expect(screen.getByText('shared')).toHaveFocus());
    act(() => nav().pop());
    await screen.findByTestId('home');
    await waitFor(() => expect(screen.getByText('came from')).toHaveFocus());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(screen.getByText('came from')).toHaveFocus();
  });

  it('restores the element the user came from when a menu closed right before a screen with nothing to focus', async () => {
    // A card's menu starts the player, which has nothing to focus while it loads. The menu goes in
    // one commit and the screen under it in the next, with promise ticks between them but no task.
    function Home() {
      const [open, setOpen] = useState(false);
      const play = async () => {
        flushSync(() => setOpen(false));
        for (let i = 0; i < 50; i += 1) await Promise.resolve();
        flushSync(() => nav().push({ name: 'list' }));
      };
      return (
        <main data-testid="home">
          <Focusable focusKey="first" autoFocus>
            first
          </Focusable>
          <Focusable focusKey="card" onClick={() => setOpen(true)}>
            card
          </Focusable>
          {open ? <Menu entry="play" onPick={play} /> : null}
        </main>
      );
    }
    render(
      <I18nProvider lang="en">
        <Navigator<TestScreen>
          initial={{ name: 'home' }}
          renderScreen={(s) => (s.name === 'home' ? <Home /> : <main data-testid="list" />)}
        >
          <Capture />
        </Navigator>
      </I18nProvider>,
    );
    await waitFor(() => expect(screen.getByText('first')).toHaveFocus());
    await pressKey(KEY.down);
    await pressKey(KEY.enter);
    await waitFor(() => expect(screen.getByText('play')).toHaveFocus());
    await pressKey(KEY.enter);
    expect(shown()).toEqual(['list']);
    await restoreDelayPassed();
    await pressKey(KEY.back);
    expect(screen.getByText('card')).toHaveFocus();
    await restoreDelayPassed();
    expect(screen.getByText('card')).toHaveFocus();
  });

  it.each([
    ['one menu', false],
    ['a menu that another one took the place of', true],
  ])(
    'restores the opener when the entry of %s opens a screen in the step that closes it',
    async (_, replaced) => {
      function Home() {
        const [open, setOpen] = useState<'more' | 'versions' | null>(null);
        const leave = () => {
          setOpen(null);
          nav().push({ name: 'list' });
        };
        return (
          <main data-testid="home">
            <Focusable focusKey="first" autoFocus>
              first
            </Focusable>
            <Focusable focusKey="opener" onClick={() => setOpen('more')}>
              opener
            </Focusable>
            {open === 'more' ? (
              <Menu entry="more" onPick={replaced ? () => setOpen('versions') : leave} />
            ) : null}
            {open === 'versions' ? <Menu entry="version" onPick={leave} /> : null}
          </main>
        );
      }
      render(
        <I18nProvider lang="en">
          <Navigator<TestScreen>
            initial={{ name: 'home' }}
            renderScreen={(s) =>
              s.name === 'home' ? (
                <Home />
              ) : (
                <main data-testid="list">
                  <Buttons prefix="list" count={1} />
                </main>
              )
            }
          >
            <Capture />
          </Navigator>
        </I18nProvider>,
      );
      await waitFor(() => expect(screen.getByText('first')).toHaveFocus());
      await pressKey(KEY.down);
      await pressKey(KEY.enter);
      await waitFor(() => expect(screen.getByText('more')).toHaveFocus());
      await pressKey(KEY.enter);
      if (replaced) {
        await waitFor(() => expect(screen.getByText('version')).toHaveFocus());
        await pressKey(KEY.enter);
      }
      await waitFor(() => expect(screen.getByText('list 0')).toHaveFocus());
      await pressKey(KEY.back);
      await waitFor(() => expect(shown()).toEqual(['home']));
      await restoreDelayPassed();
      expect(screen.getByText('opener')).toHaveFocus();
    },
  );

  it('restores the element the user came from, not the button of a menu they had closed without picking anything', async () => {
    function Home() {
      const [open, setOpen] = useState(false);
      useBackHandler(open ? () => setOpen(false) : undefined);
      return (
        <main>
          <Focusable focusKey="opener" autoFocus onClick={() => setOpen(true)}>
            opener
          </Focusable>
          <Focusable focusKey="other" onClick={() => nav().push({ name: 'list' })}>
            other
          </Focusable>
          {open ? <Menu entry="more" /> : null}
        </main>
      );
    }
    render(
      <I18nProvider lang="en">
        <Navigator<TestScreen>
          initial={{ name: 'home' }}
          renderScreen={(s) => (s.name === 'home' ? <Home /> : <Buttons prefix="list" count={1} />)}
        >
          <Capture />
        </Navigator>
      </I18nProvider>,
    );
    await waitFor(() => expect(screen.getByText('opener')).toHaveFocus());
    await pressKey(KEY.enter);
    await waitFor(() => expect(screen.getByText('more')).toHaveFocus());
    await pressKey(KEY.back);
    expect(screen.getByText('opener')).toHaveFocus();
    await pressKey(KEY.down);
    await pressKey(KEY.enter);
    await waitFor(() => expect(screen.getByText('list 0')).toHaveFocus());
    await pressKey(KEY.back);
    await waitFor(() => expect(screen.getByText('other')).toHaveFocus());
  });

  it('restores the element even when it appears after the screen mounted (late data)', async () => {
    function Late() {
      const [ready, setReady] = useState(false);
      useEffect(() => {
        const timer = setTimeout(() => setReady(true), 30);
        return () => clearTimeout(timer);
      }, []);
      return (
        <main data-testid="home">
          <Focusable focusKey="static" autoFocus>
            static
          </Focusable>
          {ready ? (
            <>
              <Focusable focusKey="late-0">late 0</Focusable>
              <Focusable focusKey="late-1">late 1</Focusable>
            </>
          ) : null}
        </main>
      );
    }
    render(
      <I18nProvider lang="en">
        <Navigator<TestScreen>
          initial={{ name: 'home' }}
          renderScreen={(s) => (s.name === 'home' ? <Late /> : <main data-testid="list" />)}
        >
          <Capture />
        </Navigator>
      </I18nProvider>,
    );
    await waitFor(() => expect(screen.getByText('static')).toHaveFocus());
    await screen.findByText('late 1');
    await pressKey(KEY.down);
    await waitFor(() => expect(screen.getByText('late 0')).toHaveFocus());
    await pressKey(KEY.down);
    await waitFor(() => expect(screen.getByText('late 1')).toHaveFocus());
    act(() => nav().push({ name: 'list' }));
    act(() => nav().pop());
    // The static element mounts first and takes the focus; the remembered one wins once it is there.
    await waitFor(() => expect(screen.getByText('late 1')).toHaveFocus());
  });

  it('does not pull the focus back to the remembered element that mounts late after the viewer moved', async () => {
    // The data of the screen is dropped while it is covered: on return the remembered element is
    // back only after the viewer already moved on.
    let release: () => void = () => undefined;
    let held: Promise<void> | null = null;
    function Late() {
      const [ready, setReady] = useState(held === null);
      useEffect(() => {
        if (held) void held.then(() => setReady(true));
      }, []);
      return (
        <main data-testid="home">
          <Focusable focusKey="static" autoFocus>
            static
          </Focusable>
          <Focusable focusKey="other">other</Focusable>
          {ready ? <Focusable focusKey="late">late</Focusable> : null}
        </main>
      );
    }
    render(
      <I18nProvider lang="en">
        <Navigator<TestScreen>
          initial={{ name: 'home' }}
          renderScreen={(s) => (s.name === 'home' ? <Late /> : <main data-testid="list" />)}
        >
          <Capture />
        </Navigator>
      </I18nProvider>,
    );
    await waitFor(() => expect(screen.getByText('static')).toHaveFocus());
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    await waitFor(() => expect(screen.getByText('late')).toHaveFocus());
    act(() => nav().push({ name: 'list' }));
    held = new Promise<void>((resolve) => (release = resolve));
    act(() => nav().pop());
    await waitFor(() => expect(screen.getByText('static')).toHaveFocus());
    await pressKey(KEY.down);
    expect(screen.getByText('other')).toHaveFocus();
    await act(async () => release());
    await screen.findByText('late');
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    expect(screen.getByText('other')).toHaveFocus();
  });

  it('gives the focus to the remembered element that mounts late while the viewer has not moved', async () => {
    let release: () => void = () => undefined;
    let held: Promise<void> | null = null;
    function Late() {
      const [ready, setReady] = useState(held === null);
      useEffect(() => {
        if (held) void held.then(() => setReady(true));
      }, []);
      return (
        <main data-testid="home">
          <Focusable focusKey="static" autoFocus>
            static
          </Focusable>
          <Focusable focusKey="other">other</Focusable>
          {ready ? <Focusable focusKey="late">late</Focusable> : null}
        </main>
      );
    }
    render(
      <I18nProvider lang="en">
        <Navigator<TestScreen>
          initial={{ name: 'home' }}
          renderScreen={(s) => (s.name === 'home' ? <Late /> : <main data-testid="list" />)}
        >
          <Capture />
        </Navigator>
      </I18nProvider>,
    );
    await waitFor(() => expect(screen.getByText('static')).toHaveFocus());
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    await waitFor(() => expect(screen.getByText('late')).toHaveFocus());
    act(() => nav().push({ name: 'list' }));
    held = new Promise<void>((resolve) => (release = resolve));
    act(() => nav().pop());
    await waitFor(() => expect(screen.getByText('static')).toHaveFocus());
    await act(async () => release());
    await waitFor(() => expect(screen.getByText('late')).toHaveFocus());
  });

  it('keeps the focus in an open dialog when an autofocus element arrives late over a plain claim', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    // A dialog sets its own focus, as the synopsis dialog does.
    function DialogClose() {
      useEffect(() => {
        void setFocus('dialog-close');
      }, []);
      return <Focusable focusKey="dialog-close">close</Focusable>;
    }
    function Screen() {
      const [ready, setReady] = useState(false);
      const [open, setOpen] = useState(false);
      useEffect(() => {
        void held.then(() => setReady(true));
      }, []);
      return (
        <main data-testid="home">
          <Focusable focusKey="more" onClick={() => setOpen(true)}>
            more
          </Focusable>
          {ready ? (
            <Focusable focusKey="play" autoFocus>
              play
            </Focusable>
          ) : null}
          {open ? (
            <SelfFocusing>
              <DialogClose />
            </SelfFocusing>
          ) : null}
        </main>
      );
    }
    render(
      <I18nProvider lang="en">
        <Navigator<TestScreen> initial={{ name: 'home' }} renderScreen={() => <Screen />}>
          <Capture />
        </Navigator>
      </I18nProvider>,
    );
    await waitFor(() => expect(screen.getByText('more')).toHaveFocus());
    await pressKey(KEY.enter);
    await waitFor(() => expect(screen.getByText('close')).toHaveFocus());
    await act(async () => release());
    await screen.findByText('play');
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    expect(screen.getByText('close')).toHaveFocus();
  });

  it.each([false, true])(
    'never moves the focus to the autofocus element when the remembered one mounts in the same commit (StrictMode %s)',
    async (strict) => {
      // Two focus moves racing (the autofocus one first, the restore after it) can finish in either
      // order; only one may be started, so the autofocus element never holds the focus at all.
      const app = (
        <I18nProvider lang="en">
          <Navigator<TestScreen>
            initial={{ name: 'home' }}
            renderScreen={(s) =>
              s.name === 'home' ? (
                <main data-testid="home">
                  <Focusable focusKey="first" autoFocus>
                    first
                  </Focusable>
                  <Focusable focusKey="second">second</Focusable>
                  <Focusable focusKey="third">third</Focusable>
                </main>
              ) : (
                <main data-testid="list" />
              )
            }
          >
            <Capture />
          </Navigator>
        </I18nProvider>
      );
      render(strict ? <StrictMode>{app}</StrictMode> : app);
      await waitFor(() => expect(screen.getByText('first')).toHaveFocus());
      await pressKey(KEY.down);
      await pressKey(KEY.down);
      expect(screen.getByText('third')).toHaveFocus();
      act(() => nav().push({ name: 'list' }));
      const focused: (string | null)[] = [];
      const onFocusIn = (e: FocusEvent) =>
        focused.push((e.target as HTMLElement).getAttribute('data-focus-key'));
      document.addEventListener('focusin', onFocusIn);
      act(() => nav().pop());
      await waitFor(() => expect(screen.getByText('third')).toHaveFocus());
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
      document.removeEventListener('focusin', onFocusIn);
      expect(screen.getByText('third')).toHaveFocus();
      expect(focused).not.toContain('first');
    },
  );
});

describe('Navigator Back', () => {
  it('pops a non-root screen', () => {
    setup();
    act(() => nav().push({ name: 'list' }));
    fireEvent.keyDown(window, { keyCode: KEY.back });
    expect(shown()).toEqual(['home']);
    expect(screen.queryByTestId('exit-dialog')).not.toBeInTheDocument();
  });

  it.each([461, 27])('treats keyCode %i as Back', (keyCode) => {
    setup();
    act(() => nav().push({ name: 'list' }));
    fireEvent.keyDown(window, { keyCode });
    expect(shown()).toEqual(['home']);
  });

  it('opens the exit popup on the root screen instead of popping', () => {
    setup();
    fireEvent.keyDown(window, { keyCode: KEY.back });
    expect(screen.getByTestId('exit-dialog')).toBeInTheDocument();
    // The root screen stays underneath.
    expect(shown()).toEqual(['home']);
  });

  it('lets a screen take over Back; the stack is untouched', () => {
    const onBack = vi.fn();
    setup(onBack);
    act(() => nav().push({ name: 'detail', id: '1' }));
    fireEvent.keyDown(window, { keyCode: KEY.back });
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(shown()).toEqual(['detail']);
    expect(nav().depth).toBe(2);
  });

  it('goes back to the default Back once the screen with a handler is gone', () => {
    const onBack = vi.fn();
    setup(onBack);
    act(() => nav().push({ name: 'detail', id: '1' }));
    act(() => nav().pop());
    fireEvent.keyDown(window, { keyCode: KEY.back });
    expect(onBack).not.toHaveBeenCalled();
    expect(screen.getByTestId('exit-dialog')).toBeInTheDocument();
  });

  it('gives Back to the newest handler, and back to the one under it once that is gone', () => {
    const screenBack = vi.fn();
    const overlayBack = vi.fn();
    function Overlay() {
      useBackHandler(overlayBack);
      return <div data-testid="overlay" />;
    }
    function Host() {
      const [open, setOpen] = useState(false);
      useBackHandler(screenBack);
      return (
        <main>
          <button onClick={() => setOpen(true)}>open</button>
          <button onClick={() => setOpen(false)}>close</button>
          {open ? <Overlay /> : null}
        </main>
      );
    }
    render(
      <I18nProvider lang="en">
        <Navigator<TestScreen> initial={{ name: 'home' }} renderScreen={() => <Host />} />
      </I18nProvider>,
    );
    // An overlay that opens later is the newest handler.
    fireEvent.click(screen.getByText('open'));
    fireEvent.keyDown(window, { keyCode: KEY.back });
    expect(overlayBack).toHaveBeenCalledTimes(1);
    expect(screenBack).not.toHaveBeenCalled();
    // The overlay leaves: its handler must not take the screen's with it.
    fireEvent.click(screen.getByText('close'));
    expect(screen.queryByTestId('overlay')).toBeNull();
    fireEvent.keyDown(window, { keyCode: KEY.back });
    expect(screenBack).toHaveBeenCalledTimes(1);
    expect(overlayBack).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('exit-dialog')).not.toBeInTheDocument();
  });

  it('goes by what is on the screen when a dialog opens or closes by itself (an answer arrived)', async () => {
    const screenBack = vi.fn();
    const dialogBack = vi.fn();
    function Host() {
      const [open, setOpen] = useState(false);
      useBackHandler(screenBack);
      useBackHandler(open ? dialogBack : undefined);
      return (
        <main>
          <button onClick={() => setTimeout(() => setOpen(!open), 0)}>answer</button>
          {open ? <div data-testid="dialog" /> : null}
        </main>
      );
    }
    render(
      <I18nProvider lang="en">
        <Navigator<TestScreen> initial={{ name: 'home' }} renderScreen={() => <Host />} />
      </I18nProvider>,
    );
    // `waitFor` looks as soon as the document changes, so the key comes right after the change,
    // before React has run what it leaves for after the paint.
    const backOnceDialogs = (count: number) =>
      waitFor(() => {
        expect(screen.queryAllByTestId('dialog')).toHaveLength(count);
        fireEvent.keyDown(window, { keyCode: KEY.back });
      });
    fireEvent.click(screen.getByText('answer'));
    await backOnceDialogs(1);
    expect(dialogBack).toHaveBeenCalledTimes(1);
    expect(screenBack).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('answer'));
    await backOnceDialogs(0);
    expect(dialogBack).toHaveBeenCalledTimes(1);
    expect(screenBack).toHaveBeenCalledTimes(1);
  });

  it('takes off the handler that unmounts, not the newest one', () => {
    const screenBack = vi.fn();
    const first = vi.fn();
    const second = vi.fn();
    function Overlay({ back, id }: { back: () => void; id: string }) {
      useBackHandler(back);
      return <div data-testid={id} />;
    }
    function Host() {
      const [open, setOpen] = useState<string[]>([]);
      useBackHandler(screenBack);
      const toggle = (id: string) =>
        setOpen((now) => (now.includes(id) ? now.filter((x) => x !== id) : [...now, id]));
      return (
        <main>
          <button onClick={() => toggle('first')}>first</button>
          <button onClick={() => toggle('second')}>second</button>
          {open.includes('first') ? <Overlay id="first" back={first} /> : null}
          {open.includes('second') ? <Overlay id="second" back={second} /> : null}
        </main>
      );
    }
    render(
      <I18nProvider lang="en">
        <Navigator<TestScreen> initial={{ name: 'home' }} renderScreen={() => <Host />} />
      </I18nProvider>,
    );
    // The first overlay opens, then the second; the first goes while the second stays.
    fireEvent.click(screen.getByText('first'));
    fireEvent.click(screen.getByText('second'));
    fireEvent.click(screen.getByText('first'));
    expect(screen.queryByTestId('first')).toBeNull();
    fireEvent.keyDown(window, { keyCode: KEY.back });
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    // The second goes: Back reaches the screen's own handler, not the one that already left.
    fireEvent.click(screen.getByText('second'));
    fireEvent.keyDown(window, { keyCode: KEY.back });
    expect(screenBack).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('askExit opens the exit popup for a screen that handles Back itself', () => {
    setup(() => undefined);
    expect(screen.queryByTestId('exit-dialog')).not.toBeInTheDocument();
    act(() => nav().askExit());
    expect(screen.getByTestId('exit-dialog')).toBeInTheDocument();
    // Back closes it again.
    fireEvent.keyDown(window, { keyCode: KEY.back });
    expect(screen.queryByTestId('exit-dialog')).not.toBeInTheDocument();
  });

  it('closes the exit popup when the stack is reset under it', () => {
    setup();
    act(() => nav().askExit());
    act(() => nav().reset({ name: 'list' }));
    expect(screen.queryByTestId('exit-dialog')).not.toBeInTheDocument();
    // Back asks again.
    fireEvent.keyDown(window, { keyCode: KEY.back });
    expect(screen.getByTestId('exit-dialog')).toBeInTheDocument();
  });

  it('prevents the default action of Back', () => {
    setup();
    const event = new KeyboardEvent('keydown', { keyCode: KEY.back, cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('lets Backspace edit a text field instead of going back', () => {
    render(
      <I18nProvider lang="en">
        <Navigator initial="a" renderScreen={() => <input aria-label="field" />} />
      </I18nProvider>,
    );
    fireEvent.keyDown(screen.getByLabelText('field'), { keyCode: 8 });
    expect(screen.queryByTestId('exit-dialog')).not.toBeInTheDocument();
    fireEvent.keyDown(document.body, { keyCode: 8 });
    expect(screen.getByTestId('exit-dialog')).toBeInTheDocument();
  });
});

describe('a screen that throws while drawing', () => {
  type Name = 'home' | 'page';
  const broken: { current: Name | null } = { current: null };
  function Fragile({ name, onOpen }: { name: Name; onOpen: () => void }) {
    if (broken.current === name) throw new Error('no');
    return [0, 1].map((i) => (
      <Focusable key={i} focusKey={`${name}-${i}`} onClick={onOpen}>
        {`${name} ${i}`}
      </Focusable>
    ));
  }

  /** Every button of a screen opens the page over it. */
  function open() {
    const app = () => (
      <I18nProvider lang="en">
        <Navigator<Name>
          initial="home"
          renderScreen={(name, { push }) => <Fragile name={name} onOpen={() => push('page')} />}
        />
      </I18nProvider>
    );
    const { rerender } = render(app(), { onCaughtError: () => undefined });
    return { drawAgain: () => rerender(app()) };
  }

  const focused = (name: string) =>
    waitFor(() => expect(screen.getByRole('button', { name })).toHaveFocus());

  it('leaves the screen below alone: Back, as a button and as a key, returns to its card', async () => {
    broken.current = 'page';
    open();
    await focused('home 0');
    await pressKey(KEY.down);

    await pressKey(KEY.enter);
    expect(screen.getByRole('heading')).toHaveTextContent('Something went wrong');
    expect(screen.getByRole('alert')).toHaveTextContent('This screen could not be shown.');
    await focused('Try again');
    await pressKey(KEY.down);
    await focused('Back');
    await pressKey(KEY.enter);
    await focused('home 1');

    await pressKey(KEY.enter);
    await focused('Try again');
    await pressKey(KEY.back);
    await focused('home 1');
  });

  it('is drawn anew by "Try again" once the cause is gone, with the focus where it belongs', async () => {
    broken.current = 'page';
    open();
    await focused('home 0');
    await pressKey(KEY.down);
    await pressKey(KEY.enter);
    await focused('Try again');
    await pressKey(KEY.enter);
    await focused('Try again');
    broken.current = null;
    await pressKey(KEY.enter);
    await focused('page 0');

    // The screen below fails on the way back: drawn anew, it still knows the card it was left from.
    broken.current = 'home';
    await pressKey(KEY.back);
    await focused('Try again');
    broken.current = null;
    await pressKey(KEY.enter);
    await focused('home 1');
  });

  it('may have been in use: at the bottom of the stack no "Back" is offered, the key asks to exit', async () => {
    broken.current = null;
    const { drawAgain } = open();
    await focused('home 0');
    broken.current = 'home';
    drawAgain();
    await focused('Try again');
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
    await pressKey(KEY.back);
    expect(screen.getByTestId('exit-dialog')).toBeInTheDocument();
  });
});
