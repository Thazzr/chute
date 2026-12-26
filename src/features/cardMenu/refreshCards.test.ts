import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { startRemoval } from '../lists/removals';
import { refreshCards } from './refreshCards';

describe('refreshCards', () => {
  it('has every read that holds cards read again, and leaves the others alone', () => {
    const client = new QueryClient();
    const reads = [
      'home',
      'library',
      'detail',
      'boxset',
      'person',
      'search',
      'progress',
      'recommendations',
      'calendar',
    ];
    const others = ['settings', 'libraries', 'profiles', 'branding'];
    for (const key of [...reads, ...others]) client.setQueryData([key, 'some', 'server'], []);
    void refreshCards(client);
    const stale = client
      .getQueryCache()
      .findAll({ predicate: (query) => query.state.isInvalidated });
    expect(stale.map((query) => query.queryKey[0]).sort()).toEqual([...reads].sort());
  });

  it('leaves out a list that a title is being removed from, until the last removal ends', () => {
    const client = new QueryClient();
    const keys = [['library', 'list', 'favorites'], ['library', 'list', 'watchlist'], ['library']];
    /** The names of what is renewed. */
    const renewed = () => {
      for (const key of keys) client.setQueryData([...key, 'server'], []);
      void refreshCards(client);
      return keys
        .filter((key) => client.getQueryState([...key, 'server'])!.isInvalidated)
        .map((key) => key.at(-1));
    };
    const ends = [startRemoval(client, 'favorites'), startRemoval(client, 'favorites')];
    expect(renewed()).toEqual(['watchlist', 'library']);
    ends[0]!();
    expect(renewed()).toEqual(['watchlist', 'library']);
    ends[1]!();
    expect(renewed()).toEqual(['favorites', 'watchlist', 'library']);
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
