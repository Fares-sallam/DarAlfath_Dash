import { describe, expect, it } from 'vitest';
import { ACTIVITY_PAGE_SIZE, auditHealthSummary, loadedSummary, parseAuditHealth } from './auditHealth';

const ok = { unlogged: [], logged_tables: 56, exempt_tables: 26, failures_30d: 0, last_failure: null };

describe('parseAuditHealth', () => {
  it('reads the database function\'s answer', () => {
    expect(parseAuditHealth(ok)).toEqual(ok);
    expect(parseAuditHealth({ ...ok, logged_tables: '56', last_failure: '2026-12-05T01:00:00Z' })).toEqual({ ...ok, last_failure: '2026-12-05T01:00:00Z' });
  });
  it('refuses anything else (the page then shows no strip instead of a wrong one)', () => {
    expect(parseAuditHealth(null)).toBeNull();
    expect(parseAuditHealth('x')).toBeNull();
    expect(parseAuditHealth({ ...ok, unlogged: 'shipping_rates' })).toBeNull();
    expect(parseAuditHealth({ ...ok, unlogged: [1] })).toBeNull();
    expect(parseAuditHealth({ ...ok, failures_30d: undefined })).toBeNull();
    expect(parseAuditHealth({ ...ok, exempt_tables: 'many' })).toBeNull();
  });
});

describe('auditHealthSummary', () => {
  it('says nothing when every table is covered and nothing failed', () => {
    expect(auditHealthSummary(ok)).toBeNull();
    expect(auditHealthSummary({ ...ok, last_failure: '2026-11-01T00:00:00Z' })).toBeNull();   // an old failure with none in 30 days is not a warning
  });
  it('red names the tables that are not logged, in the page\'s own words', () => {
    const s = auditHealthSummary({ ...ok, unlogged: ['shipping_rates', 'new_table'] }, (t) => ({ shipping_rates: 'أسعار الشحن' } as Record<string, string>)[t] ?? t);
    expect(s?.level).toBe('bad');
    expect(s?.text).toContain('2 جداول');
    expect(s.text).toContain('أسعار الشحن، new_table');
    expect(auditHealthSummary({ ...ok, unlogged: ['x'] }).text).toContain('1 جدول');
  });
  it('red wins over amber; amber when a change was saved without its row', () => {
    expect(auditHealthSummary({ ...ok, unlogged: ['x'], failures_30d: 3 })?.level).toBe('bad');
    const s = auditHealthSummary({ ...ok, failures_30d: 3 });
    expect(s?.level).toBe('warn');
    expect(s?.text).toContain('3 تغييرات');
    expect(auditHealthSummary({ ...ok, failures_30d: 1 })?.text).toContain('1 تغيير ');
  });
});

describe('loadedSummary', () => {
  it('says how much of the log is on the page, and offers more only when there is more', () => {
    expect(loadedSummary(500, 2934)).toEqual({ text: 'معروض 500 من 2934 سجل (الأحدث أولًا)', hasMore: true });
    expect(loadedSummary(120, 120)).toEqual({ text: '120 سجل', hasMore: false });
    expect(loadedSummary(0, 0)).toEqual({ text: '0 سجل', hasMore: false });
  });
  it('without a total from the server it never claims there is more', () => {
    expect(loadedSummary(500, null)).toEqual({ text: '500 سجل', hasMore: false });
  });
  it('the page size is the old fixed window', () => {
    expect(ACTIVITY_PAGE_SIZE).toBe(500);
  });
});
