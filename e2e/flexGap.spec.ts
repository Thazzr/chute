import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import postcss from 'postcss';
import { startFakeSilo, stopFakeServers } from './fakeSilo.ts';
import { pickEntry } from './bar.ts';
import { distIndexUrl } from './paths.ts';

test.afterAll(stopFakeServers);

test('every built flex gap has a child margin in the same scope', async ({ page }) => {
  await page.goto(distIndexUrl);
  const href = await page.locator('link[rel=stylesheet]').getAttribute('href');
  const sheet = postcss.parse(readFileSync(new URL(href!, distIndexUrl), 'utf8'));
  const missing: string[] = [];
  sheet.walkDecls('gap', ({ parent: rule, value }) => {
    if (rule?.type !== 'rule') return;
    // Modifiers can set just the gap. Only explicit grids have native spacing on older TVs.
    if (rule.some((d) => d.type === 'decl' && d.prop === 'display' && d.value.endsWith('grid')))
      return;
    const sizes = postcss.list.space(value);
    // Minification may group different selectors on the two sides of a fallback.
    for (const selector of rule.selectors) {
      const target = `:root.no-flex-gap body ${selector}>`;
      const covered = rule.parent?.some(
        (candidate) =>
          candidate.type === 'rule' &&
          candidate.selectors.some((s) => s.startsWith(target)) &&
          candidate.some(
            (d) => d.type === 'decl' && d.prop.startsWith('margin-') && sizes.includes(d.value),
          ),
      );
      if (!covered) missing.push(`${selector} (gap: ${value})`);
    }
  });
  expect(missing).toEqual([]);
});

