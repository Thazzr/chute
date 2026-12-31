import type { Area } from './area.ts';
import { extrasOf } from './extras.ts';
import { BASE_ITEM, collectionSection, LONG_STORY, trackedFiles } from './titles.ts';

/** The detail pages of the movies and of the series. */
export interface DetailOptions {
  /**
   * Tall detail pages: the series gets a logo, a long synopsis, ratings and a credit line (a hero
   * taller than 760 px), the movie gets a cast and a "More like this" row.
   */
  tall?: boolean;
  /**
   * The movie "Second Title" is a long hero like a real film's page: a logo (with `titleArt`), a
   * two-line tagline, a synopsis of about nine lines, a two-line credit line and the ratings.
   */
  longMovie?: boolean;
  /**
   * "Second Title", the series and the `rewatch` episode have more to tell than the player's pause
   * view has room for: a logo, a long description and twelve people with long names.
   */
  longStory?: boolean;
  /**
   * "Second Title" (m2) and the episodes have two files each (1080p and 2160p HDR, the sharper
   * one 5 minutes longer) with two audio tracks and three subtitle tracks, so their pages show the
   * version, audio and subtitle pills. The title's track preferences are accepted (recorded with
   * their body), and every file has one downloaded subtitle.
   */
  pills?: boolean;
  /**
   * "Second Title" (m2) is in the library's collection "Space Saga", whose other titles come with
   * the answer (`one`), or in it and in the personal "Rainy Days" (`several`).
   */
  alsoIn?: 'one' | 'several';
}

