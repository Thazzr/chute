import type { Area } from './area.ts';
import { collectionSection, featuredSection, FULL_BADGES } from './titles.ts';

/** Home's sections, and what its cards write. */
export interface HomeOptions {
  /** Puts a series ("A Show") first in the Recently Added row. */
  series?: boolean;
  /** Adds a watched episode that is being watched again (position 600 s of 2700 s) to Continue Watching. */
  rewatch?: boolean;
  /** "Weiterschauen" holds 25 more titles ("Extra 1" to "Extra 25"): the row reaches past the screen's right edge. */
  longRow?: boolean;
  /**
   * Home's movies (and the `rewatch` episode) carry the profile's state and what removing them from
   * Continue Watching needs, and the server remembers which of them were marked watched or removed;
   * the same for the watched state of the series' episodes.
   */
  cardStates?: boolean;
  /**
   * Home and the Movies library have a featured section ("Trending", three slides: the first three
   * titles), which is the hero carousel; it is read on its own, like the web does.
   */
  featured?: boolean;
  /**
   * Continue Watching's "Second Title" card has a small backdrop of its own (`/img/bd-card.svg`),
   * and its item read the full one (`/img/bd-bright.svg`): the hero's card mode lays the second
   * over the first.
   */
  heroArt?: boolean;
  /**
   * Serves the recipe gallery with these section types marked avoid_duplicates, and Recently Added
   * repeats "Second Title", the card Continue Watching shows above it.
   */
  avoidDuplicates?: string[];
  /**
   * Home and the Shows library end with a row of two collections: the library's "Space Saga" and the
   * personal "Rainy Days".
   */
  collectionRow?: boolean;
  /**
   * The server lets the profile arrange the rows of Home and the libraries (see `homeRows.ts`): what
   * it saves decides which sections these answer, in which order, and which of them is the banner.
   */
  arrangeRows?: boolean;
  /** The home capabilities request never gets an answer (the real server sometimes takes minutes). */
  homeCapabilitiesNeverAnswer?: boolean;
}

