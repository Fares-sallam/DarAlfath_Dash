import { describe, expect, it } from 'vitest';
import { NAV_GROUPS, NAV_ITEMS, NAV_TOP_IDS, isNavActive, navSections, type NavGroup, type NavItem } from './sidebarNav';

// The side menu: «الرئيسية» alone, «متجري» (running the shop), «إدارة المتجر» (everything else). These tests pin what the owner asked for,
// and that regrouping changed nothing else about an entry (its name, address, padlock permission, «مشرف» badge).

/** What each entry was before the regrouping (label, address, who may enter, badge): copied here on purpose, so a slip in the file shows up. */
const BEFORE: Record<string, [label: string, path: string, permission: string | undefined, requiresAdmin: boolean]> = {
  home: ['الرئيسية', '/', undefined, false],
  'hero-slides': ['صور الصفحة الرئيسية', '/hero-slides', 'can_manage_home_media', true],
  'intro-videos': ['فيديوهات "من الدار"', '/intro-videos', 'can_manage_home_media', true],
  'ads-strips': ['إدارة الإعلانات والأشرطة', '/ads-strips', 'can_manage_appearance', true],
  'links-page': ['إدارة الصفحة والروابط', '/links-page', 'can_manage_links_page', true],
  appearance: ['مظهر المتجر', '/appearance', 'can_manage_appearance', true],
  'app-control': ['التحكم في التطبيق', '/app-control', 'can_manage_app_control', true],
  settings: ['الإعدادات', '/settings', 'can_manage_settings', false],
  books: ['إدارة الكتب', '/books', 'can_manage_products', true],
  orders: ['إدارة الطلبات', '/orders', 'can_manage_orders', true],
  payments: ['محاولات الدفع', '/payments', 'can_manage_orders', true],
  customers: ['إدارة العملاء', '/customers', 'can_manage_users', true],
  catalog: ['السلاسل والتصنيفات', '/catalog', 'can_manage_catalog', true],
  reviews: ['تقييمات العملاء', '/reviews', 'can_manage_products', true],
  coupons: ['إدارة الكوبونات والخصم', '/coupons', 'can_manage_coupons', true],
  inventory: ['إدارة المخزون', '/inventory', 'can_manage_inventory', true],
  analytics: ['لوحة التحليلات', '/analytics', 'can_view_analytics', true],
  shipping: ['إدارة الشحن', '/shipping', 'can_manage_shipping', true],
  admins: ['إعدادات المشرفين', '/admins', 'can_manage_admins', true],
  activity: ['سجل النشاط', '/activity', 'can_view_activity_log', true],
};

const labelsOf = (ids: readonly string[]) => ids.map((id) => NAV_ITEMS.find((i) => i.id === id)?.label);

describe('the groups the owner asked for', () => {
  it('«متجري» holds exactly: orders, shipping, customers, stock, books, series and categories, discounts and coupons, payment attempts, ratings', () => {
    const mine = NAV_GROUPS.find((g) => g.id === 'my-store');
    expect(mine?.label).toBe('متجري');
    expect(labelsOf(mine!.ids)).toEqual([
      'إدارة الطلبات', 'إدارة الشحن', 'إدارة العملاء', 'إدارة المخزون', 'إدارة الكتب', 'السلاسل والتصنيفات',
      'إدارة الكوبونات والخصم', 'محاولات الدفع', 'تقييمات العملاء',
    ]);
  });
  it('«إدارة المتجر» holds all the rest', () => {
    const rest = NAV_GROUPS.find((g) => g.id === 'store-admin');
    expect(rest?.label).toBe('إدارة المتجر');
    expect(labelsOf(rest!.ids)).toEqual([
      'صور الصفحة الرئيسية', 'فيديوهات "من الدار"', 'إدارة الإعلانات والأشرطة', 'إدارة الصفحة والروابط', 'مظهر المتجر', 'التحكم في التطبيق',
      'الإعدادات', 'لوحة التحليلات', 'إعدادات المشرفين', 'سجل النشاط',
    ]);
  });
  it('there are two groups, «متجري» first; «الرئيسية» stands alone above them', () => {
    expect(NAV_GROUPS.map((g) => g.label)).toEqual(['متجري', 'إدارة المتجر']);
    expect(NAV_TOP_IDS).toEqual(['home']);
  });
});

