import { getPlatform } from '../../platform';

/**
 * What failed unexpectedly on this TV, the newest last. Nothing in the app reads the record yet:
 * until the diagnostics screen (Phase 5) exists it is read through the inspector, from the plain
 * storage. It holds no stack and no address, so it can be shown and passed on as it is.
 */
const RECORD_KEY = 'chute.failures';
const KEPT = 20;
const MESSAGE_LENGTH = 200;

/** `render`: a throw while drawing; the other two are what `window` reports. */
type FailureKind = 'render' | 'error' | 'rejection';

interface Failure {
  /** ISO time. */
  at: string;
  kind: FailureKind;
  version: string;
  name: string;
  message: string;
}

function readRecord(): Failure[] {
  try {
    const parsed: unknown = JSON.parse(getPlatform().storage.get(RECORD_KEY) ?? '[]');
    return Array.isArray(parsed) ? (parsed as Failure[]) : [];
  } catch {
    // A damaged record starts anew.
    return [];
  }
}

/** A message may quote a request: a whole address, or the path of an API call. */
const URLS = /(?:[a-z][\w+.-]*:\/\/|\/api\/)\S*/gi;

/** Keeps a failure and writes it to the console once; `thrown` is whatever was thrown. */
export function recordFailure(kind: FailureKind, thrown: unknown): void {
  const { name, message } =
    thrown instanceof Error ? thrown : { name: typeof thrown, message: String(thrown) };
  const failure: Failure = {
    at: new Date().toISOString(),
    kind,
    version: __APP_VERSION__,
    name,
    message: message.replace(URLS, '<url>').slice(0, MESSAGE_LENGTH),
  };
  console.error(`[failure] ${kind} ${failure.name}: ${failure.message}`);
  // The storage drops what it cannot write, so a full one costs the record and nothing else.
  getPlatform().storage.set(RECORD_KEY, JSON.stringify([...readRecord(), failure].slice(-KEPT)));
}

/** Records what fails outside of drawing: event handlers, timers, promises nobody waited for. */
export function recordWindowFailures(): void {
  window.addEventListener('error', (e) => recordFailure('error', e.error ?? e.message));
  window.addEventListener('unhandledrejection', (e) => recordFailure('rejection', e.reason));
}