export const homeArea: Area = (options, { watched, arranged }) => {
  const dismissed = new Set<string>();
  const shown = <S extends { id: string }>(sections: S[]) =>
    arranged?.shown('home', sections) ?? sections;
  /** What the profile has done with a movie of Home. */
  const cardState = (id: string) =>
    options.cardStates
      ? {
          user_state: {
            in_watchlist: false,
            is_favorite: false,
            not_interested: false,
            played: watched.has(id),
          },
        }
      : {};
  return {
    recordedBodies: /^\/api\/v2\/profile\/sections$/,
    answer(request) {
      const { method, path, route, send, sendNothing } = request;
      if (arranged?.answer(request)) return true;
      const cardWrite = /^\/api\/v2\/(?:watched|home\/dismissals\/continue_watching)\/(\w+)$/.exec(
        path,
      );
      if (options.cardStates && cardWrite && method !== 'GET') {
        const list = path.includes('/dismissals/') ? dismissed : watched;
        if (method === 'DELETE') list.delete(cardWrite[1]!);
        else list.add(cardWrite[1]!);
        return sendNothing();
      }
      switch (route) {
        case 'GET /api/v2/sections/recipes':
          if (!options.avoidDuplicates) return send(404, { title: 'not found', status: 404 });
          return send(200, {
            categories: [
              {
                category: 'personal',
                recipes: options.avoidDuplicates.map((type) => ({
                  admin_only: false,
                  avoid_duplicates: true,
                  category: 'personal',
                  presets: [],
                  supports_rotation: false,
                  type,
                })),
              },
            ],
          });
        case 'GET /api/v2/home/capabilities':
          // The request just hangs, like the player's media stream.
          if (options.homeCapabilitiesNeverAnswer) return true;
          return send(200, {
            state: 'available',
            allowed: true,
            revision: 'r',
            section_item_limit_max: 100,
            row_item_limit_max: 100,
          });
        case 'GET /api/v2/home/sections/trending/items':
          return send(200, featuredSection('trending'));
        // Only the order of the sections is read from the layout.
        case 'GET /api/v2/home/layout':
        case 'GET /api/v2/home/sections':
          return send(200, {
            sections: shown([
              ...(options.featured ? [featuredSection('trending')] : []),
              {
                id: 'continue_watching',
                section_type: 'continue_watching',
                title: 'Continue Watching',
                title_key: 'home.section.continueWatching',
                items: [
                  {
                    content_id: 'm2',
                    title: 'Second Title',
                    type: 'movie',
                    position_seconds: 1350,
                    duration_seconds: 5400,
                    item_source: 'in_progress',
                    overview: 'The second title, half way through.',
                    ...(options.cardStates
                      ? { progress_updated_at: '2026-01-02T03:04:05.000Z', ...cardState('m2') }
                      : {}),
                    ...(options.heroArt ? { backdrop_url: '/img/bd-card.svg' } : {}),
                    ...(options.badges ? FULL_BADGES : {}),
                  },
                  ...(options.rewatch
                    ? [
                        {
                          content_id: 'e9',
                          title: 'Episode 1.9',
                          type: 'episode',
                          series_id: 's1',
                          series_title: 'A Show',
                          season_number: 1,
                          episode_number: 9,
                          position_seconds: 600,
                          duration_seconds: 2700,
                          item_source: 'in_progress',
                          ...(options.cardStates
                            ? { progress_updated_at: '2026-01-01T03:04:05.000Z' }
                            : {}),
                        },
                      ]
                    : []),
                  ...(options.longRow
                    ? Array.from({ length: 25 }, (_, i) => ({
                        content_id: `x${i + 1}`,
                        title: `Extra ${i + 1}`,
                        type: 'movie',
                        position_seconds: 600,
                        duration_seconds: 5400,
                        item_source: 'in_progress',
                      }))
                    : []),
                ].filter((item) => !dismissed.has(item.content_id)),
                total_count: (options.rewatch ? 2 : 1) - dismissed.size,
              },
              {
                id: 'recently_added',
                section_type: 'recently_added',
                title: 'Recently Added',
                title_key: 'home.section.recentlyAdded',
                items: [
                  ...(options.series
                    ? [
                        {
                          content_id: 's1',
                          title: 'A Show',
                          type: 'series',
                          year: 2020,
                          play_content_id: 'e11',
                          ...(options.badges
                            ? {
                                user_state: {
                                  in_watchlist: false,
                                  is_favorite: false,
                                  not_interested: false,
                                  played: false,
                                  watched_count: 1,
                                  unplayed_count: 3,
                                },
                              }
                            : {}),
                        },
                      ]
                    : []),
                  ...(options.avoidDuplicates
                    ? [{ content_id: 'm2', title: 'Second Title', type: 'movie', year: 2018 }]
                    : []),
                  {
                    content_id: 'm1',
                    title: 'First Title',
                    type: 'movie',
                    year: 2019,
                    ...(options.badges
                      ? {
                          overlay_summary: {
                            resolution: '1080p',
                            hdr: 'DV',
                            audio: 'EAC3',
                            release_type: 'BluRay',
                          },
                          user_state: {
                            in_watchlist: false,
                            is_favorite: false,
                            not_interested: false,
                            played: true,
                          },
                        }
                      : {}),
                    ...cardState('m1'),
                  },
                  {
                    content_id: 'm3',
                    title: 'Third Title',
                    type: 'movie',
                    year: 2020,
                    ...(options.badges ? FULL_BADGES : {}),
                    ...cardState('m3'),
                  },
                ],
                total_count: 40,
              },
              ...(options.collectionRow ? [collectionSection()] : []),
            ]),
          });
        default:
          return false;
      }
    },
  };
};
