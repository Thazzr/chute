/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fontSizePx } from '../test/cssFontSize';

const TOKENS = join('src', 'styles', 'tokens.css');

const COMMENTS = /\/\*[\s\S]*?\*\//g;
/** The blocks that register a font: a weight in them says what the file holds, and sets none. */
const FONT_FACES = /@font-face\s*\{[^}]*\}/g;

/** Every declaration in `file` whose property matches, with its place as "file:line property: value". */
const declarations = (file: string, property: RegExp, without: RegExp[] = [COMMENTS]) => {
  // What goes leaves its line breaks, so the line numbers still hold.
  const css = without.reduce(
    (text, part) => text.replace(part, (gone) => gone.replace(/[^\n]/g, '')),
    readFileSync(file, 'utf-8'),
  );
  const declaration = new RegExp(`(?<![\\w-])(${property.source})\\s*:\\s*([^;}]+)`, 'g');
  return [...css.matchAll(declaration)].map((match) => {
    const value = match[2]!.trim();
    const line = css.slice(0, match.index).split('\n').length;
    return { value, place: `${file}:${line} ${match[1]}: ${value}` };
  });
};

const stylesheets = () =>
  readdirSync('src', { recursive: true, encoding: 'utf-8' })
    .filter((name) => name.endsWith('.css'))
    .map((name) => join('src', name));

/** Every text size the stylesheets set, the `font` shorthand's too; `inherit` sets none of its own. */
const fontSizes = () =>
  stylesheets()
    .flatMap((file) => declarations(file, /font-size|font/))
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

describe('less motion', () => {
  /** What goes on moving: it tells the viewer that something is going on or running out. */
  const CUES = ['spin', 'player-skip-fill', 'hero-rail'];

  it('reaches every time in the stylesheets: only the named cues have one that --motion does not scale', () => {
    const timed = stylesheets().flatMap((file) =>
      declarations(file, /(?:transition|animation|--)[\w-]*/),
    );
    const raw = timed.filter(({ value }) =>
      /(?<![\w.])(?!0m?s\b)[\d.]+m?s\b/.test(
        value.replace(/calc\([\d.]+ms \* var\(--motion\)\)/g, ''),
      ),
    );
    const cueOf = ({ value, place }: (typeof raw)[number]) =>
      CUES.find((cue) => place.includes(` animation: ${cue} `) && !value.includes(',')) ?? place;
    expect(raw.map(cueOf).sort()).toEqual([...CUES].sort());
  });
});

describe('the text weight', () => {
  it('reaches every font weight in the stylesheets: each is a token', () => {
    const weights = stylesheets()
      .flatMap((file) => declarations(file, /font-weight|font/, [COMMENTS, FONT_FACES]))
      .filter(({ value }) => value !== 'inherit');
    expect(weights).not.toEqual([]);
    expect(places(weights.filter(({ value }) => !/^var\(--fw-[\w-]+\)$/.test(value)))).toEqual([]);
  });

  it('is one step heavier for every --fw-* token in bolder text, with a font for each', () => {
    const steps = declarations(TOKENS, /--fw-[\w-]+/).map(({ value }) => Number(value));
    const normal = steps.slice(0, steps.length / 2);
    expect(normal).not.toEqual([]);
    expect(steps.slice(steps.length / 2)).toEqual(normal.map((weight) => weight + 100));
    const fonts = declarations(join('src', 'styles', 'fonts.css'), /font-weight/);
    expect(new Set(fonts.map(({ value }) => Number(value)))).toEqual(new Set(steps));
  });
});
