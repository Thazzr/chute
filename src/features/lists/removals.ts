// The removals from the viewer's own lists that are on their way. The server's answer still holds a
// title until its removal is through, so a list with one running is not read again: its card, which
// is off the screen already, would come back.
import type { Query, QueryClient } from '@tanstack/react-query';
import type { PersonalList } from './lists';

/**
 * Every read of one list, whatever its sort and type. Under `library`, so what drops or renews the
 * library's reads (another profile, a change to a title) does the same to these.
 */
export const listKey = (list: PersonalList) => ['library', 'list', list];

/** The list of each running removal, next to the query cache whose reads wait for it. */
const running = new WeakMap<QueryClient, readonly PersonalList[]>();

/** Notes a removal; the returned function says that it has ended. */
export function startRemoval(queryClient: QueryClient, list: PersonalList): () => void {
  running.set(queryClient, [...(running.get(queryClient) ?? []), list]);
  return () => {
    const left = [...running.get(queryClient)!];
    left.splice(left.indexOf(list), 1);
    running.set(queryClient, left);
  };
}

/** For what renews reads: false for the reads of a list that a title is being removed from. */
export function notLosingTitles(queryClient: QueryClient): (query: Query) => boolean {
  const keys = (running.get(queryClient) ?? []).map(listKey);
  return ({ queryKey }) => !keys.some((key) => key.every((part, i) => part === queryKey[i]));
}
