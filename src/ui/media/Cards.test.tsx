import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BASE_URL } from '../../test/apiFixtures';
import { boxSetSummary } from '../../test/boxSetFixtures';
import { catalogItem } from '../../test/flowFixtures';
import { renderWithSilo } from '../../test/renderFlow';
import { HOLD_OK_MS, setFocus } from '../../app/nav';
import { KEY } from '../../test/keys';
import { BoxSetCard, ExploreAllCard, LandscapeCard, PersonCard, PosterCard } from './Cards';

/** A ThumbHash with a mid-grey average, so a placeholder colour is visible. */
const GREY_HEADER = 32 | (32 << 6) | (32 << 12);
const GREY_HASH = btoa(
  String.fromCharCode(GREY_HEADER & 255, (GREY_HEADER >> 8) & 255, (GREY_HEADER >> 16) & 255, 0, 0),
);

const movie = catalogItem({
  content_id: 'm1',
  title: 'Heat',
  year: 1995,
  poster_url: '/img/heat.webp',
  poster_thumbhash: GREY_HASH,
});

function poster(overrides: Partial<Parameters<typeof PosterCard>[0]> = {}) {
  return renderWithSilo(
    <PosterCard item={movie} focusKey="card-1" onOpen={() => undefined} {...overrides} />,
  );
}

describe('PosterCard', () => {
  it('shows the title and the year under the picture', () => {
    poster();
    expect(screen.getByTestId('card-title')).toHaveTextContent('Heat');
    expect(screen.getByTestId('card-sub')).toHaveTextContent('1995');
    expect(screen.getByRole('button', { name: /Heat/ })).toHaveClass('card-poster');
  });

  it("sets the year line of a series after its year, in the web's meta style", () => {
    poster({ item: catalogItem({ title: 'Dark', type: 'series', year: 1997 }) });
    expect(screen.getByTestId('card-sub')).toHaveTextContent('1997 Series');
    expect(screen.getByTestId('card-sub')).toHaveClass('card-sub-meta');
  });

  it('is a grid card with the grid class', () => {
    poster({ grid: true });
    expect(screen.getByRole('button', { name: /Heat/ })).toHaveClass('card-grid');
  });

  it('resolves the image against the server and loads it eagerly (the row mounts only near cards)', () => {
    poster();
    const img = document.querySelector('img')!;
    expect(img.getAttribute('src')).toBe(`${BASE_URL}/img/heat.webp`);
    // A lazy image waits until it is near the viewport, so a row that scrolls shows empty cards.
    expect(img.getAttribute('loading')).toBeNull();
    expect(img.getAttribute('decoding')).toBe('async');
  });

  it('shows the thumbhash colour behind the image, which needs no re-render when it loads', () => {
    poster();
    const art = screen.getByTestId('art');
    expect(art.style.backgroundColor).toMatch(/^rgb\(/);
    const img = document.querySelector('img')!;
    fireEvent.load(img);
    // Same element, still there: the picture paints over the colour, nothing swaps or fades.
    expect(document.querySelector('img')).toBe(img);
    expect(screen.getByTestId('art')).toBe(art);
  });

  it('falls back to a title tile when the image fails', () => {
    poster();
    fireEvent.error(document.querySelector('img')!);
    expect(document.querySelector('img')).toBeNull();
    expect(screen.getByTestId('art-tile')).toHaveTextContent('Heat');
  });

  it('shows the title tile at once when the item has no picture', () => {
    poster({ item: catalogItem({ title: 'No Art', poster_url: undefined }) });
    expect(document.querySelector('img')).toBeNull();
    expect(screen.getByTestId('art-tile')).toHaveTextContent('No Art');
  });

  it('opens the item on click and reports its focus', async () => {
    const onOpen = vi.fn();
    const onFocused = vi.fn();
    poster({ onOpen, onFocused });
    await act(async () => {
      await setFocus('card-1');
    });
    expect(onFocused).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Heat/ }));
    expect(onOpen).toHaveBeenCalledWith(movie);
  });

  it('plays on the remote Play key, and on no other key, when the card has a play handler', () => {
    const onOpen = vi.fn();
    const onPlay = vi.fn();
    poster({ onOpen, onPlay });
    const card = screen.getByRole('button', { name: /Heat/ });
    fireEvent.keyDown(card, { keyCode: 13 });
    fireEvent.keyDown(card, { keyCode: 179 });
    expect(onPlay).not.toHaveBeenCalled();
    fireEvent.keyDown(card, { keyCode: 415 });
    expect(onPlay).toHaveBeenCalledExactlyOnceWith(movie);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('shows an episode under its series with the season and episode label', () => {
    poster({
      item: catalogItem({
        type: 'episode',
        title: 'Pilot',
        series_title: 'Severance',
        season_number: 1,
        episode_number: 3,
      }),
    });
    expect(screen.getByTestId('card-title')).toHaveTextContent('Severance');
    expect(screen.getByTestId('card-sub')).toHaveTextContent('S1 · E3');
  });

  it("shows an episode's air date where its series asks for that", () => {
    poster({
      item: catalogItem({
        type: 'episode',
        season_number: 2026,
        episode_number: 296,
        episode_labels: 'air_date',
        air_date: '2026-11-20',
      }),
    });
    expect(screen.getByTestId('card-sub')).toHaveTextContent(/^Nov 20, 2026$/);
  });
});

