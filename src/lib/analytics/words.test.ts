import { describe, expect, it } from 'vitest';
import { cash, changeText, copiesWord, ordersWord, percent } from './words';

describe('how numbers are written', () => {
  it('orders and copies in proper Arabic', () => {
    expect([0, 1, 2, 3, 10, 11, 100, 103, 1250].map(ordersWord)).toEqual(['0 طلب', 'طلب واحد', 'طلبين', '3 طلبات', '10 طلبات', '11 طلب', '100 طلب', '103 طلبات', '1,250 طلب']);
    expect([1, 2, 5, 25].map(copiesWord)).toEqual(['نسخة واحدة', 'نسختين', '5 نسخ', '25 نسخة']);
  });
  it('percentages', () => {
    expect([0, 25, 33.333, 100, 0.04].map(percent)).toEqual(['0٪', '25٪', '33.3٪', '100٪', 'أقل من 0.1٪']);
  });
  it('a change', () => {
    expect([12, -30, 0, 899, 900, 2941].map(changeText)).toEqual(['+12%', '-30%', '0%', '+899%', '×10', '×30']);
  });
  it('money, never «-0»', () => {
    expect(cash(19881.95, 'ج.م')).toBe('19,882 ج.م');
    expect(cash(19881.95, 'ج.م', true)).toBe('19,881.95 ج.م');
    expect(cash(-0.001, 'ج.م')).toBe('0 ج.م');
  });
});
