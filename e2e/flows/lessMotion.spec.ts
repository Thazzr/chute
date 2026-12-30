import { expect, test, type Page } from '@playwright/test';
import { pressPlayKey, startFakeSilo, stopFakeServers } from '../fakeSilo.ts';
import { distIndexUrl } from '../paths.ts';
import { openSettingsFromHome } from './support.ts';

test.afterAll(stopFakeServers);

/** Records every transition and animation the page runs, by element class, from its first script on. */
const recordMotion = (page: Page) =>
  page.addInitScript(`
    window.__motion = [];
    for (const type of ['transitionrun', 'animationstart'])
      document.addEventListener(type, (e) =>
        window.__motion.push((e.propertyName || e.animationName) + ' on ' + (e.target.className || e.target.id)), true);
    // The attribute at the moment the app draws its first screen.
    document.addEventListener('DOMContentLoaded', () =>
      new MutationObserver((_, watch) => {
        window.__atFirstScreen = document.documentElement.getAttribute('data-less-motion');
        watch.disconnect();
      }).observe(document.getElementById('root'), { childList: true }));
  `);

/** What moved, without what is meant to go on: the boot view, the spinner and the carousel's rail. */
const motion = (page: Page) =>
  page.evaluate<string[]>(
    `window.__motion.filter((entry) => !/^(boot-fade|boot-pull|spin|hero-rail) /.test(entry))`,
  );

/** Where the focus is and where the focused element, its page and the top bar stand, once all is still. */
async function endState(page: Page) {
  await expect
    .poll(() =>
      page.evaluate<number>(
        `document.getAnimations().filter((a) => a instanceof CSSTransition || a.animationName === 'card-play-in').length`,
      ),
    )
    .toBe(0);
  return page.evaluate(`(() => {
    const box = (el) => {
      if (!el) return null;
      const { x, y, width, height } = el.getBoundingClientRect();
      return [x, y, width, height].map(Math.round);
    };
    const el = document.activeElement;
    return {
      focus: el.getAttribute('data-focus-key'),
      element: box(el),
      stage: box(document.querySelector('.home-stage, .detail-page')),
      bar: box(document.querySelector('[data-testid="topbar"]')),
    };
  })()`);
}

/** Home, along a row past the screen's edge, a card's menu, a series page, its seasons, and back. */
async function walk(page: Page) {
  const { origin } = await startFakeSilo({
    featured: true,
    longRow: true,
    series: true,
    cardStates: true,
  });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('hero-carousel')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  const states = [];
  for (let i = 0; i < 2; i += 1) await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeFocused();
  for (let i = 1; i <= 8; i += 1) {
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('button', { name: new RegExp(`Extra ${i}\\b`) })).toBeFocused();
  }
  states.push(await endState(page));

  await page.keyboard.down('Enter');
  const menu = page.getByTestId('card-menu');
  await expect(menu).toBeVisible();
  await page.keyboard.up('Enter');
  states.push(await endState(page));
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  states.push(await endState(page));

  await page.keyboard.press('ArrowDown');
  const show = page.getByRole('button', { name: /A Show/ });
  await expect(page.locator('.card-poster:focus')).toHaveCount(1);
  while (!(await show.evaluate((el) => el === el.ownerDocument.activeElement))) {
    await page.keyboard.press('ArrowLeft');
  }
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('row-seasons')).toBeVisible();
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Staffel 1/ })).toBeFocused();
  states.push(await endState(page));
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('home')).toBeVisible();
  await expect(show).toBeFocused();
  states.push(await endState(page));
  return states;
}

test('less motion: a walk through Home, a card menu, a series page and back ends where it does with motion, and nothing slides or fades', async ({
  page,
  browser,
}) => {
  await recordMotion(page);
  const withMotion = await walk(page);
  // The recorder sees the slides and fades there are.
  expect((await motion(page)).length).toBeGreaterThan(0);

  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const still = await context.newPage();
  await recordMotion(still);
  expect(await walk(still)).toEqual(withMotion);
  expect(await motion(still)).toEqual([]);

  // The carousel still turns on its timer, and the player's spinner still turns.
  for (let i = 0; i < 4; i += 1) await still.keyboard.press('ArrowUp');
  await expect(still.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  const slide = await still.getByTestId('hero-slide-number').textContent();
  await expect(still.getByTestId('hero-slide-number')).not.toHaveText(slide!, { timeout: 14_000 });
  for (let i = 0; i < 2; i += 1) await still.keyboard.press('ArrowDown');
  await pressPlayKey(still);
  const angles = new Set<string>();
  await expect
    .poll(async () => {
      const spinner = still.locator('.spinner');
      angles.add(
        await spinner.evaluate(
          (el) => el.ownerDocument.defaultView!.getComputedStyle(el).transform,
        ),
      );
      return angles.size;
    })
    .toBeGreaterThan(3);
  await context.close();
});

test('less motion: switched on under This TV it applies at once, and is on before the first screen after a restart, keyboard only', async ({
  page,
}) => {
  await recordMotion(page);
  const { origin } = await startFakeSilo({ rewatch: true });
  await openSettingsFromHome(page, origin);
  await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowDown');
  const row = page.getByTestId('settings-less-motion');
  await expect(row.getByRole('radio', { name: 'Aus' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  const on = row.getByRole('radio', { name: 'An', exact: true });
  await expect(on).toBeChecked();
  await expect(on).toBeFocused();
  await endState(page);
  await page.evaluate('window.__motion = []');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('home')).toBeVisible();
  expect(await motion(page)).toEqual([]);

  await page.reload();
  await expect(page.locator('#boot')).toHaveCount(0);
  await expect(page.locator(':focus')).toHaveCount(1);
  expect(await page.evaluate('window.__atFirstScreen')).toBe('true');
  expect(await motion(page)).toEqual([]);
});
