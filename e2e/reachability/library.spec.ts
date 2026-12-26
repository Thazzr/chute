import { expect, type Page } from '@playwright/test';
import type { KnownGap } from '../audit.ts';
import {
  activate,
  LARGE_TEXT,
  openBrowse,
  openMovie,
  RETRY,
  RICH,
  screenTests,
  setUpAudits,
  tab,
} from './harness.ts';

setUpAudits();

// At 1280x720 the Browse grid keeps its 1920-wide layout: the sixth column lies right of the window
// and the alphabet rail sits left of the last cards, so Right from the last column finds nothing.
const NARROW_GRID =
  'the grid is laid out 1920 px wide in a 1280 px window; Right from its last column never reaches the rail';

const KNOWN_GAPS: KnownGap[] = [
  {
    screen: 'movies browse in large text at 1280x720',
    element: 'button "Springe zu A"',
    note: NARROW_GRID,
  },
  {
    screen: 'movies browse in large text at 1280x720',
    element: 'button "Springe zu F"',
    note: NARROW_GRID,
  },
  {
    screen: 'movies browse in large text at 1280x720',
    element: 'button "Springe zu S"',
    note: NARROW_GRID,
  },
  {
    screen: 'movies browse in large text at 1280x720',
    element: 'button "Springe zu T"',
    note: NARROW_GRID,
  },
  {
    screen: 'movies browse at 1280x720',
    element: 'button "Springe zu A"',
    note: NARROW_GRID,
  },
  {
    screen: 'movies browse at 1280x720',
    element: 'button "Springe zu F"',
    note: NARROW_GRID,
  },
  {
    screen: 'movies browse at 1280x720',
    element: 'button "Springe zu S"',
    note: NARROW_GRID,
  },
  {
    screen: 'movies browse at 1280x720',
    element: 'button "Springe zu T"',
    note: NARROW_GRID,
  },
  {
    screen: 'series browse at 1280x720',
    element: 'button "Springe zu A"',
    note: NARROW_GRID,
  },
  {
    screen: 'series browse at 1280x720',
    element: 'button "Springe zu F"',
    note: NARROW_GRID,
  },
  {
    screen: 'series browse at 1280x720',
    element: 'button "Springe zu S"',
    note: NARROW_GRID,
  },
  {
    screen: 'series browse at 1280x720',
    element: 'button "Springe zu T"',
    note: NARROW_GRID,
  },
];
const screenTest = screenTests(KNOWN_GAPS);

async function openMovies(page: Page) {
  await activate(page, tab(page, 'Filme'));
  await expect(page.getByTestId('tab-movies')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Empfohlen' })).toBeVisible();
}

screenTest('movies recommended', RICH, openMovies);
screenTest('movies recommended in large text', { ...LARGE_TEXT, movieRows: 3 }, openMovies);
screenTest('movies browse', RICH, (page) => openBrowse(page, 'Filme'));
screenTest('movies browse in large text', LARGE_TEXT, (page) => openBrowse(page, 'Filme'));
screenTest(
  'movies sort list',
  RICH,
  async (page) => {
    await openBrowse(page, 'Filme');
    await activate(page, page.getByRole('button', { name: /^Sortierung/ }));
    await expect(page.getByRole('menuitemradio').first()).toBeVisible();
  },
  '[data-testid="sort-list"]',
);
screenTest(
  'movies filter panel',
  RICH,
  async (page) => {
    await openBrowse(page, 'Filme');
    await activate(page, page.getByRole('button', { name: 'Filter', exact: true }));
    await expect(page.getByRole('button', { name: /^Genre/ })).toBeVisible();
  },
  '[data-testid="filter-panel"]',
);
screenTest(
  'movies filter genre values',
  RICH,
  async (page) => {
    await openBrowse(page, 'Filme');
    await activate(page, page.getByRole('button', { name: 'Filter', exact: true }));
    await activate(page, page.getByRole('button', { name: /^Genre/ }));
    await expect(page.getByRole('menuitemcheckbox').first()).toBeVisible();
  },
  '[data-testid="filter-panel"]',
);
screenTest('series recommended', RICH, async (page) => {
  await activate(page, tab(page, 'Serien'));
  await expect(page.getByTestId('tab-series')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Empfohlen' })).toBeVisible();
});

screenTest('series browse', RICH, (page) => openBrowse(page, 'Serien'));
const openCollections = async (page: Page) => {
  await activate(page, tab(page, 'Serien'));
  await activate(page, page.getByRole('tab', { name: 'Sammlungen' }));
  await expect(page.getByTestId('collections')).toBeVisible();
};
screenTest('series collections', RICH, openCollections);
screenTest('series collections in large text', { ...LARGE_TEXT, collections: 14 }, openCollections);

// The fake lists collections for its series library only: the movies library shows the error state.
screenTest('movies collections, failed', RICH, async (page) => {
  await activate(page, tab(page, 'Filme'));
  await activate(page, page.getByRole('tab', { name: 'Sammlungen' }));
  await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();
});
for (const facet of ['Jahrzehnt', 'Status', 'Altersfreigabe']) {
  screenTest(
    `movies filter ${facet} values`,
    RICH,
    async (page) => {
      await openBrowse(page, 'Filme');
      await activate(page, page.getByRole('button', { name: 'Filter', exact: true }));
      await activate(page, page.getByRole('button', { name: new RegExp(`^${facet}`) }));
      await expect(page.getByTestId('facet-values')).toBeVisible();
    },
    '[data-testid="filter-panel"]',
  );
}

screenTest('box set page', RICH, async (page) => {
  await openMovie(page);
  await activate(
    page,
    page.getByTestId('row-boxset').getByRole('button', { name: /Alle entdecken/ }),
  );
  await expect(page.getByTestId('boxset-title')).toBeVisible();
});

const openCollection = async (page: Page) => {
  await openCollections(page);
  await activate(page, page.getByTestId('collections').getByRole('button').first());
  await expect(page.getByTestId('collection-page')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Zufallswiedergabe' })).toBeVisible();
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible();
};
screenTest('collection page', RICH, openCollection);
screenTest('collection page in large text', LARGE_TEXT, openCollection);

screenTest(
  'movies filter genre values, 40 genres',
  { ...RICH, genres: 40 },
  async (page) => {
    await openBrowse(page, 'Filme');
    await activate(page, page.getByRole('button', { name: 'Filter', exact: true }));
    await activate(page, page.getByRole('button', { name: /^Genre/ }));
    await expect(page.getByRole('menuitemcheckbox').first()).toBeVisible();
  },
  '[data-testid="filter-panel"]',
);

screenTest(
  'movies tab, libraries failed',
  { ...RICH, failing: ['/api/v2/user/libraries'] },
  async (page) => {
    await activate(page, tab(page, 'Filme'));
    await expect(page.locator(RETRY()).first()).toBeVisible({ timeout: 15_000 });
  },
);