for (const native of [true, false]) {
  test(`flex spacing from sign-in to details ${native ? 'with' : 'without'} native flex gap`, async ({
    page,
  }) => {
    // Grid support makes CSS.supports('gap', ...) true even on the old engine. Suppress spacing
    // for the startup measurement only until the first screen, then only on the flex rows under test.
    await page.addInitScript(`
      if (!${native}) {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(\`
          :root:has(#root:empty) *, .loading, .detail-text, .detail-actions,
          .detail-pills, .detail-track, .detail-chiprow, .detail-play, .detail-ratings,
          .profile-grid, .profile-tile, .mood-choice, .for-you-title .btn,
          .player-end-actions, .player-end-play, .library-head-row, .mood-genres,
          .player-menu-line-split { gap: 0 !important }
        \`);
        document.adoptedStyleSheets = [sheet];
      }
      // Count temporary flex measurements across screen changes, independent of the fallback flag.
      window.gapProbes = 0;
      new MutationObserver(records => {
        for (const record of records) for (const node of record.removedNodes) {
          if (node.style?.display.endsWith('flex') && (node.style.rowGap || node.style.columnGap))
            window.gapProbes++;
        }
      }).observe(document, { childList: true, subtree: true });
    `);
    const { origin } = await startFakeSilo({ pills: true });
    await page.goto(`${distIndexUrl}?server=${origin}`);
    await expect(page.getByLabel('Serveradresse')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    const loading = await page.locator('.signin .loading').evaluate((line) => {
      const spinner = line.firstElementChild!;
      // A rotating square has a changing bounding box. The label is an anonymous flex item.
      spinner.style.animation = 'none';
      const text = line.ownerDocument.createRange();
      text.selectNodeContents(line.lastChild!);
      const gap = () => text.getBoundingClientRect().left - spinner.getBoundingClientRect().right;
      const distance = gap();
      line.style.gap = '0';
      return { distance, withoutNative: gap() };
    });
    expect.soft(loading).toEqual({ distance: 16, withoutNative: native ? 0 : 16 });

    const second = page.getByRole('button', { name: /Second Title/ });
    await expect(second).toBeVisible({ timeout: 10_000 });
    await page.keyboard.press('ArrowDown');
    await expect(second).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('pill-subtitles')).toBeVisible();
    await expect(page.getByTestId('detail-play-track')).toBeVisible();
    expect.soft(await page.evaluate('window.gapProbes')).toBe(1);

    // Two tiles fit exactly. Keep the heading and the sign-out button in flow: the top
    // margins collapse, while the button's own 12 px add to the list's 32 px below.
    const samples = await page.locator('body').evaluate((body) => {
      const sample = body.ownerDocument.createElement('div');
      sample.style.cssText = 'position:absolute;left:-2000px;visibility:hidden;width:512px';
      const tile = `<li><button class="profile-tile">
        <span class="tile-avatar"></span><span class="tile-name">A</span>
      </button></li>`;
      sample.innerHTML = `
        <main class="screen picker" style="width:512px">
          <h1>Profiles</h1>
          <ul class="profile-grid">${tile.repeat(3)}</ul>
          <button class="btn secondary">Sign out</button>
        </main>
        <div class="pad">${'<button class="btn pad-key">1</button>'.repeat(2)}</div>
        <ul class="detail-ratings">${'<li style="width:200px">IMDb 7</li>'.repeat(3)}</ul>
        <div class="player-osd-group player-osd-menus">${'<button class="player-btn"></button>'.repeat(2)}</div>
        <div class="library-head-row">
          <span>Views</span><div class="library-tools">Sort</div>
          <button class="btn lib-tool library-shuffle">Shuffle</button>
        </div>
        <button class="btn mood-choice"><svg width="56" height="56"></svg>Discover</button>
        <div class="for-you-title"><button class="btn"><svg width="28"></svg>Tonight</button></div>
        <div class="player-end-column">
          <div class="player-end-actions" data-pair="true">
            <button class="player-end-play"><svg width="36" height="36"></svg>Nächstes abspielen</button>
            <button class="player-end-play player-end-pick"><svg width="32" height="32"></svg>Anderes wählen</button>
          </div>
        </div>`;
      body.append(sample);
      const boxes = (selector: string) =>
        [...sample.querySelectorAll(selector)].map((el) => el.getBoundingClientRect());
      const [heading, first, second, last, signOut] = boxes('h1, .profile-tile, .secondary');
      const [one, two] = boxes('.pad-key');
      const [a, b, c] = boxes('.detail-ratings li');
      const [menu, nextMenu] = boxes('.player-btn');
      const [tools, action] = boxes('.library-tools, .library-shuffle');
      // The labels may wrap at large text, but the two buttons must share the 640 px column.
      const root = body.ownerDocument.documentElement.style;
      const scale = root.getPropertyValue('--text-scale');
      root.setProperty('--text-scale', '1.25');
      const [play, pick] = boxes('.player-end-play');
      root.setProperty('--text-scale', scale);
      const [mood, tonight, shuffle] = [...sample.querySelectorAll('svg')].map((icon) => {
        const button = icon.parentElement!;
        const label = body.ownerDocument.createRange();
        label.selectNodeContents(button.lastChild!);
        const gap = () => {
          const text = label.getBoundingClientRect();
          const box = icon.getBoundingClientRect();
          return button.matches('.mood-choice') ? text.top - box.bottom : text.left - box.right;
        };
        // Subtract the font's own leading from the distance to the bare text.
        const distance = gap();
        button.style.gap = icon.style.margin = '0';
        return distance - gap();
      });
      sample.remove();
      return {
        menus: nextMenu.left - menu.right,
        tools: action.left - tools.right,
        mood,
        tonight,
        shuffle,
        pair: [pick.top - play.top, pick.left - play.right],
        picker: [
          first.top - heading.bottom,
          second.left - first.right,
          last.top - first.bottom,
          signOut.top - last.bottom,
        ],
        keypad: two.left - one.right,
        ratings: [b.left - a.right, c.top - a.bottom],
      };
    });
    expect.soft(samples).toEqual({
      picker: [48, 48, 48, 44],
      keypad: 12,
      ratings: [28, 8],
      menus: 1,
      tools: 10,
      mood: 24,
      tonight: 14,
      shuffle: 10,
      pair: [0, 24],
    });

    // Make two pills fit exactly in 1724 px, and two chips and one badge in 800 px.
    // The shipped rows set their own width: even one extra outer margin forces an early wrap.
    await page.addStyleTag({
      content: `
        .detail-play:focus { transition: none; transform: none }
        .detail-track { width: 855px }
        .detail-chip, .detail-badge { box-sizing: border-box; width: 240px }
        .detail-chip:last-child { width: 296px }
      `,
    });
    const distances = await page.locator('.detail-hero-grid').evaluate((grid) => {
      const boxes = (selector: string) =>
        [...grid.querySelectorAll(selector)].map((el) => el.getBoundingClientRect());
      const [poster, head, body] = boxes('.detail-poster, .detail-head, .detail-body');
      const [title, synopsis, actions] = boxes('.detail-title, .detail-synopsis, .detail-actions');
      const [year, runtime, badge, hdr, sound] = boxes('.detail-chip, .detail-badge');
      // Ignore the focus scale. The absolute progress bar must not push the icon off centre.
      const [play, watched, favorite] = boxes('.detail-actions > button');
      const [triangle, caption] = boxes('.detail-play > svg, .detail-play-label');
      const [version, audio, subtitles] = boxes('.detail-track');
      const [icon, label, value, chevron] = boxes('[data-testid="pill-version"] > *');
      return {
        grid: [head.left - poster.right, body.top - Math.max(head.bottom, poster.bottom)],
        column: [
          year.top - title.bottom,
          play.top - synopsis.bottom, // The wrapping row starts above its first visible button.
          version.top - actions.bottom,
        ],
        buttons: [play.left - body.left, favorite.left - watched.right],
        play: [
          Math.round(caption.left - triangle.right),
          Math.round(Math.abs(triangle.left - play.left - (play.right - caption.right))),
        ],
        chips: [
          year.left - head.left,
          runtime.left - year.right,
          badge.left - runtime.right,
          head.right - badge.right,
        ],
        badges: [
          hdr.left - head.left,
          hdr.top - badge.bottom,
          sound.left - hdr.right,
          head.bottom - sound.bottom,
        ],
        pills: [version.left - body.left, audio.left - version.right, body.right - audio.right],
        nextLine: [
          subtitles.left - body.left,
          subtitles.top - version.bottom,
          body.bottom - subtitles.bottom,
        ],
        track: [label.left - icon.right, value.left - label.right, chevron.left - value.right],
      };
    });
    expect(distances).toEqual({
      grid: [40, 16],
      column: [16, 24, 16],
      buttons: [0, 14],
      play: [30, 0], // 14 px icon margin plus the 16 px gap, with equal space on either side.
      chips: [0, 12, 12, 0],
      badges: [0, 12, 12, 0],
      pills: [0, 14, 0],
      nextLine: [0, 14, 0],
      track: [12, 12, 12],
    });

    await page.setViewportSize({ width: 1280, height: 720 });
    const wrapped = await page.locator('body').evaluate((body) => {
      // One full-width item per line exposes any stray leading margin on the next line.
      const sample = body.ownerDocument.createElement('div');
      sample.style.cssText = 'position:absolute;visibility:hidden;width:200px';
      const items = '<span style="flex:none;width:200px">Item</span>'.repeat(2);
      sample.innerHTML = `
        <div class="lib-pills mood-genres">${items}</div>
        <div class="player-menu-line player-menu-line-split">${items}</div>`;
      body.append(sample);
      const lines = [...sample.children].map((row) => {
        const [a, b] = [...row.children].map((item) => item.getBoundingClientRect());
        return [b.top - a.bottom, b.left - a.left];
      });
      sample.remove();
      return lines;
    });
    expect.soft(wrapped).toEqual([
      [16, 0],
      [10, 0],
    ]);

    await page.keyboard.press('Escape');
    await expect(second).toBeFocused();
    await page.keyboard.press('ArrowUp');
    for (const name of ['Filme', 'Serien', 'Entdecken']) {
      await page.keyboard.press('ArrowRight');
      await expect(page.getByRole('button', { name, exact: true })).toBeFocused();
    }
    await pickEntry(page, 'Für dich');
    await expect(page.getByTestId('for-you')).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('watch-tonight-mood')).toBeVisible();
    const moodGap = await page
      .locator('.btn.mood-choice')
      .first()
      .evaluate((button) => {
        button.style.setProperty('--text-scale', '1.25');
        const icon = button.querySelector('svg')!;
        const label = button.ownerDocument.createRange();
        label.selectNodeContents(button.lastChild!);
        const gap = () => label.getBoundingClientRect().top - icon.getBoundingClientRect().bottom;
        const distance = gap();
        button.style.gap = icon.style.marginBottom = '0';
        const spacing = distance - gap();
        button.style.removeProperty('--text-scale');
        button.style.gap = icon.style.marginBottom = '';
        return spacing;
      });
    expect(moodGap).toBe(15);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    const suggestion = await page.getByTestId('suggestion').evaluate((block) => {
      const [first, second] = [...block.children].map((item) => item.getBoundingClientRect());
      const icon = block.querySelector('.detail-play > svg')!;
      const label = block.ownerDocument.createRange();
      label.selectNodeContents(icon.nextSibling!);
      return [
        second.top - first.bottom,
        second.left - first.left,
        Math.round(label.getBoundingClientRect().left - icon.getBoundingClientRect().right),
      ];
    });
    expect(suggestion).toEqual([10, 0, 30]);
  });
}
