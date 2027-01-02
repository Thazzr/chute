import { afterEach, describe, expect, it, vi } from 'vitest';
import { stubPixelRatio } from '../../test/pixelRatio';
import { catalogItem } from '../../test/flowFixtures';
import { boxSetSummary } from '../../test/boxSetFixtures';
import { translate } from '../../i18n';
import {
  boxSetCaption,
  cardSubtitle,
  cardTitle,
  filmCountText,
  BACKDROP_WIDTH,
  CARD_BACKDROP_WIDTH,
  featuredImageQuery,
  devicePixelRatio,
  gridImageQuery,
  imageSlots,
  landscapeArt,
  posterArt,
  requestedWidth,
  rowImageQuery,
  slotWidth,
  sectionCardShape,
  watchedFraction,
  onDeckCaption,
  wideCaption,
  yearsText,
} from './cardInfo';
import { episodeNaming } from './episodeName';
import {
  CARD_FOCUS_SCALE,
  CARD_SIZE,
  GRID_CARD_SIZE,
  HERO_LOGO_WIDTH,
} from './layout';

const t = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) =>
  translate('en', key, params);
const de = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) =>
  translate('de', key, params);

const name = episodeNaming('en', 'auto');

const episode = catalogItem({
  type: 'episode',
  title: 'Pilot',
  series_title: 'Severance',
  season_number: 1,
  episode_number: 3,
});

describe('the captions of an episode that is named by its air date', () => {
  const match = catalogItem({
    ...episode,
    title: 'Bulls at Wizards',
    series_title: 'NBA',
    season_number: 2026,
    episode_number: 296,
    episode_labels: 'air_date',
    air_date: '2026-11-20',
  });

  it('has the date in place of the numbers on each kind of card', () => {
    expect(cardSubtitle(match, t, name)).toBe('Nov 20, 2026');
    expect(wideCaption(match, t, name).episode).toBe('Nov 20, 2026 • Bulls at Wizards');
    expect(onDeckCaption(match, t, name).episode).toBe('Nov 20, 2026 · Bulls at Wizards');
  });

  it('has the date alone where the title is only the number', () => {
    const untitled = { ...match, title: 'Episode 296' };
    expect(wideCaption(untitled, t, name).episode).toBe('Nov 20, 2026');
    expect(onDeckCaption(untitled, t, name).episode).toBe('Nov 20, 2026');
  });
});

describe('captions', () => {
  it('shows an episode under its series with "S1 · E3", a movie with its year', () => {
    expect(cardTitle(episode)).toBe('Severance');
    expect(cardSubtitle(episode, t, name)).toBe('S1 · E3');
    expect(cardSubtitle(episode, de, name)).toBe('S1 · F3');
    expect(cardTitle(catalogItem({ title: 'Heat' }))).toBe('Heat');
    expect(cardSubtitle(catalogItem({ year: 1995 }), t, name)).toBe('1995');
    expect(cardSubtitle(catalogItem({ year: undefined }), t, name)).toBe('');
  });

  it('adds "Series" after the year of a series, and names a series without a year', () => {
    expect(cardSubtitle(catalogItem({ type: 'series', year: 1997 }), t, name)).toBe('1997 Series');
    expect(cardSubtitle(catalogItem({ type: ' Series ', year: undefined }), t, name)).toBe(
      'Series',
    );
  });

  it('falls back to the episode title without a series, and to no label without numbers', () => {
    const bare = catalogItem({ type: 'episode', title: 'Pilot' });
    expect(cardTitle(bare)).toBe('Pilot');
    expect(cardSubtitle(bare, t, name)).toBe('');
  });
});

