import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page, WebSocketRoute } from '@playwright/test';
// A fake Silo server on 127.0.0.1 with permissive CORS (like probe.spec.ts, a real server instead
// of page.route(): Playwright does not apply the response-side CORS check to routed requests).
// It speaks just enough of /api/v2 for the first flow: server check, device-code sign-in that is
// approved on the second poll (or, per option, password sign-in only), one profile without a PIN,
// the Home sections (Continue Watching, and Recently Added with more titles than its row shows),
// one library with two titles, the detail pages of a movie (half way through) and a series with
// two seasons, the person page of a cast member, and the playback protocol up to a plan whose media never answers (the loading cue
// stays). Every instance has its own origin (its own port), which is what the
// app keys servers and sessions by.

/** The intro every file of a `markers` server has. The list carries no provenance: the singular marker holds the intro's. */
const INTRO_MARKERS = {
  marker_segments: [{ kind: 'intro', start_seconds: 10, end_seconds: 60 }],
  intro: { start_seconds: 10, end_seconds: 60, source: 'scanner', confidence: 0.9 },
} as const;

/** The remote's Play key (415) on the focused element; the browser has no such key to press. */
export const pressPlayKey = (page: Page) =>
  page.evaluate(
    "document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 415, bubbles: true }))",
  );

export interface Seen {
  method: string;
  path: string;
  search: string;
  authorization: string | undefined;
  profileId: string | undefined;
  /** The request body, for the sign-in call only. */
  body: string;
}

/** The watch state of the episode of `episodeInProgress`. */
const HALF_WATCHED = {
  played: false,
  position_seconds: 1350,
  duration_seconds: 2700,
  in_progress_count: 1,
  unplayed_count: 1,
  watched_count: 0,
};

export interface FakeOptions {
  /** Shown as the server's name. */
  name?: string;
  /** The access token this server hands out. */
  token?: string;
  /** Whether the server offers sign-in with a code. */
  code?: boolean;
  /** Whether the server offers password sign-in. */
  password?: boolean;
  /** The household's profiles; one primary profile without a PIN when omitted. */
  profiles?: FakeProfile[];
  /**
   * The first request that carries a profile token is refused with 403 `profile_verification_required`,
   * as when the profile's PIN changed or the login ended; later ones are served.
   */
  rejectProfileTokenOnce?: boolean;
  /**
   * Home's movies (and the `rewatch` episode) carry the profile's state and what removing them from
   * Continue Watching needs, and the server remembers which of them were marked watched or removed;
   * the same for the watched state of the series' episodes.
   */
  cardStates?: boolean;
  /**
   * The viewer has favourites, a watchlist and a history of three titles each, and the server keeps
   * what is added to them and removed, and the sort of the first two; without it the three lists are
   * empty and no sort is saved.
   */
  lists?: boolean;
  /** The second episode of the series' first season is half way through (1350 s of 2700 s). */
  episodeInProgress?: boolean;
  /** Puts a series ("A Show") first in the Recently Added row. */
  series?: boolean;
  /** Adds a series library with a collection to the library list (the Series tab then has content). */
  seriesLibrary?: boolean;
  /** How many rows the Movies library's Recommended view answers (one, "Recommended for You", by default). */
  movieRows?: number;
  /** How many collections the series library lists (one, "Space Saga", by default). */
  collections?: number;
  /** The home capabilities request never gets an answer (the real server sometimes takes minutes). */
  homeCapabilitiesNeverAnswer?: boolean;
  /**
   * Serves the recipe gallery with these section types marked avoid_duplicates, and Recently Added
   * repeats "Second Title", the card Continue Watching shows above it.
   */
  avoidDuplicates?: string[];
  /** Adds a watched episode that is being watched again (position 600 s of 2700 s) to Continue Watching. */
  rewatch?: boolean;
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
  /** "Weiterschauen" holds twelve more titles ("Extra 1" to "Extra 12"): the row reaches past the screen's right edge. */
  longRow?: boolean;
  /**
   * The server has box sets: "Second Title" (m2) is the middle film of the box set "Saga Box Set",
   * whose first film is played; its page and the movie's row read from the same data. With
   * `badges`, the first two films also carry a resolution and a release type, and "Second Title"
   * is watched too.
   */
  boxSet?: boolean;
  /**
   * Thirty more films, "Saga Crowd 01" to "Saga Crowd 30": the Movies library lists them after its
   * six (a grid of six rows, which scrolls) and a search for "sag" finds them too.
   */
  crowded?: boolean;
  /**
   * "Second Title" (m2) and the series (s1) have two local extras (a trailer with a title, a
   * featurette without one) and one YouTube video; the first extra's file answers the playback
   * calls like any title. Needs the test's page (see `startFakeSilo`).
   */
  extras?: boolean;
  /**
   * With `extras`: two more YouTube videos after the first. YouTube has no still of the last one
   * and answers it the way it answers an unknown video: 404 with a picture of 120x90.
   */
  moreVideos?: boolean;
  /** YouTube's picture host cannot be reached: every request for a still fails. */
  stillsUnreachable?: boolean;
  /** The season pages carry a cast of two and a crew (director, writer, producer, screenplay). */
  seasonCredits?: boolean;
  /** The episode pages carry the same crew as the season pages (the same people in both rows). */
  episodeCredits?: boolean;
  /** How many episodes each season lists (2 when omitted). */
  episodeCount?: number;
  /** A biography of about 4,000 characters on the person pages (the last line says THE END). */
  longBio?: boolean;
  /** How many seasons the series has (2 when omitted). */
  seasons?: number;
  /**
   * The series' seasons carry posters, the first one is watched and the second one is in progress
   * (one of its two episodes watched), and every episode has a still.
   */
  posters?: boolean;
  /** Extra genres ("Genre 01", ...) after Action and Drama: a facet list longer than its panel. */
  genres?: number;
  /** An older server: the watch-state rules answer 422 (the Status section then stays out). */
  noWatchRules?: boolean;
  /**
   * The server speaks the settings contract and the profile's `ui.title_art` is this value; an
   * older server (the default) does not know the contract and answers 404.
   */
  titleArt?: boolean;
  /**
   * The server speaks the settings contract and both spoiler settings are this value. The series'
   * first episode is unwatched and the second one is played; every episode has a still.
   */
  spoilers?: boolean;
  /**
   * The server speaks the settings contract and the profile's `ui.theme_music_enabled` is this
   * value; the theme capability is available and "Second Title" (m2) has a theme song.
   */
  themeMusic?: boolean;
  /**
   * The server speaks the settings contract and nothing else is stored, so the subtitle
   * appearance is the default (large, white, box). Writes to `playback.subtitle_appearance` are
   * recorded with their body.
   */
  subtitles?: boolean;
  /**
   * The server offers viewer-triggered AI translation in this mode. "Second Title" (m2) then
   * reports its description as pending in German until the translate request came in; afterwards
   * it carries the translated text, marked as machine-translated.
   */
  translation?: 'auto' | 'button';
  /**
   * The server speaks the settings contract with the profile's `playback.buffering_quality_mode`
   * set to this value, and the playing plan delivers 10 Mbit/s with a 5 Mbit/s replan behind it.
   * Replans are recorded with their body.
   */
  buffering?: 'never' | 'ask' | 'always';
  /**
   * "Second Title" (m2) and the episodes have two files each (1080p and 2160p HDR, the sharper
   * one 5 minutes longer) with two audio tracks and three subtitle tracks, so their pages show the
   * version, audio and subtitle pills. The title's track preferences are accepted (recorded with
   * their body), and every file has one downloaded subtitle.
   */
  pills?: boolean;
  /**
   * The server speaks the settings contract (nothing stored for the card overlays, the server-wide
   * defaults apply) and its titles carry what the badges show: "First Title" (m1) is a watched
   * 1080p Dolby Vision BluRay with EAC3 audio, "A Show" (s1) is a started series with three
   * episodes left, and every movie of the Browse view has a resolution.
   */
  badges?: boolean;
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
   * The Continue Watching rewatch (e9, the first of two episodes; use it with `rewatch`) is 2700 s
   * long, as its plan says, and the server speaks the settings contract with auto-play on. With
   * `autoPlay: false` the profile's auto-play is off. With `rich` the next episode (1.2) is the
   * tallest case of the end screen (a title of two lines, a date, 128 minutes, a long overview and
   * a still), and the On Deck row holds three more cards, episodes of another series that have all
   * three text lines (four cards in all, so the row has to scroll).
   */
  upNext?: { autoPlay?: boolean; rich?: boolean };
  /**
   * The server speaks the settings contract and has three libraries: "Movies" (1) and "More
   * Movies" (2) hold movies, "Shows" (3) holds series. The libraries the profile hid
   * (`ui.disabled_library_ids`) are left out of the list unless it asks for `include_hidden`, and
   * the two list settings and the Home preferences hold what was written to them. The library
   * pages of 1 and 2 answer like the first library's, those of 3 like the series library's.
   */
  homeLibraries?: boolean;
  /** Requests to these exact paths are answered with 500 (the error screens and their Retry buttons). */
  failing?: string[];
  /** The device-code sign-in is never approved: the code screen stays (for the reachability audit). */
  codePending?: boolean;
  /**
   * The server lists marker segments (`marker_segments_v1`): the file of every title without its
   * own markers has an intro from 10 s to 60 s, which the player offers to skip.
   */
  markers?: boolean;
  /**
   * The server offers `buffering_quality_v1`, and this connection has a learned limit of 4567
   * kbit/s (the settings' Quality group shows its row); a reset clears it.
   */
  learnedLimit?: boolean;
  /**
   * The server offers `connection_speed_v1` (and `buffering_quality_v1`, which its reading needs):
   * the settings get a Connection section. The probe endpoint streams 64 kB every 50 ms (about
   * 10.5 Mbit/s) until the client hangs up, with a connection receipt; `limited` answers it with a
   * 429 that asks to wait 5 s. A posted result is kept and shown by the connection read as the
   * probe.
   */
  speedTest?: boolean | 'limited';
  /** The file of every title without its own versions has two audio and three subtitle tracks and three chapters. */
  playerTracks?: boolean;
  /** With `playerTracks`: the playing plan has its subtitle track on, so the subtitle menu offers the delay row. */
  subtitleOn?: boolean;
  /**
   * The start's plan is an HLS transcode of 4 s segments that begins at this many seconds. The
   * playlist lists the whole title, but no segment exists: the requests for them are the test.
   */
  hlsStart?: number;
}

