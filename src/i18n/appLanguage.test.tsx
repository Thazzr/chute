import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlatform, setPlatformForTests, type KeyValueStore, type Platform } from '../platform';
import {
  appLanguageChoice,
  languageForTag,
  rememberLanguage,
  rememberedLanguage,
  setProfileLanguage,
} from './appLanguage';
import { I18nProvider, useT } from './index';

const KEY = 'chute.language.profiles';

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  act(() => setProfileLanguage(null));
  setPlatformForTests(null);
  vi.restoreAllMocks();
  window.localStorage.clear();
});

const throwing: KeyValueStore = {
  get: () => {
    throw new Error('no storage');
  },
  set: () => {
    throw new Error('no storage');
  },
  remove: () => {
    throw new Error('no storage');
  },
};

describe('the language a profile tag stands for', () => {
  it.each([
    [null, 'auto'],
    ['', 'auto'],
    ['  ', 'auto'],
    ['de', 'de'],
    ['de-AT', 'de'],
    ['DE', 'de'],
    ['de_CH', 'de'],
    ['en', 'en'],
    ['en-GB', 'en'],
    ['fr', 'other'],
    ['zh-Hans', 'other'],
  ] as const)('reads %j as %s', (tag, choice) => {
    expect(appLanguageChoice(tag)).toBe(choice);
  });

  it.each([
    [null, 'de', 'de'],
    [null, 'en', 'en'],
    ['', 'de', 'de'],
    ['', 'en', 'en'],
    ['de', 'en', 'de'],
    ['de-AT', 'en', 'de'],
    ['DE', 'en', 'de'],
    ['en', 'de', 'en'],
    ['en-GB', 'de', 'en'],
    ['fr', 'de', 'en'],
    ['fr', 'en', 'en'],
    ['zh-Hans', 'de', 'en'],
  ] as const)('shows the app in %j on a TV in %s as %s', (tag, tv, shown) => {
    expect(languageForTag(tag, tv)).toBe(shown);
  });
});

function Text() {
  const t = useT();
  return <p data-testid="text">{t('settings.title')}</p>;
}

function withNavigatorLanguage(language: string) {
  vi.spyOn(window.navigator, 'language', 'get').mockReturnValue(language);
}

describe('I18nProvider and the profile language', () => {
  it.each([
    ['de-AT', 'Einstellungen'],
    ['de', 'Einstellungen'],
    ['fr-FR', 'Settings'],
    ['en-US', 'Settings'],
  ])('follows the TV language %s while no profile language is set', (language, text) => {
    withNavigatorLanguage(language);
    render(
      <I18nProvider>
        <Text />
      </I18nProvider>,
    );
    expect(screen.getByTestId('text')).toHaveTextContent(text);
  });

  it('shows the profile language over the TV language, switches at once, and returns to the TV language', () => {
    withNavigatorLanguage('de-DE');
    render(
      <I18nProvider>
        <Text />
      </I18nProvider>,
    );
    expect(screen.getByTestId('text')).toHaveTextContent('Einstellungen');
    act(() => setProfileLanguage('en'));
    expect(screen.getByTestId('text')).toHaveTextContent('Settings');
    act(() => setProfileLanguage('de'));
    expect(screen.getByTestId('text')).toHaveTextContent('Einstellungen');
    act(() => setProfileLanguage('en'));
    act(() => setProfileLanguage(null));
    expect(screen.getByTestId('text')).toHaveTextContent('Einstellungen');
  });

  it('keeps the lang prop (tests, previews) above the profile language', () => {
    act(() => setProfileLanguage('de'));
    render(
      <I18nProvider lang="en">
        <Text />
      </I18nProvider>,
    );
    expect(screen.getByTestId('text')).toHaveTextContent('Settings');
  });
});

describe('the language remembered per profile', () => {
  it('has nothing for a profile that was never kept, and reads back what was kept under its key', () => {
    expect(rememberedLanguage('p1')).toBeNull();
    rememberLanguage('p1', 'de');
    expect(rememberedLanguage('p1')).toBe('de');
    expect(JSON.parse(window.localStorage.getItem(KEY)!)).toEqual({ p1: 'de' });
  });

  it('writes only when the language differs from the record', () => {
    rememberLanguage('p1', 'de');
    const set = vi.spyOn(getPlatform().storage, 'set');
    rememberLanguage('p1', 'de');
    expect(set).not.toHaveBeenCalled();
    rememberLanguage('p1', 'en');
    expect(set).toHaveBeenCalledTimes(1);
    expect(rememberedLanguage('p1')).toBe('en');
  });

  it('writes nothing for a profile that follows the TV and has no entry', () => {
    const set = vi.spyOn(getPlatform().storage, 'set');
    rememberLanguage('p1', null);
    expect(set).not.toHaveBeenCalled();
  });

  it('removes the entry of a profile that follows the TV, and leaves the others', () => {
    rememberLanguage('p1', 'de');
    rememberLanguage('p2', 'en');
    rememberLanguage('p1', null);
    expect(JSON.parse(window.localStorage.getItem(KEY)!)).toEqual({ p2: 'en' });
    expect(rememberedLanguage('p1')).toBeNull();
    expect(rememberedLanguage('p2')).toBe('en');
  });

  it('leaves another profile alone when one is written', () => {
    rememberLanguage('p2', 'en');
    rememberLanguage('p1', 'de');
    expect(JSON.parse(window.localStorage.getItem(KEY)!)).toEqual({ p1: 'de', p2: 'en' });
  });

  it.each(['{broken', '[]', 'null', '"de"', '{"p1":"fr"}', '{"p1":5}'])(
    'reads the record %s as no memory, and the next write replaces it',
    (raw) => {
      window.localStorage.setItem(KEY, raw);
      expect(rememberedLanguage('p1')).toBeNull();
      rememberLanguage('p1', 'en');
      expect(JSON.parse(window.localStorage.getItem(KEY)!)).toEqual({ p1: 'en' });
    },
  );

  it('reads as no memory and writes without throwing when storage fails', () => {
    setPlatformForTests({ storage: throwing } as unknown as Platform);
    expect(rememberedLanguage('p1')).toBeNull();
    expect(() => rememberLanguage('p1', 'de')).not.toThrow();
  });

  it('does not throw when only the write fails', () => {
    const set = vi.fn(() => {
      throw new Error('full');
    });
    setPlatformForTests({
      storage: { get: () => null, set, remove: () => undefined },
    } as unknown as Platform);
    expect(() => rememberLanguage('p1', 'de')).not.toThrow();
    expect(set).toHaveBeenCalledTimes(1);
  });
});
