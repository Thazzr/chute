import { describe, expect, it } from 'vitest';
import {
  allHidden,
  arrangedLibraries,
  hiddenAfterToggle,
  orderAfterMove,
  orderedLibraries,
  parseLibraryIds,
  shownLibraries,
} from './libraryOrder';

const lib = (id: string) => ({ id });
const ids = (libraries: readonly { id: string }[]) => libraries.map((library) => library.id);

describe('parseLibraryIds', () => {
  it('reads an array of ids', () => {
    expect(parseLibraryIds([3, 1, 2])).toEqual([3, 1, 2]);
  });

  it('reads a string that holds the JSON of an array (the old form)', () => {
    expect(parseLibraryIds('[4,5]')).toEqual([4, 5]);
  });

  it('counts null as no list', () => {
    expect(parseLibraryIds(null)).toBeNull();
  });

  it('reads an empty array as an empty list', () => {
    expect(parseLibraryIds([])).toEqual([]);
  });

  it.each([
    ['a number', 7],
    ['an object', { 1: true }],
    ['a boolean', true],
    ['undefined', undefined],
    ['a string that is no JSON', 'one,two'],
    ['a string that holds JSON that is no array', '{"a":1}'],
    ['a string that holds a number', '5'],
    ['a string that holds a string that holds a list', '"[1,2]"'],
  ])('counts %s as no list', (_name, raw) => {
    expect(parseLibraryIds(raw)).toBeNull();
  });

  it('drops what is no positive integer', () => {
    expect(parseLibraryIds([1, 1.5, '2', 0, -3, null, NaN, 4, true])).toEqual([1, 4]);
  });

  it('keeps the first of a duplicate', () => {
    expect(parseLibraryIds([2, 1, 2, 1, 3])).toEqual([2, 1, 3]);
  });

  it('cleans the array inside a JSON string the same way', () => {
    expect(parseLibraryIds('[2,0,2,"x",5]')).toEqual([2, 5]);
  });
});

describe('shownLibraries', () => {
  it('drops the hidden ones and keeps the order that came', () => {
    expect(ids(shownLibraries([lib('3'), lib('1'), lib('2')], [1]))).toEqual(['3', '2']);
  });

  it('compares the API’s string ids with the stored numbers', () => {
    expect(ids(shownLibraries([lib('10'), lib('1')], [1]))).toEqual(['10']);
  });

  it('hides nothing for null or an empty list', () => {
    expect(ids(shownLibraries([lib('1'), lib('2')], null))).toEqual(['1', '2']);
    expect(ids(shownLibraries([lib('1'), lib('2')], []))).toEqual(['1', '2']);
  });

  it('ignores a hidden id that matches no library', () => {
    expect(ids(shownLibraries([lib('1')], [9]))).toEqual(['1']);
  });
});

describe('orderedLibraries', () => {
  const server = [lib('1'), lib('2'), lib('3'), lib('4')];

  it('puts the named libraries first, in the named order, and the rest after them in the server’s order', () => {
    expect(ids(orderedLibraries(server, [3, 1]))).toEqual(['3', '1', '2', '4']);
  });

  it('leaves the server’s order for an empty order or none', () => {
    expect(ids(orderedLibraries(server, []))).toEqual(['1', '2', '3', '4']);
    expect(ids(orderedLibraries(server, null))).toEqual(['1', '2', '3', '4']);
  });

  it('ignores an id in the order that matches no library', () => {
    expect(ids(orderedLibraries(server, [9, 2]))).toEqual(['2', '1', '3', '4']);
  });

  it('compares string ids with numbers (ten is not one)', () => {
    expect(ids(orderedLibraries([lib('1'), lib('10')], [10]))).toEqual(['10', '1']);
  });
});

describe('arrangedLibraries', () => {
  it('hides first and orders what is left', () => {
    const server = [lib('1'), lib('2'), lib('3')];
    expect(ids(arrangedLibraries(server, [2], [3, 2, 1]))).toEqual(['3', '1']);
  });
});

describe('the lists the settings write', () => {
  const listed = [lib('7'), lib('3'), lib('5')];

  it('hides one library: the hidden ones in the server’s order, plus this one', () => {
    expect(hiddenAfterToggle(listed, [7], '5', true)).toEqual([7, 5]);
    expect(hiddenAfterToggle(listed, [5], '3', true)).toEqual([3, 5]);
  });

  it('shows one library: the hidden ones without it', () => {
    expect(hiddenAfterToggle(listed, [7, 3, 5], '3', false)).toEqual([7, 5]);
  });

  it('drops a hidden id that belongs to no listed library', () => {
    expect(hiddenAfterToggle(listed, [99, 3], '5', true)).toEqual([3, 5]);
    expect(hiddenAfterToggle(listed, [99], '5', false)).toEqual([]);
  });

  it('starts from none when nothing is hidden', () => {
    expect(hiddenAfterToggle(listed, null, '3', true)).toEqual([3]);
  });

  it('writes only the ids that are positive integers', () => {
    expect(allHidden([lib('abc'), lib('4')])).toEqual([4]);
    expect(hiddenAfterToggle([lib('abc'), lib('4')], null, 'abc', true)).toEqual([]);
  });

  it('hides every listed library in the server’s order', () => {
    expect(allHidden(listed)).toEqual([7, 3, 5]);
  });

  it('moves a library up: all ids in the new order', () => {
    expect(orderAfterMove(listed, '5', -1)).toEqual([7, 5, 3]);
  });

  it('moves a library down: all ids in the new order', () => {
    expect(orderAfterMove(listed, '7', 1)).toEqual([3, 7, 5]);
  });

  it('writes the ids of every listed library, whichever order it is given in', () => {
    expect(orderAfterMove([lib('5'), lib('7'), lib('3')], '3', -1)).toEqual([5, 3, 7]);
  });

  it('drops an id that is no positive integer', () => {
    expect(orderAfterMove([lib('lib-1'), lib('2'), lib('3')], '3', -1)).toEqual([3, 2]);
  });
});