describe('artwork', () => {
  it('uses the series poster for an episode in a poster row, the poster otherwise', () => {
    const art = posterArt({ ...episode, poster_url: '/still', series_poster_url: '/series' });
    expect(art.url).toBe('/series');
    expect(posterArt(catalogItem({ poster_url: '/p', poster_thumbhash: 'h' }))).toEqual({
      url: '/p',
      thumbhash: 'h',
    });
  });

  it('uses the backdrop for a landscape card and nothing when there is none', () => {
    expect(landscapeArt(catalogItem({ backdrop_url: '/b' })).url).toBe('/b');
    expect(landscapeArt(catalogItem({ series_backdrop_url: '/sb' })).url).toBe('/sb');
    expect(landscapeArt(catalogItem({ poster_url: '/p' })).url).toBeUndefined();
  });
});

describe('watchedFraction', () => {
  it('is the resume position over the duration, clamped to 0..1', () => {
    expect(watchedFraction(catalogItem({ position_seconds: 600, duration_seconds: 2400 }))).toBe(
      0.25,
    );
    expect(
      watchedFraction(catalogItem({ position_seconds: 2000, duration_seconds: 2400 })),
    ).toBeCloseTo(0.8333, 3);
  });

  it('shows the bar of a played rewatch that has a position', () => {
    expect(
      watchedFraction(
        catalogItem({
          item_source: 'in_progress',
          position_seconds: 362.464,
          duration_seconds: 3514,
          ...{ played: true },
        }),
      ),
    ).toBeCloseTo(362 / 3514, 5);
  });

  it('shows no bar for 30 s or less, or within 5 s of the end (no resume point)', () => {
    expect(
      watchedFraction(catalogItem({ position_seconds: 30, duration_seconds: 2400 })),
    ).toBeNull();
    expect(
      watchedFraction(catalogItem({ position_seconds: 9000, duration_seconds: 2400 })),
    ).toBeNull();
    expect(
      watchedFraction(catalogItem({ position_seconds: 2396, duration_seconds: 2400 })),
    ).toBeNull();
  });

  it('falls back to the runtime in minutes', () => {
    expect(watchedFraction(catalogItem({ position_seconds: 1800, runtime: 60 }))).toBe(0.5);
  });

  it('is null without a position, without a length, or for a "next up" card', () => {
    expect(watchedFraction(catalogItem({}))).toBeNull();
    expect(watchedFraction(catalogItem({ position_seconds: 100 }))).toBeNull();
    expect(
      watchedFraction(
        catalogItem({ position_seconds: 100, duration_seconds: 1000, item_source: 'next_up' }),
      ),
    ).toBeNull();
  });
});

describe('sectionCardShape', () => {
  it.each(['continue_watching', 'next_up'])('%s shows wide cards', (type) =>
    expect(sectionCardShape(type)).toBe('landscape'),
  );
  // By the section's type, not by a pattern in it: a custom "next ..." row is a poster row.
  it.each(['recently_added', 'genre', 'trending', 'collection', 'in_progress', 'system-next-up'])(
    '%s shows posters',
    (type) => expect(sectionCardShape(type)).toBe('poster'),
  );
});

describe('onDeckCaption', () => {
  const resumed = catalogItem({
    type: 'episode',
    title: 'Chapter Seven',
    series_title: 'Verity',
    season_number: 1,
    episode_number: 4,
    position_seconds: 600,
    duration_seconds: 1140,
  });

  it('names the episode "S1:E4 · Title" and the minutes left', () => {
    expect(onDeckCaption(resumed, t, name)).toEqual({
      episode: 'S1:E4 · Chapter Seven',
      status: '9 min left',
    });
  });

  it('has the code alone without a series title or an episode title', () => {
    expect(onDeckCaption({ ...resumed, series_title: undefined }, t, name).episode).toBe('S1:E4');
    expect(onDeckCaption({ ...resumed, title: '' }, t, name).episode).toBe('S1:E4');
  });

  it('has no episode line for a movie, and no time left at 0 minutes or without a length', () => {
    const movie = catalogItem({ title: 'Heat', position_seconds: 5990, duration_seconds: 6000 });
    expect(onDeckCaption(movie, t, name)).toEqual({ episode: null, status: null });
    expect(onDeckCaption(catalogItem({ title: 'Heat' }), t, name).status).toBeNull();
  });

  it('never counts a negative time left', () => {
    const over = catalogItem({ position_seconds: 4000, duration_seconds: 3600 });
    expect(onDeckCaption(over, t, name).status).toBeNull();
  });
});

