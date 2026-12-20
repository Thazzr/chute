import { readFileSync } from 'node:fs';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { renderSplash, splashHtml } from '../scripts/generate-splash.mjs';
import { distIndexPath, distIndexUrl } from './paths.ts';

// The boot view (index.html) must look exactly like the picture webOS shows while the app loads
// (dist/splash.png), so the hand-over is not visible. The page runs without JavaScript, which
// keeps the bundle from replacing the boot view.

const publicSplashPath = distIndexPath.replace(/dist\/index\.html$/, 'public/splash.png');
const distSplashPath = distIndexPath.replace(/index\.html$/, 'splash.png');
const markPath = distIndexPath.replace(/dist\/index\.html$/, 'art/mark-splash.png');

/** Raw RGBA of a PNG, decoded on a canvas of a script-enabled page. */
async function decode(browser: Browser, png: Buffer) {
  const page = await browser.newPage();
  try {
    // A string script: the e2e config has no DOM types.
    const base64 = (await page.evaluate(`(async () => {
      const image = new Image();
      image.src = 'data:image/png;base64,${png.toString('base64')}';
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      const bytes = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      return btoa(binary);
    })()`)) as string;
    const rgba = Buffer.from(base64, 'base64');
    return {
      pixels: rgba,
    };
  } finally {
    await page.close();
  }
}

async function openBootView(browser: Browser, width = 1920, height = 1080) {
  const context = await browser.newContext({
    viewport: { width, height },
    javaScriptEnabled: false,
  });
  const page = await context.newPage();
  await page.goto(distIndexUrl);
  await page.locator('#boot').waitFor();
  return { page, context };
}

test('the boot view equals the splash picture pixel for pixel', async ({ browser }) => {
  const { page, context } = await openBootView(browser);
  const shot = await page.screenshot({ animations: 'disabled' });
  await context.close();
  const shown = await decode(browser, shot);
  const splash = await decode(browser, readFileSync(distSplashPath));
  const differing: string[] = [];
  for (let i = 0; i < shown.pixels.length; i += 4) {
    if (shown.pixels.compare(splash.pixels, i, i + 4, i, i + 4) !== 0) {
      const pixel = i / 4;
      differing.push(`${pixel % 1920},${Math.floor(pixel / 1920)}`);
    }
  }
  expect(differing.slice(0, 10)).toEqual([]);
  expect(differing).toHaveLength(0);
});

test('the bar fill runs an infinite animation of transform only', async ({ browser }) => {
  const html = readFileSync(distIndexPath, 'utf-8').replace(/<script\b[^>]*><\/script>/g, '');
  const page = await browser.newPage();
  await page.setContent(html);
  const animation = (await page.evaluate(`(() => {
    const style = getComputedStyle(document.querySelector('#boot .fill'));
    const rule = [...document.styleSheets]
      .flatMap((sheet) => [...sheet.cssRules])
      .find((candidate) => candidate instanceof CSSKeyframesRule && candidate.name === style.animationName);
    return {
      iterations: style.animationIterationCount,
      direction: style.animationDirection,
      willChange: style.willChange,
      properties: [...rule.cssRules].map((keyframe) => [...keyframe.style].join(',')),
      transforms: [...rule.cssRules].map((keyframe) => keyframe.style.transform),
    };
  })()`)) as {
    iterations: string;
    direction: string;
    willChange: string;
    properties: string[];
    transforms: string[];
  };
  await page.close();
  expect(animation.iterations).toBe('infinite');
  expect(animation.direction).toBe('alternate');
  expect(animation.willChange).toBe('transform');
  expect(animation.properties).toEqual(['transform', 'transform']);
  expect(animation.transforms).toEqual(['translate(0px)', 'translate(150%)']);
});

test('the boot view scales with a 1280x720 viewport', async ({ browser }) => {
  const { page, context } = await openBootView(browser, 1280, 720);
  const boot = await page.locator('#boot').boundingBox();
  const track = await page.locator('#boot .track').boundingBox();
  const fill = await page.locator('#boot .fill').boundingBox();
  await context.close();
  expect(boot).toEqual({ x: 0, y: 0, width: 1280, height: 720 });
  const scale = 2 / 3;
  const expected = { x: 800 * scale, y: 695 * scale, width: 320 * scale, height: 6 * scale };
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    expect(Math.abs(track![key] - expected[key])).toBeLessThan(0.5);
  }
  expect(Math.abs(fill!.width - 128 * scale)).toBeLessThan(0.5);
});

