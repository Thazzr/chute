import { expect } from '@playwright/test';
import {
  activate,
  DIALOG,
  openMovie,
  openSeries,
  RETRY,
  RICH,
  screenTest,
  setUpAudits,
} from './harness.ts';

setUpAudits();

screenTest('movie detail', RICH, openMovie);
screenTest(
  'movie detail resume dialog',
  {},
  async (page) => {
    await activate(page, page.getByRole('button', { name: /Second Title/ }).first());
    await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
    await activate(page, page.getByTestId('detail-primary'));
    await expect(page.getByTestId('resume-dialog')).toBeVisible();
  },
  DIALOG,
);
screenTest(
  'movie detail synopsis dialog',
  RICH,
  async (page) => {
    await openMovie(page);
    await activate(page, page.getByRole('button', { name: 'Mehr', exact: true }));
    await expect(page.getByRole('dialog')).toBeVisible();
  },
  DIALOG,
);
for (const [label, pill] of [
  ['version', /^Version/],
  ['audio', /^Ton|^Audio/],
  ['subtitle', /^Untertitel/],
] as const) {
  screenTest(
    `movie detail ${label} dialog`,
    RICH,
    async (page) => {
      await openMovie(page);
      await activate(page, page.getByRole('button', { name: pill }).first());
      await expect(page.getByRole('dialog')).toBeVisible();
    },
    DIALOG,
  );
}
screenTest(
  'movie detail more actions menu',
  RICH,
  async (page) => {
    await openMovie(page);
    await activate(page, page.getByRole('button', { name: 'Weitere Aktionen' }));
    await expect(page.getByTestId('more-menu')).toBeVisible();
  },
  '[data-testid="more-menu"]',
);
screenTest('series detail', RICH, openSeries);
screenTest('season page', RICH, async (page) => {
  await openSeries(page);
  await activate(page, page.getByTestId('season-rail').getByRole('button').first());
  await expect(page.getByTestId('episode-grid')).toBeVisible();
});
screenTest('episode page', RICH, async (page) => {
  await openSeries(page);
  await activate(page, page.getByTestId('season-rail').getByRole('button').first());
  await activate(page, page.getByTestId('episode-grid').getByRole('button').first());
  await expect(page.getByTestId('detail-title')).toContainText('Episode');
});

screenTest(
  'movie detail, long synopsis',
  { longMovie: true, pills: true, boxSet: true },
  async (page) => {
    await openMovie(page);
  },
);

screenTest(
  'series detail, one season of 30 episodes',
  { ...RICH, seasons: 1, episodeCount: 30 },
  async (page) => {
    await activate(
      page,
      page.getByTestId('row-recently_added').getByRole('button', { name: /A Show/ }),
    );
    await expect(page.getByTestId('episode-grid')).toBeVisible();
  },
);

screenTest(
  'movie detail, item failed',
  { ...RICH, failing: ['/api/v2/catalog/items/m2'] },
  async (page) => {
    await activate(page, page.getByRole('button', { name: /Second Title/ }).first());
    await expect(page.locator(RETRY()).first()).toBeVisible({ timeout: 15_000 });
  },
);
screenTest(
  'series detail, seasons failed',
  { ...RICH, failing: ['/api/v2/catalog/series/s1/seasons'] },
  async (page) => {
    await activate(
      page,
      page.getByTestId('row-recently_added').getByRole('button', { name: /A Show/ }),
    );
    await expect(page.locator(RETRY()).first()).toBeVisible({ timeout: 15_000 });
  },
);