describe('wideCaption', () => {
  const resumed = catalogItem({
    type: 'episode',
    title: 'Chapter Seven',
    series_title: 'Verity',
    season_number: 4,
    episode_number: 7,
    position_seconds: 600,
    duration_seconds: 3600,
  });

  it('names the episode with its title and the minutes left', () => {
    expect(wideCaption(resumed, t, name)).toEqual({
      episode: 'Season 4 Episode 7 • Chapter Seven',
      status: '50 min left',
    });
  });

  it('says "Next Episode" on a Next Up card, whatever the length', () => {
    expect(wideCaption({ ...resumed, item_source: 'next_up' }, t, name).status).toBe(
      'Next Episode',
    );
  });

  it('leaves out the episode title when the series is not known', () => {
    expect(wideCaption({ ...resumed, series_title: undefined }, t, name).episode).toBe(
      'Season 4 Episode 7',
    );
  });

  it('has no episode line for a movie, and counts the whole film when nothing was played', () => {
    const movie = catalogItem({ title: 'Heat', runtime: 170 });
    expect(wideCaption(movie, t, name)).toEqual({ episode: null, status: '170 min left' });
  });

  it('rounds the minutes left to the nearest minute', () => {
    const left = (seconds: number) =>
      wideCaption(
        catalogItem({ duration_seconds: 1000, position_seconds: 1000 - seconds }),
        t,
        name,
      ).status;
    expect(left(100)).toBe('2 min left');
    expect(left(70)).toBe('1 min left');
    expect(left(90)).toBe('2 min left');
  });

  it('keeps the episode line of an episode without a length, and has no time left for it', () => {
    const noLength = { ...resumed, duration_seconds: undefined, runtime: undefined };
    expect(wideCaption(noLength, t, name)).toEqual({
      episode: 'Season 4 Episode 7 • Chapter Seven',
      status: null,
    });
  });

  it('has no episode line unless both the season and the episode number are known', () => {
    expect(wideCaption({ ...resumed, season_number: undefined }, t, name).episode).toBeNull();
    expect(wideCaption({ ...resumed, episode_number: undefined }, t, name).episode).toBeNull();
  });

  it('leaves the " • " out when the episode has no title of its own', () => {
    expect(wideCaption({ ...resumed, title: '' }, t, name).episode).toBe('Season 4 Episode 7');
  });

  it('has no time left without a length, and never a negative one', () => {
    expect(wideCaption(catalogItem({ title: 'Heat' }), t, name).status).toBeNull();
    const over = catalogItem({ position_seconds: 4000, duration_seconds: 3600 });
    expect(wideCaption(over, t, name).status).toBe('0 min left');
  });
});

