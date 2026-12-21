/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('src/styles.css', 'utf-8');
const detail = readFileSync('src/styles/detail.css', 'utf-8');

/** The declarations of the rule that starts with exactly `selector {` in `source`. */
const rule = (source: string, selector: string) => {
  const start = source.indexOf(`${selector} {`);
  return start < 0 ? '' : source.slice(start, source.indexOf('}', start));
};

describe('settings styles', () => {
  it('draws a group heading as small caption text, 20 px or more', () => {
    expect(rule(css, '.settings-group')).toContain('font-size: var(--fs-small)');
  });

  it('draws the failure line in the error colour', () => {
    expect(rule(css, '.settings-error')).toContain('color: var(--error)');
  });

  it('keeps the options of a choice list at least as tall as a remote-control target', () => {
    expect(rule(detail, '.detail-choice')).toContain('min-height: var(--target)');
  });
});
