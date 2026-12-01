import { describe, expect, it } from 'vitest';
import {
  compareRank,
  fullOrder,
  moveToPosition,
  orderByRank,
  parsePosition,
  ranksFromRows,
  ranksOfOrder,
  sameAsSaved,
  unnumberedCount,
} from './bookOrder';

const book = (id: string, display_rank?: number | null) => ({ id, display_rank });

describe('parsePosition', () => {
  it('reads Latin, Arabic-Indic and Persian digits', () => {
    expect(parsePosition('12')).toBe(12);
    expect(parsePosition(' ١٢ ')).toBe(12);
    expect(parsePosition('۴۵')).toBe(45);
  });
  it('refuses anything that is not a whole number from 1 up', () => {
    for (const bad of ['', '0', '-3', '1.5', '٣٫٥', 'abc', '1e3', '123456']) expect(parsePosition(bad)).toBeNull();
  });
});

describe('ranksFromRows', () => {
  it('keeps whole numbers from 1 up and drops the rest', () => {
    const ranks = ranksFromRows([
      { product_id: 'a', display_rank: 3 },
      { product_id: 'b', display_rank: '7' },
      { product_id: 'c', display_rank: 0 },
      { product_id: 'd', display_rank: 2.5 },
      { product_id: 'e', display_rank: null },
      { product_id: 5, display_rank: 1 },
    ]);
    expect([...ranks.entries()]).toEqual([['a', 3], ['b', 7]]);
  });
  it('reads nothing as an empty map', () => {
    expect(ranksFromRows(null).size).toBe(0);
    expect(ranksFromRows(undefined).size).toBe(0);
  });
});

describe('compareRank', () => {
  it('puts the smaller number first and a missing number last', () => {
    expect(compareRank(1, 2)).toBeLessThan(0);
    expect(compareRank(5, 2)).toBeGreaterThan(0);
    expect(compareRank(3, null)).toBeLessThan(0);
    expect(compareRank(undefined, 3)).toBeGreaterThan(0);
  });
  it('ties two equal numbers and two missing ones', () => {
    expect(compareRank(4, 4)).toBe(0);
    expect(compareRank(null, undefined)).toBe(0);
  });
});

describe('orderByRank', () => {
  it('shows 11, 20, 21, 45 in that order whatever the books around them are', () => {
    const rows = [book('x45', 45), book('x11', 11), book('x21', 21), book('x20', 20)];
    expect(orderByRank(rows).map((b) => b.id)).toEqual(['x11', 'x20', 'x21', 'x45']);
  });
  it('puts books without a number after the numbered ones and keeps their own order', () => {
    const rows = [book('n1'), book('a', 9), book('n2', null), book('b', 2), book('n3')];
    expect(orderByRank(rows).map((b) => b.id)).toEqual(['b', 'a', 'n1', 'n2', 'n3']);
  });
  it('does not change the list it was given', () => {
    const rows = [book('b', 2), book('a', 1)];
    orderByRank(rows);
    expect(rows.map((b) => b.id)).toEqual(['b', 'a']);
  });
  it('is the old order when nothing is numbered', () => {
    const rows = [book('c'), book('a'), book('b')];
    expect(orderByRank(rows).map((b) => b.id)).toEqual(['c', 'a', 'b']);
  });
});

describe('fullOrder', () => {
  it('lists numbered books by number, then the rest in the order given', () => {
    const ranks = new Map([['b', 2], ['d', 1]]);
    expect(fullOrder(['a', 'b', 'c', 'd'], ranks)).toEqual(['d', 'b', 'a', 'c']);
  });
  it('ignores numbers of books that are not in the list', () => {
    expect(fullOrder(['a', 'b'], new Map([['zzz', 1]]))).toEqual(['a', 'b']);
  });
});

describe('moveToPosition', () => {
  const list = ['a', 'b', 'c', 'd'];
  it('puts a book first and pushes the others down by one', () => {
    expect(moveToPosition(list, 'c', 1)).toEqual(['c', 'a', 'b', 'd']);
  });
  it('puts a book in the middle', () => {
    expect(moveToPosition(list, 'a', 3)).toEqual(['b', 'c', 'a', 'd']);
  });
  it('puts a book last when the number is past the end, and first when it is below 1', () => {
    expect(moveToPosition(list, 'a', 99)).toEqual(['b', 'c', 'd', 'a']);
    expect(moveToPosition(list, 'd', 0)).toEqual(['d', 'a', 'b', 'c']);
  });
  it('does nothing when the book is already there, is unknown, or the number is not one', () => {
    expect(moveToPosition(list, 'b', 2)).toBeNull();
    expect(moveToPosition(list, 'zzz', 1)).toBeNull();
    expect(moveToPosition(list, 'a', Number.NaN)).toBeNull();
  });
  it('does not change the list it was given', () => {
    moveToPosition(list, 'c', 1);
    expect(list).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('ranksOfOrder, sameAsSaved, unnumberedCount', () => {
  it('numbers a list 1, 2, 3 ...', () => {
    expect([...ranksOfOrder(['x', 'y', 'z']).entries()]).toEqual([['x', 1], ['y', 2], ['z', 3]]);
  });
  it('knows when the list is what is saved', () => {
    const saved = ranksOfOrder(['x', 'y', 'z']);
    expect(sameAsSaved(['x', 'y', 'z'], saved)).toBe(true);
    expect(sameAsSaved(['y', 'x', 'z'], saved)).toBe(false);
  });
  it('counts a book added after the last save as a change', () => {
    const saved = ranksOfOrder(['x', 'y']);
    expect(sameAsSaved(['x', 'y', 'new'], saved)).toBe(false);
    expect(unnumberedCount(['x', 'y', 'new'], saved)).toBe(1);
  });
  it('treats an empty saved order as not matching a list of books', () => {
    expect(sameAsSaved(['x'], new Map())).toBe(false);
    expect(unnumberedCount(['x', 'y'], new Map())).toBe(2);
  });
});
