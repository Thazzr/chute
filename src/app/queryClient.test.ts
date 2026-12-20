import { QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient, SCREEN_CACHE_MS } from './queryClient';

const HOUR_MS = 60 * 60 * 1000;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** Reads a query through an observer, then leaves it: the state of a screen that was closed. */
async function readAndLeave(client: ReturnType<typeof createQueryClient>, options = {}) {
  const key = ['screen'];
  const observer = new QueryObserver(client, { queryKey: key, queryFn: () => 'rows', ...options });
  const stop = observer.subscribe(() => undefined);
  await vi.advanceTimersByTimeAsync(0);
  stop();
  return key;
}

describe('createQueryClient', () => {
  it('keeps what a screen read for hours after the screen is gone', async () => {
    const client = createQueryClient();
    const key = await readAndLeave(client);
    await vi.advanceTimersByTimeAsync(3 * HOUR_MS);
    expect(client.getQueryData(key)).toBe('rows');
  });

  it('lets it go after six hours, so a TV app left open for weeks does not grow', async () => {
    const client = createQueryClient();
    const key = await readAndLeave(client);
    await vi.advanceTimersByTimeAsync(6 * HOUR_MS - 60_000);
    expect(client.getQueryData(key)).toBe('rows');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(client.getQueryData(key)).toBeUndefined();
    expect(SCREEN_CACHE_MS).toBe(6 * HOUR_MS);
  });

  it('lets a query keep its own cache time', async () => {
    const client = createQueryClient();
    const key = await readAndLeave(client, { gcTime: 1000 });
    await vi.advanceTimersByTimeAsync(1001);
    expect(client.getQueryData(key)).toBeUndefined();
  });

  it('keeps the TV defaults: one retry and no refetch on window focus', () => {
    const { queries } = createQueryClient().getDefaultOptions();
    expect(queries?.retry).toBe(1);
    expect(queries?.refetchOnWindowFocus).toBe(false);
  });
});