export interface FakeProfile {
  id: string;
  name: string;
  has_pin: boolean;
  is_primary: boolean;
  is_child: boolean;
}

/** A request to YouTube's picture host, which the fake answers itself. */
export interface StillRequest {
  method: string;
  url: string;
  /** Every header the browser sent, by its lower-case name. */
  headers: Record<string, string>;
}

/** The YouTube videos of an `extras` server; `moreVideos` adds the second and the third. */
const VIDEOS = [
  {
    site: 'youtube',
    site_key: 'dQw4w9WgXcQ',
    kind: 'teaser',
    is_official: true,
    name: 'The Teaser',
  },
  { site: 'youtube', site_key: 'e2eStill-02', kind: 'clip', is_official: false, name: 'The Clip' },
  {
    site: 'youtube',
    site_key: 'e2eGone--03',
    kind: 'trailer',
    is_official: false,
    name: 'The Lost One',
  },
];
/** The one of them YouTube has no still of. */
const VIDEO_WITHOUT_STILL = 'e2eGone--03';

const plainPicture = (width: number, height: number, fill: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="${fill}"/></svg>`;

/** Takes over YouTube's picture host for the page, so that no test reaches the real one. */
async function routeStills(page: Page, unreachable: boolean): Promise<StillRequest[]> {
  const requests: StillRequest[] = [];
  const pictures = VIDEOS.filter((video) => video.site_key !== VIDEO_WITHOUT_STILL).map(
    (video) => `https://i.ytimg.com/vi/${video.site_key}/hqdefault.jpg`,
  );
  await page.route('https://i.ytimg.com/**', async (route) => {
    const request = route.request();
    const url = request.url();
    requests.push({ method: request.method(), url, headers: await request.allHeaders() });
    if (unreachable) return route.abort('internetdisconnected');
    const found = pictures.includes(url);
    return route.fulfill({
      status: found ? 200 : 404,
      contentType: 'image/svg+xml',
      body: found
        ? plainPicture(480, 360, 'rgb(40,90,160)')
        : plainPicture(120, 90, 'rgb(120,120,120)'),
    });
  });
  return requests;
}

const servers: Server[] = [];

/** A small portrait ThumbHash for the stills of the spoiler flow. */
const STILL_THUMBHASH = 'KAhS8zzDGU8oXWtw6pMcVZjSZHc7jOEppvRQfTg=';

// The titles of the Movies library, for the Browse view: the fake server sorts, filters by genre,
// and lists the letters the way Silo does.
interface FakeTitle {
  id: string;
  title: string;
  year: number;
  genre: string;
  rating: string;
  watched: boolean;
}
const MOVIES: FakeTitle[] = [
  { id: 'm1', title: 'First Title', year: 2019, genre: 'Drama', rating: 'FSK 12', watched: true },
  {
    id: 'm2',
    title: 'Second Title',
    year: 2021,
    genre: 'Action',
    rating: 'FSK 16',
    watched: false,
  },
  { id: 'm3', title: 'Third Title', year: 2020, genre: 'Drama', rating: 'FSK 12', watched: true },
  {
    id: 'm4',
    title: 'Fourth Title',
    year: 2018,
    genre: 'Action',
    rating: 'FSK 18',
    watched: false,
  },
  {
    id: 'm5',
    title: 'Seventh Title',
    year: 2017,
    genre: 'Action',
    rating: 'FSK 16',
    watched: false,
  },
  { id: 'm6', title: 'Alpha Title', year: 2015, genre: 'Drama', rating: 'FSK 12', watched: true },
];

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

/** The featured section of Home or of the Movies library: the first three titles as slides. */
const featuredSection = (id: string) => ({
  id,
  section_type: 'trending',
  title: 'Trending',
  featured: true,
  item_limit: 3,
  is_custom: false,
  customized: false,
  total_count: 3,
  items: MOVIES.slice(0, 3).map((movie) => ({
    ...asCard(movie),
    genres: [movie.genre],
    overview: `${movie.title} is on the carousel.`,
    backdrop_url: '/img/bd-bright.svg',
  })),
});

