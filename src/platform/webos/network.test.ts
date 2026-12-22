import { afterEach, describe, expect, it, vi } from 'vitest';
import { fake, installFakeBridge, lunaUri } from '../../test/fakeBridge';
import { readNetworkTransport } from './network';
import { webosPlatform } from '.';

const STATUS = lunaUri('com.palm.connectionmanager', 'getStatus');

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function answer(body: unknown) {
  installFakeBridge();
  fake.responders.set(STATUS, () => JSON.stringify(body));
}

describe('readNetworkTransport', () => {
  it('asks the connection manager once, with no parameters', async () => {
    answer({ returnValue: true, wired: { state: 'connected' } });
    await readNetworkTransport();
    expect(fake.calls).toEqual([{ uri: STATUS, params: {} }]);
  });

  it.each([
    [
      'only the cable is connected',
      { wired: { state: 'connected' }, wifi: { state: 'disconnected' } },
      'ethernet',
    ],
    [
      'both are connected (the cable wins)',
      { wired: { state: 'connected' }, wifi: { state: 'connected' } },
      'ethernet',
    ],
    [
      'only Wi-Fi is connected',
      { wired: { state: 'disconnected' }, wifi: { state: 'connected' } },
      'wifi',
    ],
    [
      'neither is connected',
      { wired: { state: 'disconnected' }, wifi: { state: 'disconnected' } },
      'other',
    ],
    ['the wired object is missing', { wifi: { state: 'connected' } }, 'wifi'],
    ['both objects are missing', {}, 'other'],
    ['a state is no string', { wired: { state: true }, wifi: { state: 1 } }, 'other'],
    ['an object is null', { wired: null, wifi: null }, 'other'],
    [
      'the wired object is null and Wi-Fi is connected',
      { wired: null, wifi: { state: 'connected' } },
      'wifi',
    ],
    ['an entry is no object', { wired: 'connected', wifi: 'connected' }, 'other'],
  ])('reads %s as %s', async (_name, status, expected) => {
    answer({ returnValue: true, ...status });
    expect(await readNetworkTransport()).toBe(expected);
  });

  it('reads a null answer as other', async () => {
    answer(null);
    expect(await readNetworkTransport()).toBe('other');
  });

  it('reads a refused call (returnValue false) as other', async () => {
    answer({ returnValue: false, errorCode: -1, errorText: 'denied' });
    expect(await readNetworkTransport()).toBe('other');
  });

  it('reads a call that never answers as other, after the bridge timeout', async () => {
    vi.useFakeTimers();
    installFakeBridge();
    fake.responders.set(STATUS, () => null);
    const result = readNetworkTransport();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await result).toBe('other');
  });

  it('reads other without a Luna bridge', async () => {
    expect(await readNetworkTransport()).toBe('other');
  });

  it('answers with nothing but the transport word, although the answer holds a name and addresses', async () => {
    answer({
      returnValue: true,
      wifi: {
        state: 'connected',
        ssid: 'Example-Network',
        ipAddress: '192.0.2.10',
        gateway: '192.0.2.1',
      },
      wired: { state: 'disconnected', ipAddress: '198.51.100.7' },
    });
    const result = await readNetworkTransport();
    expect(result).toBe('wifi');
    expect(typeof result).toBe('string');
    expect(JSON.stringify(result)).not.toMatch(/Example|192|198/);
  });

  it('is what the webOS platform offers', async () => {
    answer({ returnValue: true, wired: { state: 'connected' } });
    expect(await webosPlatform.readNetworkTransport()).toBe('ethernet');
  });
});
