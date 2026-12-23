import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { refreshCards } from './refreshCards';

describe('refreshCards', () => {
  it('has every read that holds cards read again, and leaves the others alone', () => {
    const client = new QueryClient();
    const reads = ['home', 'library', 'detail', 'boxset', 'person', 'search', 'progress'];
    const others = ['settings', 'libraries', 'profiles', 'branding'];
    for (const key of [...reads, ...others]) client.setQueryData([key, 'some', 'server'], []);
    void refreshCards(client);
    const stale = client
      .getQueryCache()
      .findAll({ predicate: (query) => query.state.isInvalidated });
    expect(stale.map((query) => query.queryKey[0]).sort()).toEqual([...reads].sort());
  });

  it('resolves once the detail page has its new state, without waiting for the lists', async () => {
    const client = new QueryClient();
    let version = 0;
    const observe = (key: string, queryFn: () => Promise<number>) =>
      new QueryObserver(client, {
        queryKey: [key],
        queryFn,
        initialData: 0,
        staleTime: Infinity,
      }).subscribe(() => undefined);
    const stop = [
      observe('detail', () => Promise.resolve((version += 1))),
      observe('home', () => new Promise<number>(() => undefined)),
    ];
    await refreshCards(client);
    expect(client.getQueryData(['detail'])).toBe(1);
    expect(client.getQueryState(['home'])?.fetchStatus).toBe('fetching');
    stop.forEach((unsubscribe) => unsubscribe());
  });
});