const asCard = (movie: FakeTitle, badges = false) => ({
  content_id: movie.id,
  title: movie.title,
  type: 'movie',
  year: movie.year,
  ...(badges ? { overlay_summary: { resolution: '2160p' } } : {}),
});

/**
 * Starts a server. A card of a YouTube video loads its still from YouTube, so a server that lists
 * videos needs the test's `page`: the fake then answers YouTube's picture host itself (`stills`
 * records the requests). Without it the start fails, before a request can reach the real host.
 */
export async function startFakeSilo(
  options: FakeOptions = {},
  page?: Page,
): Promise<{ origin: string; seen: Seen[]; stills: StillRequest[] }> {
  if ((options.extras || options.moreVideos) && !page) {
    throw new Error(
      "This fake Silo lists YouTube videos: pass the test's page, startFakeSilo(options, page), so that their stills are not requested from YouTube.",
    );
  }
  const stills = page ? await routeStills(page, options.stillsUnreachable === true) : [];
  const { name = 'E2E Silo', token = 'fake-access', code = true, password = false } = options;
  const withSeries = options.series === true;
  const withSeriesLibrary = options.seriesLibrary === true;
  const withRewatch = options.rewatch === true;
  const tall = options.tall === true;
  const withLongRow = options.longRow === true;
  const withExtras = options.extras === true;
  const seasonCount = options.seasons ?? 2;
  const seasonCrew = [
    { person_id: 'c1', name: 'Dana Director', job: 'Director' },
    { person_id: 'c2', name: 'Wen Writer', job: 'Writer' },
    { person_id: 'c5', name: 'Sam Screen', job: 'Screenplay' },
    { person_id: 'c4', name: 'Pia Producer', job: 'Producer' },
    { person_id: 'c6', name: 'Pat Producer', job: 'Producer' },
  ];
  const withBoxSet = options.boxSet === true;
  // Two files of a title with their tracks: the 2160p one is the sharper and 5 minutes longer.
  const trackedFiles = (id: string) =>
    [
      { name: 'hd', resolution: '1080p', video: 'h264', audio: 'aac', hdr: false, seconds: 5400 },
      {
        name: 'uhd',
        resolution: '2160p',
        video: 'hevc',
        audio: 'truehd',
        hdr: true,
        seconds: 5700,
      },
    ].map((file) => ({
      file_id: `${id}-${file.name}`,
      added_at: '2026-01-01T00:00:00.000Z',
      resolution: file.resolution,
      codec_video: file.video,
      codec_audio: file.audio,
      container: 'mkv',
      hdr: file.hdr,
      duration: file.seconds,
      file_size: 4_500_000_000,
      bitrate: 12_300,
      audio_tracks: [
        { default: true, language: 'de', codec: 'eac3', channels: 6 },
        { default: false, language: 'en', codec: 'aac', channels: 2 },
      ],
      subtitle_tracks: [
        {
          default: false,
          external: false,
          forced: false,
          hearing_impaired: false,
          language: 'en',
          codec: 'subrip',
          index: 0,
        },
        {
          default: false,
          external: false,
          forced: true,
          hearing_impaired: false,
          language: 'de',
          codec: 'subrip',
          index: 1,
        },
        {
          default: false,
          external: true,
          forced: false,
          hearing_impaired: false,
          language: 'fr',
          codec: 'ass',
          file_name: 'film.fr.ass',
          index: 2,
        },
      ],
    }));
  // The values written for the profile through the settings contract; the effective read answers them.
  const writtenSettings = new Map<string, unknown>();
  // The values this TV holds of its own (written at `profile_device`). The device's value outranks
  // the profile's, except for `ui.title_art`, where the profile's wins.
  const deviceSettings = new Map<string, unknown>();
  const settingLayer = (key: string) =>
    key === 'ui.title_art'
      ? ([writtenSettings, deviceSettings] as const)
      : ([deviceSettings, writtenSettings] as const);
  /** The layer whose value is in effect, if any holds one. */
  const effectiveLayer = (key: string) => settingLayer(key).find((layer) => layer.has(key));
  let learnedLimit = options.learnedLimit ?? false;
  /** The speed test result the server last stored for this device. */
  let storedProbe: Record<string, unknown> | undefined;
  const settingsUnknown =
    options.titleArt === undefined &&
    options.spoilers === undefined &&
    options.themeMusic === undefined &&
    options.subtitles === undefined &&
    options.buffering === undefined &&
    options.badges === undefined &&
    options.upNext === undefined &&
    options.homeLibraries === undefined &&
    options.speedTest === undefined;
  const crowd = options.crowded
    ? Array.from({ length: 30 }, (_, i) => ({
        content_id: `c${i + 1}`,
        title: `Saga Crowd ${String(i + 1).padStart(2, '0')}`,
        type: 'movie',
        year: 2000,
      }))
    : [];
  // With badges on, the box set's first two films carry a resolution and a release type (a top-left
  // and a bottom-left badge), and the middle one, the film on screen, is also watched.
  const sagaBadges = options.badges
    ? { overlay_summary: { resolution: '2160p', release_type: 'BluRay' } }
    : {};
  const sagaFilms = [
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
  const saga = {
    id: 'bs1',
    library_id: 'lib-1',
    title: 'Saga Box Set',
    overview: 'Three films of one saga.',
    first_year: 2001,
    last_year: 2023,
    movie_count: 3,
    played_count: 1,
    items: sagaFilms,
  };
  const longBio =
    Array.from({ length: 80 }, (_, i) => `Sentence ${i + 1} of the long biography.`).join(' ') +
    ' THE END';
  const genreNames = [
    'Action',
    'Drama',
    ...Array.from(
      { length: options.genres ?? 0 },
      (_, i) => `Genre ${String(i + 1).padStart(2, '0')}`,
    ),
  ];
  const profiles: FakeProfile[] = [
    ...(options.profiles ?? [
      { id: 'profile-1', name: 'Alex', has_pin: false, is_primary: true, is_child: false },
    ]),
  ];
  const seen: Seen[] = [];
  // The plan's tracks for `playerTracks`; the replan after a subtitle pick keeps them.
  const playerTracksPlan = options.playerTracks
    ? {
        effective_media_file_id: 'file-m2',
        subtitle: {
          mode: 'off',
          inventory: [
            {
              combined_index: 0,
              default: false,
              delivery: 'embedded',
              forced: false,
              hearing_impaired: false,
              language: 'en',
              source: 'embedded',
              track_id: 'sub-1',
              codec: 'subrip',
              stream_index: 3,
            },
          ],
        },
      }
    : {};
  let polls = 0;
  let translated = false;
  const watched = new Set<string>();
  /** The viewer's own lists, each in its own order; a list that is not wanted is empty. */
  const lists: Record<string, string[]> = options.lists
    ? {
        favorites: ['m2', 'm4', 's1'],
        watchlist: ['m3', 's1', 'm1'],
        history: ['s1', 'm1', 'm6'],
      }
    : { favorites: [], watchlist: [], history: [] };
  /** The sort saved for a list; it is applied when a query names none. */
  const savedSorts: Record<string, { field: string; order: string }> = {};
  const dismissed = new Set<string>();
  let profileTokenRejected = false;
  const server = createServer((req: IncomingMessage, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] ?? '*',
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors);
      res.end();
      return;
    }
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => handle(Buffer.concat(chunks).toString('utf8')));
    const handle = (requestBody: string) => {
      seen.push({
        method: req.method ?? '',
        path: url.pathname,
        search: url.search,
        authorization: req.headers.authorization,
        profileId: req.headers['x-profile-id'] as string | undefined,
        body:
          url.pathname === '/api/v2/auth/login' ||
          url.pathname === '/api/v2/profiles' ||
          url.pathname === '/api/v2/playback/start' ||
          url.pathname === '/api/v2/playback/e2e-session/replan' ||
          (url.pathname.endsWith('/playback') && url.pathname.includes('/themes/')) ||
          url.pathname.endsWith('/translate-description') ||
          url.pathname.startsWith('/api/v2/audio-prefs/') ||
          url.pathname === '/api/v2/playback/bandwidth-probe/results' ||
          url.pathname === '/api/v2/catalog/query' ||
          url.pathname === '/api/v2/history/remove' ||
          url.pathname === '/api/v2/collections/sort-preference' ||
          url.pathname.startsWith('/api/v2/settings/values/')
            ? requestBody
            : '',
      });
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      const tokens = {
        access_token: token,
        refresh_token: `${token}-refresh`,
        expires_in: 3600,
        user: { id: 'user-1', username: 'viewer', role: 'user' },
      };
      // The detail pages: a movie that is half way through, and a series with two seasons.
      const baseItem = {
        genres: [],
        status: 'matched',
        cast: [],
        crew: [],
        versions: [],
        ratings: [],
        subtitles: [],
      };
      if (options.failing?.includes(url.pathname)) {
        return send(500, { title: 'server error', status: 500 });
      }
      if (req.method === 'GET' && /^\/img\/(logo|still-\w+|poster-\w+)\.png$/.test(url.pathname)) {
        // A 1x1 transparent PNG; the logo box gives it its size.
        res.writeHead(200, { ...cors, 'Content-Type': 'image/png' });
        return res.end(
          Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
            'base64',
          ),
        );
      }
      if (req.method === 'GET' && url.pathname === '/img/bd-bright.svg') {
        // A plain light grey picture of a known brightness (200 of 255).
        res.writeHead(200, { ...cors, 'Content-Type': 'image/svg+xml' });
        return res.end(
          '<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080"><rect width="1920" height="1080" fill="rgb(200,200,200)"/></svg>',
        );
      }
      if (req.method === 'GET' && url.pathname === '/img/bd-card.svg') {
        // A darker grey than the full picture, so a test can tell the two apart.
        res.writeHead(200, { ...cors, 'Content-Type': 'image/svg+xml' });
        return res.end(
          '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="169"><rect width="300" height="169" fill="rgb(60,60,60)"/></svg>',
        );
      }
      const tallMovie = tall
        ? {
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
      const extrasOf = {
        extras: [
          {
            content_id: 'local-x1',
            kind: 'trailer',
            title: 'Official Trailer',
            duration_seconds: 125,
          },
          { content_id: 'local-x2', kind: 'featurette', duration_seconds: 600 },
        ],
        videos: options.moreVideos ? VIDEOS : VIDEOS.slice(0, 1),
      };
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
      const tallSeries = tall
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
      // "Saga Three", a search result that opens a plain movie page.
      if (req.method === 'GET' && url.pathname === '/api/v2/catalog/items/f3') {
        return send(200, {
          ...baseItem,
          content_id: 'f3',
          type: 'movie',
          title: 'Saga Three',
          year: 2023,
          runtime: 100,
          overview: 'The third film.',
        });
      }
      const detail = /^\/api\/v2\/catalog\/items\/(m2|s1)$/.exec(url.pathname);
      if (req.method === 'GET' && detail) {
        return send(
          200,
          detail[1] === 'm2'
            ? {
                ...baseItem,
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
                ...(options.heroArt ? { backdrop_url: '/img/bd-bright.svg' } : {}),
                ...(options.pills ? { versions: trackedFiles('m2') } : {}),
                ...(options.translation
                  ? translated
                    ? { overview: 'Der übersetzte Text.', machine_translated_fields: ['overview'] }
                    : { pending_translation_language: 'de' }
                  : {}),
                ...(withExtras ? extrasOf : {}),
              }
            : {
                ...baseItem,
                content_id: 's1',
                type: 'series',
                title: 'A Show',
                year: 2020,
                season_count: seasonCount,
                overview: 'A show with two seasons.',
                play_content_id: 'e11',
                play_season_number: 1,
                ...tallSeries,
                ...(withExtras ? extrasOf : {}),
              },
        );
      }
      if (req.method === 'GET' && url.pathname === '/api/v2/catalog/series/s1/seasons') {
        return send(200, {
          items: Array.from({ length: seasonCount }, (_, i) => i + 1).map((n) => ({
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
      const seasonPage = /^\/api\/v2\/catalog\/items\/season-(\d+)$/.exec(url.pathname);
      if (req.method === 'GET' && seasonPage) {
        const n = Number(seasonPage[1]);
        return send(200, {
          ...baseItem,
          content_id: `season-${n}`,
          type: 'season',
          title: `Season ${n}`,
          series_id: 's1',
          series_title: 'A Show',
          season_number: n,
          air_date: '2008-01-20',
          episode_count: options.episodeCount ?? 2,
          overview: tall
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
                crew: seasonCrew,
              }
            : {}),
        });
      }
      // The episode of the Continue Watching rewatch: one file, 600 s of 2700 s saved.
      if (withRewatch && req.method === 'GET' && url.pathname === '/api/v2/catalog/items/e9') {
        return send(200, {
          ...baseItem,
          content_id: 'e9',
          type: 'episode',
          title: 'Episode 1.9',
          series_id: 's1',
          series_title: 'A Show',
          season_number: 1,
          episode_number: 9,
          runtime: 45,
          overview: 'Synopsis of 1.9.',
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
      const other = /^\/api\/v2\/catalog\/items\/o(\d)$/.exec(url.pathname);
      if (options.upNext?.rich && req.method === 'GET' && other) {
        return send(200, {
          ...baseItem,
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
      const episodePage = /^\/api\/v2\/catalog\/items\/e(\d+)(\d)$/.exec(url.pathname);
      if (req.method === 'GET' && episodePage) {
        return send(200, {
          ...baseItem,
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
          ...(options.episodeCredits ? { crew: seasonCrew } : {}),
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
      const episodes = /^\/api\/v2\/catalog\/series\/s1\/seasons\/(\d+)\/episodes$/.exec(
        url.pathname,
      );
      if (req.method === 'GET' && episodes) {
        const season = Number(episodes[1]);
        return send(200, {
          items: Array.from({ length: options.episodeCount ?? 2 }, (_, i) => i + 1).map((n) => ({
            content_id: `e${season}${n}`,
            season_number: season,
            episode_number: n,
            title: `Episode ${season}.${n}`,
            runtime: 45,
            overview: `Synopsis of ${season}.${n}.`,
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
      if (withBoxSet && req.method === 'GET') {
        if (url.pathname === '/api/v2/catalog/items/m2/box-set')
          return send(200, { box_set: saga });
        if (url.pathname === '/api/v2/catalog/box-sets/bs1') return send(200, saga);
        if (url.pathname === '/api/v2/catalog/people') {
          const text = (url.searchParams.get('q') ?? '').toLowerCase();
          return send(200, {
            items: 'sage actor'.includes(text) ? [{ id: 'p9', name: 'Sage Actor' }] : [],
          });
        }
        if (url.pathname === '/api/v2/catalog/box-sets') {
          const text = (url.searchParams.get('q') ?? '').toLowerCase();
          const summary = { ...saga, items: undefined };
          return send(200, { items: saga.title.toLowerCase().includes(text) ? [summary] : [] });
        }
      }
      if (req.method === 'GET' && url.pathname.startsWith('/api/v2/recommendations/similar/')) {
        return send(200, {
          items: tall
            ? [1, 2, 3, 4].map((n) => ({
                content_id: `sim${n}`,
                title: `Similar ${n}`,
                type: 'movie',
                year: 2020,
              }))
            : [],
        });
      }
      // The person page of a cast member (the tall movie's cast has the ids p0 to p3) or of a
      // crew member (c1 to c6).
      const person = /^\/api\/v2\/catalog\/people\/([pc])(\d)$/.exec(url.pathname);
      if (req.method === 'GET' && person) {
        const names: Record<string, string[]> = {
          p: ['Ann Actor', 'Bo Actor', 'Cy Actor', 'Di Actor'],
          c: [
            '',
            'Dana Director',
            'Wen Writer',
            'Vince Creator',
            'Pia Producer',
            'Sam Screen',
            'Pat Producer',
          ],
        };
        return send(200, {
          id: `${person[1]}${person[2]}`,
          name: names[person[1]!]![Number(person[2])],
          birth_date: '1940-04-25',
          birthplace: 'Springfield, USA',
          bio: options.longBio ? longBio : 'An actor from the fake server.',
        });
      }
      const watch = /^\/api\/v2\/watch\/(.+)$/.exec(url.pathname);
      if (req.method === 'GET' && watch) {
        if (watch[1] === 'e12') {
          // The second episode of the series: the one Next opens from the rewatch below.
          return send(200, {
            content_id: 'e12',
            title: 'Episode 1.2',
            type: 'episode',
            series_id: 's1',
            series_title: 'A Show',
            season_number: 1,
            episode_number: 2,
            subtitles: [],
            versions: [{ file_id: 'file-e12' }],
            ...(options.episodeInProgress ? { user_data: HALF_WATCHED } : {}),
          });
        }
        if (watch[1] === 'e9') {
          // The server counts a rewatch as played but keeps its position (the TV finding). It is
          // the first episode of the series, so the player has a next one.
          return send(200, {
            content_id: 'e9',
            title: 'Episode 1.1',
            type: 'episode',
            series_id: 's1',
            series_title: 'A Show',
            season_number: 1,
            episode_number: 1,
            subtitles: [],
            versions: [
              {
                file_id: 'file-e9',
                added_at: '2026-01-01T00:00:00.000Z',
                bitrate: 8000,
                codec_audio: 'aac',
                codec_video: 'h264',
                container: 'mp4',
                duration_seconds: 2700,
                file_size: 1000,
                hdr: false,
                marker_segments: [],
                resolution: '1080p',
                trickplay_available: false,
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
        return send(200, {
          content_id: watch[1],
          title: 'Played',
          type: 'movie',
          subtitles: [],
          versions: [
            {
              file_id: `file-${watch[1]}`,
              ...(options.playerTracks
                ? {
                    // The tracked file's audio and subtitle tracks, and three chapters.
                    ...trackedFiles(watch[1]!)[0],
                    file_id: `file-${watch[1]}`,
                    duration_seconds: 5400,
                    chapters: [0, 1800, 3600].map((start, n) => ({
                      title: `Chapter ${n + 1}`,
                      start_seconds: start,
                      end_seconds: start + 1800,
                    })),
                  }
                : {}),
              ...(options.markers
                ? {
                    duration_seconds: 5400,
                    ...INTRO_MARKERS,
                  }
                : {}),
            },
          ],
          // The movie of the detail page is half way through; the player reads it fresh.
          ...(watch[1] === 'm2'
            ? {
                user_data: {
                  position_seconds: 1350,
                  duration_seconds: 5400,
                  played: false,
                  watched_count: 0,
                  unplayed_count: 1,
                  in_progress_count: 1,
                },
              }
            : {}),
        });
      }
      // The downloaded subtitles of a file, and the remembered tracks of a title.
      const stored = /^\/api\/v2\/subtitles\/[\w-]+$/.test(url.pathname);
      if (options.pills && req.method === 'GET' && stored) {
        return send(200, {
          subtitles: [
            {
              id: '7',
              media_file_id: url.pathname.split('/').pop(),
              language: 'es',
              format: 'srt',
              provider: 'opensubtitles',
              release_name: 'Second.Title.2021.WEB',
              hearing_impaired: false,
              score: 90,
              created_at: '2026-01-01T00:00:00.000Z',
              timing: { offset_ms: 0, scale: 1 },
            },
          ],
        });
      }
      if (options.pills && /^\/api\/v2\/(audio-prefs|subtitle-prefs)\/[\w-]+$/.test(url.pathname)) {
        res.writeHead(204, cors);
        return res.end();
      }
      if (
        options.rejectProfileTokenOnce &&
        !profileTokenRejected &&
        req.headers['x-profile-token']
      ) {
        profileTokenRejected = true;
        return send(403, {
          type: 'https://silo.example/problems/profile_verification_required',
          code: 'profile_verification_required',
          title: 'Profile verification required',
          status: 403,
        });
      }
      const settingWrite = /^\/api\/v2\/settings\/values\/([^/]+)$/.exec(url.pathname);
      if (settingWrite && (req.method === 'PUT' || req.method === 'DELETE')) {
        const key = decodeURIComponent(settingWrite[1]!);
        const scope = url.searchParams.get('scope');
        const layer =
          scope === 'profile'
            ? writtenSettings
            : scope === 'profile_device'
              ? deviceSettings
              : null;
        if (req.method === 'DELETE') {
          layer?.delete(key);
          res.writeHead(204, cors);
          return res.end();
        }
        const { value } = JSON.parse(requestBody) as { value: unknown };
        layer?.set(key, value);
        return send(200, { key, scope, value, revision: 1 });
      }
      // The libraries of `homeLibraries` have numeric ids, as the real server's do.
      const route = options.homeLibraries
        ? url.pathname.replace(
            /^\/api\/v2\/library\/([123])\//,
            (_match, id: string) => `/api/v2/library/lib-${id === '3' ? 2 : 1}/`,
          )
        : url.pathname;
      const cardWrite = /^\/api\/v2\/(?:watched|home\/dismissals\/continue_watching)\/(\w+)$/.exec(
        route,
      );
      if (options.cardStates && cardWrite && req.method !== 'GET') {
        const list = route.includes('/dismissals/') ? dismissed : watched;
        if (req.method === 'DELETE') list.delete(cardWrite[1]!);
        else list.add(cardWrite[1]!);
        res.writeHead(204, cors);
        res.end();
        return;
      }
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
      const flagWrite = /^\/api\/v2\/(favorites|watchlist)\/(\w+)$/.exec(route);
      if (options.lists && flagWrite) {
        const [, list, id] = flagWrite as unknown as [string, string, string];
        const others = lists[list]!.filter((entry) => entry !== id);
        lists[list] = req.method === 'PUT' ? [id, ...others] : others;
        res.writeHead(204, cors);
        res.end();
        return;
      }
      switch (`${req.method} ${route}`) {
        case 'GET /api/v2/system/info':
          return send(200, { api_major: 2, server_version: 'fake' });
        case 'GET /api/v2/capabilities/metadata-ai':
          if (!options.translation) return send(404, { title: 'not found', status: 404 });
          return send(200, {
            state: 'available',
            allowed: true,
            on_view: options.translation,
            revision: 'r1',
          });
        case 'POST /api/v2/catalog/items/m2/translate-description':
          translated = true;
          return send(202, { id: '1', content_id: 'm2', status: 'pending', target_language: 'de' });
        case 'GET /api/v2/settings/contract/capabilities':
          if (settingsUnknown) return send(404, { title: 'not found', status: 404 });
          return send(200, { state: 'available', allowed: true, manifest_revision: 40 });
        case 'GET /api/v2/settings/values/effective':
          if (settingsUnknown) return send(404, { title: 'not found', status: 404 });
          return send(200, {
            items: url.searchParams.getAll('keys').map((key) => ({
              key,
              value: effectiveLayer(key)
                ? effectiveLayer(key)!.get(key)
                : key === 'ui.title_art'
                  ? (options.titleArt ?? true)
                  : key.startsWith('catalog.hide_unwatched')
                    ? (options.spoilers ?? false)
                    : key === 'playback.auto_play_next'
                      ? options.upNext !== undefined && options.upNext.autoPlay !== false
                      : key === 'ui.next_up_mode'
                        ? 'combined'
                        : key === 'ui.disabled_library_ids' || key === 'ui.library_order'
                          ? null
                          : key === 'playback.next_up_enabled'
                            ? true
                            : key === 'playback.next_up_prompt_seconds'
                              ? 30
                              : key === 'ui.theme_music_enabled'
                                ? (options.themeMusic ?? false)
                                : key === 'playback.buffering_quality_mode'
                                  ? (options.buffering ?? 'always')
                                  : key.startsWith('ui.card_overlays') || key === 'ui.app_language'
                                    ? null
                                    : false,
              source: !effectiveLayer(key)
                ? 'default'
                : effectiveLayer(key) === writtenSettings
                  ? 'profile'
                  : 'profile_device',
              definition_revision: 1,
            })),
            revision: 40,
          });
        case 'GET /api/v2/settings/overlay-config':
          if (settingsUnknown) return send(404, { title: 'not found', status: 404 });
          return send(200, {
            enabled: true,
            // The pill preset prefers glyphs, and no item says otherwise.
            defaults: JSON.stringify({ version: 2, preset: 'pill', order: [], items: {} }),
            image_uploads_available: false,
            images: [],
            quick_actions_default: 'both',
            quick_actions_enabled: false,
          });
        case 'GET /api/v2/catalog/themes/capabilities':
          return send(200, {
            state: 'available',
            allowed: true,
            delivery: 'local_direct_play',
            transcode: true,
            cluster_routing: false,
            grant_lifetime_seconds: 60,
            revision: 'r1',
          });
        case 'POST /api/v2/catalog/items/42/themes/5/playback':
          // The grant points at a file the mock never serves: the app must stay quiet.
          return send(200, {
            url: '/audio/theme-grant.mp3',
            expires_at: new Date(Date.now() + 60_000).toISOString(),
            delivery: 'original',
            content_type: 'audio/mpeg',
          });
        case 'GET /api/v2/auth/providers':
          return send(200, {
            items: [
              { id: 'local', display_name: 'Silo account', mode: 'credentials', default: true },
            ],
            password_login: password,
          });
        case 'POST /api/v2/auth/login':
          return send(200, tokens);
        case 'POST /api/v2/auth/refresh':
          // After a relaunch the app holds only the refresh token and asks for an access token.
          return send(200, tokens);
        case 'POST /api/v2/auth/logout':
          res.writeHead(204, cors);
          return res.end();
        case 'GET /api/v2/auth/device/capability':
          return send(200, { state: code ? 'available' : 'disabled', allowed: code, cancel: true });
        case 'POST /api/v2/auth/device/start':
          return send(201, {
            device_code: 'fake-device-code',
            user_code: '4821-7730',
            verification_uri: 'https://silo.example.test/activate',
            verification_uri_complete: 'https://silo.example.test/activate?code=48217730',
            interval: 1,
            expires_in: 900,
            expires_at: new Date(Date.now() + 900_000).toISOString(),
          });
        case 'POST /api/v2/auth/device/poll':
          polls += 1;
          if (polls < 2 || options.codePending) {
            return send(200, { status: 'pending', opened: false, poll_after: 1 });
          }
          return send(200, {
            status: 'approved',
            opened: true,
            poll_after: 1,
            profile_id: '',
            profile_token: '',
            temporary: false,
            tokens,
          });
        case 'GET /api/v2/profiles':
          return send(200, { items: profiles });
        case 'POST /api/v2/profiles': {
          const input = JSON.parse(requestBody) as {
            name: string;
            pin?: string;
            is_child?: boolean;
          };
          const created: FakeProfile = {
            id: `profile-${profiles.length + 1}`,
            name: input.name,
            has_pin: Boolean(input.pin),
            is_primary: false,
            is_child: input.is_child === true,
          };
          profiles.push(created);
          return send(201, created);
        }
        case 'POST /api/v2/profiles/profile-2/verify-pin':
          return send(200, { valid: true, expires_at: null, profile_token: 'pvt-fake' });
        case 'GET /api/v2/theme/branding':
          return send(200, {
            server_name: name,
            login_subtitle: '',
            accent_color: '#e5a00d',
            storage_available: false,
          });
        case 'GET /api/v2/user/libraries': {
          if (options.homeLibraries) {
            const hidden = (writtenSettings.get('ui.disabled_library_ids') ?? []) as number[];
            const all = [
              { id: '1', name: 'Movies', type: 'movies' },
              { id: '2', name: 'More Movies', type: 'movies' },
              { id: '3', name: 'Shows', type: 'series' },
            ];
            return send(200, {
              items:
                url.searchParams.get('include_hidden') === 'true'
                  ? all
                  : all.filter((library) => !hidden.includes(Number(library.id))),
            });
          }
          return send(200, {
            items: [
              { id: 'lib-1', name: 'Movies', type: 'movies' },
              ...(withSeriesLibrary ? [{ id: 'lib-2', name: 'Shows', type: 'series' }] : []),
            ],
          });
        }
        case 'GET /api/v2/playback/capabilities':
          return send(200, {
            state: 'available',
            allowed: true,
            protocol_versions: [3],
            features: [
              'sequenced_progress_v1',
              ...(options.markers ? ['marker_segments_v1'] : []),
              ...(options.learnedLimit || options.speedTest ? ['buffering_quality_v1'] : []),
              ...(options.speedTest ? ['connection_speed_v1'] : []),
            ],
            installation_id: 'install-1',
            deliveries: [],
            revision: 'r',
          });
        case 'GET /api/v2/playback/bandwidth-probe': {
          if (options.speedTest === 'limited') {
            res.writeHead(429, {
              ...cors,
              'Content-Type': 'application/problem+json',
              'Retry-After': '5',
              // The page is on another origin here; a TV app loaded from file:// needs no such line.
              'Access-Control-Expose-Headers': 'Retry-After',
            });
            return res.end(
              JSON.stringify({ type: 'about:blank', title: 'Too Many Requests', status: 429 }),
            );
          }
          res.writeHead(200, {
            ...cors,
            'Access-Control-Expose-Headers': 'Silo-Connection-Receipt',
            'Content-Type': 'application/octet-stream',
            'Silo-Connection-Receipt': 'e2e-receipt',
          });
          const chunk = Buffer.alloc(64 * 1024);
          // Until the client hangs up: a steady stream, longer than any test window.
          const timer = setInterval(() => res.write(chunk), 50);
          res.on('close', () => clearInterval(timer));
          return;
        }
        case 'POST /api/v2/playback/bandwidth-probe/results': {
          const result = JSON.parse(requestBody) as {
            kbps: number;
            lower_bound: boolean;
            transport: string;
          };
          storedProbe = {
            kbps: result.kbps,
            lower_bound: result.lower_bound,
            transport: result.transport,
            measured_at: new Date().toISOString(),
          };
          res.writeHead(204, cors);
          return res.end();
        }
        case 'GET /api/v2/playback/connection':
          return send(200, {
            connection: 'c1',
            ...(options.speedTest ? { auto_budget_kbps: 8000 } : {}),
            ...(storedProbe ? { probe: storedProbe } : {}),
            learned_limit: learnedLimit
              ? {
                  kbps: 4567,
                  observed_at: '2026-10-17T12:00:00.000Z',
                  expires_at: '2099-01-01T00:00:00.000Z',
                }
              : null,
          });
        case 'DELETE /api/v2/playback/connection/learned-limit':
          learnedLimit = false;
          res.writeHead(204, cors);
          return res.end();
        case 'POST /api/v2/playback/start':
          return send(201, {
            outcome: 'playable',
            protocol_version: 3,
            session_id: 'e2e-session',
            playback_plan: {
              plan_id: 'plan:1',
              plan_attempt_key: 'v3:1',
              delivery: 'original_http',
              session_id: 'e2e-session',
              selected_tracks: options.subtitleOn ? { subtitle: { id: 'sub-1', index: 0 } } : {},
              effective_recipe: options.buffering ? { bitrate_kbps: 10_000 } : {},
              // A quality choice, so the options panel has a Video tab.
              available_qualities: [{ label: '1080p', preserves_source: false }],
              ...(options.upNext ? { effective_media_file_id: 'file-e9' } : {}),
              ...playerTracksPlan,
              source: { duration_seconds: options.upNext ? 2700 : 5400 },
              stream: { container: 'mp4', url: '/api/v2/stream/e2e-session?st=x' },
              timeline: { player_start_seconds: 0, timeline_offset_seconds: 0 },
              ...(options.hlsStart === undefined
                ? {}
                : {
                    stream: { protocol: 'hls', url: '/api/v2/stream/e2e-session/index.m3u8?st=x' },
                    timeline: {
                      can_seek_anywhere: true,
                      player_start_seconds: options.hlsStart,
                      timeline_offset_seconds: 0,
                    },
                  }),
            },
          });
        case 'POST /api/v2/playback/e2e-session/replan':
          return send(200, {
            outcome: 'playable',
            protocol_version: 3,
            session_id: 'e2e-session',
            playback_plan: {
              plan_id: 'plan:2',
              plan_attempt_key: 'v3:2',
              delivery: 'original_http',
              session_id: 'e2e-session',
              selected_tracks: options.subtitleOn ? { subtitle: { id: 'sub-1', index: 0 } } : {},
              ...playerTracksPlan,
              effective_recipe: { bitrate_kbps: 5000 },
              degradation_warnings: [],
              available_qualities: [{ label: '1080p', preserves_source: false }],
              source: { duration_seconds: 5400 },
              stream: { container: 'mp4', url: '/api/v2/stream/e2e-session?st=y' },
              timeline: { player_start_seconds: 0, timeline_offset_seconds: 0 },
            },
          });
        case 'POST /api/v2/playback/e2e-session/progress':
          return send(200, { outcome: 'applied' });
        case 'DELETE /api/v2/playback/e2e-session':
          return send(200, { outcome: 'stopped' });
        case 'POST /api/v2/playback/sessions/e2e-session/control/ws-ticket':
          // The control socket's ticket: 43 base64url characters, as the app checks.
          return send(200, {
            ticket: 'e2e-control-ticket-e2e-control-ticket-e2e-0',
            protocol: 'silo.playback-control.v2',
            expires_in: 30,
            max_connection_seconds: 3600,
          });
        case 'GET /api/v2/stream/e2e-session/index.m3u8':
          res.writeHead(200, { ...cors, 'Content-Type': 'application/vnd.apple.mpegurl' });
          return res.end(
            [
              '#EXTM3U',
              '#EXT-X-VERSION:3',
              '#EXT-X-TARGETDURATION:4',
              '#EXT-X-PLAYLIST-TYPE:VOD',
              ...Array.from({ length: 5400 / 4 }, (_, n) => `#EXTINF:4.0,\nseg_${n}.ts`),
              '#EXT-X-ENDLIST',
            ].join('\n'),
          );
        case 'GET /api/v2/stream/e2e-session':
          // The media never answers: the player keeps its loading cue.
          return;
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
          // The request just hangs, like the media stream below.
          if (options.homeCapabilitiesNeverAnswer) return;
          return send(200, {
            state: 'available',
            allowed: true,
            revision: 'r',
            section_item_limit_max: 100,
            row_item_limit_max: 100,
          });
        case 'GET /api/v2/progress':
          // What the end screen's On Deck row reads: the movie, and the rewatch episode of the
          // series that plays (which the row leaves out).
          return send(200, {
            items: [
              {
                media_item_id: 'm2',
                position_seconds: 1350,
                duration_seconds: 5400,
                completed: false,
                updated_at: '2026-01-02T03:04:05.000Z',
              },
              ...(withRewatch
                ? [
                    {
                      media_item_id: 'e9',
                      position_seconds: 600,
                      duration_seconds: 2700,
                      completed: false,
                      updated_at: '2026-01-01T03:04:05.000Z',
                    },
                  ]
                : []),
              ...(options.upNext?.rich
                ? [1, 2, 3].map((n) => ({
                    media_item_id: `o${n}`,
                    position_seconds: 600,
                    duration_seconds: 1140,
                    completed: false,
                    updated_at: `2026-01-01T02:0${n}:05.000Z`,
                  }))
                : []),
            ],
          });
        case 'GET /api/v2/recommendations/discover': {
          const titles = [
            { content_id: 'm1', title: 'First Title', type: 'movie', year: 2019 },
            { content_id: 'm2', title: 'Second Title', type: 'movie', year: 2018 },
            { content_id: 'm3', title: 'Third Title', type: 'movie', year: 2020 },
          ];
          const rows = [
            {
              type: 'cluster',
              kind: 'cluster',
              key: '0',
              title: 'Because you enjoy Crime',
              title_key: 'home.section.becauseYouEnjoy',
              title_args: { genres: 'Krimi' },
              items: titles,
            },
            {
              type: 'popular',
              kind: 'popular',
              title: 'Popular on This Server',
              title_key: 'home.section.popularOnServer',
              items: titles.slice(1),
            },
            { type: 'editorial', title: 'Picked by hand', items: titles.slice(0, 2) },
          ];
          return send(200, { items: rows });
        }
        case 'GET /api/v2/recommendations/section/cluster':
        case 'GET /api/v2/recommendations/section/popular':
          return send(200, {
            type: 'popular',
            title: 'Popular on This Server',
            items: Array.from({ length: 14 }, (_, i) => ({
              content_id: `rec${i + 1}`,
              title: `Pick ${i + 1}`,
              type: 'movie',
              year: 2020,
            })),
          });
        case 'GET /api/v2/recommendations/taste-profile':
          return send(200, {
            top_genres: ['Krimi', 'Drama', 'Science-Fiction', 'Dokumentation', 'Abenteuer'],
            favorite_directors: ['Ann Example', 'Bo Sample', 'Cleo Specimen'],
            signal_counts: { watched: 12 },
          });
        case 'GET /api/v2/home/sections/trending/items':
          return send(200, featuredSection('trending'));
        case 'GET /api/v2/library/lib-1/sections/lib-trending/items':
          return send(200, featuredSection('lib-trending'));
        case 'GET /api/v2/home/sections':
          return send(200, {
            sections: [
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
                    ...(options.badges ? { overlay_summary: { resolution: '2160p' } } : {}),
                  },
                  ...(withRewatch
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
                  ...(withLongRow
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
                total_count: (withRewatch ? 2 : 1) - dismissed.size,
              },
              {
                id: 'recently_added',
                section_type: 'recently_added',
                title: 'Recently Added',
                title_key: 'home.section.recentlyAdded',
                items: [
                  ...(withSeries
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
                    ...cardState('m3'),
                  },
                ],
                total_count: 40,
              },
            ],
          });
        case 'POST /api/v2/catalog/query': {
          const query = JSON.parse(requestBody) as {
            source: string;
            sort?: string;
            order?: string;
            type?: string;
          };
          const series = { id: 's1', title: 'A Show', year: 2020 };
          const items = lists[query.source]!.map((id) => ({
            content_id: id,
            type: id === 's1' ? 'series' : 'movie',
            ...(id === 's1' ? { play_content_id: 'e11' } : {}),
            title: [series, ...MOVIES].find((entry) => entry.id === id)!.title,
            year: [series, ...MOVIES].find((entry) => entry.id === id)!.year,
            user_state: {
              in_watchlist: lists.watchlist!.includes(id),
              is_favorite: lists.favorites!.includes(id),
              not_interested: false,
              played: lists.history!.includes(id),
            },
          })).filter(({ type }) => !query.type || query.type === 'video' || query.type === type);
          const applied = query.sort
            ? { field: query.sort, order: query.order }
            : savedSorts[query.source];
          if (applied?.field === 'title') {
            const direction = applied.order === 'desc' ? -1 : 1;
            items.sort((a, b) => a.title.localeCompare(b.title) * direction);
          }
          return send(200, {
            items,
            total: items.length,
            total_exact: true,
            window_cursor: 'w',
            page: { has_more: false },
            ...(applied?.field ? { effective_sort: applied } : {}),
          });
        }
        case 'GET /api/v2/collections/capabilities':
          return send(200, {
            sort_preference_kinds: options.lists
              ? ['library', 'user', 'watchlist', 'favorites']
              : [],
          });
        case 'PUT /api/v2/collections/sort-preference': {
          const sort = JSON.parse(requestBody) as {
            collection_kind: string;
            field: string;
            order: string;
          };
          savedSorts[sort.collection_kind] = { field: sort.field, order: sort.order };
          return send(200, sort);
        }
        case 'POST /api/v2/history/remove': {
          const { targets } = JSON.parse(requestBody) as { targets: { content_id: string }[] };
          lists.history = lists.history!.filter(
            (id) => !targets.some((target) => target.content_id === id),
          );
          res.writeHead(204, cors);
          res.end();
          return;
        }
        case 'GET /api/v2/catalog':
          // A text search: the titles that contain the text, "Saga One" and "Saga Three" for "sag".
          if (url.searchParams.has('q')) {
            const text = (url.searchParams.get('q') ?? '').toLowerCase();
            const found = [
              ...MOVIES.map((movie) => asCard(movie)),
              ...sagaFilms.map((film) => ({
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
          if (url.searchParams.get('source') === 'person') {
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
            const kind = url.searchParams.get('type');
            const items =
              kind === 'movie' ? movies : kind === 'series' ? series : [...movies, ...series];
            return send(200, {
              items: items.slice(0, Number(url.searchParams.get('limit') ?? 50)),
              total: items.length,
              total_exact: true,
              page: { has_more: false },
            });
          }
          // A row's full list (Explore all) comes through the catalog with source=section.
          if (url.searchParams.get('source') === 'section') {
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
          if (url.searchParams.get('library_id') === 'lib-1') {
            if (
              options.noWatchRules &&
              (url.searchParams.get('groups') ?? '').includes('"watched"')
            )
              return send(422, { type: 'about:blank', title: 'Unprocessable', status: 422 });
            const items = [
              ...browseTitles(url.searchParams).map((movie) => asCard(movie, options.badges)),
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
        // The Movies and Series tabs: Recommended rows, the facets, the letters, the collections.
        case 'GET /api/v2/library/lib-1/sections':
          return send(200, {
            sections: [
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
            ],
          });
        case 'GET /api/v2/library/lib-2/sections':
          return send(200, { sections: [] });
        case 'GET /api/v2/catalog/search/capabilities':
          return send(200, {
            allowed: true,
            revision: 'r',
            state: 'available',
            extended_query_rules: true,
            ...(withBoxSet ? { box_sets: true, people_media_scope: true } : {}),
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
          const body = JSON.parse(requestBody || '{}') as { groups?: FakeGroup[] };
          const counts = new Map<string, number>();
          const matching = filterTitles(body.groups ?? []);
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
            collections: [],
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
          return send(404, { title: 'not found', status: 404 });
      }
    };
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen, stills };
}

/** The page's playback control socket, served by the test instead of a server. */
export interface ControlSocketHandle {
  /** What the app sent, parsed, in order (hello first). */
  received: Record<string, unknown>[];
  /** Whether the app closed the socket (or it was never opened). */
  closed(): boolean;
  /** Sends a frame to the app; fails when the app has not connected. */
  send(frame: Record<string, unknown>): void;
}

/**
 * Takes over the page's control WebSocket with Playwright's `routeWebSocket` (no server behind it).
 * The hello and every answer are only recorded: the socket accepts whatever the app sends.
 */
export async function routeControlSocket(page: Page): Promise<ControlSocketHandle> {
  const received: Record<string, unknown>[] = [];
  let route: WebSocketRoute | null = null;
  let closed = true;
  await page.routeWebSocket(/\/api\/v2\/playback\/sessions\/[^/]+\/control\/ws$/, (ws) => {
    route = ws;
    closed = false;
    ws.onMessage((message) => {
      received.push(JSON.parse(String(message)) as Record<string, unknown>);
    });
    ws.onClose(() => {
      closed = true;
    });
  });
  return {
    received,
    closed: () => closed,
    send: (frame) => {
      if (!route) throw new Error('the app has not opened the control socket');
      route.send(JSON.stringify(frame));
    },
  };
}

/** Closes every fake server this process started; each spec file registers it with `test.afterAll`. */
export async function stopFakeServers() {
  for (const server of servers) server.closeAllConnections();
  await Promise.all(servers.map((server) => new Promise((done) => server.close(done))));
}
