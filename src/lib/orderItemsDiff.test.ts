import { describe, expect, it } from 'vitest';
import { diffItems, itemChangeText, readRecordedItems, type RecordedItem } from './orderItemsDiff';

const item = (variant_id: string | null, title: string, quantity: number, over: Partial<RecordedItem> = {}): RecordedItem => ({
  variant_id, product_id: `p-${variant_id}`, title, variant_name: 'ورقي', quantity, total: quantity * 100, ...over,
});

describe('readRecordedItems', () => {
  it('reads what the server recorded and ignores anything odd', () => {
    expect(readRecordedItems(null)).toEqual([]);
    expect(readRecordedItems('x')).toEqual([]);
    expect(readRecordedItems({})).toEqual([]);
    const read = readRecordedItems([
      { variant_id: 'v1', product_id: 'p1', title: 'كتاب أ', variant_name: 'مجلد', quantity: 2, total: '200' },
      { variant_id: 'v2', title: '  ', quantity: 1 },
      { variant_id: 'v3', title: 'صفر', quantity: 0 },
      null,
      'nope',
      { variant_id: 5, title: 'بلا نسخة', quantity: '3' },
    ]);
    expect(read).toEqual([
      { variant_id: 'v1', product_id: 'p1', title: 'كتاب أ', variant_name: 'مجلد', quantity: 2, total: 200 },
      { variant_id: 'v2', product_id: null, title: 'كتاب', variant_name: null, quantity: 1, total: null },
      { variant_id: null, product_id: null, title: 'بلا نسخة', variant_name: null, quantity: 3, total: null },
    ]);
  });
});

describe('diffItems', () => {
  const before = [item('v1', 'كتاب أ', 2), item('v2', 'كتاب ب', 1)];

  it('says nothing for an order whose books stayed as they were', () => {
    expect(diffItems(before, [item('v2', 'كتاب ب', 1), item('v1', 'كتاب أ', 2)])).toEqual([]);
    expect(diffItems([], [])).toEqual([]);
  });

  it('lists added books first, then removed ones, then changed quantities', () => {
    const after = [item('v1', 'كتاب أ', 3), item('v3', 'كتاب ج', 1)];
    expect(diffItems(before, after)).toEqual([
      { kind: 'added', title: 'كتاب ج', variant_name: 'ورقي', to: 1 },
      { kind: 'removed', title: 'كتاب ب', variant_name: 'ورقي', from: 1 },
      { kind: 'quantity', title: 'كتاب أ', variant_name: 'ورقي', from: 2, to: 3 },
    ]);
  });

  it('keeps two editions of one book apart, and matches a line without an edition by its words', () => {
    const a = [item('v1', 'كتاب أ', 1), item('v1b', 'كتاب أ', 1, { variant_name: 'مجلد' })];
    const b = [item('v1', 'كتاب أ', 1)];
    expect(diffItems(a, b)).toEqual([{ kind: 'removed', title: 'كتاب أ', variant_name: 'مجلد', from: 1 }]);
    const old = item(null, 'بند قديم', 2, { product_id: 'p9' });
    expect(diffItems([old], [{ ...old, quantity: 1 }])).toEqual([{ kind: 'quantity', title: 'بند قديم', variant_name: 'ورقي', from: 2, to: 1 }]);
  });
});

describe('itemChangeText', () => {
  it('says each change in one Arabic line', () => {
    expect(itemChangeText({ kind: 'added', title: 'كتاب ج', variant_name: 'ورقي', to: 2 })).toBe('أضاف كتاب ج (ورقي) × 2');
    expect(itemChangeText({ kind: 'removed', title: 'كتاب ب', variant_name: null, from: 1 })).toBe('شال كتاب ب (كان × 1)');
    expect(itemChangeText({ kind: 'quantity', title: 'كتاب أ', variant_name: 'مجلد', from: 2, to: 3 })).toBe('كتاب أ (مجلد): الكمية من 2 إلى 3');
  });
});
