import { QueryClient } from '@tanstack/react-query';

/**
 * How long what a screen read stays in memory after the screen is gone. Only the top screen of the
 * stack is mounted, so a film leaves Home and the title page unobserved: with the library's five
 * minutes they would show their skeletons again on Back. Six hours outlast any film and still
 * bound the memory, because a TV app can stay open for weeks. A screen that mounts shows what it
 * has and reads again in the background (`staleTime` stays 0).
 */
export const SCREEN_CACHE_MS = 6 * 60 * 60 * 1000;

/** The app's query client. A query that sets its own `gcTime` keeps it. */
export function createQueryClient(): QueryClient {
  // TV defaults: one retry, and no refetch when the window regains focus (the remote has no tabs).
  return new QueryClient({
    defaultOptions: {
      queries: { retry: 1, refetchOnWindowFocus: false, gcTime: SCREEN_CACHE_MS },
    },
  });
}
