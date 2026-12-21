/// <reference types="node" />
import { act, cleanup, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n';
import type { ServerNotice } from './control/commands';
import { SERVER_NOTICE_MS, ServerNoticeCard, useServerNoticeShown } from './ServerNotice';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Reflect.deleteProperty(document, 'hidden');
});

const notice = (overrides: Partial<ServerNotice> = {}): ServerNotice => ({
  id: 1,
  tone: 'info',
  kind: 'message',
  title: null,
  message: null,
  ...overrides,
});

function Host({ value }: { value: ServerNotice | null }) {
  return <ServerNoticeCard notice={value} shown={useServerNoticeShown(value)} />;
}

function show(value: ServerNotice | null, lang: 'en' | 'de' = 'en') {
  const ui = (next: ServerNotice | null) => (
    <I18nProvider lang={lang}>
      <Host value={next} />
    </I18nProvider>
  );
  const view = render(ui(value));
  return { replace: (next: ServerNotice | null) => view.rerender(ui(next)) };
}

const card = () => screen.getByTestId('server-notice');
const visible = () => card().getAttribute('data-visible');
const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
}

describe('the notice card', () => {
  it('shows the server title and message as given', () => {
    show(notice({ title: 'Heads up', message: 'Dinner is ready' }));
    expect(card()).toHaveTextContent('Heads up');
    expect(card()).toHaveTextContent('Dinner is ready');
    expect(card()).toHaveAttribute('role', 'status');
  });

  it.each([
    ['en', 'message', 'Playback notice', 'A server message was received.'],
    ['de', 'message', 'Hinweis zur Wiedergabe', 'Eine Servernachricht ist eingegangen.'],
    [
      'en',
      'restarting',
      'Server restarting',
      'Playback may end shortly while the server restarts.',
    ],
    [
      'de',
      'restarting',
      'Server wird neu gestartet',
      'Die Wiedergabe kann bald enden, während der Server neu startet.',
    ],
    [
      'en',
      'shuttingDown',
      'Server shutting down',
      'Playback may end shortly while the server shuts down.',
    ],
    [
      'de',
      'shuttingDown',
      'Server wird heruntergefahren',
      'Die Wiedergabe kann bald enden, während der Server herunterfährt.',
    ],
  ] as const)('falls back to the %s text of %s', (lang, kind, title, message) => {
    show(notice({ kind }), lang);
    expect(card().querySelector('.server-notice-title')).toHaveTextContent(title);
    expect(card().querySelector('.server-notice-message')).toHaveTextContent(message);
  });

  it('takes a title and a message separately: one given, one from the kind', () => {
    show(notice({ kind: 'restarting', message: 'In five minutes' }));
    expect(card()).toHaveTextContent('Server restarting');
    expect(card()).toHaveTextContent('In five minutes');
  });

  it('carries its tone', () => {
    show(notice({ tone: 'warning', kind: 'shuttingDown' }));
    expect(card()).toHaveAttribute('data-tone', 'warning');
  });

  it('draws nothing without a notice', () => {
    show(null);
    expect(screen.queryByTestId('server-notice')).toBeNull();
  });

  it('is no control: nothing in it can take the focus', () => {
    show(notice({ title: 'T', message: 'M' }));
    expect(card().querySelectorAll('button, a, input, [tabindex]')).toHaveLength(0);
  });
});

describe('its time', () => {
  it('stays 8 s and then goes', () => {
    show(notice());
    expect(visible()).toBe('true');
    advance(SERVER_NOTICE_MS - 1);
    expect(visible()).toBe('true');
    advance(1);
    expect(visible()).toBe('false');
    expect(SERVER_NOTICE_MS).toBe(8_000);
  });

  it('is replaced by a second notice, which has a fresh 8 s', () => {
    const { replace } = show(notice({ id: 1, title: 'First' }));
    advance(5_000);
    replace(notice({ id: 2, title: 'Second' }));
    expect(card()).toHaveTextContent('Second');
    expect(card()).not.toHaveTextContent('First');
    advance(SERVER_NOTICE_MS - 1);
    expect(visible()).toBe('true');
    advance(1);
    expect(visible()).toBe('false');
  });

  it('shows again when a notice arrives after the first one went', () => {
    const { replace } = show(notice({ id: 1 }));
    advance(SERVER_NOTICE_MS);
    expect(visible()).toBe('false');
    replace(notice({ id: 2 }));
    expect(visible()).toBe('true');
  });

  it('does not run while the page is hidden and starts over when it is visible again', () => {
    show(notice());
    advance(5_000);
    setHidden(true);
    advance(60_000);
    expect(visible()).toBe('true');
    setHidden(false);
    advance(SERVER_NOTICE_MS - 1);
    expect(visible()).toBe('true');
    advance(1);
    expect(visible()).toBe('false');
  });

  it('does not start while the page is hidden when the notice arrives', () => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    show(notice());
    advance(60_000);
    expect(visible()).toBe('true');
    setHidden(false);
    advance(SERVER_NOTICE_MS);
    expect(visible()).toBe('false');
  });

  it('keeps no timer once it is gone', () => {
    const view = render(
      <I18nProvider lang="en">
        <Host value={notice()} />
      </I18nProvider>,
    );
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('after it is gone', () => {
  it('a page that turns visible again starts nothing', () => {
    const view = render(
      <I18nProvider lang="en">
        <Host value={notice()} />
      </I18nProvider>,
    );
    view.unmount();
    setHidden(true);
    setHidden(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('the card styles', () => {
  const css = readFileSync('src/styles.css', 'utf-8');
  const rule = /\.server-notice \{([^}]*)\}/.exec(css)?.[1] ?? '';

  it('takes no pointer, no blur, and moves by opacity only', () => {
    expect(rule).toContain('pointer-events: none');
    expect(rule).toContain('max-width: min(900px');
    expect(rule).toContain('will-change: opacity');
    expect(rule).not.toContain('backdrop-filter');
    expect(rule).toMatch(/transition:\s*opacity 200ms/);
  });

  it('is hidden by visibility once it is gone', () => {
    expect(css).toMatch(/\.server-notice\[data-visible='false'\] \{[^}]*visibility: hidden/);
  });

  it('clamps the title to 2 lines and the message to 6', () => {
    expect(/\}\n\n\.server-notice-title \{([^}]*)\}/.exec(css)?.[1]).toContain(
      '-webkit-line-clamp: 2',
    );
    expect(/\}\n\n\.server-notice-message \{([^}]*)\}/.exec(css)?.[1]).toContain(
      '-webkit-line-clamp: 6',
    );
  });
});
