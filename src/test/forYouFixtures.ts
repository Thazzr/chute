// Typed fixtures and an MSW harness for the For You page and the full lists of its rows.
import { HttpResponse, http } from 'msw';
import type { SetupServer } from 'msw/node';
import type { components } from '../api/generated/schema';
import { BASE_URL, problem } from './apiFixtures';
import { catalogItem } from './flowFixtures';

type S = components['schemas'];

/** A row with `count` movies called "<type> 1" and so on. */
export function recommendationRow(
  type: string,
  count = 2,
  overrides: Partial<S['RecommendationRow']> = {},
): S['RecommendationRow'] {
  return {
    type,
    title: `Row ${type}`,
    items: Array.from({ length: count }, (_, i) =>
      catalogItem({ content_id: `${type}-${i + 1}`, title: `${type} ${i + 1}` }),
    ),
    ...overrides,
  };
}

export const tasteProfile = (overrides: Partial<S['TasteProfile']> = {}): S['TasteProfile'] => ({
  top_genres: ['Crime', 'Drama'],
  favorite_directors: ['Ann Example'],
  signal_counts: {},
  ...overrides,
});

/** A number is the status of a refusal. */
const answer = (body: object | number) =>
  typeof body === 'number'
    ? HttpResponse.json(problem('refused', body), {
        status: body,
        headers: { 'Content-Type': 'application/problem+json' },
      })
    : HttpResponse.json(body);

/** Registers the reads of the For You page and returns the ones the app made, taste aside. */
export function serveForYou(
  server: SetupServer,
  options: {
    rows?: S['RecommendationRow'][] | number;
    taste?: S['TasteProfile'] | number;
    /** The full list of every row; an empty one unless given. */
    section?: S['RecommendationRow'] | number;
  } = {},
) {
  const { rows = [recommendationRow('popular')], taste = tasteProfile() } = options;
  const calls: { path: string; query: Record<string, string>; profile: string | null }[] = [];
  const read = (path: string, body: object | number) =>
    http.get(`${BASE_URL}/api/v2/recommendations/${path}`, ({ request }) => {
      const url = new URL(request.url);
      calls.push({
        path: url.pathname,
        query: Object.fromEntries(url.searchParams),
        profile: request.headers.get('X-Profile-Id'),
      });
      return answer(body);
    });
  server.use(
    read('discover', typeof rows === 'number' ? rows : { items: rows }),
    read('section/:kind', options.section ?? recommendationRow('popular', 0)),
    http.get(`${BASE_URL}/api/v2/recommendations/taste-profile`, () => answer(taste)),
  );
  return calls;
}
