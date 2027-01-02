import { describe, expect, it } from 'vitest';
import { translate, type MessageKey } from '../../i18n';
import { catalogItem, serverBadge } from '../../test/flowFixtures';
import {
  cardBadges,
  documentOf,
  parseBadgePrefs,
  type BadgeDocument,
  type BadgeItem,
} from './badges';
import { resolveServerBadges, withServerBadgeToggled } from './serverBadges';

const en = {
  t: (key: MessageKey, params?: Record<string, string | number>) => translate('en', key, params),
  lang: 'en' as const,
};

type Entries = NonNullable<BadgeItem['custom_overlays']>;
const top = serverBadge('top-250', { label: 'Top 250' });

const picture = (ref: string) => ({ url: `https://silo.test/${ref}`, ratio: 2 });
const PICTURES = new Map(['a.webp', 'b.webp'].map((ref) => [ref, picture(ref)]));

/** The badges of a title that carries `entries`, with the profile's stored choices. */
function badges(
  definitions: Parameters<typeof resolveServerBadges>[0],
  entries: Entries,
  choices?: unknown,
  item: Parameters<typeof catalogItem>[0] = {},
) {
  const server = resolveServerBadges(definitions, documentOf(choices), PICTURES);
  return cardBadges(
    catalogItem({ ...item, custom_overlays: entries }),
    { ...parseBadgePrefs({}), server },
    en,
  );
}
const carries = (slug: string, more: Partial<Entries[number]> = {}) => ({
  id: `custom:${slug}`,
  ...more,
});
const texts = (stack: { text: string }[]) => stack.map(({ text }) => text);

