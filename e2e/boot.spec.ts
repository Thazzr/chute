import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { renderSplash, splashHtml } from '../scripts/generate-splash.mjs';
import { distIndexPath, distIndexUrl } from './paths.ts';

// The boot view (index.html) must look exactly like the picture webOS shows while the app loads
// (dist/splash.png), so the hand-over is not visible. The page runs without JavaScript, which
// keeps the bundle from replacing the boot view.

const publicSplashPath = distIndexPath.replace(/dist\/index\.html$/, 'public/splash.png');
const distSplashPath = distIndexPath.replace(/index\.html$/, 'splash.png');
const publicStrokePath = distIndexPath.replace(/dist\/index\.html$/, 'public/boot-stroke.png');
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

/**
 * Opens dist/index.html without JavaScript. A style, if given, is put into a throwaway copy of the
 * page next to it (a script-less page cannot take addStyleTag), and the copy is gone once loaded.
 */
async function openBootView(browser: Browser, width = 1920, height = 1080, style = '') {
  const context = await browser.newContext({
    viewport: { width, height },
    javaScriptEnabled: false,
  });
  const page = await context.newPage();
  if (style === '') {
    await page.goto(distIndexUrl);
  } else {
    const copy = distIndexPath.replace(
      /index\.html$/,
      `__scratch_boot_${process.pid}_${Date.now()}.html`,
    );
    writeFileSync(
      copy,
      readFileSync(distIndexPath, 'utf-8').replace('</head>', `<style>${style}</style></head>`),
    );
    try {
      await page.goto(pathToFileURL(copy).href);
    } finally {
      rmSync(copy);
    }
  }
  await page.locator('#boot').waitFor();
  return { page, context };
}

/** A bounding box of the first element that matches the selector. */
async function box(page: Page, selector: string) {
  const found = await page.locator(selector).boundingBox();
  return [found!.x, found!.y, found!.width, found!.height];
}

/**
 * Seeks both real animations to a time of their 2.8 s loop: paused, with a negative delay. The
 * keyframes, durations and transforms stay as shipped.
 */
function seek(seconds: number) {
  return `#boot .stroke, #boot .cover { animation-play-state: paused !important; animation-delay: -${seconds}s !important; }`;
}

const atStart = seek(0);

async function shotOf(browser: Browser, style: string) {
  const { page, context } = await openBootView(browser, 1920, 1080, style);
  const shot = await page.screenshot();
  await context.close();
  return decode(browser, shot);
}

/** Pixels of the box region (x 779 to 1486 unless narrowed, y 680 to 717) that differ from the reference. */
function differingIn(
  shown: Buffer,
  reference: (x: number, y: number) => number[],
  from = 779,
  to = 1486,
) {
  const differing: string[] = [];
  for (let y = 680; y < 717; y++) {
    for (let x = from; x < to; x++) {
      const i = (y * 1920 + x) * 4;
      const want = reference(x, y);
      for (let c = 0; c < 4; c++) {
        if (shown[i + c] !== want[c]) {
          differing.push(`${x},${y}`);
          break;
        }
      }
    }
  }
  return differing;
}

const black = () => [0, 0, 0, 255];

/** The whole stroke composited over black at its place (795, 684), as a reference for the region. */
async function wholeStroke(browser: Browser) {
  const stroke = await decode(browser, readFileSync(publicStrokePath));
  return (x: number, y: number) => {
    const column = x - 795;
    const row = y - 684;
    if (column < 0 || column >= 331 || row < 0 || row >= 29) return [0, 0, 0, 255];
    const from = (row * 331 + column) * 4;
    const alpha = stroke.pixels[from + 3]!;
    return [0, 1, 2].map((c) => Math.round((stroke.pixels[from + c]! * alpha) / 255)).concat(255);
  };
}

/** Samples the real animations at a time of the 2.8 s loop. */
async function sampled(browser: Browser, seconds: number) {
  return (await shotOf(browser, seek(seconds))).pixels;
}

// Times of the loop: 0.756 s is 27 % (half way through the pull, ease-in-out at one half: the
// cover at 173.5), 1.6 s and 2.0 s stand between the pull (54 %) and the fade (76 % to 90 %), 2.3 s
// is 82.1 % (mid-fade), 2.58 s 92.1 %, 2.66 s 95 % and 2.74 s 97.9 %.
test('at the start the boot view equals the splash pixel for pixel and shows no stroke', async ({
  browser,
}) => {
  const shown = await shotOf(browser, atStart);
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
  expect(differingIn(shown.pixels, black)).toEqual([]);
});

test('the splash picture has no stroke: its stroke region is pure black', async ({ browser }) => {
  const splash = await decode(browser, readFileSync(publicSplashPath));
  expect(differingIn(splash.pixels, black)).toEqual([]);
});

test('half way through the pull the stroke is seen left of the cover and hidden right of it', async ({
  browser,
}) => {
  const shown = await sampled(browser, 0.756);
  const whole = await wholeStroke(browser);
  // The cover's edge is at 779 + 173.5 = 952.5 and ragged within 16 px; between 930 and 980 nothing is asserted.
  expect(differingIn(shown, whole, 795, 931)).toEqual([]);
  expect(differingIn(shown, black, 980, 1126)).toEqual([]);
});

