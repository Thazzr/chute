import { expect } from '@playwright/test';
import { activate, LARGE_TEXT, RETRY, RICH, screenTest, setUpAudits } from './harness.ts';

setUpAudits();

screenTest('home', RICH, async () => undefined);
screenTest('home in large text', LARGE_TEXT, async () => undefined);

screenTest(
  'home, long row',
  { featured: true, longRow: true, rewatch: true, series: true },
  async () => undefined,
);
screenTest('home section grid', RICH, async (page) => {
  await activate(page, page.getByRole('button', { name: /Alle entdecken/ }).first());
  await expect(page.getByTestId('section-grid')).toBeVisible();
});

screenTest(
  'home, sections failed',
  { ...RICH, failing: ['/api/v2/home/sections'] },
  async (page) => {
    await expect(page.locator(RETRY()).first()).toBeVisible({ timeout: 15_000 });
  },
);
