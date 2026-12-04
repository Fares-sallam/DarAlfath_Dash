import { describe, expect, it } from 'vitest';
import { inventoryWriteRow } from './inventoryWrite';

describe('the inventory row the dashboard writes', () => {
  const base = { productId: 'p', variantId: 'v', countryId: 'c' };

  it('never carries reserved_stock (only the order and payment functions may change it)', () => {
    const row = inventoryWriteRow({ ...base, stock: 50, minStock: 5, reserved_stock: 1 } as never);
    expect(Object.keys(row).sort()).toEqual(['country_id', 'min_stock', 'product_id', 'stock', 'variant_id']);
    expect('reserved_stock' in row).toBe(false);
  });

  it('keeps the ids and writes whole numbers from 0 up', () => {
    expect(inventoryWriteRow({ ...base, stock: 50, minStock: 5 })).toEqual({ product_id: 'p', variant_id: 'v', country_id: 'c', stock: 50, min_stock: 5 });
    expect(inventoryWriteRow({ ...base, stock: '60', minStock: '3' })).toMatchObject({ stock: 60, min_stock: 3 });
    expect(inventoryWriteRow({ ...base, stock: 12.9, minStock: 2.2 })).toMatchObject({ stock: 12, min_stock: 2 });
    expect(inventoryWriteRow({ ...base, stock: -4, minStock: -1 })).toMatchObject({ stock: 0, min_stock: 0 });
  });

  it('reads anything that is not a number as 0 stock and the usual minimum of 5', () => {
    for (const odd of [undefined, null, '', 'abc', NaN, {}]) {
      expect(inventoryWriteRow({ ...base, stock: odd, minStock: odd })).toMatchObject({ stock: 0, min_stock: 5 });
    }
    expect(inventoryWriteRow({ ...base, stock: 3 }).min_stock).toBe(5);
  });
});
