import { describe, expect, it } from 'vitest';
import { translate, type Language } from '../../i18n';
import { provenanceLine, type ProvenanceSettings } from './provenance';
import type { Provenance } from './segments';

const both: ProvenanceSettings = { showConfidence: true, showSource: true };
const confidenceOnly: ProvenanceSettings = { showConfidence: true, showSource: false };
const sourceOnly: ProvenanceSettings = { showConfidence: false, showSource: true };
const off: ProvenanceSettings = { showConfidence: false, showSource: false };

const line = (marker: Provenance, settings: ProvenanceSettings, lang: Language = 'en') =>
  provenanceLine(marker, settings, (key, params) => translate(lang, key, params));

describe('provenanceLine: confidence', () => {
  it('is a whole percent, rounded half up', () => {
    expect(line({ confidence: 0.82 }, confidenceOnly)).toBe('82%');
    expect(line({ confidence: 0.125 }, confidenceOnly)).toBe('13%');
    expect(line({ confidence: 0.124 }, confidenceOnly)).toBe('12%');
    expect(line({ confidence: 0 }, confidenceOnly)).toBe('0%');
    expect(line({ confidence: 1 }, confidenceOnly)).toBe('100%');
  });

  it('is clamped to 0 to 100 percent', () => {
    expect(line({ confidence: -0.4 }, confidenceOnly)).toBe('0%');
    expect(line({ confidence: 7 }, confidenceOnly)).toBe('100%');
  });

  it('sets a no-break space before the sign in German', () => {
    expect(line({ confidence: 0.82 }, confidenceOnly, 'de')).toBe('82 %');
  });

  it('is left out when missing or not a number, and when its setting is off', () => {
    expect(line({}, confidenceOnly)).toBeNull();
    expect(line({ confidence: Number.NaN }, confidenceOnly)).toBeNull();
    expect(line({ confidence: Number.POSITIVE_INFINITY }, confidenceOnly)).toBeNull();
    expect(line({ confidence: 0.82 }, sourceOnly)).toBeNull();
  });
});

describe('provenanceLine: source', () => {
  it.each([
    ['en', 'Detected', 'Edited', 'Online'],
    ['de', 'Erkannt', 'Bearbeitet', 'Online'],
  ] as const)('names the sources in %s', (lang, detected, edited, online) => {
    expect(line({ source: 'scanner' }, sourceOnly, lang)).toBe(detected);
    expect(line({ source: 'manual' }, sourceOnly, lang)).toBe(edited);
    expect(line({ source: 'online' }, sourceOnly, lang)).toBe(online);
    expect(line({ source: 'plugin', provider: '' }, sourceOnly, lang)).toBe(online);
    expect(line({ source: 'plugin', provider: 'built_in' }, sourceOnly, lang)).toBe(detected);
  });

  it('prefers the source over a provider for scanner and manual', () => {
    expect(line({ source: 'scanner', provider: 'introdb' }, sourceOnly)).toBe('Detected');
    expect(line({ source: 'manual', provider: 'introdb' }, sourceOnly)).toBe('Edited');
  });

  it('names the provider of an online or plugin source', () => {
    expect(line({ source: 'online', provider: 'introdb' }, sourceOnly)).toBe('TheIntroDB');
    expect(line({ source: 'online', provider: 'introdb' }, sourceOnly, 'de')).toBe('TheIntroDB');
    expect(line({ source: 'plugin', provider: 'built_in' }, sourceOnly)).toBe('Detected');
    expect(line({ source: 'online', provider: 'some_site' }, sourceOnly)).toBe('some_site');
    expect(line({ source: 'online' }, sourceOnly)).toBe('Online');
  });

  it('reads the capability of a plugin provider through the same names', () => {
    expect(line({ source: 'plugin', provider: 'plugin:12:introdb' }, sourceOnly)).toBe(
      'TheIntroDB',
    );
    expect(line({ source: 'plugin', provider: 'plugin:3:built_in' }, sourceOnly, 'de')).toBe(
      'Erkannt',
    );
    expect(line({ source: 'plugin', provider: 'plugin:3:chapters' }, sourceOnly)).toBe('chapters');
    // Not of the form: the id as it is, however much of it looks like one.
    expect(line({ source: 'plugin', provider: 'foo:plugin:1:x' }, sourceOnly)).toBe(
      'foo:plugin:1:x',
    );
    expect(line({ source: 'plugin', provider: 'plugin:1:' }, sourceOnly)).toBe('plugin:1:');
    expect(line({ source: 'plugin', provider: 'plugin:x:chapters' }, sourceOnly)).toBe(
      'plugin:x:chapters',
    );
  });

  it('names the provider of any other source, and says nothing without one', () => {
    expect(line({ source: 's3', provider: 'introdb' }, sourceOnly)).toBe('TheIntroDB');
    expect(line({ source: 's3', provider: 'bucket' }, sourceOnly)).toBe('bucket');
    expect(line({ provider: 'built_in' }, sourceOnly)).toBe('Detected');
    expect(line({ source: 's3' }, sourceOnly)).toBeNull();
    expect(line({ source: 's3', provider: '' }, sourceOnly)).toBeNull();
    expect(line({}, sourceOnly)).toBeNull();
  });

  it('is left out when its setting is off', () => {
    expect(line({ source: 'scanner' }, confidenceOnly)).toBeNull();
  });
});

describe('provenanceLine: both', () => {
  it('puts confidence first, joined with a middle dot', () => {
    expect(line({ confidence: 0.82, source: 'scanner' }, both)).toBe('82% · Detected');
    expect(line({ confidence: 0.5, source: 'online', provider: 'introdb' }, both, 'de')).toBe(
      '50 % · TheIntroDB',
    );
  });

  it('keeps the one part that is there', () => {
    expect(line({ confidence: 0.82 }, both)).toBe('82%');
    expect(line({ source: 'manual' }, both)).toBe('Edited');
  });

  it('is null with both settings off, or nothing to show', () => {
    expect(line({ confidence: 0.82, source: 'scanner' }, off)).toBeNull();
    expect(line({}, both)).toBeNull();
  });
});
