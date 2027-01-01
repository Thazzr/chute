import type { ItemDetail } from '../../features/detail/info';
import { getPlatform } from '../../platform';
import type { EpisodeRef } from '../episodes/neighbours';

const STORAGE_KEY = 'chute.settings.pauseQr';

export function getPauseQr(): boolean {
  return getPlatform().storage.get(STORAGE_KEY) !== 'off';
}

export function setPauseQr(on: boolean): void {
  getPlatform().storage.set(STORAGE_KEY, on ? 'on' : 'off');
}

// Only bounded provider IDs reach the encoder, never a URL supplied by the server.
function tmdbId(id: string | undefined): boolean {
  return typeof id === 'string' && /^[1-9]\d{0,15}$/.test(id);
}

export function pauseLink(
  detail: ItemDetail,
  series: ItemDetail | undefined,
  single: EpisodeRef | undefined,
) {
  const imdb = detail.imdb_id;
  const imdbLink =
    typeof imdb === 'string' && /^tt\d{7,16}$/.test(imdb) && /[1-9]/.test(imdb)
      ? { provider: 'IMDb', url: `https://www.imdb.com/title/${imdb}/` }
      : null;
  if (detail.type === 'movie' && !series) {
    if (imdbLink) return imdbLink;
    return tmdbId(detail.tmdb_id)
      ? { provider: 'TMDB', url: `https://www.themoviedb.org/movie/${detail.tmdb_id}` }
      : null;
  }

  const { season_number: season, episode_number: episode } = detail;
  if (
    detail.type !== 'episode' ||
    !single ||
    single.contentId !== detail.content_id ||
    season !== single.seasonNumber ||
    episode !== single.episodeNumber ||
    series?.type !== 'series' ||
    series.content_id !== detail.series_id
  ) {
    return null;
  }
  if (imdbLink && imdb !== series.imdb_id) return imdbLink;

  return tmdbId(detail.tmdb_id)
    ? { provider: 'TMDB', url: `https://www.themoviedb.org/tv/episode/${detail.tmdb_id}` }
    : null;
}