describe('LandscapeCard', () => {
  const resuming = catalogItem({
    content_id: 'e1',
    type: 'episode',
    title: 'Pilot',
    series_title: 'Severance',
    season_number: 1,
    episode_number: 3,
    backdrop_url: '/img/sev-backdrop.webp',
    position_seconds: 600,
    duration_seconds: 2400,
  });

  function landscape(item = resuming) {
    return renderWithSilo(<LandscapeCard item={item} focusKey="l1" onOpen={() => undefined} />);
  }

  it('is a wide card with the backdrop and three lines: series, episode with title, time left', () => {
    landscape();
    expect(screen.getByRole('button', { name: /Severance/ })).toHaveClass('card-landscape');
    expect(document.querySelector('img')?.getAttribute('src')).toBe(
      `${BASE_URL}/img/sev-backdrop.webp`,
    );
    expect(screen.getByTestId('card-title')).toHaveTextContent('Severance');
    expect(screen.getByTestId('card-episode')).toHaveTextContent('Season 1 Episode 3 • Pilot');
    expect(screen.getByTestId('card-status')).toHaveTextContent('30 min left');
  });

  it('plays on the remote Play key', () => {
    const onPlay = vi.fn();
    renderWithSilo(
      <LandscapeCard item={resuming} focusKey="l1" onOpen={() => undefined} onPlay={onPlay} />,
    );
    fireEvent.keyDown(screen.getByRole('button', { name: /Severance/ }), { keyCode: 415 });
    expect(onPlay).toHaveBeenCalledExactlyOnceWith(resuming);
  });

  it('says "Next Episode" on a Next Up card', () => {
    landscape({ ...resuming, item_source: 'next_up' });
    expect(screen.getByTestId('card-status')).toHaveTextContent('Next Episode');
  });

  it('has no episode line for a movie, only its title and the time left', () => {
    landscape(catalogItem({ title: 'Heat', type: 'movie', runtime: 120, position_seconds: 3600 }));
    expect(screen.getByTestId('card-title')).toHaveTextContent('Heat');
    expect(screen.queryByTestId('card-episode')).toBeNull();
    expect(screen.getByTestId('card-status')).toHaveTextContent('60 min left');
  });

  it('draws the progress bar from the resume position', () => {
    landscape();
    expect(screen.getByTestId('card-progress').style.width).toBe('25%');
  });

  it('draws no progress bar without a resume position', () => {
    landscape({ ...resuming, position_seconds: undefined });
    expect(screen.queryByTestId('card-progress')).toBeNull();
  });

  it('draws no progress bar on a "next up" card', () => {
    landscape({ ...resuming, item_source: 'next_up' });
    expect(screen.queryByTestId('card-progress')).toBeNull();
  });
});

