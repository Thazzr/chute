import { expect } from '@playwright/test';
import { activate, byKey, DIALOG, RICH, screenTest, setUpAudits, tab } from './harness.ts';

setUpAudits();

screenTest(
  'avatar menu',
  RICH,
  async (page) => {
    await activate(page, byKey(page, 'shell-avatar'));
    await expect(page.getByTestId('avatar-menu')).toBeVisible();
  },
  '[data-testid="avatar-menu"]',
);

screenTest(
  'exit dialog',
  RICH,
  async (page) => {
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeVisible();
  },
  DIALOG,
);

screenTest('placeholder tab', RICH, async (page) => {
  await activate(page, tab(page, 'Kalender'));
  await expect(page.getByTestId('coming-soon')).toBeVisible();
});
screenTest(
  'avatar menu, launch choices',
  RICH,
  async (page) => {
    await activate(page, byKey(page, 'shell-avatar'));
    await activate(page, byKey(page, 'avatar-menu-launch'));
    await expect(byKey(page, 'avatar-menu-launch-every')).toBeVisible();
  },
  '[data-testid="avatar-menu"]',
);
screenTest(
  'sign-out dialog',
  RICH,
  async (page) => {
    await activate(page, byKey(page, 'shell-avatar'));
    await activate(page, byKey(page, 'avatar-menu-signout'));
    await expect(page.getByTestId('signout-dialog')).toBeVisible();
  },
  DIALOG,
);
