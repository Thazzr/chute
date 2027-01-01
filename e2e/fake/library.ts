import type { Area } from './area.ts';
import { asCard, collectionSection, featuredSection, MOVIES } from './titles.ts';

/** The library list, and the Recommended and Collections views of the Movies and Series tabs. */
export interface LibraryOptions {
  /** Adds a series library with a collection to the library list (the Series tab then has content). */
  seriesLibrary?: boolean;
  /**
   * The server speaks the settings contract and has three libraries: "Movies" (1) and "More
   * Movies" (2) hold movies, "Shows" (3) holds series. The libraries the profile hid
   * (`ui.disabled_library_ids`) are left out of the list unless it asks for `include_hidden`, and
   * the two list settings and the Home preferences hold what was written to them. The library
   * pages of 1 and 2 answer like the first library's, those of 3 like the series library's.
   */
  homeLibraries?: boolean;
  /** The library list goes on with five libraries whose names are long. */
  manyLibraries?: boolean;
  /** How many rows the Movies library's Recommended view answers (one, "Recommended for You", by default). */
  movieRows?: number;
  /** How many collections the series library lists (one, "Space Saga", by default). */
  collections?: number;
}

export const libraryArea: Area = (options, { profileSettings, arranged }) => ({
  answer({ route, path, params, send }) {
    // The libraries of `homeLibraries` have numeric ids, as the real server's do.
    const known = options.homeLibraries
      ? route.replace(
          / \/api\/v2\/library\/([123])\//,
          (_match, id: string) => ` /api/v2/library/lib-${id === '3' ? 2 : 1}/`,
        )
      : route;
    const shown = <S extends { id: string }>(sections: S[]) =>
      arranged?.shown(path.split('/')[4]!, sections) ?? sections;
    // Any row can be the banner once a profile has chosen it.
    const banner = /^GET \/api\/v2\/library\/lib-1\/sections\/([\w-]+)\/items$/.exec(known);
    if (banner) return send(200, featuredSection(banner[1]!));
    switch (known) {
      case 'GET /api/v2/user/libraries': {
        if (options.homeLibraries) {
          const hidden = (profileSettings.get('ui.disabled_library_ids') ?? []) as number[];
          const all = [
            { id: '1', name: 'Movies', type: 'movies' },
            { id: '2', name: 'More Movies', type: 'movies' },
            { id: '3', name: 'Shows', type: 'series' },
          ];
          return send(200, {
            items:
              params.get('include_hidden') === 'true'
                ? all
                : all.filter((library) => !hidden.includes(Number(library.id))),
          });
        }
        return send(200, {
          items: [
            { id: 'lib-1', name: 'Movies', type: 'movies' },
            ...(options.seriesLibrary ? [{ id: 'lib-2', name: 'Shows', type: 'series' }] : []),
            ...(options.manyLibraries
              ? [
                  'Documentaries and Reports',
                  'Cartoons for the Youngest',
                  'Series in the Original Language',
                  'Concerts and Recordings',
                  'Films of the National Archive',
                ].map((name, i) => ({ id: `lib-long-${i}`, name, type: 'mixed' }))
              : []),
          ],
        });
      }
      case 'GET /api/v2/library/lib-1/sections':
        return send(200, {
          sections: shown([
            ...(options.featured ? [featuredSection('lib-trending')] : []),
            {
              id: 'rec',
              section_type: 'recently_added',
              title: 'Recommended for You',
              title_key: 'home.section.recommendedForYou',
              featured: false,
              item_limit: 20,
              is_custom: false,
              customized: false,
              total_count: 2,
              items: MOVIES.slice(0, 2).map((movie) => asCard(movie)),
            },
            ...Array.from({ length: (options.movieRows ?? 1) - 1 }, (_, i) => ({
              id: `rec${i + 2}`,
              section_type: 'recently_added',
              title: `More ${i + 2}`,
              featured: false,
              item_limit: 20,
              is_custom: false,
              customized: false,
              total_count: 2,
              items: MOVIES.slice(0, 2).map((movie) => asCard(movie)),
            })),
          ]),
        });
      case 'GET /api/v2/library/lib-2/sections':
        return send(200, { sections: shown(options.collectionRow ? [collectionSection()] : []) });
      case 'GET /api/v2/library/lib-2/collections': {
        const cards = Array.from({ length: options.collections ?? 1 }, (_, i) => ({
          id: `c${i + 1}`,
          title: i === 0 ? 'Space Saga' : `Collection ${i + 1}`,
          poster_url: '',
          item_count: 1,
          poster_is_collage: false,
          featured: false,
        }));
        return send(200, {
          library_id: 'lib-2',
          collections: options.tall
            ? [
                {
                  id: 'c1',
                  description: 'Every story of the saga, in the order it was told. '.repeat(8),
                },
              ]
            : [],
          groups: [
            {
              id: 'g1',
              name: 'Franchises',
              kind: 'server',
              sort_mode: 'manual',
              sort_order: 0,
              collections: cards,
            },
          ],
        });
      }
      case 'GET /api/v2/library/lib-2/collections/c1/items':
        return send(200, {
          items: [{ content_id: 's1', title: 'A Show', type: 'series', year: 2020 }],
          page: { has_more: false },
        });
      default:
        return false;
    }
  },
});
