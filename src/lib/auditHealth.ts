// «سجل النشاط»: what the page tells the owner about the log itself, so that a change that is not in it is never a surprise.
//  • how much of the log the page holds («500 من 2,934»): the page used to read the latest 500 rows and say nothing, so a bulk save
//    (a price change on 700 books writes about 2,500 rows) pushed everything older out of sight.
//  • whether every table is covered (the database function audit_health(), supabase/migrations/20270102_audit_coverage.sql): a table with
//    no log trigger, or a change that was saved without its log row, shows up here in red / amber.

/** Rows the page loads at first and with each «عرض المزيد». */
export const ACTIVITY_PAGE_SIZE = 500;

export interface AuditHealth {
  /** tables that are neither logged nor exempt (must be empty) */
  unlogged: string[];
  logged_tables: number;
  exempt_tables: number;
  /** changes saved without their log row in the last 30 days */
  failures_30d: number;
  last_failure: string | null;
}

/** The function's answer, checked; null when it is not what is expected (the page then shows no strip, it never guesses). */
export function parseAuditHealth(raw: unknown): AuditHealth | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.unlogged) || !r.unlogged.every((x) => typeof x === 'string')) return null;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
  const logged = num(r.logged_tables);
  const exempt = num(r.exempt_tables);
  const failures = num(r.failures_30d);
  if (logged === null || exempt === null || failures === null) return null;
  return {
    unlogged: r.unlogged as string[],
    logged_tables: logged,
    exempt_tables: exempt,
    failures_30d: failures,
    last_failure: typeof r.last_failure === 'string' ? r.last_failure : null,
  };
}

export type AuditHealthLevel = 'ok' | 'warn' | 'bad';

export function auditHealthSummary(h: AuditHealth, tableLabel: (t: string) => string = (t) => t): { level: AuditHealthLevel; text: string } {
  if (h.unlogged.length > 0) {
    const names = h.unlogged.map(tableLabel).join('، ');
    return {
      level: 'bad',
      text: `فيه ${h.unlogged.length} ${h.unlogged.length === 1 ? 'جدول' : 'جداول'} مش متسجّلة في سجل النشاط: ${names}. أي تغيير فيها مش هيظهر هنا، ولازم تتصلّح.`,
    };
  }
  if (h.failures_30d > 0) {
    return {
      level: 'warn',
      text: `فيه ${h.failures_30d} ${h.failures_30d === 1 ? 'تغيير' : 'تغييرات'} اتحفظت ومتسجّلتش في سجل النشاط آخر ٣٠ يوم.`,
    };
  }
  return {
    level: 'ok',
    text: `السجل بيغطي كل حاجة: ${h.logged_tables} جدول متسجّل، و${h.exempt_tables} مستثنى عمدًا (عدّادات وصفوف آلية). أي جدول جديد بيتسجّل لوحده.`,
  };
}

/** «عرض 500 من 2934 سجل» and whether there is more to load. `total` is null when the server did not say. */
export function loadedSummary(shown: number, total: number | null): { text: string; hasMore: boolean } {
  if (total === null || total <= shown) return { text: `${shown} سجل`, hasMore: false };
  return { text: `معروض ${shown} من ${total} سجل (الأحدث أولًا)`, hasMore: true };
}
