import { describe, expect, it } from 'vitest';
import { GOVERNORATES, governorateOf, regionsOf } from './regions';

const to = (governorate: string | null, city: string | null, total_price = 100) => ({ total_price, shipping_address: { governorate, city } });

describe('the governorate of an order', () => {
  it('all 27 are known by their own name', () => {
    expect(GOVERNORATES).toHaveLength(27);
    for (const g of GOVERNORATES) expect(governorateOf(to(g, null))).toBe(g);
  });
  it('another spelling is the same governorate', () => {
    for (const v of ['القاهره', ' القاهرة ', 'محافظة القاهرة', 'قاهرة', 'Cairo', 'CAIRO Governorate']) expect(governorateOf(to(v, null)), v).toBe('القاهرة');
    expect(governorateOf(to('الاسكندرية', null))).toBe('الإسكندرية');
    expect(governorateOf(to('بور سعيد', null))).toBe('بورسعيد');
    expect(governorateOf(to('اسيوط', null))).toBe('أسيوط');
    expect(governorateOf(to('Port Said', null))).toBe('بورسعيد');
  });
  it('never takes a city for a governorate', () => {
    expect(governorateOf(to(null, 'مدينة نصر'))).toBeNull();
    expect(governorateOf(to('', 'بنها'))).toBeNull();
    expect(governorateOf(to('', 'الجيزة'))).toBe('الجيزة'); // the city's name IS a governorate
    expect(governorateOf({ total_price: 5, shipping_address: null })).toBeNull();
  });
  it('a place outside Egypt stays as written', () => {
    expect(governorateOf(to('الرياض', 'الرياض'))).toBe('الرياض');
  });
});

describe('governorates and cities, apart', () => {
  const orders = [
    to('القاهرة', 'مدينه نصر', 300), to('القاهره', 'مدينة نصر', 200), to('القاهرة', 'المعادي', 50),
    to('المنوفية', 'تلا', 1000), to('المنوفية', 'الباجور', 10),
    to('الدقهلية', 'الجمالية'), to('القاهرة', 'الجمالية'),
    to('الجيزة', '  '), { total_price: 40, shipping_address: null }, { total_price: 20 },
  ];
  const r = regionsOf(orders);

  it('the governorates card has governorates only', () => {
    expect(r.governorates.map((g) => [g.name, g.orders])).toEqual([['القاهرة', 4], ['المنوفية', 2], ['الجيزة', 1], ['الدقهلية', 1]]);
    for (const g of r.governorates) expect(GOVERNORATES as readonly string[]).toContain(g.name);
  });
  it('the percentages are of the orders that have a governorate, and add up to 100', () => {
    expect(r.located).toBe(8);
    expect(r.governorates[0].percentage).toBe(50);
    expect(r.governorates.reduce((s, g) => s + g.percentage, 0)).toBeCloseTo(100, 9);
    expect(r.cities.reduce((s, c) => s + c.percentage, 0)).toBeCloseTo(100, 9);
  });
  it('the cities are counted once whatever the spelling, and a name shared by two governorates is two cities', () => {
    expect(r.withCity).toBe(7);
    expect(r.cities[0]).toMatchObject({ name: 'مدينة نصر', governorate: 'القاهرة', orders: 2, revenue: 500 });
    expect(r.cities.filter((c) => c.name === 'الجمالية').map((c) => c.governorate).sort()).toEqual(['الدقهلية', 'القاهرة']);
  });
  it('a city is shown the way most orders write it, and the newer way when they are even', () => {
    const named = (...ways: string[]) => regionsOf(ways.map((w) => to('القاهرة', w))).cities.map((c) => c.name);
    expect(named('مدينه نصر', 'مدينة نصر', 'مدينة نصر')).toEqual(['مدينة نصر']);
    expect(named('مدينة نصر', 'مدينة نصر', 'مدينه نصر')).toEqual(['مدينة نصر']);
    expect(named('مدينه نصر', 'مدينة نصر')).toEqual(['مدينة نصر']);
    expect(regionsOf([to('القاهرة', 'مدينه نصر'), to('القاهرة', 'مدينة نصر')]).governorates[0].cities[0].name).toBe('مدينة نصر');
  });
  it('each governorate knows its own cities, the busiest first', () => {
    expect(r.governorates[0].cities.map((c) => [c.name, c.orders])).toEqual([['مدينة نصر', 2], ['الجمالية', 1], ['المعادي', 1]]);
  });
  it('orders with no address are counted apart, never as a place', () => {
    expect(r.unlocated).toBe(2);
    expect(r.located + r.unlocated).toBe(orders.length);
  });
  it('nothing in, nothing out (no NaN)', () => {
    expect(regionsOf([])).toEqual({ governorates: [], cities: [], located: 0, withCity: 0, unlocated: 0 });
  });
});
