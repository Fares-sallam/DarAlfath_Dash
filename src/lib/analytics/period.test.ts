import { describe, expect, it } from 'vitest';
import { PERIODS, defaultInputs, grainFor, isoDay, resolveRange, slotKey, slots, type PeriodInputs } from './period';

const now = new Date(2026, 11, 26, 15, 20); // Saturday 26 December 2026, 15:20
const inputs = (over: Partial<PeriodInputs> = {}) => ({ ...defaultInputs(now), ...over });
const days = (r: { from: Date | null; to: Date | null }) => [isoDay(r.from!), isoDay(r.to!)];
const at = (d: Date) => `${isoDay(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

describe('the range of every button', () => {
  it('starts at midnight and ends at the last millisecond of its last day', () => {
    for (const p of PERIODS.filter((x) => x !== 'كل الفترات')) {
      const r = resolveRange(p, inputs(), now);
      expect(r.error, p).toBeNull();
      expect([r.from!.getHours(), r.from!.getMinutes(), r.from!.getMilliseconds()], p).toEqual([0, 0, 0]);
      expect([r.to!.getHours(), r.to!.getMinutes(), r.to!.getMilliseconds()], p).toEqual([23, 59, 999]);
    }
  });
  it('covers the right days', () => {
    expect(days(resolveRange('اليوم', inputs(), now))).toEqual(['2026-12-26', '2026-12-26']);
    expect(days(resolveRange('أمس', inputs(), now))).toEqual(['2026-12-25', '2026-12-25']);
    expect(days(resolveRange('هذا الأسبوع', inputs(), now))).toEqual(['2026-12-20', '2026-12-26']);
    expect(days(resolveRange('هذا الشهر', inputs(), now))).toEqual(['2026-12-01', '2026-12-31']);
    expect(days(resolveRange('الشهر الماضي', inputs(), now))).toEqual(['2026-11-01', '2026-11-30']);
    expect(days(resolveRange('هذا العام', inputs(), now))).toEqual(['2026-01-01', '2026-12-31']);
    expect(days(resolveRange('يوم محدد', inputs({ day: '2026-02-28' }), now))).toEqual(['2026-02-28', '2026-02-28']);
    expect(days(resolveRange('شهر محدد', inputs({ month: '2024-02' }), now))).toEqual(['2024-02-01', '2024-02-29']);
    expect(days(resolveRange('مخصص', inputs({ from: '2026-12-05', to: '2026-12-07' }), now))).toEqual(['2026-12-05', '2026-12-07']);
  });
  it('«الشهر الماضي» in January is December of last year', () => {
    expect(days(resolveRange('الشهر الماضي', inputs(), new Date(2027, 0, 3)))).toEqual(['2026-12-01', '2026-12-31']);
  });
  it('«كل الفترات» is open and has nothing before it', () => {
    expect(resolveRange('كل الفترات', inputs(), now)).toMatchObject({ from: null, to: null, previous: null, error: null });
  });
  it('says what is wrong instead of showing other days', () => {
    expect(resolveRange('يوم محدد', inputs({ day: '' }), now).error).toBe('اختار اليوم');
    expect(resolveRange('يوم محدد', inputs({ day: '2026-02-30' }), now).error).toBe('اختار اليوم');
    expect(resolveRange('يوم محدد', inputs({ day: '2026-12-27' }), now).error).toBe('اليوم ده لسه ماجاش');
    expect(resolveRange('شهر محدد', inputs({ month: '2026-13' }), now).error).toBe('اختار الشهر');
    expect(resolveRange('شهر محدد', inputs({ month: '2027-01' }), now).error).toBe('الشهر ده لسه ماجاش');
    expect(resolveRange('مخصص', inputs({ from: '' }), now).error).toBe('اختار تاريخ البداية وتاريخ النهاية');
    expect(resolveRange('مخصص', inputs({ from: '2026-12-09', to: '2026-12-02' }), now).error).toBe('تاريخ البداية بعد تاريخ النهاية');
  });
});

describe('what it is compared with', () => {
  const prev = (r: ReturnType<typeof resolveRange>) => [isoDay(r.previous!.from), isoDay(r.previous!.to), at(r.previous!.cutoff)];
  it('a running period is compared with the same stretch of the one before, to the same minute', () => {
    expect(prev(resolveRange('اليوم', inputs(), now))).toEqual(['2026-12-25', '2026-12-25', '2026-12-25 15:20']);
    expect(prev(resolveRange('هذا الشهر', inputs(), now))).toEqual(['2026-11-01', '2026-11-30', '2026-11-26 15:20']);
    expect(prev(resolveRange('هذا العام', inputs(), now))).toEqual(['2025-01-01', '2025-12-31', '2025-12-26 15:20']);
  });
  it('a finished one with the whole of the one before', () => {
    expect(prev(resolveRange('الشهر الماضي', inputs(), now))).toEqual(['2026-10-01', '2026-10-31', '2026-10-31 23:59']);
    expect(prev(resolveRange('أمس', inputs(), now))).toEqual(['2026-12-24', '2026-12-24', '2026-12-24 23:59']);
    expect(prev(resolveRange('مخصص', inputs({ from: '2026-12-05', to: '2026-12-07' }), now))).toEqual(['2026-12-02', '2026-12-04', '2026-12-04 23:59']);
  });
  it('the 31st is compared with the last day of a shorter month', () => {
    expect(prev(resolveRange('هذا الشهر', inputs(), new Date(2026, 11, 31, 10, 0)))[2]).toBe('2026-11-30 10:00');
    expect(prev(resolveRange('هذا الشهر', inputs(), new Date(2026, 2, 31, 10, 0)))[2]).toBe('2026-02-28 10:00');
  });
  it('the two stretches never overlap, across the clock changes too', () => {
    for (const day of ['2026-04-24', '2026-04-25', '2026-10-30', '2026-10-31']) {
      const r = resolveRange('يوم محدد', inputs({ day }), now);
      expect(r.previous!.to.getTime() + 1, day).toBe(r.from!.getTime());
    }
  });
});

describe('the points of the charts', () => {
  const of = (p: Parameters<typeof resolveRange>[0], i: Partial<PeriodInputs> = {}) => {
    const r = resolveRange(p, inputs(i), now);
    return slots(r.from!, r.to!, now);
  };
  it('one day is hours, up to now', () => {
    expect(of('اليوم')).toHaveLength(16);
    expect(of('اليوم').at(-1)!.label).toBe('15:00');
    expect(of('يوم محدد', { day: '2026-12-10' })).toHaveLength(24);
  });
  it('a month is its days, without the ones that have not come', () => {
    expect(of('هذا الشهر')).toHaveLength(26);
    expect(of('الشهر الماضي')).toHaveLength(30);
    expect(of('هذا الأسبوع').map((s) => s.label)).toEqual(['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت']);
  });
  it('more than a quarter is months, named with their year when they cross one', () => {
    expect(of('هذا العام')).toHaveLength(12);
    expect(of('هذا العام')[0].label).toBe('يناير');
    const long = of('مخصص', { from: '2025-11-15', to: '2026-03-10' });
    expect(long.map((s) => s.label)).toEqual(['نوفمبر 2025', 'ديسمبر 2025', 'يناير 2026', 'فبراير 2026', 'مارس 2026']);
  });
  it('92 days are days and 93 are months', () => {
    expect(grainFor(new Date(2026, 0, 1), new Date(2026, 3, 2, 23))).toBe('day');
    expect(grainFor(new Date(2026, 0, 1), new Date(2026, 3, 3, 23))).toBe('month');
  });
  it('no day is lost or doubled when the clocks change, and every order finds its point', () => {
    const year = Array.from({ length: 4 }, (_, q) => slots(new Date(2026, q * 3, 1), new Date(2026, q * 3 + 3, 0, 23, 59), now, 'day')).flat();
    expect(new Set(year.map((s) => s.key)).size).toBe(year.length);
    expect(year).toHaveLength(360); // 1 January … 26 December
    for (const d of [new Date(2026, 3, 24, 0, 30), new Date(2026, 9, 29, 23, 59), new Date(2026, 11, 26, 0, 0)]) expect(year.some((s) => s.key === slotKey(d, 'day'))).toBe(true);
  });
});
