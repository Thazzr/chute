import { describe, expect, it } from 'vitest';
import { episodeOf } from '../../test/detailFixtures';
import type { Episode } from './info';
import { entryStill, seasonEntries } from './seasonEntries';

const NOW = new Date(2026, 2, 10, 23, 30);
const episode = (n: number, more: Partial<Episode> = {}) =>
  episodeOf(1, n, { content_id: `e${n}`, air_date: '2026-03-01', ...more });
const episodes = (...numbers: number[]) => numbers.map((n) => episode(n));

/** The list in short: `3`, `-4` for a missing one, `+5:2` for one that airs in two days, `[6-9]` for a stack. */
function drawn(listed: Episode[], unavailable: Episode[], unfolded: string[] = []) {
  return seasonEntries(listed, unavailable, new Set(unfolded), NOW)
    .map((entry) => {
      const n = entry.episode.episode_number;
      if (entry.kind === 'listed') return `${n}`;
      if (entry.kind === 'missing') return `-${n}`;
      if (entry.kind === 'upcoming') return `+${n}:${entry.days}`;
      return `[${n}-${entry.run[entry.run.length - 1]!.episode_number}]`;
    })
    .join(' ');
}

describe('seasonEntries', () => {
  it('puts each gap at its place, upcoming from the local day it airs on', () => {
    const unavailable = [
      episode(2),
      episode(4, { air_date: '2026-03-09' }),
      episode(5, { air_date: '2026-03-10' }),
      episode(6, { air_date: '2026-03-11' }),
    ];
    expect(drawn(episodes(1, 3), unavailable)).toBe('1 -2 3 -4 +5:0 +6:1');
  });

  it('leaves out what has no air date, is listed, or is held by a file with several episodes', () => {
    const held = episode(2, {
      spanned_episodes: [{ content_id: 'e3', episode_number: 3, title: 'Three' }],
    });
    const unavailable = [...episodes(1, 3), episode(4, { air_date: undefined }), episode(5)];
    expect(drawn([episode(1), held], unavailable)).toBe('1 2 -5');
  });

  it('stacks more than three missing ones with nothing shown between them', () => {
    expect(drawn(episodes(1, 5), episodes(2, 3, 4, 6, 7, 8, 9))).toBe('1 -2 -3 -4 5 [6-9]');
    const upcoming = episode(4, { air_date: '2026-04-01' });
    expect(drawn([], [...episodes(1, 2, 3, 5, 6), upcoming])).toBe('-1 -2 -3 +4:22 -5 -6');
  });

  it('keeps an unfolded run open, also when a file for its first episode arrives', () => {
    const unfolded = ['e2', 'e3', 'e4', 'e5', 'e6'];
    expect(drawn(episodes(1), episodes(2, 3, 4, 5, 6), unfolded)).toBe('1 -2 -3 -4 -5 -6');
    expect(drawn(episodes(1, 2), episodes(3, 4, 5, 6), unfolded)).toBe('1 2 -3 -4 -5 -6');
  });
});

describe('entryStill', () => {
  it('shows a gap only a still of its own, and none that spoiler protection hides', () => {
    const still = (more: Partial<Episode>, images: boolean) =>
      entryStill(
        { kind: 'missing', key: 'e1', episode: episode(1, { still_url: '/s', ...more }) },
        { images, overviews: false },
      );
    expect(still({ still_is_episode_still: true }, false)).toBe('/s');
    expect(still({ still_is_episode_still: false }, false)).toBeUndefined();
    expect(still({ still_is_episode_still: true }, true)).toBeUndefined();
  });
});