for (const seconds of [1.6, 2.0]) {
  test(`at ${seconds} s the whole stroke stands`, async ({ browser }) => {
    const shown = await sampled(browser, seconds);
    expect(differingIn(shown, await wholeStroke(browser))).toEqual([]);
  });
}

test('mid-fade: the stroke is dimmer than the whole stroke but not gone', async ({ browser }) => {
  const shown = await sampled(browser, 2.3);
  const whole = await wholeStroke(browser);
  let shownSum = 0;
  const notDarker: string[] = [];
  for (let y = 680; y < 717; y++) {
    for (let x = 779; x < 1486; x++) {
      const i = (y * 1920 + x) * 4;
      const full = whole(x, y);
      for (let c = 0; c < 3; c++) {
        shownSum += shown[i + c]!;
        if (full[c]! > 40 ? shown[i + c]! >= full[c]! : shown[i + c]! > full[c]!) {
          notDarker.push(`${x},${y}`);
        }
      }
    }
  }
  expect(notDarker.slice(0, 10)).toEqual([]);
  expect(shownSum).toBeGreaterThan(0);
});

test('after the fade the region is black, cover still away', async ({ browser }) => {
  expect(differingIn(await sampled(browser, 2.58), black)).toEqual([]);
});

test('with the cover back and the stroke still faded the region is black', async ({ browser }) => {
  expect(differingIn(await sampled(browser, 2.66), black)).toEqual([]);
});

test('the stroke is back under the cover alone: opaque stroke, cover at 0, region black', async ({
  browser,
}) => {
  expect(differingIn(await sampled(browser, 2.74), black)).toEqual([]);
  const html = readFileSync(distIndexPath, 'utf-8')
    .replace(/<script\b[^>]*><\/script>/g, '')
    .replace('</head>', `<style>${seek(2.74)}</style></head>`);
  const page = await browser.newPage();
  await page.setContent(html);
  const computed = await page.evaluate(`(() => ({
    opacity: getComputedStyle(document.querySelector('#boot .stroke')).opacity,
    transform: getComputedStyle(document.querySelector('#boot .cover')).transform,
  }))()`);
  await page.close();
  expect(computed).toEqual({
    opacity: '1',
    transform: expect.stringMatching(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/),
  });
});

test('only transform and opacity are animated, both loops last 2.8 s and repeat', async ({
  browser,
}) => {
  const html = readFileSync(distIndexPath, 'utf-8').replace(/<script\b[^>]*><\/script>/g, '');
  const page = await browser.newPage();
  await page.setContent(html);
  const animations = (await page.evaluate(`(() => {
    return ['#boot .stroke', '#boot .cover'].map((selector) => {
      const style = getComputedStyle(document.querySelector(selector));
      const rule = [...document.styleSheets]
        .flatMap((sheet) => [...sheet.cssRules])
        .find((candidate) => candidate instanceof CSSKeyframesRule && candidate.name === style.animationName);
      return {
        duration: style.animationDuration,
        iterations: style.animationIterationCount,
        willChange: style.willChange,
        properties: [...new Set([...rule.cssRules].flatMap((keyframe) => [...keyframe.style]))]
          .filter((name) => name !== 'animation-timing-function')
          .sort(),
      };
    });
  })()`)) as {
    duration: string;
    iterations: string;
    willChange: string;
    properties: string[];
  }[];
  await page.close();
  expect(animations).toEqual([
    { duration: '2.8s', iterations: 'infinite', willChange: 'opacity', properties: ['opacity'] },
    {
      duration: '2.8s',
      iterations: 'infinite',
      willChange: 'transform',
      properties: ['transform'],
    },
  ]);
});

test('the boot view scales with a 1280x720 viewport', async ({ browser }) => {
  const { page, context } = await openBootView(browser, 1280, 720, atStart);
  const boot = await page.locator('#boot').boundingBox();
  const boxes = {
    stroke: await box(page, '#boot .stroke'),
    cover: await box(page, '#boot .cover'),
  };
  await context.close();
  expect(boot).toEqual({ x: 0, y: 0, width: 1280, height: 720 });
  const scale = 2 / 3;
  const design = {
    stroke: [795, 684, 331, 29],
    cover: [779, 680, 360, 37],
  };
  for (const name of ['stroke', 'cover'] as const) {
    design[name].forEach((value, i) => {
      expect(Math.abs(boxes[name][i]! - value * scale)).toBeLessThan(0.5);
    });
  }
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
  const attributes = await page
    .locator('#boot img')
    .evaluateAll((images) =>
      images.map((image) => [image.getAttribute('alt'), image.getAttribute('decoding')]),
    );
  await context.close();
  expect(boot).toBe('true');
  expect(attributes).toEqual([
    ['', 'sync'],
    ['', 'sync'],
    ['', 'sync'],
  ]);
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
      barElements: document.querySelectorAll('.stroke, .track, .fill').length,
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
    barElements: 0,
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
