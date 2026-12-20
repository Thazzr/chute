import type { KeyValueStore } from '../types';
import type { KeyVault } from './keyVault';

/** The one backing key that holds every entry, encrypted. */
export const SEALED_RECORD_KEY = 'silo-tv.sealed.v1';

const VAULT_KEY_ID = 'sealed-store';
const IV_LENGTH = 12;

export interface SealedStoreDeps {
  /** Where the encrypted record is persisted; plain copies of earlier versions may still be here. */
  backing: KeyValueStore;
  subtle: SubtleCrypto;
  randomBytes: (length: number) => Uint8Array;
  vault: KeyVault;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}

async function obtainKey(deps: SealedStoreDeps): Promise<CryptoKey> {
  const existing = await deps.vault.load(VAULT_KEY_ID);
  if (existing) return existing;
  const key = await deps.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  await deps.vault.save(VAULT_KEY_ID, key);
  return key;
}

/** The entries of the stored record; anything that does not read back cleanly means "empty". */
async function readRecord(deps: SealedStoreDeps, key: CryptoKey): Promise<Map<string, string>> {
  try {
    const raw = deps.backing.get(SEALED_RECORD_KEY);
    // Narrows for JSON.parse; a fresh install has no record.
    if (raw === null) return new Map();
    // The shape is claimed, not checked: a wrong one fails below and reads as empty.
    const record = JSON.parse(raw) as { v?: unknown; iv: string; data: string };
    if (record.v !== 1) return new Map();
    const plain = await deps.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(record.iv) as BufferSource },
      key,
      fromBase64(record.data) as BufferSource,
    );
    const parsed = JSON.parse(new TextDecoder().decode(plain)) as Record<string, unknown>;
    const entries = new Map<string, string>();
    for (const [name, value] of Object.entries(parsed)) {
      if (typeof value === 'string') entries.set(name, value);
    }
    return entries;
  } catch {
    return new Map();
  }
}

/**
 * A key-value store that keeps its content in memory and persists all of it as one AES-GCM
 * encrypted record in `backing`. Reads and writes stay synchronous; the encrypted write follows
 * in the background. Plain entries of the same key in `backing` (from before the store existed)
 * are adopted, and their plain copy is deleted once the encrypted record has landed.
 *
 * Rejects when the key cannot be obtained. Afterwards the store never throws.
 */
export async function openSealedStore(deps: SealedStoreDeps): Promise<KeyValueStore> {
  const key = await obtainKey(deps);
  const entries = await readRecord(deps, key);
  // Keys whose plain copy in `backing` waits for the next landed write to be deleted.
  const plainCopies = new Set<string>();
  let queue: Promise<void> = Promise.resolve();

  async function write(): Promise<void> {
    const snapshot = Object.fromEntries(entries);
    const covered = [...plainCopies];
    try {
      const iv = deps.randomBytes(IV_LENGTH);
      const data = await deps.subtle.encrypt(
        { name: 'AES-GCM', iv: iv as BufferSource },
        key,
        new TextEncoder().encode(JSON.stringify(snapshot)),
      );
      const record = JSON.stringify({
        v: 1,
        iv: toBase64(iv),
        data: toBase64(new Uint8Array(data)),
      });
      deps.backing.set(SEALED_RECORD_KEY, record);
      // A write counts only when it reads back: a full or blocked storage drops it silently.
      if (deps.backing.get(SEALED_RECORD_KEY) !== record) throw new Error('write did not land');
      for (const name of covered) {
        deps.backing.remove(name);
        plainCopies.delete(name);
      }
    } catch {
      // No stale record may outlive a failed write; the plain copies stay as the only copy.
      deps.backing.remove(SEALED_RECORD_KEY);
    }
  }

  function queueWrite(): void {
    queue = queue.then(write);
  }

  return {
    get(name) {
      if (!plainCopies.has(name)) {
        const plain = deps.backing.get(name);
        if (plain !== null) {
          entries.set(name, plain);
          plainCopies.add(name);
          queueWrite();
        }
      }
      return entries.get(name) ?? null;
    },
    set(name, value) {
      entries.set(name, value);
      plainCopies.add(name);
      queueWrite();
    },
    remove(name) {
      entries.delete(name);
      deps.backing.remove(name);
      queueWrite();
    },
  };
}
