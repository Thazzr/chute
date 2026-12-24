// @vitest-environment node
import { webcrypto } from 'node:crypto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import type { KeyValueStore } from '../types';
import { openKeyVault, type KeyVault } from './keyVault';
import { openSealedStore, SEALED_RECORD_KEY, type SealedStoreDeps } from './sealedStore';

const subtle = webcrypto.subtle as unknown as SubtleCrypto;

/** A key-value store over a map, with the map exposed so tests can read the raw content. */
function mapBacking(): KeyValueStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    get: (key) => map.get(key) ?? null,
    set: (key, value) => void map.set(key, value),
    remove: (key) => void map.delete(key),
  };
}

async function newDeps(
  overrides: Partial<SealedStoreDeps> = {},
): Promise<SealedStoreDeps & { backing: ReturnType<typeof mapBacking>; vault: KeyVault }> {
  return {
    backing: mapBacking(),
    subtle,
    randomBytes: (length) => webcrypto.getRandomValues(new Uint8Array(length)),
    vault: await openKeyVault(new IDBFactory()),
    ...overrides,
  } as SealedStoreDeps & { backing: ReturnType<typeof mapBacking>; vault: KeyVault };
}

/** Waits until a freshly opened store on the same deps answers `value` for `key`. */
async function landed(deps: SealedStoreDeps, key: string, value: string | null) {
  await vi.waitFor(async () => {
    expect((await openSealedStore(deps)).get(key)).toBe(value);
  });
}

/** Waits until the stored record differs from `previous` (a write landed). */
async function nextRecord(backing: KeyValueStore, previous: string | null): Promise<string> {
  await vi.waitFor(() => {
    const record = backing.get(SEALED_RECORD_KEY);
    expect(record).not.toBeNull();
    expect(record).not.toBe(previous);
  });
  return backing.get(SEALED_RECORD_KEY)!;
}

/** The subtle crypto with `encrypt` replaced. */
function withEncrypt(encrypt: SubtleCrypto['encrypt']): SubtleCrypto {
  return {
    generateKey: subtle.generateKey.bind(subtle),
    decrypt: subtle.decrypt.bind(subtle),
    encrypt,
  } as unknown as SubtleCrypto;
}

