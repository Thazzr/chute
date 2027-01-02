import { expect, type Page } from '@playwright/test';
import { pressUntilFocused } from './flows/support.ts';

/** The menu of the bar's tab that has the focus: opened with OK, and the names of its entries. */
export async function openGroup(page: Page) {
  await page.keyboard.press('Enter');
  const menu = page.getByTestId('group-menu');
  const focused = menu.locator(':focus');
  await expect(focused).toHaveCount(1);
  return { focused, names: await menu.getByRole('menuitem').allInnerTexts() };
}

/** From a tab with a menu, which has the focus, to one of its entries: arrow keys and OK only. */
export async function pickEntry(page: Page, entry: string) {
  const { focused } = await openGroup(page);
  // An entry can still join the open menu, with the server's answer about its page, so no steps are counted.
  const target = page.getByRole('menuitem', { name: entry, exact: true });
  await expect(target).toBeVisible();
  const above = (await target.boundingBox())!.y < (await focused.boundingBox())!.y;
  await pressUntilFocused(page, above ? 'ArrowUp' : 'ArrowDown', target);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('group-menu')).toHaveCount(0);
}

/** Puts the focus on a tab with a menu and opens one of its entries. */
export async function openFromBar(page: Page, group: string, entry: string) {
  await page.getByRole('button', { name: group, exact: true }).focus();
  await pickEntry(page, entry);
}
