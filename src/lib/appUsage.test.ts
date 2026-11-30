import { describe, expect, it } from 'vitest';
import { appSharePercent, parseAppUsage } from './appUsage';

describe('parseAppUsage', () => {
  it('reads every number of the function answer', () => {
    const usage = parseAppUsage({
      customers_total: 28, app_customers: 16, android: 15, ios: 1, both: 0, active_7d: 14, active_30d: 16,
      new_30d: 16, notifications: 9, recorded: 4, registered_in_app: 2, staff_in_app: 3, staff_android: 1, staff_ios: 2, generated_at: '2026-11-30T05:54:10Z',
    });
    expect(usage).toEqual({
      customersTotal: 28, appCustomers: 16, android: 15, ios: 1, both: 0, active7d: 14, active30d: 16,
      new30d: 16, notifications: 9, recorded: 4, registeredInApp: 2, staffInApp: 3, staffAndroid: 1, staffIos: 2, generatedAt: '2026-11-30T05:54:10Z',
    });
  });

  it('counts a missing, negative or non-numeric figure as zero', () => {
    const usage = parseAppUsage({ customers_total: '12', app_customers: -3, android: 'x', ios: null });
    expect(usage?.customersTotal).toBe(12);
    expect(usage?.appCustomers).toBe(0);
    expect(usage?.android).toBe(0);
    expect(usage?.ios).toBe(0);
    expect(usage?.recorded).toBe(0);
    expect(usage?.registeredInApp).toBe(0);
    expect(usage?.staffInApp).toBe(0);
    expect(usage?.staffAndroid).toBe(0);
    expect(usage?.staffIos).toBe(0);
    expect(usage?.generatedAt).toBeNull();
  });

  it('gives no answer for something that is not an object', () => {
    expect(parseAppUsage(null)).toBeNull();
    expect(parseAppUsage(undefined)).toBeNull();
    expect(parseAppUsage('16')).toBeNull();
    expect(parseAppUsage([1, 2])).toBeNull();
  });
});

describe('appSharePercent', () => {
  it('rounds the share of customers that use the app', () => {
    expect(appSharePercent({ appCustomers: 16, customersTotal: 28 })).toBe(57);
    expect(appSharePercent({ appCustomers: 1, customersTotal: 3 })).toBe(33);
  });

  it('is 0 with no customers and never above 100', () => {
    expect(appSharePercent({ appCustomers: 0, customersTotal: 0 })).toBe(0);
    expect(appSharePercent({ appCustomers: 5, customersTotal: 0 })).toBe(0);
    expect(appSharePercent({ appCustomers: 9, customersTotal: 4 })).toBe(100);
  });
});
