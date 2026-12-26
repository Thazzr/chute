import { expect, type Page } from '@playwright/test';
import { activate, LARGE_TEXT, RICH, screenTest, setUpAudits, tab } from './harness.ts';

setUpAudits();

screenTest('search', RICH, async (page) => {
  await activate(page, tab(page, 'Suche'));
  await expect(page.getByTestId('search-hint')).toBeVisible();
});

const openResults = async (page: Page) => {
  await activate(page, tab(page, 'Suche'));
  for (const letter of ['s', 'a', 'g']) await activate(page, page.getByTestId(`osk-${letter}`));
  await expect(page.getByTestId('row-search-boxsets')).toBeVisible();
};
screenTest('search results', RICH, openResults);
screenTest('search results in large text', LARGE_TEXT, async (page) => {
  await openResults(page);
  // The walk starts in the titles, which move the rows above them out of the way. (The row of people
  // lies below a 720 px window at every text size.)
  await page.getByTestId('search-page').locator('.card-grid').first().focus();
});
