import { describe, expect, it } from 'vitest';
import { episodeNaming } from './episodeName';

const name = episodeNaming('en', 'auto');
const match = {
  title: 'Bulls at Wizards',
  episode_number: 296,
  air_date: '2026-11-20',
  episode_labels: 'air_date',
};

describe('episodeNaming', () => {
  it('puts the air date where the numbers would stand', () => {
    expect(name(match, 'S2026 · E296')).toEqual({
      label: 'Nov 20, 2026',
      byDate: true,
      title: 'Bulls at Wizards',
    });
    // Also for an episode whose numbers are not known.
    expect(name(match, null).label).toBe('Nov 20, 2026');
  });

  it.each([
    ['en', 'DD/MM/YYYY', '20 Nov 2026'],
    ['en', 'YYYY-MM-DD', '2026-11-20'],
    ['de', 'auto', '20. Nov. 2026'],
  ] as const)('writes the date for %s and %s as %s', (lang, format, text) => {
    expect(episodeNaming(lang, format)(match, null).label).toBe(text);
  });

  it.each([
    ['the series does not ask for dates', { episode_labels: undefined }],
    ['the server sends a way of labelling the app does not know', { episode_labels: 'part' }],
    ['the episode has no date', { air_date: undefined }],
    ['the date cannot be read', { air_date: 'soon' }],
  ])('keeps the numbers and the title as they are when %s', (_, change) => {
    const episode = { ...match, title: 'Episode 296', ...change };
    expect(name(episode, 'S2026 · E296')).toEqual({
      label: 'S2026 · E296',
      byDate: false,
      title: 'Episode 296',
    });
    expect(name(episode, null).label).toBeNull();
  });

  it('drops a title that is only the number, and no other', () => {
    expect(name({ ...match, title: ' Episode 296 ' }, null).title).toBe('');
    expect(name({ ...match, title: 'Episode 29' }, null).title).toBe('Episode 29');
  });
});
