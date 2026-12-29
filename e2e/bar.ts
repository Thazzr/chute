import { expect, type Page } from '@playwright/test';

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
  const { focused, names } = await openGroup(page);
  const steps = names.indexOf(entry) - names.indexOf(await focused.innerText());
  for (let i = 0; i < Math.abs(steps); i += 1) {
    await page.keyboard.press(steps > 0 ? 'ArrowDown' : 'ArrowUp');
  }
  await expect(focused).toHaveText(entry);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('group-menu')).toHaveCount(0);
}

/** Puts the focus on a tab with a menu and opens one of its entries. */
export async function openFromBar(page: Page, group: string, entry: string) {
  await page.getByRole('button', { name: group, exact: true }).focus();
  await pickEntry(page, entry);
}
