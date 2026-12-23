import type { QueryClient } from '@tanstack/react-query';

/**
 * The first part of the keys of every read that holds cards or a title's state: Home's rows and
 * their full lists, a library's rows, Browse list and collections, the detail page with its rows
 * (the end screen's cards are read as items too), a box set, a person's titles, the search results
 * and the list of what is in progress.
 */
const CARD_READS = ['home', 'library', 'boxset', 'person', 'search', 'progress'] as const;

/**
 * After a change to a title: everything that shows cards is read again, what is on screen now and
 * the rest the next time it shows. Resolves when the detail page shows the new state; the lists are
 * not waited for.
 */
export function refreshCards(queryClient: QueryClient): Promise<void> {
  for (const read of CARD_READS) void queryClient.invalidateQueries({ queryKey: [read] });
  return queryClient.invalidateQueries({ queryKey: ['detail'] });
}
