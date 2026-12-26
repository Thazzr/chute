// A server that keeps shuffles, for the library's button and the player's end screen: what plays
// now, what comes next, and a queue of the titles it picks after that.
import { HttpResponse, http } from 'msw';
import type { SetupServer } from 'msw/node';
import type { components } from '../api/generated/schema';
import { BASE_URL, problemResponse } from './apiFixtures';
import { catalogItem } from './flowFixtures';

type S = components['schemas'];

export const film = (id: string, overrides: Partial<S['CatalogItem']> = {}) =>
  catalogItem({ content_id: id, title: `Film ${id}`, ...overrides });

export function shuffleOf(
  current: S['CatalogItem'],
  next: S['CatalogItem'],
  scope: Partial<S['ShuffleScope']> = {},
): S['Shuffle'] {
  return {
    id: 'sh1',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    scope: { kind: 'library', id: 'lib-1', title: 'Films', ...scope },
    current,
    next,
  };
}

export const shuffleCapability = (
  overrides: Partial<S['ShuffleCapability']> = {},
): S['ShuffleCapability'] => ({
  allowed: true,
  revision: 'r1',
  state: 'available',
  scope_kinds: ['library', 'series', 'season', 'library_collection', 'user_collection'],
  ...overrides,
});

export interface ShuffleServer {
  /** What the server holds; a test changes it to move the shuffle behind the app's back. */
  shuffle: S['Shuffle'];
  /** What it picks after `next`, in this order. */
  queue: S['CatalogItem'][];
  /** Every request in order: `POST`, `GET sh1`, `POST sh1/advance m1`, `DELETE sh1`. */
  asked: string[];
  /** The bodies of the starts. */
  starts: unknown[];
  /** The status the next requests fail with; null answers them. */
  failing: number | null;
  /** The next reads take what the server holds now and answer once this settles. */
  held: Promise<void> | null;
}

export function serveShuffle(
  server: SetupServer,
  options: { shuffle?: S['Shuffle']; queue?: S['CatalogItem'][] } = {},
): ShuffleServer {
  const state: ShuffleServer = {
    shuffle: options.shuffle ?? shuffleOf(film('m1'), film('m2')),
    queue: options.queue ?? [film('m3'), film('m4')],
    asked: [],
    starts: [],
    failing: null,
    held: null,
  };
  const answer = (what: string, change: () => void = () => undefined, status = 200) => {
    state.asked.push(what);
    if (state.failing !== null) return problemResponse('failed', state.failing);
    change();
    return HttpResponse.json(state.shuffle, { status });
  };
  const url = `${BASE_URL}/api/v2/shuffles`;
  server.use(
    http.post(url, async ({ request }) => {
      state.starts.push(await request.json());
      return answer('POST', undefined, 201);
    }),
    http.get(`${url}/:id`, async ({ params }) => {
      const response = answer(`GET ${String(params.id)}`);
      await state.held;
      return response;
    }),
    http.post(`${url}/:id/advance`, async ({ request, params }) => {
      const { from_content_id: from } = (await request.json()) as S['AdvanceShuffleRequest'];
      return answer(`POST ${String(params.id)}/advance ${from}`, () => {
        if (from !== state.shuffle.current.content_id) return;
        state.shuffle = {
          ...state.shuffle,
          current: state.shuffle.next,
          next: state.queue.shift() ?? state.shuffle.current,
        };
      });
    }),
    http.post(`${url}/:id/skip`, async ({ request, params }) => {
      const { next_content_id: next } = (await request.json()) as S['SkipShuffleItemRequest'];
      return answer(`POST ${String(params.id)}/skip ${next}`, () => {
        if (next !== state.shuffle.next.content_id) return;
        state.shuffle = { ...state.shuffle, next: state.queue.shift() ?? state.shuffle.next };
      });
    }),
    http.delete(`${url}/:id`, ({ params }) => {
      state.asked.push(`DELETE ${String(params.id)}`);
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return state;
}
