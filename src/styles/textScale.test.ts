/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fontSizePx } from '../test/cssFontSize';

const TOKENS = join('src', 'styles', 'tokens.css');

/** Every declaration in `file` whose property matches, with its place as "file:line property: value". */
const declarations = (file: string, property: RegExp) => {
  // Comments go, their line breaks stay, so the line numbers still hold.
  const css = readFileSync(file, 'utf-8').replace(/\/\*[\s\S]*?\*\//g, (comment) =>
    comment.replace(/[^\n]/g, ''),
  );
  const declaration = new RegExp(`(?<![\\w-])(${property.source})\\s*:\\s*([^;}]+)`, 'g');
  return [...css.matchAll(declaration)].map((match) => {
    const value = match[2]!.trim();
    const line = css.slice(0, match.index).split('\n').length;
    return { value, place: `${file}:${line} ${match[1]}: ${value}` };
  });
};

/** Every text size the stylesheets set, the `font` shorthand's too; `inherit` sets none of its own. */
const fontSizes = () =>
  readdirSync('src', { recursive: true, encoding: 'utf-8' })
    .filter((name) => name.endsWith('.css'))
    .flatMap((name) => declarations(join('src', name), /font-size|font/))
    .filter(({ value }) => value !== 'inherit');

const tokens = () => declarations(TOKENS, /--fs-[\w-]+/);

const isScaled = (value: string) => {
  try {
    return fontSizePx(value) > 0;
  } catch {
    return false;
  }
};

const places = (found: { place: string }[]) => found.map(({ place }) => place);

describe('the text scale', () => {
  it('reaches every font size in the stylesheets: each is a token or scaled in place', () => {
    expect(fontSizes()).not.toEqual([]);
    expect(places(fontSizes().filter(({ value }) => !isScaled(value)))).toEqual([]);
  });

  it('is a factor of every --fs-* token', () => {
    expect(tokens()).not.toEqual([]);
    expect(places(tokens().filter(({ value }) => !isScaled(value)))).toEqual([]);
  });

  it('starts from at least 20 px everywhere (LG checklist)', () => {
    const small = [...tokens(), ...fontSizes()].filter(({ value }) => fontSizePx(value) < 20);
    expect(places(small)).toEqual([]);
  });
});
