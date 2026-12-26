import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getPlatform } from '../../platform';
import { KEY, pressKey } from '../../test/keys';
import { recordFailure, recordWindowFailures } from './record';
import { renderApp } from './renderApp';

const record = () => JSON.parse(localStorage.getItem('chute.failures') ?? '[]') as unknown[];

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  document.body.innerHTML = '';
});

it('shows a failure outside the screens instead of the boot view, records it, restarts on OK or a click and closes on Back', async () => {
  const reload = vi.fn();
  const exitApp = vi.spyOn(getPlatform(), 'exitApp');
  vi.stubGlobal('location', { reload });
  document.body.innerHTML = '<div id="root"></div><div id="boot"></div>';
  function Broken(): never {
    throw new TypeError('no provider');
  }
  act(() => renderApp(document.getElementById('root')!, <Broken />));

  expect(document.getElementById('boot')).toBeNull();
  expect(screen.getByRole('heading')).toHaveTextContent('Something went wrong');
  const restart = screen.getByRole('button');
  expect(restart).toHaveTextContent('Restart');
  expect(restart).toHaveFocus();
  expect(record()).toEqual([
    {
      at: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/) as string,
      kind: 'render',
      version: __APP_VERSION__,
      name: 'TypeError',
      message: 'no provider',
    },
  ]);
  expect(vi.mocked(console.error).mock.calls).toEqual([
    ['[failure] render TypeError: no provider'],
  ]);

  await pressKey(KEY.down, restart);
  expect(exitApp).not.toHaveBeenCalled();
  await pressKey(KEY.back, restart);
  expect(exitApp).toHaveBeenCalledTimes(1);
  expect(reload).not.toHaveBeenCalled();
  await pressKey(KEY.enter, restart);
  expect(reload).toHaveBeenCalledTimes(1);
  // The Magic Remote's cursor: OK is a click then, and sends no key.
  fireEvent.click(restart);
  expect(reload).toHaveBeenCalledTimes(2);
  expect(exitApp).toHaveBeenCalledTimes(1);
});

it('records what window reports: an error with and without its object, and a rejection', () => {
  const add = vi.spyOn(window, 'addEventListener');
  recordWindowFailures();
  const listeners = add.mock.calls.map(([type, listener]) => [type, listener] as const);
  try {
    window.dispatchEvent(new ErrorEvent('error', { error: new RangeError('too far') }));
    window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.' }));
    window.dispatchEvent(
      Object.assign(new Event('unhandledrejection'), { reason: new Error('nobody waited') }),
    );
  } finally {
    for (const [type, listener] of listeners) window.removeEventListener(type, listener);
  }
  expect(record()).toMatchObject([
    { kind: 'error', name: 'RangeError', message: 'too far' },
    { kind: 'error', name: 'string', message: 'Script error.' },
    { kind: 'rejection', name: 'Error', message: 'nobody waited' },
  ]);
});

it('replaces every address in a message and cuts it to 200 characters, in the console too', () => {
  recordFailure(
    'error',
    new Error(
      `GET https://silo.example.test/a?token=abc and wss://silo.example.test/b, then /api/v2/items/7 ${'x'.repeat(300)}`,
    ),
  );
  const message = `GET <url> and <url> then <url> ${'x'.repeat(300)}`.slice(0, 200);
  expect(record()).toMatchObject([{ message }]);
  expect(console.error).toHaveBeenCalledWith(`[failure] error Error: ${message}`);
});

it('keeps the last 20 failures: the 21st pushes out the first', () => {
  for (let i = 1; i <= 21; i++) recordFailure('error', new Error(`no. ${i}`));
  expect(record()).toMatchObject(
    Array.from({ length: 20 }, (_, i) => ({ message: `no. ${i + 2}` })),
  );
});

it('never throws over its storage, and starts anew over a damaged record', () => {
  for (const damaged of ['{not json', '{}']) {
    localStorage.setItem('chute.failures', damaged);
    recordFailure('error', new Error('after the damage'));
    expect(record()).toMatchObject([{ message: 'after the damage' }]);
  }
  vi.stubGlobal('localStorage', {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('full');
    },
    clear: () => undefined,
  });
  expect(() => recordFailure('error', new Error('unkept'))).not.toThrow();
  expect(console.error).toHaveBeenLastCalledWith('[failure] error Error: unkept');
});
