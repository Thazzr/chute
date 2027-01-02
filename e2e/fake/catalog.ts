import type { Area } from './area.ts';
import { sagaFilms } from './boxSets.ts';
import { asCard, MOVIES, type FakeTitle } from './titles.ts';

/** The catalog's lists: Browse with its facets and letters, the text search, a person's credits and a row's full list. */
export interface CatalogOptions {
  /**
   * Thirty more films, "Saga Crowd 01" to "Saga Crowd 30": the Movies library lists them after its
   * six (a grid of six rows, which scrolls) and a search for "sag" finds them too.
   */
  crowded?: boolean;
  /** Extra genres ("Genre 01", ...) after Action and Drama: a facet list longer than its panel. */
  genres?: number;
  /** An older server: the watch-state rules answer 422 (the Status section then stays out). */
  noWatchRules?: boolean;
}

// The Browse view: the fake server sorts, filters by genre, and lists the letters the way Silo does.
interface FakeRule {
  field: string;
  op: string;
  value: unknown;
}
type FakeGroup = { match: string; rules: FakeRule[] };

/** The titles that satisfy the genre and watched rules of the groups (the rules these flows send). */
function filterTitles(groups: FakeGroup[]): FakeTitle[] {
  const matches = (rule: FakeRule, movie: FakeTitle) =>
    (rule.field === 'genre' && rule.value === movie.genre) ||
    (rule.field === 'watched' && rule.value === movie.watched);
  return MOVIES.filter((movie) =>
    groups.every((group) => group.rules.some((rule) => matches(rule, movie))),
  );
}

function browseTitles(params: URLSearchParams): FakeTitle[] {
  const groups = JSON.parse(params.get('groups') ?? '[]') as FakeGroup[];
  const sort = params.get('sort') ?? 'title';
  const field = sort.replace(/^-/, '') === 'year' ? 'year' : 'title';
  const direction = sort.startsWith('-') ? -1 : 1;
  const ratings = params.getAll('content_rating');
  return filterTitles(groups)
    .filter((movie) => ratings.length === 0 || ratings.includes(movie.rating))
    .sort((a, b) =>
      field === 'year' ? (a.year - b.year) * direction : a.title.localeCompare(b.title) * direction,
    );
}

export const catalogArea: Area = (options) => {
  const crowd = options.crowded
    ? Array.from({ length: 30 }, (_, i) => ({
        content_id: `c${i + 1}`,
        title: `Saga Crowd ${String(i + 1).padStart(2, '0')}`,
        type: 'movie',
        year: 2000,
      }))
    : [];
  const genreNames = [
    'Action',
    'Drama',
    ...Array.from(
      { length: options.genres ?? 0 },
      (_, i) => `Genre ${String(i + 1).padStart(2, '0')}`,
    ),
  ];
  return {
    answer({ route, params, body, send }) {
      switch (route) {
        case 'GET /api/v2/catalog':
          // A text search: the titles that contain the text, "Saga One" and "Saga Three" for "sag".
          if (params.has('q')) {
            const text = (params.get('q') ?? '').toLowerCase();
            const found = [
              { content_id: 's1', title: 'A Show', type: 'series', year: 2020 },
              ...MOVIES.map((movie) => asCard(movie)),
              ...sagaFilms(options).map((film) => ({
                content_id: film.content_id,
                title: film.title,
                type: film.type,
                year: film.year,
              })),
              ...crowd,
            ]
              .filter((card) => card.title.toLowerCase().includes(text))
              .filter(
                (card, i, all) => all.findIndex((c) => c.content_id === card.content_id) === i,
              );
            return send(200, {
              items: found,
              total: found.length,
              total_exact: true,
              window_cursor: 'w',
              page: { has_more: false },
            });
          }
          // A person's credits: newest first; "video" is movies and series together.
          if (params.get('source') === 'person') {
            const credit = (id: string, title: string, type: string, year: number) => ({
              content_id: id,
              title,
              type,
              year,
            });
            const movies = [
              credit('m1', 'First Title', 'movie', 2022),
              credit('m2', 'Second Title', 'movie', 2021),
            ];
            const series = [credit('s1', 'A Show', 'series', 2020)];
            const kind = params.get('type');
            const items =
              kind === 'movie' ? movies : kind === 'series' ? series : [...movies, ...series];
            return send(200, {
              items: items.slice(0, Number(params.get('limit') ?? 50)),
              total: items.length,
              total_exact: true,
              page: { has_more: false },
            });
          }
          // A row's full list (Explore all) comes through the catalog with source=section.
          if (params.get('source') === 'section') {
            return send(200, {
              items: [
                { content_id: 'm1', title: 'First Title', type: 'movie', year: 2019 },
                { content_id: 'm3', title: 'Third Title', type: 'movie', year: 2020 },
                { content_id: 'm4', title: 'Fourth Title', type: 'movie', year: 2021 },
              ],
              total: 3,
              total_exact: true,
              page: { has_more: false },
            });
          }
          if (params.get('library_id') === 'lib-1') {
            if (options.noWatchRules && (params.get('groups') ?? '').includes('"watched"'))
              return send(422, { type: 'about:blank', title: 'Unprocessable', status: 422 });
            const items = [
              ...browseTitles(params).map((movie) => asCard(movie, options.badges)),
              ...crowd,
            ];
            return send(200, {
              items,
              total: items.length,
              total_exact: true,
              window_cursor: 'w',
              page: { has_more: false },
            });
          }
          return send(200, {
            items: [
              { content_id: 'm1', title: 'First Title', type: 'movie', year: 2019 },
              { content_id: 'm2', title: 'Second Title', type: 'movie', year: 2021 },
            ],
            total: 2,
            total_exact: true,
          });
        case 'GET /api/v2/catalog/search/capabilities':
          return send(200, {
            allowed: true,
            revision: 'r',
            state: 'available',
            extended_query_rules: true,
            item_collections: true,
            ...(options.boxSet ? { box_sets: true, people_media_scope: true } : {}),
          });
        case 'GET /api/v2/catalog/filters':
          return send(200, {
            genres: genreNames,
            studios: [],
            networks: [],
            countries: [],
            original_languages: [],
            content_ratings: ['FSK 12', 'FSK 16', 'FSK 18'],
            authors: [],
            narrators: [],
            series: [],
          });
        case 'POST /api/v2/catalog/letters': {
          const { groups = [] } = JSON.parse(body || '{}') as { groups?: FakeGroup[] };
          const counts = new Map<string, number>();
          const matching = filterTitles(groups);
          for (const movie of matching) {
            const letter = movie.title[0]!.toUpperCase();
            counts.set(letter, (counts.get(letter) ?? 0) + 1);
          }
          // One block per letter, in title order; a block starts after the titles before it.
          let position = 0;
          const runs = [...counts.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([letter, count]) => {
              const run = { letter, count, position };
              position += count;
              return run;
            });
          return send(200, {
            total: matching.length,
            letters: runs,
            runs: runs.map(({ letter, position: start }) => ({ letter, position: start })),
          });
        }
        default:
          return false;
      }
    },
  };
};
