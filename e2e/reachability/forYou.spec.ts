import { expect, type Page } from '@playwright/test';
import { activate, LARGE_TEXT, RICH, screenTest, setUpAudits, tab } from './harness.ts';

setUpAudits();

const openForYou = async (page: Page) => {
  await activate(page, tab(page, 'Für dich'));
  await expect(page.getByTestId('taste-card')).toBeVisible();
  await expect(page.getByTestId('row-popular:popular:')).toBeVisible();
};
screenTest('for you', RICH, openForYou);
screenTest('for you in large text', LARGE_TEXT, openForYou);
screenTest('for you, explore all', RICH, async (page) => {
  await activate(page, tab(page, 'Für dich'));
  await activate(page, page.getByRole('button', { name: /Alle entdecken/ }).first());
  await expect(page.getByTestId('section-grid')).toBeVisible();
});
