import { expect } from '@playwright/test';
import { activate, RICH, screenTest, setUpAudits, tab } from './harness.ts';

setUpAudits();

screenTest('for you', RICH, async (page) => {
  await activate(page, tab(page, 'Für dich'));
  await expect(page.getByTestId('taste-card')).toBeVisible();
  await expect(page.getByTestId('row-popular:popular:')).toBeVisible();
});
screenTest('for you, explore all', RICH, async (page) => {
  await activate(page, tab(page, 'Für dich'));
  await activate(page, page.getByRole('button', { name: /Alle entdecken/ }).first());
  await expect(page.getByTestId('section-grid')).toBeVisible();
});