describe('openSealedStore', () => {
  it('gives a stored value back after a fresh open on the same backing and vault', async () => {
    const deps = await newDeps();
    const store = await openSealedStore(deps);
    store.set('k', 'v');
    expect(store.get('k')).toBe('v');
    await landed(deps, 'k', 'v');
  });

  it('answers null for an unknown key', async () => {
    const store = await openSealedStore(await newDeps());
    expect(store.get('nothing')).toBeNull();
  });

  it('never stores the value as text in the backing store', async () => {
    const deps = await newDeps();
    const store = await openSealedStore(deps);
    store.set('account', 'refresh-token-9f3a');
    await nextRecord(deps.backing, null);
    const everything = [...deps.backing.map.entries()].flat().join('\n');
    expect(everything).not.toContain('refresh-token-9f3a');
    expect(everything).not.toContain(btoa('refresh-token-9f3a'));
    expect([...deps.backing.map.keys()]).toEqual([SEALED_RECORD_KEY]);
    // The literal name is pinned: a changed name would orphan every stored sign-in.
    expect([...deps.backing.map.keys()]).toEqual(['chute.sealed.v1']);
  });

  it('writes a versioned record with a fresh iv for every write', async () => {
    const deps = await newDeps();
    const store = await openSealedStore(deps);
    store.set('k', 'v');
    const first = await nextRecord(deps.backing, null);
    store.set('k', 'v');
    const second = await nextRecord(deps.backing, first);
    const a = JSON.parse(first) as { v: number; iv: string; data: string };
    const b = JSON.parse(second) as { v: number; iv: string; data: string };
    expect(a.v).toBe(1);
    expect(atob(a.iv)).toHaveLength(12);
    expect(b.iv).not.toBe(a.iv);
    expect(b.data).not.toBe(a.data);
  });

  it('generates a non-extractable key once and reuses it', async () => {
    const generate = vi.spyOn(subtle, 'generateKey');
    try {
      const deps = await newDeps();
      const save = vi.spyOn(deps.vault, 'save');
      await openSealedStore(deps);
      await openSealedStore(deps);
      expect(generate).toHaveBeenCalledTimes(1);
      expect(save).toHaveBeenCalledTimes(1);
      expect(save.mock.calls[0]![0]).toBe('sealed-store');
      const key = save.mock.calls[0]![1];
      expect(key.extractable).toBe(false);
      expect([...key.usages].sort()).toEqual(['decrypt', 'encrypt']);
      expect(key.algorithm).toMatchObject({ name: 'AES-GCM', length: 256 });
    } finally {
      generate.mockRestore();
    }
  });

  it('rejects when the vault fails', async () => {
    const vault: KeyVault = {
      load: () => Promise.reject(new Error('vault down')),
      save: () => Promise.resolve(),
    };
    await expect(openSealedStore(await newDeps({ vault }))).rejects.toThrow('vault down');
  });

  it('rejects when the key cannot be saved', async () => {
    const vault: KeyVault = {
      load: () => Promise.resolve(null),
      save: () => Promise.reject(new Error('quota')),
    };
    await expect(openSealedStore(await newDeps({ vault }))).rejects.toThrow('quota');
  });

  it('rejects when the key cannot be generated', async () => {
    const broken = {
      generateKey: () => Promise.reject(new Error('no keys')),
    } as unknown as SubtleCrypto;
    await expect(openSealedStore(await newDeps({ subtle: broken }))).rejects.toThrow('no keys');
  });

  describe('a record that cannot be read', () => {
    async function written() {
      const deps = await newDeps();
      const store = await openSealedStore(deps);
      store.set('k', 'v');
      const record = await nextRecord(deps.backing, null);
      return { deps, record };
    }

    it('written under another key starts empty', async () => {
      const { deps } = await written();
      const other = { ...deps, vault: await openKeyVault(new IDBFactory()) };
      expect((await openSealedStore(other)).get('k')).toBeNull();
    });

    it('that is malformed JSON starts empty', async () => {
      const { deps } = await written();
      deps.backing.set(SEALED_RECORD_KEY, '{nope');
      expect((await openSealedStore(deps)).get('k')).toBeNull();
    });

    it('of another version starts empty', async () => {
      const { deps, record } = await written();
      deps.backing.set(SEALED_RECORD_KEY, JSON.stringify({ ...JSON.parse(record), v: 2 }));
      expect((await openSealedStore(deps)).get('k')).toBeNull();
    });

    it('with tampered data starts empty', async () => {
      const { deps, record } = await written();
      const parsed = JSON.parse(record) as { data: string };
      const bytes = Buffer.from(parsed.data, 'base64');
      bytes[0] = bytes[0]! ^ 1;
      deps.backing.set(
        SEALED_RECORD_KEY,
        JSON.stringify({ ...parsed, data: bytes.toString('base64') }),
      );
      expect((await openSealedStore(deps)).get('k')).toBeNull();
    });

    it.each([
      ['without an iv', { v: 1, data: 'AAAA' }],
      ['without data', { v: 1, iv: 'AAAA' }],
    ])('%s starts empty', async (_name, record) => {
      const deps = await newDeps();
      deps.backing.set(SEALED_RECORD_KEY, JSON.stringify(record));
      expect((await openSealedStore(deps)).get('k')).toBeNull();
    });

    it('that holds a non-string value keeps only the strings', async () => {
      const deps = await newDeps();
      const first = await openSealedStore(deps);
      first.set('k', 'v');
      await nextRecord(deps.backing, null);
      // Forge a record with the real key whose content mixes types.
      const forged = await subtle.encrypt(
        { name: 'AES-GCM', iv: new Uint8Array(12) },
        (await deps.vault.load('sealed-store'))!,
        new TextEncoder().encode(JSON.stringify({ good: 'yes', bad: 5 })),
      );
      deps.backing.set(
        SEALED_RECORD_KEY,
        JSON.stringify({
          v: 1,
          iv: btoa(String.fromCharCode(...new Uint8Array(12))),
          data: Buffer.from(forged).toString('base64'),
        }),
      );
      const store = await openSealedStore(deps);
      expect(store.get('good')).toBe('yes');
      expect(store.get('bad')).toBeNull();
    });
  });

  describe('plain copies', () => {
    it('adopts a plain copy, returns it and deletes it only after the write landed', async () => {
      const deps = await newDeps();
      const recordWhenRemoved: Array<string | null> = [];
      const backing = {
        ...deps.backing,
        remove: (key: string) => {
          if (key === 'k') recordWhenRemoved.push(deps.backing.get(SEALED_RECORD_KEY));
          deps.backing.remove(key);
        },
      };
      deps.backing.set('k', 'plain-value');
      const store = await openSealedStore({ ...deps, backing });
      expect(store.get('k')).toBe('plain-value');
      expect(deps.backing.get('k')).toBe('plain-value');
      await vi.waitFor(() => expect(deps.backing.get('k')).toBeNull());
      expect(recordWhenRemoved).toHaveLength(1);
      expect(recordWhenRemoved[0]).not.toBeNull();
      expect(store.get('k')).toBe('plain-value');
      await landed(deps, 'k', 'plain-value');
    });

    it('lets a plain copy win over an older sealed value of the same key', async () => {
      const deps = await newDeps();
      const first = await openSealedStore(deps);
      first.set('k', 'old');
      await nextRecord(deps.backing, null);
      deps.backing.set('k', 'newer');
      expect((await openSealedStore(deps)).get('k')).toBe('newer');
    });

    it('does not read the plain copy again once its removal is pending', async () => {
      const deps = await newDeps();
      const store = await openSealedStore(deps);
      store.set('k', 'mine');
      deps.backing.set('k', 'stale');
      expect(store.get('k')).toBe('mine');
    });

    it('removes the plain copy of a set key once the write landed', async () => {
      const deps = await newDeps();
      deps.backing.set('k', 'plain');
      const store = await openSealedStore(deps);
      store.set('k', 'sealed');
      await vi.waitFor(() => expect(deps.backing.get('k')).toBeNull());
      await landed(deps, 'k', 'sealed');
    });

    it('remove deletes the plain copy at once and the key stays gone after a reopen', async () => {
      const deps = await newDeps();
      const first = await openSealedStore(deps);
      first.set('k', 'v');
      const previous = await nextRecord(deps.backing, null);
      deps.backing.set('k', 'plain');
      const store = await openSealedStore(deps);
      store.remove('k');
      expect(deps.backing.get('k')).toBeNull();
      expect(store.get('k')).toBeNull();
      await nextRecord(deps.backing, previous);
      await landed(deps, 'k', null);
    });

    it('keeps a plain copy marked during a write for the write that covers it', async () => {
      const deps = await newDeps();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      let encrypts = 0;
      const gated = withEncrypt(async (...args) => {
        encrypts += 1;
        if (encrypts === 1) await gate;
        return subtle.encrypt(...args);
      });
      let records = 0;
      const removedAtRecord: Record<string, number> = {};
      const backing: KeyValueStore = {
        get: (key) => deps.backing.get(key),
        set: (key, value) => {
          if (key === SEALED_RECORD_KEY) records += 1;
          deps.backing.set(key, value);
        },
        remove: (key) => {
          removedAtRecord[key] = records;
          deps.backing.remove(key);
        },
      };
      deps.backing.set('a', 'pa');
      deps.backing.set('b', 'pb');
      const store = await openSealedStore({ ...deps, backing, subtle: gated });
      store.get('a');
      await vi.waitFor(() => expect(encrypts).toBe(1));
      store.get('b');
      release();
      await vi.waitFor(() => expect(deps.backing.get('b')).toBeNull());
      expect(removedAtRecord['a']).toBe(1);
      expect(removedAtRecord['b']).toBe(2);
    });
  });

  it('ends with the last state after several sets in a row', async () => {
    const deps = await newDeps();
    const store = await openSealedStore(deps);
    for (const value of ['1', '2', '3', '4', '5']) store.set('k', value);
    store.set('other', 'x');
    await landed(deps, 'k', '5');
    await landed(deps, 'other', 'x');
  });

  describe('a write that fails', () => {
    /** A store holding `a` in a landed record, reopened with writes that can be made to fail. */
    async function sealedA() {
      const deps = await newDeps();
      const seed = await openSealedStore(deps);
      seed.set('a', 'token-a');
      const record = await nextRecord(deps.backing, null);
      let broken = false;
      let failed = 0;
      const refuse = () => {
        failed += 1;
      };
      const backing: KeyValueStore = {
        get: (key) => deps.backing.get(key),
        set: (key, value) => (broken ? refuse() : deps.backing.set(key, value)),
        remove: (key) => deps.backing.remove(key),
      };
      const rejecting = withEncrypt((...args) => {
        if (!broken) return subtle.encrypt(...args);
        refuse();
        return Promise.reject(new Error('no encrypt'));
      });
      return {
        deps,
        record,
        dropsWrites: { ...deps, backing },
        rejectsEncrypt: { ...deps, subtle: rejecting },
        setBroken: (value: boolean) => (broken = value),
        /** Waits until `count` writes failed and their clean-up ran. */
        async failures(count: number) {
          await vi.waitFor(() => expect(failed).toBe(count));
          await new Promise((resolve) => setTimeout(resolve, 0));
        },
      };
    }

    it.each(['dropsWrites', 'rejectsEncrypt'] as const)(
      'keeps the previous record, and the next write tries again (%s)',
      async (how) => {
        const t = await sealedA();
        const store = await openSealedStore(t[how]);
        t.setBroken(true);
        store.set('b', 'token-b');
        await t.failures(1);
        expect(store.get('b')).toBe('token-b');
        expect(t.deps.backing.get(SEALED_RECORD_KEY)).toBe(t.record);
        const reopened = await openSealedStore(t.deps);
        expect(reopened.get('a')).toBe('token-a');
        expect(reopened.get('b')).toBeNull();
        t.setBroken(false);
        store.set('c', 'token-c');
        await landed(t.deps, 'c', 'token-c');
        await landed(t.deps, 'b', 'token-b');
      },
    );

    it('keeps a record that this store wrote itself', async () => {
      const t = await sealedA();
      const store = await openSealedStore(t.dropsWrites);
      store.set('b', 'token-b');
      const own = await nextRecord(t.deps.backing, t.record);
      t.setBroken(true);
      store.set('c', 'token-c');
      await t.failures(1);
      expect(t.deps.backing.get(SEALED_RECORD_KEY)).toBe(own);
    });

    it.each(['dropsWrites', 'rejectsEncrypt'] as const)(
      'removes a record that still holds a removed entry (%s)',
      async (how) => {
        const t = await sealedA();
        const store = await openSealedStore(t[how]);
        t.setBroken(true);
        // A sign-out must not be undone by the next launch.
        store.remove('a');
        await vi.waitFor(() => expect(t.deps.backing.get(SEALED_RECORD_KEY)).toBeNull());
        await landed(t.deps, 'a', null);
      },
    );

    it('removes a record that could not be read when the store opened', async () => {
      const t = await sealedA();
      t.deps.backing.set(SEALED_RECORD_KEY, '{nope');
      const store = await openSealedStore(t.dropsWrites);
      t.setBroken(true);
      store.set('b', 'token-b');
      await vi.waitFor(() => expect(t.deps.backing.get(SEALED_RECORD_KEY)).toBeNull());
    });

    it('removes a record that the failed write damaged', async () => {
      const t = await sealedA();
      const damaging: KeyValueStore = {
        ...t.dropsWrites.backing,
        set: (key, value) => t.deps.backing.set(key, value.slice(0, 20)),
      };
      const store = await openSealedStore({ ...t.deps, backing: damaging });
      store.set('b', 'token-b');
      await vi.waitFor(() => expect(t.deps.backing.get(SEALED_RECORD_KEY)).toBeNull());
    });

    it('keeps a marked plain copy and raises no rejection', async () => {
      const t = await sealedA();
      t.deps.backing.set('k', 'plain');
      const store = await openSealedStore(t.rejectsEncrypt);
      t.setBroken(true);
      expect(store.get('k')).toBe('plain');
      await t.failures(1);
      expect(t.deps.backing.get('k')).toBe('plain');
      // The mark survives: the next write that lands takes the plain copy away.
      t.setBroken(false);
      store.set('other', 'o');
      await vi.waitFor(() => expect(t.deps.backing.get('k')).toBeNull());
      await landed(t.deps, 'k', 'plain');
    });

    it('removes the record and keeps the plain copy when the read-back differs', async () => {
      const deps = await newDeps();
      const dropping: KeyValueStore = {
        get: (key) => (key === SEALED_RECORD_KEY ? 'something else' : deps.backing.get(key)),
        set: (key, value) => deps.backing.set(key, value),
        remove: (key) => deps.backing.remove(key),
      };
      deps.backing.set('k', 'plain');
      const set = vi.spyOn(dropping, 'set');
      const store = await openSealedStore({ ...deps, backing: dropping });
      store.get('k');
      await vi.waitFor(() => expect(set).toHaveBeenCalled());
      await vi.waitFor(() => expect(deps.backing.map.has(SEALED_RECORD_KEY)).toBe(false));
      expect(deps.backing.get('k')).toBe('plain');
    });
  });
});
