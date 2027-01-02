// What a card shows of a catalog item, as pure functions: its caption lines, the picture it uses
// and how far along it is.
import type { components } from '../../api/generated/schema';
import type { MessageKey } from '../../i18n';
import { resumePoint } from '../../playback/resume';
import type { NameEpisode } from './episodeName';
import {
  CARD_FOCUS_SCALE,
  CARD_SIZE,
  GRID_CARD_SIZE,
  HERO_LOGO_WIDTH,
  type CardShape,
} from './layout';

export type CatalogItem = components['schemas']['CatalogItem'];
export type CatalogBoxSet = components['schemas']['CatalogBoxSet'];
/** A card of a row of collections on Home or in a library. */
export type SectionCollection = components['schemas']['SectionCollectionCard'];

/**
 * The width of a picture the app asks the server for: the widest its slot is drawn at (CSS px,
 * the focus scale included) times the device pixel ratio, rounded up. The server answers with the
 * narrowest cached size that is at least this wide (poster ladder 300/500/1000, backdrop
 * 300/1920/2560, still 300/500/1280, logo 500/500/1280), so nothing is fetched at a size the
 * screen cannot show: a row poster of 185 px is the 300 px picture at ratio 1 and the 500 px one
 * at ratio 2.
 */
export function requestedWidth(cssWidth: number, scale: number, ratio: number): number {
  return Math.ceil(cssWidth * scale * ratio);
}

/**
 * The device pixel ratio of the running window; a missing or non-positive value counts as 1. It is
 * read at run time and never assumed: a firmware update moved the test TV from ratio 2 to 1.
 */
export function devicePixelRatio(): number {
  const ratio = window.devicePixelRatio;
  return ratio > 0 ? ratio : 1;
}

/** The slot's width in device pixels at the running window's ratio, the focus scale included. */
export const slotWidth = (cssWidth: number, scale = CARD_FOCUS_SCALE) =>
  requestedWidth(cssWidth, scale, devicePixelRatio());

/**
 * The hero's full-bleed backdrop (the featured carousel and the focused card's large layer). The
 * ladder is 300/1920/2560; 1920 is the 1080p picture at every ratio.
 */
export const BACKDROP_WIDTH = 1920;

/**
 * The backdrop of a landscape card, 315 px wide (331 px focused). The ladder has nothing between
 * 300 and 1920, and a full-HD picture per card is what made the first row heavy on the TV; 300 is
 * 5 % narrower than the card (10 % under the focused one). The same at every device pixel ratio.
 */
export const CARD_BACKDROP_WIDTH = 300;

/** The widths of the slots of a request, in CSS px with their scale; see `requestedWidth`. */
export const imageSlots = {
  /** A poster in a row. */
  rowPoster: () => slotWidth(CARD_SIZE.poster.width),
  /** A poster in a browse grid. */
  gridPoster: () => slotWidth(GRID_CARD_SIZE.width),
  /** A still on a wide card of a row. */
  still: () => slotWidth(CARD_SIZE.landscape.width),
  /** The hero's title art, which is not scaled by focus. */
  logo: () => slotWidth(HERO_LOGO_WIDTH, 1),
  /** A cast or crew portrait, drawn at the width of its card. */
  photo: () => slotWidth(CARD_SIZE.poster.width),
};

/** The image query of a request that fills rows; the focused card's hero reads its large picture on its own. */
export const rowImageQuery = () => ({
  poster_width: imageSlots.rowPoster(),
  backdrop_width: CARD_BACKDROP_WIDTH,
  logo_width: imageSlots.logo(),
  still_width: imageSlots.still(),
});

/** The image query of the featured section, the hero carousel: its slides draw the backdrop and text only. */
export const featuredImageQuery = () => ({ backdrop_width: BACKDROP_WIDTH });

/**
 * The image query of a request that fills a grid of posters. Every grid draws poster cards, and an
 * episode there shows its series poster, so no still is asked for.
 */
export const gridImageQuery = () => ({
  poster_width: imageSlots.gridPoster(),
});

export const isEpisode = (item: CatalogItem) => item.type.trim().toLowerCase() === 'episode';

/** An episode is shown under its series; the episode's own title only when the series is unknown. */
export function cardTitle(item: CatalogItem): string {
  return isEpisode(item) ? item.series_title || item.title : item.title;
}

type EpisodePlace = Pick<CatalogItem, 'season_number' | 'episode_number'>;
type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

/**
 * The line under a poster card's title, as the web has it: `episodeNumbers` (or the air date, see
 * `NameEpisode`) for an episode that knows both numbers; else the year of a movie, and the year
 * and "Series" for a series (the card sets it in capitals).
 */
export function cardSubtitle(item: CatalogItem, t: Translate, name: NameEpisode): string {
  if (isEpisode(item)) return name(item, episodeNumbers(item, t)).label ?? '';
  const series = item.type.trim().toLowerCase() === 'series';
  return [item.year ? String(item.year) : null, series ? t('card.series') : null]
    .filter(Boolean)
    .join(' ');
}

/**
 * The lines under a wide card (Continue Watching, Next Up): the title is `cardTitle`; this is the
 * rest, as the web has it. `episode` is "Season 4 Episode 7 • Title", or "Nov 20, 2026 • Title" for
 * an episode named by its air date (without the title when the series' title is not known, since
 * the card's title is then the episode's own); `status` is
 * "Next Episode" on a Next Up card, else the minutes left ("12 min left") once the length is known.
 */
