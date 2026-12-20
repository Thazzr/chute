// @vitest-environment node
import { webcrypto } from 'node:crypto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { openKeyVault } from './keyVault';

const subtle = webcrypto.subtle as unknown as SubtleCrypto;

function newKey(): Promise<CryptoKey> {
  return subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** A factory whose open request fires one event; for the paths a real database cannot reach. */
function openFiring(event: 'onblocked' | 'onerror'): IDBFactory {
  return {
    open: () => {
      const request = {} as IDBOpenDBRequest;
      queueMicrotask(() => request[event]?.(new Event(event) as never));
      return request;
    },
  } as unknown as IDBFactory;
}

/** A factory whose database opens and then fails every transaction the way the test scripts. */
function failingDatabase(fail: (transaction: Record<string, unknown>) => void): IDBFactory {
  return {
    open: () => {
      const request = {} as IDBOpenDBRequest;
      queueMicrotask(() => {
        (request as unknown as { result: unknown }).result = {
          transaction: () => {
            const transaction: Record<string, unknown> = {
              error: new Error('boom'),
              objectStore: () => ({
                get: () => {
                  const get: Record<string, unknown> = { error: new Error('boom') };
                  queueMicrotask(() => (get.onerror as () => void)());
                  return get;
                },
                put: () => undefined,
              }),
            };
            queueMicrotask(() => fail(transaction));
            return transaction;
          },
        };
        request.onsuccess?.(new Event('success') as never);
      });
      return request;
    },
  } as unknown as IDBFactory;
}

describe('openKeyVault', () => {
  it('returns a usable key after the database was reopened', async () => {
    const factory = new IDBFactory();
    const key = await newKey();
    await (await openKeyVault(factory)).save('a', key);
    const loaded = await (await openKeyVault(factory)).load('a');
    expect(loaded).not.toBeNull();
    const iv = new Uint8Array(12);
    const sealed = await subtle.encrypt({ name: 'AES-GCM', iv }, key, new Uint8Array([1, 2, 3]));
    const opened = await subtle.decrypt({ name: 'AES-GCM', iv }, loaded!, sealed);
    expect([...new Uint8Array(opened)]).toEqual([1, 2, 3]);
  });

  it('keeps entries apart by id and answers null for a missing one', async () => {
    const vault = await openKeyVault(new IDBFactory());
    await vault.save('a', await newKey());
    expect(await vault.load('b')).toBeNull();
    expect(await vault.load('a')).not.toBeNull();
  });

  it('rejects when the database cannot be opened', async () => {
    const factory = new IDBFactory();
    await new Promise<void>((resolve, reject) => {
      const newer = factory.open('silo-tv-keys', 2);
      newer.onsuccess = () => {
        newer.result.close();
        resolve();
      };
      newer.onerror = () => reject(newer.error);
    });
    await expect(openKeyVault(factory)).rejects.toBeDefined();
  });

  it('rejects when the open request errors', async () => {
    await expect(openKeyVault(openFiring('onerror'))).rejects.toBeUndefined();
  });

  it('rejects when the open is blocked', async () => {
    await expect(openKeyVault(openFiring('onblocked'))).rejects.toThrow(/blocked/);
  });

  it('load rejects when the read request errors', async () => {
    const vault = await openKeyVault(failingDatabase(() => undefined));
    await expect(vault.load('a')).rejects.toThrow('boom');
  });

  it.each(['onerror', 'onabort'])('save rejects on a transaction %s', async (event) => {
    const vault = await openKeyVault(
      failingDatabase((transaction) => (transaction[event] as () => void)()),
    );
    await expect(vault.save('a', await newKey())).rejects.toThrow('boom');
  });

  it('save resolves only when the transaction completed', async () => {
    let completed = false;
    const vault = await openKeyVault(
      failingDatabase((transaction) => {
        completed = true;
        (transaction.oncomplete as () => void)();
      }),
    );
    await vault.save('a', await newKey());
    expect(completed).toBe(true);
  });
});
