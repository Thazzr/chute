/// <reference types="node" />
import { readFileSync } from 'node:fs';

/**
 * The px number a declared `font-size` value has at text scale 1: a `var(--fs-*)` token (looked up
 * in tokens.css) or a size scaled in place. Throws on any other form, so a raw size fails loudly.
 */
export function fontSizePx(value: string): number {
  const token = /^var\((--fs-[\w-]+)\)$/.exec(value)?.[1];
  const declared = token
    ? new RegExp(`${token}: ([^;]+);`).exec(readFileSync('src/styles/tokens.css', 'utf-8'))?.[1]
    : value;
  const px = /^calc\(([\d.]+)px \* var\(--text-scale\)\)$/.exec(declared ?? '')?.[1];
  if (px === undefined) {
    throw new Error(`font size "${value}" does not resolve to a scaled px size (${declared})`);
  }
  return Number(px);
}

/** The px numbers of every `font-size` declared in a piece of CSS, in order. */
export const fontSizesPx = (css: string): number[] =>
  [...css.matchAll(/font-size: ([^;]+);/g)].map((match) => fontSizePx(match[1]!));
