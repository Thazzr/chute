// A title that is not in the library, in the fields the app's title page reads (DetailHero, CreditRow).
import { imageSlots, slotWidth, tmdbPicture } from '../../ui/media';
import { castRow, type CreditEntry } from '../detail/credits';
import type { HeroItem } from '../detail/info';
import { COVER_MAX_HEIGHT } from '../detail/layout';
import type { RequestDetail } from './queries';

/** What the hero reads. The fields that both documents name alike come along as they are. */
export function heroItem(title: RequestDetail): HeroItem {
  const { media_type: type, creators, director, vote_average: votes = 0 } = title;
  const movieCrew = director ? [{ name: director, job: 'Director' }] : [];
  return {
    ...title,
    type,
    studios: title.production_companies,
    crew: type === 'series' ? creators.map((name) => ({ name, job: 'Creator' })) : movieCrew,
    ratings: votes > 0 ? [{ source: 'tmdb', name: 'TMDB', display: votes.toFixed(1) }] : [],
    poster_url:
      tmdbPicture(title.poster_path, 'poster', slotWidth((COVER_MAX_HEIGHT * 2) / 3, 1)) ??
      undefined,
  };
}

/** The cast in the server's order. Its people carry no id: they have no page here. */
export const castEntries = (title: RequestDetail): CreditEntry[] =>
  castRow({
    cast: title.cast.map(({ name, character = '', profile_path }, order) => ({
      name,
      character,
      order,
      photo_url: tmdbPicture(profile_path, 'portrait', imageSlots.rowPoster()) ?? undefined,
    })),
  });
