import type { NetworkTransport } from '../types';
import { lunaCall } from './luna';

/** The one connection manager call LG's permission table lists (group `network.query`). */
const CONNECTION_STATUS = 'luna://com.palm.connectionmanager/getStatus';

/** True when `answer[name].state` is "connected". Nothing else of the answer is looked at. */
function connected(answer: unknown, name: 'wired' | 'wifi'): boolean {
  const entry = (answer as Record<string, unknown>)[name];
  return (
    typeof entry === 'object' &&
    entry !== null &&
    (entry as Record<string, unknown>).state === 'connected'
  );
}

/**
 * How the TV is connected: the cable wins when both are up. The answer also holds the network's
 * name and addresses, so only the two `state` fields are read, and nothing of it is kept. A call
 * that fails, is refused or times out reads as 'other', never as an error.
 */
export async function readNetworkTransport(): Promise<NetworkTransport> {
  try {
    const answer = await lunaCall<unknown>(CONNECTION_STATUS, {});
    if (connected(answer, 'wired')) return 'ethernet';
    return connected(answer, 'wifi') ? 'wifi' : 'other';
  } catch {
    return 'other';
  }
}
