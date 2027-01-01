import { describe, expect, it } from 'vitest';
import { tvRow } from '../../test/liveShellFixtures';
import { onNowToSave, type PageRow, type SectionRow } from './onNow';

const section = (id: string): SectionRow => ({
  id,
  section_type: 'recently_added',
  title: id,
  default_title: id,
  featured: false,
  item_limit: 20,
  hidden: false,
  is_custom: false,
  customized: false,
  position: 0,
});

const [a, b] = [section('a'), section('b')];
const top = tvRow('top');
const own = tvRow('own', {
  own: true,
  title: 'News',
  source: 'group',
  group: 'City',
  item_limit: 12,
  after: 'a',
  available: false,
});
const x = tvRow('x', { after: 'a', hidden: true });
/** As Home has them. */
const PAGE: PageRow[] = [top, a, own, x, b];

/** Where each row is put by a save of `rows`. */
const places = (...rows: PageRow[]) => onNowToSave(rows, PAGE)?.map(({ id, after }) => [id, after]);

describe('what a save of the On Now rows sends', () => {
  it('puts each row after the section above it, also when only a section or the order has changed', () => {
    expect(places(top, a, x, b, own)).toEqual([
      ['top', null],
      ['x', 'a'],
      ['own', 'b'],
    ]);
    expect(places(top, own, a, x, b)).toEqual([
      ['top', null],
      ['own', null],
      ['x', 'a'],
    ]);
    expect(places(top, a, x, own, b)).toEqual([
      ['top', null],
      ['x', 'a'],
      ['own', 'a'],
    ]);
    expect(places(top, b, a, own, x)).toBeUndefined();
    expect(places(top, a, b, own, x)).toEqual([
      ['top', null],
      ['own', 'b'],
      ['x', 'b'],
    ]);
  });

  it("keeps all of the profile's own row, and sends of the administrator's its place and whether it is hidden", () => {
    const films = tvRow('films', { own: true, source: 'collection', collection_id: '9' });
    expect(onNowToSave([films, ...PAGE], [...PAGE, films])).toEqual([
      {
        id: 'films',
        own: true,
        title: 'films',
        source: 'collection',
        collection_id: '9',
        item_limit: 2,
        after: null,
        hidden: false,
      },
      { id: 'top', own: false, after: null, hidden: false },
      {
        id: 'own',
        own: true,
        title: 'News',
        source: 'group',
        group: 'City',
        item_limit: 12,
        after: 'a',
        hidden: false,
      },
      { id: 'x', own: false, after: 'a', hidden: true },
    ]);
  });

  it('leaves every row the section it names when one is only hidden, and takes none for moved that stood at the top without it', () => {
    const lost = tvRow('lost', { after: 'gone' });
    expect(
      onNowToSave([{ ...lost, hidden: true }, a, own], [lost, a, own])?.map(
        ({ id, after, hidden }) => [id, after, hidden],
      ),
    ).toEqual([
      ['lost', 'gone', true],
      ['own', 'a', false],
    ]);
    expect(onNowToSave([lost, b, a], [lost, a, b])).toBeNull();
  });
});
