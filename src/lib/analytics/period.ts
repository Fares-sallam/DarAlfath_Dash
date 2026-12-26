// The periods of the analytics page: the range each button means, and the earlier stretch it is compared with. Pure (`now` is passed
// in). Days are the calendar days of the person looking at the page.

export type Period =
  | 'اليوم' | 'أمس' | 'هذا الأسبوع' | 'هذا الشهر' | 'الشهر الماضي' | 'هذا العام' | 'كل الفترات'
  | 'يوم محدد' | 'شهر محدد' | 'مخصص';

export const PERIODS: readonly Period[] = [
  'اليوم', 'أمس', 'هذا الأسبوع', 'هذا الشهر', 'الشهر الماضي', 'هذا العام', 'كل الفترات', 'يوم محدد', 'شهر محدد', 'مخصص',
];

export const MONTH_NAMES = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
export const DAY_NAMES = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

/** What the pickers hold: yyyy-mm-dd days and a yyyy-mm month. */
export interface PeriodInputs { day: string; month: string; from: string; to: string }

export interface AnalyticsRange {
  /** null = open («كل الفترات») */
  from: Date | null;
  to: Date | null;
  /** «ديسمبر 2026», «26/12/2026», «من 1/12/2026 إلى 5/12/2026» */
  label: string;
  /** The stretch to compare with. `cutoff` = where it stops counting, so a month still running is compared with the same days of the last one. */
  previous: { from: Date; to: Date; cutoff: Date; label: string } | null;
  error: string | null;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const isoMonth = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
export const dayLabel = (d: Date) => `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
export const defaultInputs = (now: Date): PeriodInputs => ({ day: isoDay(now), month: isoMonth(now), from: isoDay(new Date(now.getFullYear(), now.getMonth(), 1)), to: isoDay(now) });

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
/** The last millisecond before the next day. Not «23:59:59.999»: the night the clocks go back has that hour twice, and the second one counts too. */
const endOfDay = (d: Date) => new Date(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() - 1);
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const min = (a: Date, b: Date) => (a <= b ? a : b);
/** Calendar days between two dates, whatever the clocks did in between (a summer-time day has 23 or 25 hours). */
const dayCount = (from: Date, to: Date) =>
  Math.round((Date.UTC(to.getFullYear(), to.getMonth(), to.getDate()) - Date.UTC(from.getFullYear(), from.getMonth(), from.getDate())) / 86_400_000) + 1;

function parseDay(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return d.getMonth() === +m[2] - 1 && d.getDate() === +m[3] ? d : null;
}

const span = (from: Date, to: Date) => (isoDay(from) === isoDay(to) ? dayLabel(from) : `من ${dayLabel(from)} إلى ${dayLabel(to)}`);

/** The same clock time `days` calendar days earlier. */
const daysBefore = (d: Date, days: number) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() - days, d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds());
/** The same day and time in an earlier month; 31 becomes the last day of a shorter month. */
function monthsBefore(d: Date, months: number): Date {
  const last = new Date(d.getFullYear(), d.getMonth() - months + 1, 0).getDate();
  return new Date(d.getFullYear(), d.getMonth() - months, Math.min(d.getDate(), last), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds());
}

function build(from: Date, to: Date, label: string, prevFrom: Date, prevTo: Date, cutoff: Date): AnalyticsRange {
  const stop = min(cutoff, prevTo);
  return { from, to, label, error: null, previous: { from: prevFrom, to: prevTo, cutoff: stop, label: span(prevFrom, stop) } };
}

const daysRange = (from: Date, to: Date, label: string, now: Date) => {
  const days = dayCount(from, to);
  return build(from, to, label, addDays(from, -days), endOfDay(addDays(to, -days)), daysBefore(min(to, now), days));
};

const monthRange = (first: Date, now: Date) => {
  const to = endOfDay(new Date(first.getFullYear(), first.getMonth() + 1, 0));
  const prev = new Date(first.getFullYear(), first.getMonth() - 1, 1);
  const prevTo = endOfDay(new Date(first.getFullYear(), first.getMonth(), 0));
  // a finished month is compared with the whole month before it, a running one with the same days
  return build(first, to, `${MONTH_NAMES[first.getMonth()]} ${first.getFullYear()}`, prev, prevTo, now > to ? prevTo : monthsBefore(now, 1));
};

const failed = (error: string): AnalyticsRange => ({ from: null, to: null, label: '', previous: null, error });

export function resolveRange(period: Period, inputs: PeriodInputs, now: Date): AnalyticsRange {
  const today = startOfDay(now);
  switch (period) {
    case 'اليوم': return daysRange(today, endOfDay(now), dayLabel(today), now);
    case 'أمس': return daysRange(addDays(today, -1), endOfDay(addDays(today, -1)), dayLabel(addDays(today, -1)), now);
    case 'هذا الأسبوع': {
      const from = addDays(today, -today.getDay());
      const to = endOfDay(addDays(from, 6));
      return daysRange(from, to, span(from, to), now);
    }
    case 'هذا الشهر': return monthRange(new Date(now.getFullYear(), now.getMonth(), 1), now);
    case 'الشهر الماضي': return monthRange(new Date(now.getFullYear(), now.getMonth() - 1, 1), now);
    case 'هذا العام': {
      const year = now.getFullYear();
      return build(new Date(year, 0, 1), endOfDay(new Date(year, 11, 31)), `عام ${year}`, new Date(year - 1, 0, 1), endOfDay(new Date(year - 1, 11, 31)), monthsBefore(now, 12));
    }
    case 'كل الفترات': return { from: null, to: null, label: 'كل الفترات', previous: null, error: null };
    case 'يوم محدد': {
      const day = parseDay(inputs.day);
      if (!day) return failed('اختار اليوم');
      if (day > now) return failed('اليوم ده لسه ماجاش');
      return daysRange(day, endOfDay(day), dayLabel(day), now);
    }
    case 'شهر محدد': {
      const m = /^(\d{4})-(\d{2})$/.exec(inputs.month);
      const first = m && +m[2] >= 1 && +m[2] <= 12 ? new Date(+m[1], +m[2] - 1, 1) : null;
      if (!first) return failed('اختار الشهر');
      if (first > now) return failed('الشهر ده لسه ماجاش');
      return monthRange(first, now);
    }
    case 'مخصص': {
      const from = parseDay(inputs.from);
      const to = parseDay(inputs.to);
      if (!from || !to) return failed('اختار تاريخ البداية وتاريخ النهاية');
      if (from > to) return failed('تاريخ البداية بعد تاريخ النهاية');
      if (from > now) return failed('الفترة دي لسه ماجاتش');
      return daysRange(from, endOfDay(to), span(from, to), now);
    }
  }
}

/* ── Points of the charts ── */

export type Grain = 'hour' | 'day' | 'month';

/** Hours for one day, days up to a quarter, months beyond. */
export function grainFor(from: Date, to: Date): Grain {
  const days = dayCount(from, to);
  return days <= 1 ? 'hour' : days <= 92 ? 'day' : 'month';
}

export interface Slot { key: string; label: string; title: string }

export function slotKey(d: Date, grain: Grain): string {
  return grain === 'hour' ? pad(d.getHours()) : grain === 'day' ? isoDay(d) : isoMonth(d);
}

/** Every point from the start to the end, or to now while the period is still running (the days to come are not «zero sales»). */
export function slots(from: Date, to: Date, now: Date, grain: Grain = grainFor(from, to)): Slot[] {
  const end = min(to, now);
  const out: Slot[] = [];
  if (grain === 'hour') {
    const last = isoDay(from) === isoDay(now) ? now.getHours() : 23;
    for (let h = 0; h <= last; h++) out.push({ key: pad(h), label: `${pad(h)}:00`, title: `من ${pad(h)}:00 لـ ${pad((h + 1) % 24)}:00` });
  } else if (grain === 'day') {
    const named = dayCount(from, to) <= 7;
    for (let d = startOfDay(from); d <= end; d = addDays(d, 1)) {
      out.push({ key: isoDay(d), label: named ? DAY_NAMES[d.getDay()] : `${d.getDate()}/${d.getMonth() + 1}`, title: `${DAY_NAMES[d.getDay()]} ${dayLabel(d)}` });
    }
  } else {
    const years = from.getFullYear() !== to.getFullYear();
    for (let d = new Date(from.getFullYear(), from.getMonth(), 1); d <= end; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
      const name = MONTH_NAMES[d.getMonth()];
      out.push({ key: isoMonth(d), label: years ? `${name} ${d.getFullYear()}` : name, title: `${name} ${d.getFullYear()}` });
    }
  }
  return out;
}