export function wideCaption(
  item: CatalogItem,
  t: Translate,
  name: NameEpisode,
): { episode: string | null; status: string | null } {
  const episode = episodeLine(item, 'card.wide.episode', ' • ', t, name);
  if (item.item_source === 'next_up') return { episode, status: t('card.wide.nextEpisode') };
  const total = item.duration_seconds ?? (item.runtime ? item.runtime * 60 : 0);
  if (total <= 0) return { episode, status: null };
  const left = Math.max(0, total - (item.position_seconds ?? 0));
  return { episode, status: t('card.wide.minutesLeft', { minutes: Math.round(left / 60) }) };
}

/**
 * The lines under a card of the end screen's On Deck row, in the web's wording: `episode` is
 * "S1:E4 · Episode title" (the code alone when the card's title is the episode's own), `status` the
 * minutes left ("9 min left"), left out at 0 minutes and while the length is not known.
 */
export function onDeckCaption(
  item: CatalogItem,
  t: Translate,
  name: NameEpisode,
): { episode: string | null; status: string | null } {
  const episode = episodeLine(item, 'media.episode.code', ' · ', t, name);
  const total = item.duration_seconds ?? (item.runtime ? item.runtime * 60 : 0);
  const minutes = Math.round(Math.max(0, total - (item.position_seconds ?? 0)) / 60);
  return { episode, status: minutes > 0 ? t('card.onDeck.minutesLeft', { minutes }) : null };
}

/** An episode's label in the wording of `numbers`, with its title where the card's is the series'. */
function episodeLine(
  item: CatalogItem,
  numbers: 'card.wide.episode' | 'media.episode.code',
  separator: string,
  t: Translate,
  name: NameEpisode,
): string | null {
  const { season_number: season, episode_number: episode } = item;
  const known = season !== undefined && episode !== undefined;
  const { label, title } = name(item, known ? t(numbers, { season, episode }) : null);
  if (label === null) return null;
  return item.series_title && title ? `${label}${separator}${title}` : label;
}

/** "S1 · E3" (German "S1 · F3"), for an episode that knows both numbers. */
export function episodeNumbers(
  { season_number: season, episode_number: episode }: EpisodePlace,
  t: Translate,
): string | null {
  if (season === undefined || episode === undefined) return null;
  return t('media.episode.numbers', { season, episode });
}

/** A poster card's picture; an episode shows its series (or season) poster rather than a still. */
export function posterArt(item: CatalogItem): { url?: string; thumbhash?: string } {
  if (isEpisode(item)) {
    if (item.series_poster_url) {
      return { url: item.series_poster_url, thumbhash: item.series_poster_thumbhash };
    }
    if (item.season_poster_url) {
      return { url: item.season_poster_url, thumbhash: item.season_poster_thumbhash };
    }
  }
  return { url: item.poster_url, thumbhash: item.poster_thumbhash };
}

/** A landscape card's picture: the backdrop (in Continue Watching it is the season or series'). */
export function landscapeArt(item: CatalogItem): { url?: string; thumbhash?: string } {
  if (item.backdrop_url) return { url: item.backdrop_url, thumbhash: item.backdrop_thumbhash };
  if (item.series_backdrop_url) {
    return { url: item.series_backdrop_url, thumbhash: item.series_backdrop_thumbhash };
  }
  return {};
}

/**
 * How far into the item the profile is, 0 to 1, or null when there is no resume position. A
 * "next up" card has none: nothing of it has been watched yet.
 */
export function watchedFraction(item: CatalogItem): number | null {
  if (item.item_source === 'next_up') return null;
  const total = item.duration_seconds ?? (item.runtime ? item.runtime * 60 : 0);
  // The bar and the Resume button share one rule: no resume point, no bar.
  const position = resumePoint({ position_seconds: item.position_seconds }, total);
  if (position === null || !total || total <= 0) return null;
  return Math.max(0, Math.min(1, position / total));
}

/** The cards of a row by its section type, as the web does: wide for the progress rows, else posters. */
export function sectionCardShape(sectionType: string): CardShape {
  return sectionType === 'continue_watching' || sectionType === 'next_up' ? 'landscape' : 'poster';
}

/** "2001–2011", or one year when both are the same; null when the server gave no year. */
export function yearsText(first: number | undefined, last: number | undefined): string | null {
  const from = first ?? last;
  const to = last ?? first;
  if (from === undefined || to === undefined) return null;
  return from === to ? String(from) : `${from}–${to}`;
}

/** "12 titles", or "1 title": what a collection holds. */
export function titleCountText(count: number, t: Translate): string {
  return count === 1 ? t('library.collections.one') : t('library.collections.many', { count });
}

/** "8 films", or "1 film". */
export function filmCountText(count: number, t: Translate): string {
  return count === 1 ? t('boxset.filmOne') : t('boxset.films', { count });
}

/**
 * The two caption lines of a box set card: its title, then how far the profile got ("5 / 8
 * watched") once a film is played, else the years the films span, else the film count.
 */
export function boxSetCaption(
  boxSet: Pick<
    CatalogBoxSet,
    'title' | 'played_count' | 'movie_count' | 'first_year' | 'last_year'
  >,
  t: Translate,
): { title: string; sub: string } {
  let sub: string;
  if (boxSet.played_count > 0) {
    sub = t('boxset.watched', { played: boxSet.played_count, count: boxSet.movie_count });
  } else {
    sub = yearsText(boxSet.first_year, boxSet.last_year) ?? filmCountText(boxSet.movie_count, t);
  }
  return { title: boxSet.title, sub };
}