export const detailArea: Area = (options, context) => {
  const tallMovie = options.tall
    ? {
        imdb_id: 'tt0012345',
        poster_url: '/img/poster-m2.png',
        tagline: 'Half way through is still on the way.',
        studios: ['Studio Ponoc', 'Second Studio'],
        genres: ['Drama', 'Crime'],
        content_rating: 'PG',
        overview:
          'The second title, half way through. It tells of a long evening, a house full of guests and one quiet person who notices what nobody else does: the clock that is five minutes slow, the open window, the second cup that nobody ordered. By the time the guests leave, everything in the house has changed, and so has the person who saw it all happen from the hallway. Years later the same guests meet again in the same house, and the clock is still five minutes slow, which is exactly why nobody ever misses the last train home that night.' +
          // At the hero's 1300 px width the text still runs past six lines.
          ' The house is quiet again, and the guests have long gone home.'.repeat(8),
        ratings: [
          { source: 'imdb', name: 'IMDb', display: '8.1' },
          { source: 'tmdb', name: 'TMDB', display: '7.9' },
          { source: 'rt', name: 'RT', display: '93%' },
          { source: 'mc', name: 'Metacritic', display: '71' },
        ],
        crew: [
          { person_id: 'c1', name: 'Dana Director', job: 'Director' },
          { person_id: 'c2', name: 'Wen Writer', job: 'Writer' },
        ],
        versions: [
          {
            file_id: 'f-uhd',
            added_at: '2026-01-01T00:00:00.000Z',
            bitrate: 20000,
            codec_audio: 'dts',
            codec_video: 'hevc',
            container: 'mkv',
            duration: 6180,
            file_size: 1000,
            hdr: true,
            resolution: '2160p',
            video_tracks: [
              {
                video_range_type: 'HDR10',
                dv_config_present: false,
                dv_bl_compat_id_present: false,
                interlaced: false,
              },
            ],
          },
        ],
        cast: ['Ann Actor', 'Bo Actor', 'Cy Actor', 'Di Actor'].map((name, order) => ({
          person_id: `p${order}`,
          name,
          character: `Role ${order}`,
          order,
        })),
      }
    : {};
  const longMovie = options.longMovie
    ? {
        logo_url: '/img/logo.png',
        poster_url: '/img/poster-m2.png',
        tagline:
          'Two patrol officers answer one more call, and the night turns out to be longer than the shift they signed up for.',
        studios: ['Studio Ponoc'],
        genres: ['Drama', 'Crime', 'Thriller'],
        overview: `${'A long evening in a quiet town, a patrol car with two tired officers and one call that does not end where the radio said it would. '.repeat(12)}Nobody who was there remembers the night the same way, and the last line of this text says THE END.`,
        ratings: [
          { source: 'imdb', name: 'IMDb', display: '6.1' },
          { source: 'tmdb', name: 'TMDB', display: '6.4' },
        ],
        // One file: the Audio and Subtitles pills fit one line; `pills` adds the Version pill.
        versions: trackedFiles('m2').slice(0, 1),
        crew: [
          { person_id: 'c1', name: 'Dana Director', job: 'Director' },
          { person_id: 'c2', name: 'Wen Writer', job: 'Writer' },
          { person_id: 'c3', name: 'Ines Writer', job: 'Writer' },
          { person_id: 'c4', name: 'Tom Writer', job: 'Writer' },
        ],
      }
    : {};
  const tallSeries = options.tall
    ? {
        logo_url: '/img/logo.png',
        poster_url: '/img/poster-s1.png',
        networks: ['AMC', 'Netflix'],
        first_air_date: '2008-01-20',
        last_air_date: '2013-09-29',
        content_rating: '18',
        tagline: 'A show about a school.',
        genres: ['Drama', 'Crime', 'Thriller'],
        crew: [{ person_id: 'c3', name: 'Vince Creator', job: 'Creator' }],
        overview:
          'A long synopsis that runs over four lines on the hero of the detail page: it tells of a school, its playground, a great many children and the one teacher who has to keep them all busy until the bell rings and the next lesson begins, which is exactly why it needs the full text under the button.'.repeat(
            3,
          ),
        ratings: [
          { source: 'imdb', name: 'IMDb', display: '7.4' },
          { source: 'tmdb', name: 'TMDb', display: '7.9' },
        ],
        cast: ['Ann Actor', 'Bo Actor', 'Cy Actor'].map((name, order) => ({
          person_id: `p${order}`,
          name,
          character: '',
          order,
        })),
      }
    : {};
  return {
    answer({ method, path, route, send }) {
      switch (route) {
        case 'GET /api/v2/catalog/items/f3':
          // "Saga Three", a search result that opens a plain movie page.
          return send(200, {
            ...BASE_ITEM,
            content_id: 'f3',
            type: 'movie',
            title: 'Saga Three',
            year: 2023,
            runtime: 100,
            overview: 'The third film.',
          });
        case 'GET /api/v2/catalog/items/m2':
          return send(200, {
            ...BASE_ITEM,
            content_id: 'm2',
            type: 'movie',
            title: 'Second Title',
            year: 2021,
            runtime: 90,
            overview: 'The second title, half way through.',
            themes: {
              owner_id: '42',
              items: [{ id: '5', title: 'Main Theme', duration_seconds: 80, container: 'mp3' }],
            },
            user_data: {
              position_seconds: 1350,
              duration_seconds: 5400,
              played: false,
              watched_count: 0,
              unplayed_count: 1,
              in_progress_count: 1,
            },
            ...tallMovie,
            ...longMovie,
            ...(options.longStory ? LONG_STORY : {}),
            ...(options.heroArt ? { backdrop_url: '/img/bd-bright.svg' } : {}),
            ...(options.pills
              ? { versions: trackedFiles('m2') }
              : options.subtitleSearch
                ? // A file without subtitles: the search is what the title has.
                  {
                    versions: [{ ...trackedFiles('m2')[0], audio_tracks: [], subtitle_tracks: [] }],
                  }
                : {}),
            ...(options.translation
              ? context.translated
                ? { overview: 'Der übersetzte Text.', machine_translated_fields: ['overview'] }
                : { pending_translation_language: 'de' }
              : {}),
            ...(options.extras ? extrasOf(options) : {}),
          });
        case 'GET /api/v2/catalog/items/m2/collections': {
          if (!options.alsoIn) return send(200, { items: [], preview_items: [] });
          const { collections } = collectionSection();
          return send(
            200,
            options.alsoIn === 'several'
              ? { items: collections, preview_items: [] }
              : {
                  items: collections.slice(0, 1),
                  preview_items: [
                    { content_id: 'f1', title: 'Saga One', type: 'movie', year: 2001 },
                    { content_id: 'f3', title: 'Saga Three', type: 'movie', year: 2023 },
                  ],
                },
          );
        }
        case 'GET /api/v2/catalog/items/s1':
          return send(200, {
            ...BASE_ITEM,
            content_id: 's1',
            type: 'series',
            title: 'A Show',
            year: 2020,
            season_count: options.seasons ?? 2,
            overview: 'A show with two seasons.',
            play_content_id: 'e11',
            play_season_number: 1,
            ...tallSeries,
            ...(options.longStory ? LONG_STORY : {}),
            ...(options.extras ? extrasOf(options) : {}),
          });
      }
      // The "More like this" row.
      if (method === 'GET' && path.startsWith('/api/v2/recommendations/similar/')) {
        return send(200, {
          items: options.tall
            ? [1, 2, 3, 4].map((n) => ({
                content_id: `sim${n}`,
                title: `Similar ${n}`,
                type: 'movie',
                year: 2020,
              }))
            : [],
        });
      }
      return false;
    },
  };
};