describe("the server's badges", () => {
  it('stand at the place and in the colour the server names', () => {
    const shown = badges(
      [serverBadge('top-250', { label: 'Top 250', default_position: 'left-edge' })],
      [carries('top-250')],
    );
    expect(shown['left-edge']).toEqual([
      { id: 'custom:top-250', text: 'Top 250', accent: '#f5c518' },
    ]);
  });

  it('show only on a title that carries them', () => {
    expect(badges([top], [])['top-left']).toEqual([]);
    expect(badges([top], [carries('other')])['top-left']).toEqual([]);
  });

  it('leave out a title entry the server gives no definition for', () => {
    expect(badges(undefined, [carries('top-250')])['top-left']).toEqual([]);
    expect(badges([], [carries('top-250')])['top-left']).toEqual([]);
  });

  it('leave out a definition at a place the app does not know, and a colour that is none', () => {
    const middle = { ...top, default_position: 'middle' as 'top-left' };
    expect(Object.values(badges([middle], [carries('top-250')])).flat()).toEqual([]);
    const teal = { ...top, default_accent: 'teal' };
    expect(badges([teal], [carries('top-250')])['top-left']).toEqual([
      { id: 'custom:top-250', text: 'Top 250' },
    ]);
  });

  it('show the rank only where the definition says so', () => {
    const ranked = serverBadge('top-250', { label: 'Top 250', label_mode: 'rank' });
    const text = (definition: typeof top, entry: Partial<Entries[number]>) =>
      texts(badges([definition], [carries('top-250', entry)])['top-left']);
    expect(text(ranked, { rank: 14 })).toEqual(['Top 250 #14']);
    expect(text({ ...ranked, label: undefined }, { rank: 14 })).toEqual(['#14']);
    expect(text(ranked, {})).toEqual(['Top 250']);
    expect(text(ranked, { rank: 0 })).toEqual(['Top 250']);
    expect(text(top, { rank: 14 })).toEqual(['Top 250']);
    // What the server says of this one title comes before both.
    expect(text(ranked, { rank: 14, value: 'Best Picture' })).toEqual(['Best Picture']);
  });

  it('put a name in place of a picture that has no label, and nothing where there is neither', () => {
    const plain = serverBadge('oscars', { name: 'Oscars' });
    const text = (definition: typeof top, choices?: unknown) =>
      texts(badges([definition], [carries('oscars')], choices)['top-left']);
    const own = (choice: object) => ({ version: 1, items: { 'custom:oscars': choice } });
    expect(text(plain)).toEqual([]);
    expect(text({ ...plain, image: 'a.webp' })).toEqual(['Oscars']);
    expect(text({ ...plain, value_images: { match: 'a.webp' } })).toEqual(['Oscars']);
    expect(text({ ...plain, value_images: { other: 'a.webp' } })).toEqual([]);
    // The profile takes the server's picture away, or picks one of its own.
    expect(text({ ...plain, image: 'a.webp' }, own({ image: null }))).toEqual([]);
    expect(text({ ...plain, value_images: { match: 'a.webp' } }, own({ valueImages: {} }))).toEqual(
      [],
    );
    expect(text(plain, own({ image: 'b.webp' }))).toEqual(['Oscars']);
  });

  describe('with pictures', () => {
    const shown = (definition: typeof top, entry: Partial<Entries[number]> = {}, choice?: object) =>
      badges(
        [{ ...definition, default_accent: undefined }],
        [carries('top-250', entry)],
        choice && { version: 1, items: { 'custom:top-250': choice } },
      )['top-left'];
    const id = 'custom:top-250';
    const beside = { id, text: 'Top 250', picture: picture('a.webp') };

    it('put the one picture beside the label, and in place of a badge that has no text', () => {
      expect(shown({ ...top, image: 'a.webp' })).toEqual([beside]);
      const bare = serverBadge('top-250', { name: 'IMDb Top 250', image: 'a.webp' });
      const alone = { id, text: 'IMDb Top 250', replacement: picture('a.webp') };
      expect(shown(bare)).toEqual([alone]);
      // A title's own value is a text, so the picture stands beside it.
      expect(shown(bare, { value: 'New' })).toEqual([{ ...beside, text: 'New' }]);
    });

    it('take the picture of what the title says, of its rank, of the label or of "match"', () => {
      const pictured = (key: string, more: object = {}) => ({
        ...top,
        value_images: { [key]: 'b.webp' },
        ...more,
      });
      const replaced = (text: string) => [{ id, text, replacement: picture('b.webp') }];
      expect(shown(pictured('New'), { value: 'New' })).toEqual(replaced('New'));
      const rank = { label_mode: 'rank' };
      expect(shown(pictured('14', rank), { rank: 14 })).toEqual(replaced('Top 250 #14'));
      expect(shown(pictured('Top 250'))).toEqual(replaced('Top 250'));
      const bare = { label: undefined, name: 'IMDb Top 250' };
      expect(shown(pictured('match', bare))).toEqual(replaced('IMDb Top 250'));
      expect(shown(pictured('15', rank), { rank: 14 })).toEqual([{ id, text: 'Top 250 #14' }]);
    });

    it('keep the text where the server does not list the picture', () => {
      const gone = { image: 'gone.webp', value_images: { 'Top 250': 'gone.webp' } };
      expect(shown({ ...top, ...gone })).toEqual([{ id, text: 'Top 250' }]);
    });

    it("follow the profile's choice of both kinds", () => {
      const definition = { ...top, image: 'a.webp', value_images: { 'Top 250': 'a.webp' } };
      expect(shown(definition, {}, { valueImages: {} })).toEqual([beside]);
      expect(shown(definition, {}, { image: 'b.webp', valueImages: {} })).toEqual([
        { ...beside, picture: picture('b.webp') },
      ]);
      expect(shown(definition, {}, { image: null, valueImages: { 'Top 250': 'b.webp' } })).toEqual([
        { id, text: 'Top 250', replacement: picture('b.webp') },
      ]);
    });
  });

  it('come after the built-in badges of their corner and share its three places', () => {
    const second = serverBadge('second', { label: 'Second', sort_order: 2 });
    const entries = [carries('second'), carries('top-250')];
    const file = { overlay_summary: { resolution: '1080p', hdr: 'DV' } };
    expect(texts(badges([second, top], entries, undefined, file)['top-left'])).toEqual([
      '1080p',
      'DV',
      'Top 250',
    ]);
  });
});