test('the boot view is gone when the app shows its first screen, without errors', async ({
  page,
}: {
  page: Page;
}) => {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });
  page.on('pageerror', (error) => problems.push(error.message));
  await page.goto(distIndexUrl);
  await page.locator('#boot').waitFor({ state: 'detached' });
  await expect(page.locator('#root > *')).not.toHaveCount(0);
  expect(problems).toEqual([]);
});

test('the boot view is decorative and decodes its picture at once', async ({ browser }) => {
  const { page, context } = await openBootView(browser);
  const boot = await page.locator('#boot').getAttribute('aria-hidden');
  const img = page.locator('#boot img');
  const attributes = [await img.getAttribute('alt'), await img.getAttribute('decoding')];
  await context.close();
  expect(boot).toBe('true');
  expect(attributes).toEqual(['', 'sync']);
});

test('the generator page has the designed values', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.setContent(splashHtml());
  // A string script: the e2e config has no DOM types.
  const design = (await page.evaluate(`(() => {
    const box = (selector) => {
      const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
      return [x, y, width, height];
    };
    const style = (selector, ...names) =>
      names.map((name) => getComputedStyle(document.querySelector(selector))[name]);
    return {
      markBox: box('.mark'),
      markNatural: [document.querySelector('.mark').naturalWidth, document.querySelector('.mark').naturalHeight],
      nameText: document.querySelector('.name').textContent,
      nameStyle: style('.name', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'color', 'textAlign'),
      family: getComputedStyle(document.querySelector('.name')).fontFamily,
      nameBox: box('.name'),
      trackBox: box('.track'),
      trackStyle: style('.track', 'borderRadius', 'backgroundColor', 'overflow'),
      fillBox: box('.fill'),
      fillColor: style('.fill', 'backgroundColor'),
      body: [...box('body'), getComputedStyle(document.body).backgroundColor],
      fontLoaded: document.fonts.check('500 64px Inter'),
    };
  })()`)) as Record<string, unknown>;
  await page.close();
  expect(design).toEqual({
    markBox: [927, 380, 91, 132],
    markNatural: [91, 132],
    nameText: 'Chute',
    nameStyle: ['64px', '500', '64px', '0.64px', 'rgb(237, 237, 237)', 'center'],
    family: expect.stringMatching(/^Inter\b/),
    nameBox: [0, 571, 1920, 64],
    trackBox: [800, 695, 320, 6],
    trackStyle: ['3px', 'rgb(36, 36, 36)', 'hidden'],
    fillBox: [800, 695, 128, 6],
    fillColor: ['rgb(237, 237, 237)'],
    body: [0, 0, 1920, 1080, 'rgb(0, 0, 0)'],
    fontLoaded: true,
  });
});

test('public/splash.png is the generator output', async ({ browser }) => {
  const fresh = await decode(browser, await renderSplash(browser));
  const committed = await decode(browser, readFileSync(publicSplashPath));
  expect(fresh.pixels).toHaveLength(1920 * 1080 * 4);
  let outside = 0;
  let insideDiffering = 0;
  let insideTotal = 0;
  for (let y = 0; y < 1080; y++) {
    for (let x = 0; x < 1920; x++) {
      const i = (y * 1920 + x) * 4;
      const inName = x >= 760 && x <= 1160 && y >= 571 && y <= 635;
      let largest = 0;
      for (let c = 0; c < 3; c++) {
        largest = Math.max(largest, Math.abs(fresh.pixels[i + c]! - committed.pixels[i + c]!));
      }
      if (inName) {
        insideTotal++;
        if (largest > 64) insideDiffering++;
      } else if (largest > 0) {
        outside++;
      }
    }
  }
  // Text anti-aliasing may differ between machines, so the name's box gets a tolerance.
  expect(outside).toBe(0);
  expect(insideDiffering / insideTotal).toBeLessThanOrEqual(0.1);
});

test('the splash shows the mark file unscaled at its box', async ({ browser }) => {
  const markFile = readFileSync(markPath);
  const mark = await decode(browser, markFile);
  const splash = await decode(browser, readFileSync(publicSplashPath));
  const width = markFile.readUInt32BE(16);
  const height = markFile.readUInt32BE(20);
  expect([width, height]).toEqual([91, 132]);
  let differing = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = ((380 + y) * 1920 + 927 + x) * 4;
      const from = (y * width + x) * 4;
      if (splash.pixels.compare(mark.pixels, from, from + 4, at, at + 4) !== 0) differing++;
    }
  }
  expect(differing).toBe(0);
});
