// @vitest-environment node
import { webcrypto } from 'node:crypto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { KeyValueStore } from '../types';
import {
  openLocalSecretStore,
  openSecretStore,
  SECRET_STORE_TIMEOUT_MS,
  type SecretStoreEnv,
} from './secretStore';
import { SEALED_RECORD_KEY } from './sealedStore';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function mapBacking(): KeyValueStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    get: (key) => map.get(key) ?? null,
    set: (key, value) => void map.set(key, value),
    remove: (key) => void map.delete(key),
  };
}

function env(overrides: Partial<SecretStoreEnv> = {}) {
  const plain = mapBacking();
  const full: SecretStoreEnv = {
    plain,
    crypto: () => webcrypto as unknown as Crypto,
    indexedDB: () => new IDBFactory(),
    ...overrides,
  };
  return { plain, env: full };
}

describe('openSecretStore', () => {
  it('seals the values when WebCrypto and IndexedDB exist', async () => {
    const { plain, env: e } = env();
    const store = await openSecretStore(e);
    expect(store).not.toBe(plain);
    store.set('token', 'refresh-token-77');
    expect(store.get('token')).toBe('refresh-token-77');
    await vi.waitFor(() => expect(plain.map.has(SEALED_RECORD_KEY)).toBe(true));
    expect([...plain.map.entries()].flat().join('\n')).not.toContain('refresh-token-77');
  });

  it.each([
    ['crypto is missing', { crypto: () => undefined as unknown as Crypto }],
    ['subtle is missing', { crypto: () => ({}) as Crypto }],
    ['indexedDB is missing', { indexedDB: () => undefined as unknown as IDBFactory }],
    [
      'the crypto lookup throws',
      {
        crypto: () => {
          throw new Error('blocked');
        },
      },
    ],
    [
      'the indexedDB lookup throws',
      {
        indexedDB: () => {
          throw new Error('blocked');
        },
      },
    ],
    [
      'the vault cannot be opened',
      {
        indexedDB: () =>
          ({
            open: () => {
              const request = {} as IDBOpenDBRequest;
              queueMicrotask(() => request.onerror?.(new Event('error') as never));
              return request;
            },
          }) as unknown as IDBFactory,
      },
    ],
  ])('falls back to the plain store when %s', async (_name, overrides) => {
    const { plain, env: e } = env(overrides);
    expect(await openSecretStore({ ...e })).toBe(plain);
  });

  it('falls back to the plain store when the sealed store cannot get its key', async () => {
    const { plain, env: e } = env({
      crypto: () =>
        ({
          subtle: { generateKey: () => Promise.reject(new Error('no keys')) },
          getRandomValues: webcrypto.getRandomValues.bind(webcrypto),
        }) as unknown as Crypto,
    });
    expect(await openSecretStore(e)).toBe(plain);
  });

  it('falls back to the plain store after 3000 ms of an open that never settles', async () => {
    vi.useFakeTimers();
    const hanging = {
      open: () => ({}) as IDBOpenDBRequest,
    } as unknown as IDBFactory;
    const { plain, env: e } = env({ indexedDB: () => hanging });
    let result: KeyValueStore | undefined;
    void openSecretStore(e).then((store) => (result = store));
    await vi.advanceTimersByTimeAsync(SECRET_STORE_TIMEOUT_MS - 1);
    expect(result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(result).toBe(plain);
    expect(SECRET_STORE_TIMEOUT_MS).toBe(3000);
  });

  it('leaves no timer behind once the open finished', async () => {
    // The fake IndexedDB schedules with setImmediate, which must keep running.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { env: e } = env();
    await openSecretStore(e);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('draws the iv of every write from the crypto it was given', async () => {
    const { plain, env: e } = env();
    const getRandomValues = vi.fn((array: Uint8Array<ArrayBuffer>) =>
      webcrypto.getRandomValues(array),
    );
    const spied = {
      subtle: webcrypto.subtle,
      getRandomValues,
    } as unknown as Crypto;
    const store = await openSecretStore({ ...e, crypto: () => spied });
    store.set('k', 'one');
    await vi.waitFor(() => expect(plain.get(SEALED_RECORD_KEY)).not.toBeNull());
    const first = plain.get(SEALED_RECORD_KEY);
    store.set('k', 'one');
    await vi.waitFor(() => expect(plain.get(SEALED_RECORD_KEY)).not.toBe(first));
    expect(getRandomValues).toHaveBeenCalledWith(expect.any(Uint8Array));
    expect(getRandomValues.mock.calls[0]![0]).toHaveLength(12);
    const ivs = [first, plain.get(SEALED_RECORD_KEY)].map(
      (record) => (JSON.parse(record!) as { iv: string }).iv,
    );
    expect(ivs[0]).not.toBe(ivs[1]);
  });
});

describe('openLocalSecretStore', () => {
  /** The node environment has no localStorage: a map-backed stand-in. */
  function stubLocalStorage(): Storage {
    const map = new Map<string, string>();
    const storage = {
      get length() {
        return map.size;
      },
      key: (index: number) => [...map.keys()][index] ?? null,
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => void map.set(key, value),
      removeItem: (key: string) => void map.delete(key),
      clear: () => map.clear(),
    } as Storage;
    vi.stubGlobal('localStorage', storage);
    return storage;
  }

  it('keeps a value only inside the sealed record of localStorage', async () => {
    const localStorage = stubLocalStorage();
    vi.stubGlobal('crypto', webcrypto);
    vi.stubGlobal('indexedDB', new IDBFactory());
    const store = await openLocalSecretStore();
    store.set('token', 'refresh-token-31');
    await vi.waitFor(() => expect(localStorage.getItem(SEALED_RECORD_KEY)).not.toBeNull());
    expect(localStorage.getItem('token')).toBeNull();
    const everything = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)
      .flatMap((key) => [key, localStorage.getItem(key)])
      .join('\n');
    expect(everything).not.toContain('refresh-token-31');
  });

  it('writes under the key itself where IndexedDB is missing', async () => {
    const localStorage = stubLocalStorage();
    vi.stubGlobal('crypto', webcrypto);
    vi.stubGlobal('indexedDB', undefined);
    const store = await openLocalSecretStore();
    store.set('token', 'plain-value');
    expect(localStorage.getItem('token')).toBe('plain-value');
  });
});