describe("the profile's choices", () => {
  const choose = (choice: unknown, more: object = {}) => ({
    version: 1,
    items: { 'custom:top-250': choice },
    ...more,
  });

  it('win over the server: switched off or on, place and colour', () => {
    const entry = [carries('top-250')];
    expect(badges([top], entry, choose({ enabled: false }))['top-left']).toEqual([]);
    const off = { ...top, default_enabled: false };
    expect(badges([off], entry)['top-left']).toEqual([]);
    expect(texts(badges([off], entry, choose({ enabled: true }))['top-left'])).toEqual(['Top 250']);
    expect(
      badges([top], entry, choose({ position: 'right-edge', accentColor: '#10b981' }))[
        'right-edge'
      ],
    ).toEqual([{ id: 'custom:top-250', text: 'Top 250', accent: '#10b981' }]);
    // Null takes the server's colour away.
    expect(badges([top], entry, choose({ accentColor: null }))['top-left']).toEqual([
      { id: 'custom:top-250', text: 'Top 250' },
    ]);
  });

  it('put the badges they rank first, and leave the rest in the order of the server', () => {
    const three = ['a', 'b', 'c'].map((slug, index) =>
      serverBadge(slug, { label: slug, sort_order: 3 - index }),
    );
    const entries = ['a', 'b', 'c'].map((slug) => carries(slug));
    expect(texts(badges(three, entries)['top-left'])).toEqual(['c', 'b', 'a']);
    const ranked = { version: 1, items: {}, order: ['custom:gone', 'custom:b', 7] };
    expect(texts(badges(three, entries, ranked)['top-left'])).toEqual(['b', 'c', 'a']);
  });

  it('change in one switch at a time, and keep what the app does not know', () => {
    const toggled = (document: BadgeDocument | null, id = 'custom:top-250') =>
      withServerBadgeToggled(document, id, [
        top,
        { ...top, id: 'custom:off', default_enabled: false },
      ]);
    // The first choice: the smallest document that the server's schema takes.
    expect(toggled(null)).toEqual({ version: 1, items: { 'custom:top-250': { enabled: false } } });
    expect(toggled(null, 'custom:off').items).toEqual({ 'custom:off': { enabled: true } });
    const stored = {
      version: 1,
      later: true,
      order: ['custom:off'],
      items: {
        'custom:top-250': { enabled: false, position: 'right-edge', accentColor: null, later: 1 },
        'custom:gone': { enabled: false },
      },
    };
    expect(toggled(stored)).toEqual({
      ...stored,
      items: {
        ...stored.items,
        'custom:top-250': { ...stored.items['custom:top-250'], enabled: true },
      },
    });
  });

  it('drop those for badges that are gone once the document has no room left', () => {
    const gone = (count: number) =>
      Object.fromEntries(Array.from({ length: count }, (_, i) => [`custom:gone-${i}`, {}]));
    const named = (count: number) =>
      Object.keys(
        withServerBadgeToggled({ version: 1, items: gone(count) }, top.id, [top]).items as object,
      );
    expect(named(63)).toHaveLength(64);
    expect(named(64)).toEqual([top.id]);
  });

  it('count for nothing where they are unusable', () => {
    const kept = { id: 'custom:top-250', text: 'Top 250', accent: '#f5c518' };
    for (const choices of [
      null,
      'garbage',
      { version: 1 },
      { version: 1, items: [] },
      choose(null),
      choose({ enabled: 'no', position: 'middle', accentColor: 'teal', image: 7 }),
    ]) {
      expect(badges([top], [carries('top-250')], choices)['top-left']).toEqual([kept]);
    }
  });
});
