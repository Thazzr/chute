import { expect, test, type Page } from '@playwright/test';
import { distIndexUrl } from '../paths.ts';
import { startFakeSilo } from '../fakeSilo.ts';
import { activate, byKey, DIALOG, expectAudit, RICH, screenTest, setUpAudits } from './harness.ts';

setUpAudits();

test('server entry', async ({ page }) => {
  const { origin } = await startFakeSilo();
  await expectAudit(page, {
    name: 'server entry',
    open: async () => {
      await page.goto(`${distIndexUrl}?server=${origin}`);
      await expect(page.getByLabel('Serveradresse')).toBeFocused();
    },
  });
});

async function toCodeScreen(page: Page, origin: string) {
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('user-code')).toBeVisible();
}

test('code sign-in', async ({ page }) => {
  const { origin } = await startFakeSilo({ codePending: true, password: true });
  await expectAudit(page, {
    name: 'code sign-in',
    open: () => toCodeScreen(page, origin),
  });
});

test('password sign-in', async ({ page }) => {
  const { origin } = await startFakeSilo({ codePending: true, password: true });
  await expectAudit(page, {
    name: 'password sign-in',
    open: async () => {
      await toCodeScreen(page, origin);
      await activate(page, byKey(page, 'signin-password'));
      await expect(page.getByRole('button', { name: 'Anmelden' })).toBeVisible();
    },
  });
});

// --- Profiles ------------------------------------------------------------------------------------

const PROFILES = [
  { id: 'profile-1', name: 'Alex', has_pin: false, is_primary: true, is_child: false },
  { id: 'profile-2', name: 'Sam', has_pin: true, is_primary: false, is_child: false },
  { id: 'profile-3', name: 'Kim', has_pin: false, is_primary: false, is_child: true },
];

async function toPicker(page: Page, origin: string) {
  await page.goto(`${distIndexUrl}?server=${origin}`);
  const list = page.getByTestId('profile-list');
  const server = page.getByLabel('Serveradresse');
  await server.or(list).first().waitFor();
  if (await server.isVisible()) {
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
  }
  await expect(list).toBeVisible({ timeout: 10_000 });
}

for (const [name, enter, ready] of [
  ['profile picker', null, 'profile-list'],
  ['profile PIN entry', 'profile-profile-2', 'pin-entry'],
  ['profile create form', 'profile-add', 'create-profile'],
] as const) {
  test(name, async ({ page }) => {
    const { origin } = await startFakeSilo({ profiles: PROFILES });
    await expectAudit(page, {
      name,
      open: async () => {
        await toPicker(page, origin);
        if (enter) await activate(page, byKey(page, enter));
        await expect(page.getByTestId(ready)).toBeVisible();
      },
    });
  });
}

// --- Servers -------------------------------------------------------------------------------------

screenTest('server list', RICH, async (page) => {
  await activate(page, byKey(page, 'shell-avatar'));
  await activate(page, byKey(page, 'avatar-menu-server'));
  await expect(page.getByTestId('server-list')).toBeVisible();
});
screenTest('add server', RICH, async (page) => {
  await activate(page, byKey(page, 'shell-avatar'));
  await activate(page, byKey(page, 'avatar-menu-server'));
  await activate(page, page.getByRole('button', { name: 'Server hinzufügen' }));
  await expect(page.getByLabel('Serveradresse')).toBeVisible();
});
screenTest(
  'remove server dialog',
  RICH,
  async (page) => {
    await activate(page, byKey(page, 'shell-avatar'));
    await activate(page, byKey(page, 'avatar-menu-server'));
    await activate(page, page.locator('[data-focus-key^="server-remove-"]'));
    await expect(page.getByTestId('remove-server-dialog')).toBeVisible();
  },
  DIALOG,
);
