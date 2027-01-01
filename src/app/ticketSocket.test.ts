// The waits between attempts; the rest of it is shown by the sockets that use it.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BASE_URL } from '../test/apiFixtures';
import { signedInSession } from '../test/spoilerFixtures';
import type { SiloContextValue } from './SiloContext';
import { openTicketSocket } from './ticketSocket';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it.each([
  { longestWaitMs: undefined, longest: 30_000 },
  { longestWaitMs: 5000, longest: 5000 },
])('waits up to $longest ms between attempts when told $longestWaitMs', async (given) => {
  // Without the share that chance takes off.
  vi.spyOn(Math, 'random').mockReturnValue(0);
  const attempts: number[] = [];
  const silo = { baseUrl: BASE_URL, session: signedInSession() } as SiloContextValue;
  const socket = openTicketSocket(silo, {
    protocol: 'silo.test',
    longestWaitMs: given.longestWaitMs,
    mint() {
      attempts.push(Date.now());
      return Promise.reject(new Error('unreachable'));
    },
    onMessage() {},
    onState() {},
  });
  await vi.advanceTimersByTimeAsync(200_000);
  socket.stop();
  expect(attempts.at(-1)! - attempts.at(-2)!).toBe(given.longest);
});
