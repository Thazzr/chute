import { expect } from '@playwright/test';
import { activate, DIALOG, openMovie, RETRY, RICH, screenTest, setUpAudits } from './harness.ts';

setUpAudits();

screenTest('person page', RICH, async (page) => {
  await openMovie(page);
  await activate(page, page.getByRole('button', { name: /Ann Actor/ }).first());
  await expect(page.getByTestId('person-name')).toBeVisible();
});

screenTest(
  'person biography dialog',
  { ...RICH, longBio: true },
  async (page) => {
    await openMovie(page);
    await activate(page, page.getByRole('button', { name: /Ann Actor/ }).first());
    await expect(page.getByTestId('person-name')).toBeVisible();
    await activate(page, page.getByRole('button', { name: 'Mehr', exact: true }));
    await expect(page.getByTestId('synopsis-dialog')).toBeVisible();
  },
  DIALOG,
);

screenTest(
  'person page, person failed',
  { ...RICH, failing: ['/api/v2/catalog/people/p0'] },
  async (page) => {
    await openMovie(page);
    await activate(page, page.getByRole('button', { name: /Ann Actor/ }).first());
    await expect(page.locator(RETRY()).first()).toBeVisible({ timeout: 15_000 });
  },
);
