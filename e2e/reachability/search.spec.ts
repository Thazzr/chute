import { expect } from '@playwright/test';
import { activate, RICH, screenTest, setUpAudits, tab } from './harness.ts';

setUpAudits();

screenTest('search', RICH, async (page) => {
  await activate(page, tab(page, 'Suche'));
  await expect(page.getByTestId('search-hint')).toBeVisible();
});

screenTest('search results', RICH, async (page) => {
  await activate(page, tab(page, 'Suche'));
  for (const letter of ['s', 'a', 'g']) await activate(page, page.getByTestId(`osk-${letter}`));
  await expect(page.getByTestId('row-search-boxsets')).toBeVisible();
});
