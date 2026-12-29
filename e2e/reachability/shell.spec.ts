import { expect } from '@playwright/test';
import { activate, byKey, DIALOG, RICH, screenTest, setUpAudits } from './harness.ts';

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
  'menu of a tab',
  RICH,
  async (page) => {
    await activate(page, byKey(page, 'shell-tab-yourStuff'));
    await expect(page.getByTestId('group-menu')).toBeVisible();
  },
  '[data-testid="group-menu"]',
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
