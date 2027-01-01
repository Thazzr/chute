import { describe, expect, it } from 'vitest';
import type { components } from '../../api/generated/schema';
import { overridesToSave } from './overrides';

type SectionOverride = components['schemas']['SectionOverride'];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const override = (given: Partial<SectionOverride>): SectionOverride => ({
  id: 'o1',
  section_id: '',
  position: null,
  hidden: false,
  removed: false,
  section_type: '',
  title: '',
  featured: null,
  item_limit: null,
  is_user_added: false,
  user_section_type: '',
  user_title: '',
  created_at: '2026-01-02T03:04:05.000Z',
  updated_at: '2026-01-02T03:04:05.000Z',
  ...given,
});

/** The override as it goes back to the server: without the two times. */
const sent = (given: Partial<SectionOverride>) => {
  const { created_at, updated_at, ...rest } = override(given);
  expect([created_at, updated_at]).not.toContain(undefined);
  return rest;
};

/** Rows by their ids: `-a` is hidden, `a*` is flagged as the banner. */
const rows = (...ids: string[]) =>
  ids.map((id) => ({
    id: id.replace(/[-*]/g, ''),
    hidden: id.startsWith('-'),
    featured: id.endsWith('*'),
    is_custom: id.startsWith('own'),
  }));

const OWN = {
  id: 'own',
  is_user_added: true,
  position: 7,
  user_section_type: 'hidden_gems',
  user_title: 'Gems',
  user_config: { min_rating: 7 },
};

describe('what a save of the rows sends', () => {
  it('neither lists nor sends a row of the profile whose override was not read, so that the server keeps it', () => {
    const body = overridesToSave(rows('b', 'own2', 'own', 'a'), rows('a', 'b', 'own', 'own2'), [
      override(OWN),
    ]);

    expect(body.listed_ids).toEqual(['b', 'own', 'a']);
    expect(body.overrides.map((o) => [o.section_id || o.id, o.position])).toEqual([
      ['b', 0],
      ['own', 1],
      ['a', 2],
    ]);
  });

  it('hides one row with one override and gives no row a position, while the profile never ordered the page', () => {
    const body = overridesToSave(rows('a', '-b', 'own'), rows('a', 'b', 'own'), [override(OWN)]);

    expect(body).toEqual({
      listed_ids: ['a', 'b', 'own'],
      overrides: [
        { id: expect.stringMatching(UUID) as string, section_id: 'b', hidden: true },
        sent(OWN),
      ],
    });
  });

  it('gives every row its index once the order changes, and keeps all the web app has stored', () => {
    const renamed = {
      section_id: 'b',
      title: 'New this week',
      item_limit: 12,
      featured: true,
      config: { days: 7 },
      hidden: true,
    };
    const body = overridesToSave(rows('own', 'b*', 'a'), rows('a', '-b*', 'own'), [
      override(renamed),
      override(OWN),
    ]);

    expect(body.overrides).toEqual([
      sent({ ...OWN, position: 0 }),
      sent({ ...renamed, hidden: false, position: 1 }),
      { id: expect.stringMatching(UUID) as string, section_id: 'a', hidden: false, position: 2 },
    ]);
  });

  it('keeps giving positions when only a row is hidden on a page the profile has ordered before', () => {
    const body = overridesToSave(rows('b', '-a'), rows('b', 'a'), [
      override({ section_id: 'b', position: 0 }),
    ]);

    expect(body.overrides).toEqual([
      sent({ section_id: 'b', position: 0 }),
      { id: expect.stringMatching(UUID) as string, section_id: 'a', hidden: true, position: 1 },
    ]);
  });

  it('neither lists nor sends the override of a row that is not on the page, and takes the last of two for one row', () => {
    const body = overridesToSave(rows('a'), rows('a'), [
      override({ id: 'gone', section_id: 'x', removed: true }),
      override({ id: 'old', section_id: 'a', title: 'Old' }),
      override({ id: 'new', section_id: 'a', title: 'New' }),
    ]);

    expect(body).toEqual({
      listed_ids: ['a'],
      overrides: [sent({ id: 'new', section_id: 'a', title: 'New' })],
    });
  });

  it('makes another row the banner with one save for both, and gives no row a position', () => {
    const body = overridesToSave(rows('a', 'b*', 'c'), rows('a*', 'b', 'c'), []);

    expect(body).toEqual({
      listed_ids: ['a', 'b', 'c'],
      overrides: [
        {
          id: expect.stringMatching(UUID) as string,
          section_id: 'a',
          hidden: false,
          featured: false,
        },
        {
          id: expect.stringMatching(UUID) as string,
          section_id: 'b',
          hidden: false,
          featured: true,
        },
      ],
    });
  });

  it('takes the banner away with one override for the row that was it', () => {
    const body = overridesToSave(rows('a', 'b'), rows('a', 'b*'), [
      override({ section_id: 'b', title: 'Kept' }),
    ]);

    expect(body.overrides).toEqual([sent({ section_id: 'b', title: 'Kept', featured: false })]);
  });

  it('sends a saved banner choice again with the flag of the row, and none for a row without', () => {
    const body = overridesToSave(rows('-a*', 'b', '-c*'), rows('a*', 'b', '-c*'), [
      override({ section_id: 'a' }),
      override({ section_id: 'b', featured: true }),
      override({ section_id: 'c', hidden: true, featured: true }),
    ]);

    expect(body.overrides.map((o) => [o.section_id, o.hidden, o.featured])).toEqual([
      ['a', true, null],
      ['b', false, false],
      ['c', true, true],
    ]);
  });
});
