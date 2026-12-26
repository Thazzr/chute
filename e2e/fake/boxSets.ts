import type { FakeOptions } from '../fakeSilo.ts';
import type { Area } from './area.ts';

/** The box set of the "Saga" films. */
export interface BoxSetOptions {
  /**
   * The server has box sets: "Second Title" (m2) is the middle film of the box set "Saga Box Set",
   * whose first film is played; its page and the movie's row read from the same data. With
   * `badges`, the first two films also carry a resolution and a release type, and "Second Title"
   * is watched too.
   */
  boxSet?: boolean;
}

/** The films of the box set, which the search finds too. */
export const sagaFilms = (options: FakeOptions) => {
  // With badges on, the box set's first two films carry a resolution and a release type (a top-left
  // and a bottom-left badge), and the middle one, the film on screen, is also watched.
  const sagaBadges = options.badges
    ? { overlay_summary: { resolution: '2160p', release_type: 'BluRay' } }
    : {};
  return [
    { content_id: 'f1', title: 'Saga One', type: 'movie', year: 2001, played: true, ...sagaBadges },
    {
      content_id: 'm2',
      title: 'Second Title',
      type: 'movie',
      year: 2021,
      played: options.badges === true,
      ...sagaBadges,
    },
    { content_id: 'f3', title: 'Saga Three', type: 'movie', year: 2023, played: false },
  ].map(({ played, ...film }) => ({
    ...film,
    user_state: { in_watchlist: false, is_favorite: false, not_interested: false, played },
  }));
};

export const boxSetsArea: Area = (options) => {
  const saga = {
    id: 'bs1',
    library_id: 'lib-1',
    title: 'Saga Box Set',
    overview: 'Three films of one saga.',
    first_year: 2001,
    last_year: 2023,
    movie_count: 3,
    played_count: 1,
    items: sagaFilms(options),
  };
  return {
    answer({ route, params, send }) {
      if (!options.boxSet) return false;
      switch (route) {
        case 'GET /api/v2/catalog/items/m2/box-set':
          return send(200, { box_set: saga });
        case 'GET /api/v2/catalog/box-sets/bs1':
          return send(200, saga);
        case 'GET /api/v2/catalog/box-sets': {
          const text = (params.get('q') ?? '').toLowerCase();
          const summary = { ...saga, items: undefined };
          return send(200, { items: saga.title.toLowerCase().includes(text) ? [summary] : [] });
        }
        default:
          return false;
      }
    },
  };
};
