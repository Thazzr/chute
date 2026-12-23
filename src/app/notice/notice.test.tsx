import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCurrentFocusKey, Navigator, type NavApi } from '../nav';
import { Button } from '../ui';
import { NOTICE_MS, NoticeProvider, QuietNotices, useNotify } from '.';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));
/** The same, with the navigation's promises run too: it moves the focus a few of them later. */
const settle = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

/** Renders the provider and hands out its function. */
function setup() {
  let notify: (text: string) => void = () => undefined;
  function Capture() {
    notify = useNotify();
    return null;
  }
  render(
    <NoticeProvider>
      <Capture />
    </NoticeProvider>,
  );
  return (text: string) => act(() => notify(text));
}

describe('the app notice', () => {
  it('shows the text as a status, and nothing before', () => {
    const say = setup();
    expect(screen.queryByTestId('notice')).toBeNull();
    say('Marked as watched');
    expect(screen.getByRole('status')).toHaveTextContent('Marked as watched');
    expect(screen.getByRole('status')).toBe(screen.getByTestId('notice'));
  });

  it('leaves after its time, not before', () => {
    const say = setup();
    say('Marked as watched');
    pass(NOTICE_MS - 1);
    expect(screen.getByTestId('notice')).toBeInTheDocument();
    pass(1);
    expect(screen.queryByTestId('notice')).toBeNull();
  });

  it.each(['Added to favorites', 'Marked as watched'])(
    'a second notice ("%s") replaces the first and has its full time, the same text said again too',
    (second) => {
      const say = setup();
      say('Marked as watched');
      pass(NOTICE_MS - 1000);
      say(second);
      expect(screen.getAllByRole('status')).toHaveLength(1);
      expect(screen.getByTestId('notice')).toHaveTextContent(second);
      pass(NOTICE_MS - 1);
      expect(screen.getByTestId('notice')).toHaveTextContent(second);
      pass(1);
      expect(screen.queryByTestId('notice')).toBeNull();
    },
  );

  it('gives the same function on every render, and a notice does not render its callers again', () => {
    const seen: ((text: string) => void)[] = [];
    function Caller() {
      const [, setCount] = useState(0);
      seen.push(useNotify());
      return <button onClick={() => setCount((count) => count + 1)}>again</button>;
    }
    const tree = () => (
      <NoticeProvider>
        <Caller />
      </NoticeProvider>
    );
    const view = render(tree());
    act(() => seen[0]!('Marked as watched'));
    expect(screen.getByTestId('notice')).toBeInTheDocument();
    expect(seen).toHaveLength(1);
    fireEvent.click(screen.getByText('again'));
    view.rerender(tree());
    expect(seen).toHaveLength(3);
    expect(new Set(seen).size).toBe(1);
  });

  it('never takes the focus, and stays when the screen under it changes', async () => {
    let nav!: NavApi<string>;
    function Page({ name }: { name: string }) {
      const notify = useNotify();
      return (
        <Button focusKey={name} autoFocus onClick={() => notify(`Said on ${name}`)}>
          {name}
        </Button>
      );
    }
    render(
      <NoticeProvider>
        <Navigator
          initial="home"
          renderScreen={(name, api) => {
            nav = api;
            return <Page name={name} />;
          }}
        />
      </NoticeProvider>,
    );
    act(() => nav.push('detail'));
    await settle(1000);
    const button = screen.getByRole('button', { name: 'detail' });
    expect(button).toHaveFocus();
    fireEvent.click(button);
    const notice = screen.getByTestId('notice');
    await settle(1000);
    expect(button).toHaveFocus();
    expect(getCurrentFocusKey()).toBe('detail');
    // Not focusable either: a focus call on it changes nothing.
    act(() => notice.focus());
    expect(button).toHaveFocus();

    act(() => nav.pop());
    expect(screen.getByRole('button', { name: 'home' })).toBeInTheDocument();
    await settle(1000);
    expect(screen.getByTestId('notice')).toBe(notice);
    await settle(NOTICE_MS - 2000);
    expect(screen.queryByTestId('notice')).toBeNull();
    expect(screen.getByRole('button', { name: 'home' })).toHaveFocus();
  });

  it('is taken away by a quiet screen, which shows no new one, and does not come back after it', () => {
    let notify: (text: string) => void = () => undefined;
    function Capture() {
      notify = useNotify();
      return null;
    }
    const tree = (quiet: boolean) => (
      <NoticeProvider>
        <Capture />
        {quiet ? <QuietNotices /> : null}
      </NoticeProvider>
    );
    const view = render(tree(false));
    act(() => notify('Said before'));
    expect(screen.getByTestId('notice')).toBeInTheDocument();
    view.rerender(tree(true));
    expect(screen.queryByTestId('notice')).toBeNull();
    act(() => notify('Said meanwhile'));
    expect(screen.queryByTestId('notice')).toBeNull();
    view.rerender(tree(false));
    expect(screen.queryByTestId('notice')).toBeNull();
    act(() => notify('Said after'));
    expect(screen.getByTestId('notice')).toHaveTextContent('Said after');
  });

  it('says what is missing when it is used outside the provider', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    function Caller() {
      useNotify();
      return null;
    }
    expect(() => render(<Caller />)).toThrow('A notice needs a NoticeProvider');
    error.mockRestore();
  });
});