describe('every entry has exactly one place', () => {
  const placed = [...NAV_TOP_IDS, ...NAV_GROUPS.flatMap((g) => g.ids)];
  it('no entry is in two places, none is missing, none is invented', () => {
    expect(new Set(placed).size).toBe(placed.length);
    expect([...placed].sort()).toEqual(NAV_ITEMS.map((i) => i.id).sort());
    expect(placed).toHaveLength(Object.keys(BEFORE).length);
  });
  it('entry ids, addresses and names are unique', () => {
    for (const key of ['id', 'path', 'label'] as const) {
      const values = NAV_ITEMS.map((i) => i[key]);
      expect(new Set(values).size, key).toBe(values.length);
    }
  });
  it('every address starts with / and has nothing in it that could break a link', () => {
    for (const i of NAV_ITEMS) expect(i.path).toMatch(/^\/[a-z-]*$/);
  });
});

describe('regrouping changed nothing else about an entry', () => {
  it.each(Object.entries(BEFORE))('%s keeps its name, address, padlock permission and badge', (id, [label, path, permission, requiresAdmin]) => {
    const item = NAV_ITEMS.find((i) => i.id === id);
    expect(item, id).toBeDefined();
    expect([item!.label, item!.path, item!.permission, item!.requiresAdmin]).toEqual([label, path, permission, requiresAdmin]);
  });
});

describe('navSections (what is drawn)', () => {
  const sections = navSections();
  it('three blocks in order: the top entry, «متجري», «إدارة المتجر»', () => {
    expect(sections.map((s) => s.group?.id ?? null)).toEqual([null, 'my-store', 'store-admin']);
    expect(sections[0].items.map((i) => i.id)).toEqual(['home']);
  });
  it('flattened, the entries keep the order the specs rely on: videos → ads → links page → look, and ads before settings', () => {
    const flat = sections.flatMap((s) => s.items.map((i) => i.id));
    expect(flat.indexOf('ads-strips')).toBe(flat.indexOf('intro-videos') + 1);
    expect(flat.indexOf('links-page')).toBe(flat.indexOf('ads-strips') + 1);
    expect(flat.indexOf('appearance')).toBe(flat.indexOf('links-page') + 1);
    expect(flat.indexOf('settings')).toBeGreaterThan(flat.indexOf('ads-strips'));
    expect(flat).toHaveLength(NAV_ITEMS.length);
  });
  it('an id with no entry is skipped, and a group left with nothing is not drawn', () => {
    const items: NavItem[] = [{ id: 'a', label: 'أ', path: '/a', requiresAdmin: false }];
    const groups: NavGroup[] = [{ id: 'my-store', label: 'متجري', ids: ['ghost', 'a'] }, { id: 'store-admin', label: 'إدارة المتجر', ids: ['nobody'] }];
    const out = navSections(items, groups, ['ghost']);
    expect(out).toHaveLength(1);
    expect(out[0].group?.id).toBe('my-store');
    expect(out[0].items.map((i) => i.id)).toEqual(['a']);
  });
  it('drawing twice gives the same thing, and the tables are not changed by it', () => {
    const before = JSON.stringify([NAV_ITEMS, NAV_GROUPS, NAV_TOP_IDS]);
    expect(JSON.stringify(navSections())).toBe(JSON.stringify(navSections()));
    expect(JSON.stringify([NAV_ITEMS, NAV_GROUPS, NAV_TOP_IDS])).toBe(before);
  });
});

describe('isNavActive', () => {
  it.each([
    ['/orders', '/orders', true],
    ['/orders/123', '/orders', true],
    ['/orders?order=1', '/orders', false],      // pathname never carries a query; the page's own address is just /orders
    ['/ordersX', '/orders', false],
    ['/order', '/orders', false],
    ['/', '/', true],
    ['/orders', '/', false],
    ['/catalog', '/orders', false],
  ])('%s on %s → %s', (pathname, path, expected) => {
    expect(isNavActive(pathname, path)).toBe(expected);
  });
});
