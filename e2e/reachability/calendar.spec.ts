import { expect, type Page } from '@playwright/test';
import { openFromBar } from '../bar.ts';
import { activate, byKey, LARGE_TEXT, RETRY, RICH, screenTest, setUpAudits } from './harness.ts';

setUpAudits();

const openCalendar = async (page: Page) => {
  await openFromBar(page, 'Entdecken', 'Kalender');
  await expect(page.getByTestId('calendar')).toBeVisible();
};

const openFullWeek = async (page: Page) => {
  await openCalendar(page);
  await activate(page, page.getByRole('tab', { name: 'Alle' }));
  await expect(page.getByTestId('row-title')).toHaveCount(6);
};
screenTest('calendar', RICH, openFullWeek);
screenTest('calendar in large text', LARGE_TEXT, openFullWeek);

screenTest('calendar, empty week', { ...RICH, emptyCalendar: true }, async (page) => {
  await openCalendar(page);
  await expect(page.getByTestId('calendar-empty')).toBeVisible();
});

screenTest('calendar, failed read', { ...RICH, failing: ['/api/v2/calendar'] }, async (page) => {
  await openCalendar(page);
  await expect(page.locator(RETRY())).toBeVisible({ timeout: 10_000 });
});

screenTest(
  'calendar, library list',
  RICH,
  async (page) => {
    await openCalendar(page);
    await activate(page, byKey(page, 'calendar-library'));
    await expect(page.getByTestId('library-list')).toBeVisible();
  },
  '[data-testid="library-list"]',
);
