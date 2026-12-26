import type { Area } from './area.ts';
import { asCard, MOVIES } from './titles.ts';

/** The shuffles, which the server keeps: what plays now and what comes next. */
export interface ShuffleOptions {
  /**
   * The server can shuffle whatever scope it is asked for. Its picks are always the same: "Fourth
   * Title", "Seventh Title", "Second Title" (which is half watched), an episode of "A Show" with
   * the tallest texts, and from there the first ones again.
   */
  shuffle?: boolean;
}

const film = (id: string) => ({
  ...asCard(MOVIES.find((movie) => movie.id === id)!),
  genres: [],
  status: 'matched',
  backdrop_url: '/img/bd-card.svg',
  release_date: '2021-05-04',
  runtime: 90,
  overview: 'A film the shuffle has picked.',
});

const PICKS = [
  film('m4'),
  film('m5'),
  film('m2'),
  {
    content_id: 'e12',
    title: 'The Long Night of the Patrol Car That Never Came Back From the Old Harbour Road',
    type: 'episode',
    genres: [],
    status: 'matched',
    series_id: 's1',
    series_title: 'A Show',
    season_number: 1,
    episode_number: 2,
    poster_url: '/img/bd-bright.svg',
    air_date: '2026-01-01',
    runtime: 128,
    overview:
      'A long overview that needs more than the two lines the column gives it, because a patrol car does not come back and nobody at the station can say where it was last seen that night.',
  },
];

const SCOPE_TITLES: Record<string, string> = {
  'lib-1': 'Movies',
  c1: 'Space Saga',
  s1: 'A Show',
  'season-1': 'A Show, Season 1',
};

export const shuffleArea: Area = (options) => {
  let scope = { kind: '', id: '' };
  let current = 0;
  let next = 1;
  const shuffle = () => ({
    id: 'sh1',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    scope: { ...scope, title: SCOPE_TITLES[scope.id] },
    current: PICKS[current % PICKS.length],
    next: PICKS[next % PICKS.length],
  });
  return {
    recordedBodies: /^\/api\/v2\/shuffles/,
    answer({ route, body, send, sendNothing }) {
      if (!options.shuffle) return false;
      switch (route) {
        case 'GET /api/v2/shuffles/capabilities':
          return send(200, {
            allowed: true,
            revision: 'r',
            state: 'available',
            scope_kinds: ['library', 'series', 'season', 'library_collection', 'user_collection'],
          });
        case 'POST /api/v2/shuffles':
          scope = (JSON.parse(body) as { scope: typeof scope }).scope;
          current = 0;
          next = 1;
          return send(201, shuffle());
        case 'GET /api/v2/shuffles/sh1':
          return send(200, shuffle());
        case 'POST /api/v2/shuffles/sh1/advance':
          if (body.includes(`"${shuffle().current!.content_id}"`)) {
            current = next;
            next += 1;
          }
          return send(200, shuffle());
        case 'POST /api/v2/shuffles/sh1/skip':
          if (body.includes(`"${shuffle().next!.content_id}"`)) next += 1;
          return send(200, shuffle());
        case 'DELETE /api/v2/shuffles/sh1':
          return sendNothing();
        default:
          return false;
      }
    },
  };
};
