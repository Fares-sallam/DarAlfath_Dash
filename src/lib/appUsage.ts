// How many customers use the mobile app: the shape of what the database function app_usage_stats() answers, and the little maths the
// dashboard cards do with it. Pure: no React, no Supabase.

export interface AppUsage {
  /** customers (role «user») with an account, staff left out */
  customersTotal: number;
  /** customers seen in the app: a login from the app, or a phone registered for notifications */
  appCustomers: number;
  android: number;
  ios: number;
  /** on the AppGallery (Huawei) build; 0 until the server reports it (an older database answers without it) */
  huawei: number;
  /** seen on both platforms (counted once in appCustomers, once in each platform) */
  both: number;
  /** app customers whose last sign of life is in the last 7 / 30 days */
  active7d: number;
  active30d: number;
  /** app customers whose account was created in the last 30 days */
  new30d: number;
  /** app customers with a phone registered for notifications */
  notifications: number;
  /** app customers the app has reported itself (opened while signed in): the exact part of the count, it grows as builds are adopted */
  recorded: number;
  /** customers whose account was created in the app (decided by the server when the app first reports them) */
  registeredInApp: number;
  /** staff accounts that opened the app: reported apart so they never inflate the customers' number */
  staffInApp: number;
  /** the staff accounts by platform (one account on both counts in each) */
  staffAndroid: number;
  staffIos: number;
  staffHuawei: number;
  generatedAt: string | null;
}

const count = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};

/** Reads the function's answer; anything that is not an object is «no answer», a missing number counts as 0. */
export function parseAppUsage(raw: unknown): AppUsage | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  return {
    customersTotal: count(r.customers_total),
    appCustomers: count(r.app_customers),
    android: count(r.android),
    ios: count(r.ios),
    huawei: count(r.huawei),
    both: count(r.both),
    active7d: count(r.active_7d),
    active30d: count(r.active_30d),
    new30d: count(r.new_30d),
    notifications: count(r.notifications),
    recorded: count(r.recorded),
    registeredInApp: count(r.registered_in_app),
    staffInApp: count(r.staff_in_app),
    staffAndroid: count(r.staff_android),
    staffIos: count(r.staff_ios),
    staffHuawei: count(r.staff_huawei),
    generatedAt: typeof r.generated_at === 'string' ? r.generated_at : null,
  };
}

/** The share of customers that use the app, as a whole percent (0 when there are no customers; never above 100). */
export function appSharePercent(usage: Pick<AppUsage, 'appCustomers' | 'customersTotal'>): number {
  if (usage.customersTotal <= 0) return 0;
  return Math.min(100, Math.round((usage.appCustomers / usage.customersTotal) * 100));
}
