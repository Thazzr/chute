import type { components } from '../../src/api/generated/schema';
import type { Area, FakeRequest } from './area.ts';
import { BASE_ITEM, HALF_WATCHED, LONG_STORY, trackedFiles } from './titles.ts';

/** The seasons and the episodes of the series, in its lists and on their own pages. */
export interface EpisodeOptions {
  /** How many seasons the series has (2 when omitted). */
  seasons?: number;
  /** How many episodes each season lists (2 when omitted). */
  episodeCount?: number;
  /** The second episode of the series' first season is half way through (1350 s of 2700 s). */
  episodeInProgress?: boolean;
  /** The season pages carry a cast of two and a crew (director, writer, producer, screenplay). */
  seasonCredits?: boolean;
  /** The episode pages carry the same crew as the season pages (the same people in both rows). */
  episodeCredits?: boolean;
  /**
   * The series' seasons carry posters, the first one is watched and the second one is in progress
   * (one of its two episodes watched), and every episode has a still.
   */
  posters?: boolean;
  /** The files of these episodes cannot be read, so they cannot play. */
  unreadable?: string[];
  /**
   * The second episode of each season is a file that holds this many episodes: it stands for them in
   * the list, and names them.
   */
  heldEpisodes?: number;
  /** This season lists no episodes. */
  emptySeason?: number;
  /**
   * The library has only episodes 2, 3 and 9 of each season: 1 and 4 to 8 are missing, 10 airs in five days. The
   * server offers to request the season, and says so once it has been. With `requested` the first season has
   * been from the start. With `refused` a request fails, and a second one because someone else has asked for
   * the season meanwhile.
   */
  gaps?: boolean | 'requested' | 'refused';
}

type S = components['schemas'];

const LISTED_WITH_GAPS = [2, 3, 9];

