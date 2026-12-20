// Renders the start screen picture (public/splash.png, the webOS splashBackground) with
// Chromium: the painted mark (art/mark-splash.png, already scaled and shown unscaled), the name
// and the painted stroke (public/boot-stroke.png, natural size) on black. index.html's boot view
// hides the stroke in a black box over this picture and paints the same stroke again and again, so
// the geometry here and in index.html must stay the same (e2e/boot.spec.ts compares them pixel for
// pixel).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const markPath = resolve(root, 'art/mark-splash.png');
const strokePath = resolve(root, 'public/boot-stroke.png');
const fontPath = resolve(root, 'node_modules/@fontsource/inter/files/inter-latin-500-normal.woff2');

// Top left of the mark: puts its painted centre at x 960, y 445.
const MARK_LEFT = 927;
const MARK_TOP = 380;
// Top left of the stroke, shown at its natural size (331x29).
const STROKE_LEFT = 795;
const STROKE_TOP = 684;

export function splashHtml() {
  const mark = readFileSync(markPath);
  // IHDR width and height follow the 8-byte signature and the chunk length and type.
  const markWidth = mark.readUInt32BE(16);
  const markHeight = mark.readUInt32BE(20);
  const stroke = readFileSync(strokePath);
  const font = readFileSync(fontPath).toString('base64');
  return `<!doctype html>
<style>
  @font-face {
    font-family: Inter;
    font-weight: 500;
    src: url(data:font/woff2;base64,${font}) format('woff2');
  }
  html, body { margin: 0; background: #000000; }
  body { position: relative; width: 1920px; height: 1080px; overflow: hidden; }
  .mark { position: absolute; left: ${MARK_LEFT}px; top: ${MARK_TOP}px; }
  .name {
    position: absolute; left: 0; top: 571px; width: 1920px; text-align: center;
    font: 500 64px/1 Inter; letter-spacing: 0.01em; color: #ededed;
  }
  .stroke { position: absolute; left: ${STROKE_LEFT}px; top: ${STROKE_TOP}px; }
</style>
<img class="mark" alt="" width="${markWidth}" height="${markHeight}" src="data:image/png;base64,${mark.toString('base64')}" />
<div class="name">Chute</div>
<img class="stroke" alt="" src="data:image/png;base64,${stroke.toString('base64')}" />`;
}

/**
 * Renders the start screen as a 1920x1080 PNG.
 * @param {import('@playwright/test').Browser} browser
 * @returns {Promise<Buffer>}
 */
export async function renderSplash(browser) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  try {
    await page.setContent(splashHtml());
    return await page.screenshot({ type: 'png' });
  } finally {
    await page.close();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const browser = await chromium.launch();
  try {
    const out = resolve(root, 'public/splash.png');
    writeFileSync(out, await renderSplash(browser));
    console.log(`Wrote ${out}`);
  } finally {
    await browser.close();
  }
}
