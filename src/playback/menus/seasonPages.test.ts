import { expect, it } from 'vitest';
import { turnPage } from './seasonPages';

/** What of the line lies free beside the arrows. */
const FREE = 570;

/** Seasons of these widths in their line: the first one 8 px in, 8 px between two, 22 px to a label. */
function line(widths: readonly number[]) {
  let next = 8;
  const pills = widths.map((width) => {
    const left = next;
    next += width + 8;
    return { left, label: left + 22, right: left + width };
  });
  const end = next - FREE;
  const turn = (at: number, forward: boolean) =>
    turnPage(pills, { left: at, right: at + FREE }, end, forward);
  /** The pages from `at` until a turn leads no further, each by the season it begins with. */
  const pages = (at: number, forward: boolean): (number | 'end')[] => {
    const to = turn(at, forward);
    if (to === at) return [];
    const first = pills.findIndex((pill) => pill.left - 8 === to) + 1;
    return [to === end ? 'end' : first, ...pages(to, forward)];
  };
  return { pills, end, turn, pages };
}

const nine = (width: number) => Array<number>(9).fill(width);
const USUAL = [...nine(125), 138, 138, 138];
const LARGE_TEXT = [...nine(147), 163, 163, 163];
const NAMED = [125, 306, 125, 125, 89, 125, 125, 281, 138, 138, 138];

it.each([
  ['of the usual size', USUAL, [5, 'end'], [5, 1]],
  ['in large text', LARGE_TEXT, [4, 7, 'end'], [7, 4, 1]],
  // The page that ends with the twelfth cuts the label of the ninth: both ways another one shows it.
  ['with a longer last one', [...nine(125), 138, 138, 160], [5, 9, 'end'], [6, 2, 1]],
  ['with names wider than the view', [125, 900, 125, 640, 125], [2, 3, 4, 'end'], [4, 3, 2, 1]],
])('turns seasons %s page by page to the last one and back', (_, widths, on, back) => {
  const { end, pages } = line(widths);
  expect(pages(0, true)).toEqual(on);
  expect(pages(end, false)).toEqual(back);
});

it('skips no season that could not be read, wherever the line stands', () => {
  for (const { pills, end, turn } of [USUAL, LARGE_TEXT, NAMED].map(line)) {
    for (let at = 0; at <= end; at += 1) {
      const [on, back] = [turn(at, true), turn(at, false)];
      const skipped = pills.filter(
        ({ label, right }) =>
          (right > at + FREE && label < on) || (label < at && right > back + FREE),
      );
      expect(skipped, `from ${at}`).toEqual([]);
    }
  }
});
