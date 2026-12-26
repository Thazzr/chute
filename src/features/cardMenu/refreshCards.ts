import type { QueryClient } from '@tanstack/react-query';
import { notLosingTitles } from '../lists/removals';

/**
 * The first part of the keys of every read that holds cards or a title's state: Home's rows and
 * their full lists, a library's rows, Browse list and collections, the detail page with its rows
 * (the end screen's cards are read as items too), a box set, a person's titles, the search results,
 * the list of what is in progress, the For You page with its rows' full lists and the calendar.
 */
const CARD_READS = [
  'home',
  'library',
  'boxset',
  'person',
  'search',
  'progress',
  'recommendations',
  'calendar',
] as const;

/**
 * After a change to a title: everything that shows cards is read again, what is on screen now and
 * the rest the next time it shows. Resolves when the detail page shows the new state; the lists are
 * not waited for. A list that a title is still being removed from is left out: the last removal that
 * ends renews it.
 */
export function refreshCards(queryClient: QueryClient): Promise<void> {
  const predicate = notLosingTitles(queryClient);
  for (const read of CARD_READS) {
    void queryClient.invalidateQueries({ queryKey: [read], predicate });
  }
  return queryClient.invalidateQueries({ queryKey: ['detail'] });
}
