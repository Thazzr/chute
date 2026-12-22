import { describe, expect, it } from 'vitest';
import { languageOptions, listsRegionalLanguages } from './languageChoices';

const REGIONAL = [
  'zh-Hans',
  'zh-Hant',
  'en-US',
  'en-GB',
  'fr-CA',
  'pt-BR',
  'pt-PT',
  'es-419',
  'es-ES',
];

const options = (
  overrides: Partial<Parameters<typeof languageOptions>[0]> = {},
): ReturnType<typeof languageOptions> =>
  languageOptions({ stored: null, regional: true, suggested: [], lang: 'en', ...overrides });
const tags = (list: ReturnType<typeof languageOptions>) => list.map((option) => option.tag);

describe('languageOptions', () => {
  it('lists the 46 languages of the contract, plus the nine variants from revision 8', () => {
    expect(options()).toHaveLength(46);
    expect(tags(options({ regional: false }))).toHaveLength(37);
  });

  it('leaves out exactly the nine tags with a script or region when the server is older', () => {
    const all = tags(options());
    const older = tags(options({ regional: false }));
    expect(all.filter((tag) => !older.includes(tag)).sort()).toEqual([...REGIONAL].sort());
  });

  it.each(['de', 'en'] as const)('gives every tag a name in %s that is not its code', (lang) => {
    for (const option of options({ lang })) {
      expect(option.name.toLowerCase(), option.tag).not.toBe(option.tag.toLowerCase());
      expect(option.name, option.tag).not.toMatch(/^[A-Z0-9-]+$/);
    }
  });

  it('sorts by the name in the app language: German puts Dänisch before Deutsch', () => {
    const german = options({ lang: 'de' }).map((option) => option.name);
    expect(german).toEqual([...german].sort((a, b) => a.localeCompare(b, 'de')));
    expect(german.indexOf('Dänisch')).toBeLessThan(german.indexOf('Deutsch'));
    expect(german[0]).toBe('Arabisch');
    const english = options({ lang: 'en' }).map((option) => option.name);
    expect(english).toEqual([...english].sort((a, b) => a.localeCompare(b, 'en')));
    expect(english.indexOf('German')).toBeLessThan(english.indexOf('Greek'));
    expect(english[0]).toBe('Arabic');
  });

  it('adds a stored tag the list lacks, with its name', () => {
    const list = options({ stored: 'ca' });
    expect(list).toHaveLength(47);
    expect(list.find((option) => option.tag === 'ca')?.name).toBe('Catalan');
  });

  it('adds a stored tag nothing knows as its own capital letters', () => {
    expect(options({ stored: 'xx' }).find((option) => option.tag === 'xx')?.name).toBe('XX');
  });

  it('lets a stored spelling replace the list’s for the same language, without a duplicate', () => {
    const list = options({ stored: 'eng' });
    expect(list).toHaveLength(46);
    expect(tags(list)).toContain('eng');
    expect(tags(list)).not.toContain('en');
    const underscore = options({ stored: 'pt_BR' });
    expect(underscore).toHaveLength(46);
    expect(tags(underscore)).toContain('pt_BR');
    expect(tags(underscore)).not.toContain('pt-BR');
  });

  it('joins a stored variant on a server that lists none, and keeps it once', () => {
    const list = options({ stored: 'pt-BR', regional: false });
    expect(tags(list).filter((tag) => tag === 'pt-BR')).toHaveLength(1);
    expect(list).toHaveLength(38);
  });

  it('joins the suggested languages the list lacks, and none it has', () => {
    const list = options({ suggested: ['ca', 'en', 'ger', 'pt-BR'] });
    expect(
      tags(list)
        .filter((tag) => ['ca', 'en', 'ger', 'pt-BR'].includes(tag))
        .sort(),
    ).toEqual(['ca', 'en', 'pt-BR']);
    expect(list).toHaveLength(47);
  });

  it('keeps a suggested duplicate of another suggestion once', () => {
    expect(options({ suggested: ['ca', 'cat', 'ca'] })).toHaveLength(47);
  });

  it('leaves out a suggestion that is no language code, such as the original keyword', () => {
    expect(options({ suggested: ['x-silo-original', '', 'original'] })).toHaveLength(46);
  });

  it('lets the stored spelling win over a suggestion of the same language', () => {
    const list = options({ stored: 'ca', suggested: ['cat'] });
    expect(tags(list)).toContain('ca');
    expect(tags(list)).not.toContain('cat');
  });
});

describe('listsRegionalLanguages', () => {
  it('is true from revision 8 on, and false below it or without an answer', () => {
    expect(listsRegionalLanguages(8)).toBe(true);
    expect(listsRegionalLanguages(7)).toBe(false);
    expect(listsRegionalLanguages(null)).toBe(false);
  });
});