describe('ExploreAllCard', () => {
  it('has the shape of its row, names its row and opens it', () => {
    const onOpen = vi.fn();
    renderWithSilo(
      <ExploreAllCard shape="landscape" rowTitle="Next Up" focusKey="x" onOpen={onOpen} />,
    );
    const card = screen.getByRole('button', { name: 'Explore all Next Up' });
    expect(card).toHaveClass('card-landscape');
    expect(screen.getByText('Explore all')).toBeInTheDocument();
    fireEvent.click(card);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});

describe('PosterCard current', () => {
  it('shows the marker at the foot of the picture, with a ring, when given a text', () => {
    poster({ current: 'THIS FILM' });
    expect(screen.getByTestId('card-pill-foot')).toHaveTextContent('THIS FILM');
    expect(screen.queryByTestId('card-pill-start')).toBeNull();
    expect(document.querySelectorAll('.card-current-ring')).toHaveLength(1);
    expect(document.querySelector('.card-art .card-current-ring')).not.toBeNull();
  });

  it('has neither marker nor ring without a text', () => {
    poster();
    expect(screen.queryByTestId('card-pill-foot')).toBeNull();
    expect(document.querySelector('.card-current-ring')).toBeNull();
  });

  it('keeps the watch status of the current card', () => {
    poster({
      current: 'THIS FILM',
      item: catalogItem({
        ...movie,
        user_state: {
          in_watchlist: false,
          is_favorite: false,
          not_interested: false,
          played: true,
        },
      }),
    });
    expect(screen.getByTestId('watch-status-done')).toBeInTheDocument();
  });
});

describe('BoxSetCard', () => {
  const summary = boxSetSummary({
    poster_url: '/img/saga.webp',
    movie_count: 8,
    played_count: 0,
    first_year: 2001,
    last_year: 2011,
  });
  const box = (boxSet = summary, extra: Partial<Parameters<typeof BoxSetCard>[0]> = {}) =>
    renderWithSilo(
      <BoxSetCard boxSet={boxSet} focusKey="bs1" onOpen={() => undefined} {...extra} />,
    );

  it('is a poster card with a BOX SET pill top left and the film count bottom right', () => {
    box();
    expect(screen.getByRole('button', { name: /Great Saga Box Set/ })).toHaveClass('card-poster');
    expect(screen.getByTestId('card-pill-start')).toHaveTextContent('BOX SET');
    expect(screen.getByTestId('card-pill-end')).toHaveTextContent('8 films');
    expect(document.querySelector('img')?.getAttribute('src')).toBe(`${BASE_URL}/img/saga.webp`);
  });

  it('says "1 film" for one film', () => {
    box(boxSetSummary({ movie_count: 1 }));
    expect(screen.getByTestId('card-pill-end')).toHaveTextContent('1 film');
  });

  it('shows the title and the years while nothing is played', () => {
    box();
    expect(screen.getByTestId('card-title')).toHaveTextContent('Great Saga Box Set');
    expect(screen.getByTestId('card-sub')).toHaveTextContent('2001–2011');
  });

  it('shows how many films are watched once one is', () => {
    box(boxSetSummary({ movie_count: 8, played_count: 5 }));
    expect(screen.getByTestId('card-sub')).toHaveTextContent('5 / 8 watched');
  });

  it('is a grid card on request, opens on click and reports its focus', async () => {
    const onOpen = vi.fn();
    const onFocused = vi.fn();
    box(summary, { grid: true, onOpen, onFocused });
    expect(screen.getByRole('button', { name: /Great Saga/ })).toHaveClass('card-grid');
    await act(async () => {
      await setFocus('bs1');
    });
    expect(onFocused).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Great Saga/ }));
    expect(onOpen).toHaveBeenCalledWith(summary);
  });

  it('falls back to a title tile without a poster', () => {
    box(boxSetSummary({ poster_url: undefined }));
    expect(screen.getByTestId('art-tile')).toHaveTextContent('Great Saga Box Set');
  });
});

describe('PosterCard subtitle', () => {
  it('shows the given second line instead of the year', () => {
    poster({ subtitle: 'S1 · E2 · Pilot' });
    expect(screen.getByTestId('card-sub')).toHaveTextContent('S1 · E2 · Pilot');
  });
});

describe('PersonCard compact', () => {
  it('is a round portrait card with the name under it', () => {
    renderWithSilo(
      <PersonCard name="Sage Actor" initials="SA" focusKey="p" compact onOpen={() => undefined} />,
    );
    const card = screen.getByRole('button', { name: 'Sage Actor' });
    expect(card).toHaveClass('card-person');
    expect(card).not.toHaveClass('card-poster');
    expect(screen.getByTestId('card-title')).toHaveTextContent('Sage Actor');
  });
});

describe('a held OK on a card', () => {
  afterEach(() => vi.useRealTimers());

  it.each([
    ['PosterCard', PosterCard],
    ['LandscapeCard', LandscapeCard],
  ] as const)('%s hands its item to onHold, and a tap opens it on release', async (_name, Card) => {
    const onOpen = vi.fn();
    const onHold = vi.fn();
    renderWithSilo(<Card item={movie} focusKey="card-1" onOpen={onOpen} onHold={onHold} />);
    await act(async () => {
      await setFocus('card-1');
    });
    vi.useFakeTimers();
    fireEvent.keyDown(window, { keyCode: KEY.enter });
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.keyUp(window, { keyCode: KEY.enter });
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(movie);
    expect(onHold).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { keyCode: KEY.enter });
    vi.advanceTimersByTime(HOLD_OK_MS);
    expect(onHold).toHaveBeenCalledExactlyOnceWith(movie);
    fireEvent.keyUp(window, { keyCode: KEY.enter });
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['PosterCard', PosterCard],
    ['LandscapeCard', LandscapeCard],
  ] as const)('%s without onHold opens on key-down', async (_name, Card) => {
    const onOpen = vi.fn();
    renderWithSilo(<Card item={movie} focusKey="card-1" onOpen={onOpen} />);
    await act(async () => {
      await setFocus('card-1');
    });
    // No key-up follows: the key-down alone has to do it.
    fireEvent.keyDown(window, { keyCode: KEY.enter });
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(movie);
  });
});
