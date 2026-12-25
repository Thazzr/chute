import { expect, test } from '@playwright/test';
import { startFakeSilo, stopFakeServers } from './fakeSilo.ts';
import { distIndexUrl } from './paths.ts';

test.afterAll(stopFakeServers);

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
          .profile-grid, .profile-tile { gap: 0 !important }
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
        <ul class="detail-ratings">${'<li style="width:200px">IMDb 7</li>'.repeat(3)}</ul>`;
      body.append(sample);
      const boxes = (selector: string) =>
        [...sample.querySelectorAll(selector)].map((el) => el.getBoundingClientRect());
      const [heading, first, second, last, signOut] = boxes('h1, .profile-tile, .secondary');
      const [one, two] = boxes('.pad-key');
      const [a, b, c] = boxes('.detail-ratings li');
      sample.remove();
      return {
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
    expect.soft(samples).toEqual({ picker: [48, 48, 48, 44], keypad: 12, ratings: [28, 8] });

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
          actions.top - synopsis.bottom,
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
  });
}
