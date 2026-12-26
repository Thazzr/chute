/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as messages from './messages';
import {
  detectLanguage,
  translate,
  translateWith,
  type Language,
  type MessageKey,
} from './translate';

/** The message files of a language as they are on disk, by group (the file's name). */
const filesOf = (lang: Language): [group: string, texts: Record<string, string>][] =>
  readdirSync(`src/i18n/${lang}`)
    .sort()
    .map((file) => [
      file.replace(/\.json$/, ''),
      JSON.parse(readFileSync(`src/i18n/${lang}/${file}`, 'utf-8')) as Record<string, string>,
    ]);

describe('message files', () => {
  it.each(['de', 'en'] as const)('are all part of the %s catalogue', (lang) => {
    const onDisk = Object.assign({}, ...filesOf(lang).map(([, texts]) => texts)) as object;
    expect(messages[lang]).toEqual(onDisk);
  });

  it('are the same files with the same keys in both languages', () => {
    const keysByFile = (lang: Language) =>
      filesOf(lang).map(([group, texts]) => [group, Object.keys(texts).sort()]);
    expect(keysByFile('de')).toEqual(keysByFile('en'));
  });

  // This also keeps a key from standing in two files: only one file has its group's name.
  it.each(['de', 'en'] as const)('hold only keys of their own group (%s)', (lang) => {
    const misplaced = filesOf(lang).flatMap(([group, texts]) =>
      Object.keys(texts)
        .filter((key) => !key.startsWith(`${group}.`))
        .map((key) => `${group}.json: ${key}`),
    );
    expect(misplaced).toEqual([]);
  });
});

describe('detectLanguage', () => {
  it.each([
    ['de', 'de'],
    ['de-DE', 'de'],
    ['de-AT', 'de'],
    ['en-US', 'en'],
    ['de_DE', 'de'],
    ['DE-at', 'de'],
    ['  de-DE ', 'de'],
    ['en_GB', 'en'],
    ['fr', 'en'],
    ['', 'en'],
  ])('maps %j to %s', (tag, expected) => {
    expect(detectLanguage(tag)).toBe(expected);
  });
});

describe('translate', () => {
  it('returns the text of the requested language', () => {
    expect(translate('de', 'platform.title')).toBe('Plattform');
    expect(translate('en', 'platform.title')).toBe('Platform');
  });

  it('interpolates {name} parameters', () => {
    expect(translate('en', 'platform.keyEntry', { key: 'Enter', code: 13, mapped: 'enter' })).toBe(
      'Enter (code 13) → enter',
    );
  });

  it('leaves unknown placeholders untouched', () => {
    expect(translate('en', 'platform.keyEntry', { key: 'x' })).toContain('{code}');
  });

  it('falls back to the key when no language has the message', () => {
    expect(translate('de', 'does.not.exist' as MessageKey)).toBe('does.not.exist');
    expect(translate('en', 'does.not.exist' as MessageKey)).toBe('does.not.exist');
  });

  it('falls back to en when de lacks the key, and to de when en lacks it', () => {
    const partial = { de: {}, en: { onlyEn: 'only en' } };
    expect(translateWith(partial, 'de', 'onlyEn')).toBe('only en');
    const partial2 = { de: { onlyDe: 'nur de' }, en: {} };
    expect(translateWith(partial2, 'en', 'onlyDe')).toBe('nur de');
  });
});
