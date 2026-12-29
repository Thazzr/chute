// The titles, and the parts of their answers, that several areas of the fake server share.

export interface FakeTitle {
  id: string;
  title: string;
  year: number;
  genre: string;
  rating: string;
  watched: boolean;
}

/** The titles of the Movies library. */
export const MOVIES: FakeTitle[] = [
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

export const asCard = (movie: FakeTitle, badges = false) => ({
  content_id: movie.id,
  title: movie.title,
  type: 'movie',
  year: movie.year,
  ...(badges ? { overlay_summary: { resolution: '2160p' } } : {}),
});

/** A title whose file has everything the badges show, as a real library's do. */
export const FULL_BADGES = {
  overlay_summary: {
    resolution: '2160p',
    hdr: 'DV HDR10+',
    audio: 'DTS-HD',
    release_type: 'BluRay',
  },
  content_rating: 'PG-13',
  rating_imdb: 7.9,
  rating_tmdb: 8.1,
  rating_rt_critic: 91,
  show_status: 'ended',
};

/** The featured section of Home or of the Movies library: the first three titles as slides. */
export const featuredSection = (id: string) => ({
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

/** A row of collections. It is flagged as featured, which must not make it a hero carousel. */
export const collectionSection = () => ({
  id: 'shelf',
  section_type: 'collection_posters',
  title: 'Shelf',
  featured: true,
  item_limit: 20,
  is_custom: true,
  customized: false,
  total_count: 2,
  items: [],
  collections: [
    { id: 'c1', source: 'library', library_id: 'lib-2', title: 'Space Saga', item_count: 1 },
    {
      id: 'u1',
      source: 'user',
      creator_profile_id: 'profile-1',
      title: 'Rainy Days',
      item_count: 2,
    },
  ].map((card) => ({ ...card, poster_url: '', poster_is_collage: false })),
});

/** What every detail page has, empty. */
export const BASE_ITEM = {
  genres: [],
  status: 'matched',
  cast: [],
  crew: [],
  versions: [],
  ratings: [],
  subtitles: [],
};

/** What the player's pause view tells when there is more of everything than it has room for. */
export const LONG_STORY = {
  logo_url: '/img/logo.png',
  overview: 'A long evening in a quiet town, and one call that does not end as it began. '.repeat(
    20,
  ),
  cast: Array.from({ length: 12 }, (_, order) => ({
    person_id: `p${order}`,
    name: `Person ${order + 1} with a Long Name`,
    character: `Role ${order + 1} with a Name as Long`,
    order,
  })),
};

/** The watch state of the episode of `episodeInProgress`. */
export const HALF_WATCHED = {
  played: false,
  position_seconds: 1350,
  duration_seconds: 2700,
  in_progress_count: 1,
  unplayed_count: 1,
  watched_count: 0,
};

/** Two files of a title with their tracks: the 2160p one is the sharper and 5 minutes longer. */
export const trackedFiles = (id: string) =>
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