/** The calendar date `days` from now, where the test runs. */
function localDate(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** Those of the long run air over the turn of a year, which makes the longest range of dates. */
const airDates = () =>
  [
    [1, '2008-02-01'],
    [4, '2008-12-24'],
    [5, '2008-12-31'],
    [6, '2009-01-28'],
    [7, '2009-02-22'],
    [8, '2009-09-28'],
    [10, localDate(5)],
  ] as const;

/** The first one has a still of its own, the others the picture of their series. */
const unavailableEpisodes = (season: number): S['Episode'][] =>
  airDates().map(([n, air_date]) => ({
    content_id: `e${season}${n}`,
    season_number: season,
    episode_number: n,
    title: `Episode ${season}.${n}`,
    runtime: 45,
    air_date,
    still_url: `/img/still-${season}${n}.png`,
    still_is_episode_still: n === 1,
  }));

const seasonRequest = (season: number): S['MediaRequestCreate'] => ({
  media_type: 'series',
  tmdb_id: 4711,
  title: 'A Show',
  seasons: [season],
  catalog_season_id: `season-${season}`,
});

/** A small portrait ThumbHash for the stills of the spoiler flow. */
const STILL_THUMBHASH = 'KAhS8zzDGU8oXWtw6pMcVZjSZHc7jOEppvRQfTg=';

const SEASON_CREW = [
  { person_id: 'c1', name: 'Dana Director', job: 'Director' },
  { person_id: 'c2', name: 'Wen Writer', job: 'Writer' },
  { person_id: 'c5', name: 'Sam Screen', job: 'Screenplay' },
  { person_id: 'c4', name: 'Pia Producer', job: 'Producer' },
  { person_id: 'c6', name: 'Pat Producer', job: 'Producer' },
];

/** What the server says of the gaps of a season, and the request for it. */
function gapRoutes(gaps: EpisodeOptions['gaps']) {
  /** The seasons that have been requested. */
  const requested = new Set<number>(gaps === 'requested' ? [1] : []);
  let refusals = 0;
  return ({ route, path, body, send }: FakeRequest): boolean => {
    if (route === 'GET /api/v2/capabilities/unavailable-episodes')
      return send(200, {
        allowed: true,
        revision: 'r1',
        state: 'available',
      } satisfies S['UnavailableEpisodesCapability']);
    if (route === 'POST /api/v2/requests') {
      if (gaps === 'refused' && refusals++ === 0) return send(503, { status: 503 });
      (JSON.parse(body) as S['MediaRequestCreate']).seasons?.forEach((n) => requested.add(n));
      return gaps === 'refused' ? send(409, { status: 409 }) : send(201, {});
    }
    const [, id, read] = /^\/api\/v2\/catalog\/items\/season-(\d+)\/([a-z-]+)$/.exec(path) ?? [];
    const season = Number(id);
    if (read === 'unavailable-episodes') return send(200, { items: unavailableEpisodes(season) });
    if (read === 'request-state')
      return send(200, {
        season_number: season,
        following: requested.has(season),
        requested_by_viewer: requested.has(season),
        ...(requested.has(season)
          ? { state: 'requested' }
          : { state: 'requestable', request: seasonRequest(season) }),
      } satisfies S['CatalogItemRequestState']);
    return false;
  };
}

const listsAndPages: Area = (options, { watched }) => ({
  answer({ method, path, send }) {
    if (method !== 'GET') return false;
    if (path === '/api/v2/catalog/series/s1/seasons') {
      return send(200, {
        items: Array.from({ length: options.seasons ?? 2 }, (_, i) => i + 1).map((n) => ({
          content_id: `season-${n}`,
          season_number: n,
          title: `Season ${n}`,
          episode_count: 2,
          play_content_id: `e${n}1`,
          ...(options.posters
            ? {
                poster_url: `/img/poster-season${n}.png`,
                user_data:
                  n === 1
                    ? { played: true, in_progress_count: 0, unplayed_count: 0, watched_count: 2 }
                    : n === 2
                      ? {
                          played: false,
                          in_progress_count: 0,
                          unplayed_count: 1,
                          watched_count: 1,
                        }
                      : undefined,
              }
            : {}),
        })),
      });
    }
    // A season's own page and an episode's own page, which the cards of the series open.
    const seasonPage = /^\/api\/v2\/catalog\/items\/season-(\d+)$/.exec(path);
    if (seasonPage) {
      const n = Number(seasonPage[1]);
      return send(200, {
        ...BASE_ITEM,
        content_id: `season-${n}`,
        type: 'season',
        title: `Season ${n}`,
        series_id: 's1',
        series_title: 'A Show',
        season_number: n,
        air_date: '2008-01-20',
        episode_count: options.episodeCount ?? 2,
        overview: options.tall
          ? `What happens in season ${n}. ${'It goes on and on, over many lines. '.repeat(20)}`
          : `What happens in season ${n}.`,
        ...(options.posters ? { poster_url: `/img/poster-season${n}.png` } : {}),
        ...(options.seasonCredits
          ? {
              cast: ['Ann Actor', 'Bo Actor'].map((name, order) => ({
                person_id: `p${order}`,
                name,
                character: `Role ${order}`,
                order,
              })),
              crew: SEASON_CREW,
            }
          : {}),
      });
    }
    // The episode of the Continue Watching rewatch: one file, 600 s of 2700 s saved.
    if (options.rewatch && path === '/api/v2/catalog/items/e9') {
      return send(200, {
        ...BASE_ITEM,
        content_id: 'e9',
        type: 'episode',
        title: 'Episode 1.9',
        series_id: 's1',
        series_title: 'A Show',
        season_number: 1,
        episode_number: 9,
        runtime: 45,
        overview: 'Synopsis of 1.9.',
        ...(options.longStory ? LONG_STORY : {}),
        versions: [
          {
            file_id: 'file-e9',
            resolution: '1080p',
            codec_audio: 'eac3',
            duration: 2700,
          },
        ],
        user_data: {
          played: true,
          position_seconds: 600,
          duration_seconds: 2700,
          watched_count: 1,
          unplayed_count: 0,
          in_progress_count: 1,
        },
      });
    }
    const other = /^\/api\/v2\/catalog\/items\/o(\d)$/.exec(path);
    if (options.upNext?.rich && other) {
      return send(200, {
        ...BASE_ITEM,
        content_id: `o${other[1]}`,
        type: 'episode',
        title: 'A Pilot With a Rather Long Title',
        series_id: 's2',
        series_title: 'Another Show With a Long Name',
        season_number: 1,
        episode_number: 4,
        backdrop_url: '/img/still-11.png',
      });
    }
    const episodePage = /^\/api\/v2\/catalog\/items\/e(\d+)(\d)$/.exec(path);
    if (episodePage) {
      return send(200, {
        ...BASE_ITEM,
        content_id: `e${episodePage[1]}${episodePage[2]}`,
        type: 'episode',
        title: `Episode ${episodePage[1]}.${episodePage[2]}`,
        series_id: 's1',
        series_title: 'A Show',
        season_number: Number(episodePage[1]),
        episode_number: Number(episodePage[2]),
        runtime: 45,
        air_date: `2008-0${episodePage[1]}-${episodePage[2] === '1' ? '20' : '27'}`,
        overview: `Synopsis of ${episodePage[1]}.${episodePage[2]}.`,
        backdrop_url: `/img/still-${episodePage[1]}${episodePage[2]}.png`,
        backdrop_is_episode_still: true,
        ...(options.episodeCredits ? { crew: SEASON_CREW } : {}),
        // An episode with a file: its Play button is enabled.
        versions: options.pills
          ? trackedFiles(`e${episodePage[1]}${episodePage[2]}`)
          : [
              {
                file_id: `file-e${episodePage[1]}${episodePage[2]}`,
                resolution: '1080p',
                codec_audio: 'eac3',
                duration: 2700,
              },
            ],
      });
    }
    const episodes = /^\/api\/v2\/catalog\/series\/s1\/seasons\/(\d+)\/episodes$/.exec(path);
    if (episodes) {
      const season = Number(episodes[1]);
      const held = options.heldEpisodes ?? 1;
      return send(200, {
        items: (options.gaps
          ? LISTED_WITH_GAPS
          : Array.from(
              { length: season === options.emptySeason ? 0 : (options.episodeCount ?? 2) },
              (_, i) => (i > 1 ? i + held : i + 1),
            )
        ).map((n) => ({
          content_id: `e${season}${n}`,
          season_number: season,
          episode_number: n,
          title: `Episode ${season}.${n}`,
          runtime: 45,
          overview: `Synopsis of ${season}.${n}.`,
          ...(n === 2 && held > 1
            ? {
                air_date: '2001-01-12',
                runtime: 88,
                episode_number_end: held + 1,
                spanned_episodes: Array.from({ length: held - 1 }, (_, i) => i + 3).map(
                  (later) => ({
                    content_id: `e${season}${later}`,
                    episode_number: later,
                    title: `Episode ${season}.${later}`,
                    overview: `Synopsis of ${season}.${later}.`,
                  }),
                ),
              }
            : {}),
          ...(options.unreadable?.includes(`e${season}${n}`)
            ? { files: [{ unreadable: true }] }
            : {}),
          ...(options.upNext?.rich && season === 1 && n === 2
            ? {
                title:
                  'The Long Night of the Patrol Car and the One Call That Did Not End Where the Radio Said It Would',
                runtime: 128,
                air_date: '2026-01-01',
                still_url: '/img/still-12.png',
                overview:
                  'A long evening in a quiet town, a patrol car with two tired officers and one call that does not end where the radio said it would. Nobody who was there remembers the night the same way, and the last line says THE END.',
              }
            : {}),
          ...(options.posters
            ? {
                still_url: `/img/still-${season}${n}.png`,
                air_date: `2008-0${season}-${n === 1 ? '20' : '27'}`,
              }
            : {}),
          ...(options.episodeInProgress && season === 1 && n === 2
            ? { user_data: HALF_WATCHED }
            : {}),
          ...(watched.has(`e${season}${n}`)
            ? {
                user_data: {
                  played: true,
                  in_progress_count: 0,
                  unplayed_count: 0,
                  watched_count: 1,
                },
              }
            : {}),
          ...(options.spoilers === undefined
            ? {}
            : {
                still_url: `/img/still-${season}${n}.png`,
                still_thumbhash: STILL_THUMBHASH,
                still_is_episode_still: true,
                ...(n === 2
                  ? {
                      user_data: {
                        played: true,
                        in_progress_count: 0,
                        unplayed_count: 0,
                        watched_count: 1,
                      },
                    }
                  : {}),
              }),
        })),
      });
    }
    return false;
  },
});

export const episodesArea: Area = (options, context) => {
  const gaps = options.gaps ? gapRoutes(options.gaps) : () => false;
  const { answer } = listsAndPages(options, context);
  return { answer: (request) => gaps(request) || answer(request) };
};