describe('image widths', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('rounds the slot width times the scale times the ratio up', () => {
    expect(requestedWidth(185, 1.05, 1)).toBe(195);
    expect(requestedWidth(185, 1.05, 2)).toBe(389);
    expect(requestedWidth(185, 1.05, 1.5)).toBe(292);
    expect(requestedWidth(100, 1, 1)).toBe(100);
    expect(requestedWidth(100, 1.5, 1)).toBe(150);
  });

  it('reads the device pixel ratio of the window and falls back to 1', () => {
    stubPixelRatio(2);
    expect(devicePixelRatio()).toBe(2);
    stubPixelRatio(1.5);
    expect(devicePixelRatio()).toBe(1.5);
    stubPixelRatio(undefined);
    expect(devicePixelRatio()).toBe(1);
    stubPixelRatio(0);
    expect(devicePixelRatio()).toBe(1);
    stubPixelRatio(-2);
    expect(devicePixelRatio()).toBe(1);
  });

  it('widens a slot by the focus scale unless told otherwise', () => {
    stubPixelRatio(2);
    expect(slotWidth(200)).toBe(Math.ceil(200 * CARD_FOCUS_SCALE * 2));
    expect(slotWidth(200, 1)).toBe(400);
  });

  it.each([1, 2])('asks for the slot sizes of the cards at ratio %s', (ratio) => {
    stubPixelRatio(ratio);
    const poster = Math.ceil(CARD_SIZE.poster.width * CARD_FOCUS_SCALE * ratio);
    const grid = Math.ceil(GRID_CARD_SIZE.width * CARD_FOCUS_SCALE * ratio);
    const still = Math.ceil(CARD_SIZE.landscape.width * CARD_FOCUS_SCALE * ratio);
    const logo = HERO_LOGO_WIDTH * ratio;
    const photo = Math.ceil(CARD_SIZE.poster.width * CARD_FOCUS_SCALE * ratio);
    expect(imageSlots.photo()).toBe(photo);
    expect(rowImageQuery()).toEqual({
      poster_width: poster,
      backdrop_width: 300,
      logo_width: logo,
      still_width: still,
    });
    expect(gridImageQuery()).toEqual({ poster_width: grid });
  });

  it('gives a row poster the 300 px picture at ratio 1 and the 500 px one at ratio 2', () => {
    stubPixelRatio(1);
    expect(rowImageQuery().poster_width).toBe(195);
    expect(gridImageQuery().poster_width).toBe(273);
    stubPixelRatio(2);
    expect(rowImageQuery().poster_width).toBe(389);
    expect(gridImageQuery().poster_width).toBe(546);
  });

  it('asks for a cast portrait at the width of its card, not of the round picture', () => {
    stubPixelRatio(2);
    expect(imageSlots.photo()).toBe(389);
  });

  it('asks for the 300 px backdrop for cards and 1920 for the hero, at every ratio', () => {
    expect(BACKDROP_WIDTH).toBe(1920);
    expect(CARD_BACKDROP_WIDTH).toBe(300);
    for (const ratio of [1, 2]) {
      stubPixelRatio(ratio);
      expect(rowImageQuery().backdrop_width).toBe(300);
      expect(featuredImageQuery()).toEqual({ backdrop_width: 1920 });
    }
  });
});

describe('box set captions', () => {
  const en = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) =>
    translate('en', key, params);

  it('writes the years as a range, one year when both are equal, none when unknown', () => {
    expect(yearsText(2001, 2011)).toBe('2001–2011');
    expect(yearsText(1999, 1999)).toBe('1999');
    expect(yearsText(2005, undefined)).toBe('2005');
    expect(yearsText(undefined, 2007)).toBe('2007');
    expect(yearsText(undefined, undefined)).toBeNull();
  });

  it('counts films, with the singular for one', () => {
    expect(filmCountText(8, en)).toBe('8 films');
    expect(filmCountText(1, en)).toBe('1 film');
  });

  it('shows the progress once a film is played', () => {
    const caption = boxSetCaption(boxSetSummary({ movie_count: 8, played_count: 5 }), en);
    expect(caption).toEqual({ title: 'Great Saga Box Set', sub: '5 / 8 watched' });
  });

  it('shows the progress as soon as one film is played', () => {
    expect(boxSetCaption(boxSetSummary({ movie_count: 8, played_count: 1 }), en).sub).toBe(
      '1 / 8 watched',
    );
  });

  it('shows the years while nothing is played, else the film count', () => {
    expect(boxSetCaption(boxSetSummary({ first_year: 2001, last_year: 2011 }), en).sub).toBe(
      '2001–2011',
    );
    expect(boxSetCaption(boxSetSummary({ first_year: 1999, last_year: 1999 }), en).sub).toBe(
      '1999',
    );
    expect(
      boxSetCaption(
        boxSetSummary({ first_year: undefined, last_year: undefined, movie_count: 4 }),
        en,
      ).sub,
    ).toBe('4 films');
  });
});
