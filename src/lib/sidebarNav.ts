import type { AdminPermissions } from '@/contexts/AuthContext';

/**
 * The dashboard's side menu: what is in it and how it is grouped. The component (layout/Sidebar.tsx) only draws this.
 *
 *   الرئيسية            alone, at the top
 *   متجري               what runs the shop day to day: orders, shipping, customers, stock, books, series and categories,
 *                       discounts and coupons, payment attempts, customer ratings
 *   إدارة المتجر         everything else: the home page and its media, ads, links page, look, app control, settings,
 *                       analytics, supervisors, activity log
 *
 * Every entry sits in exactly one place (the tests check it), so a new page cannot be added without choosing where it goes.
 */

export interface NavItem {
  id: string;
  label: string;
  path: string;
  requiresAdmin: boolean;
  /** the permission the padlock beside the entry reflects; none = open to every signed-in person */
  permission?: keyof AdminPermissions;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { id: 'home', label: 'الرئيسية', path: '/', requiresAdmin: false },
  { id: 'orders', label: 'إدارة الطلبات', path: '/orders', requiresAdmin: true, permission: 'can_manage_orders' },
  { id: 'shipping', label: 'إدارة الشحن', path: '/shipping', requiresAdmin: true, permission: 'can_manage_shipping' },
  { id: 'customers', label: 'إدارة العملاء', path: '/customers', requiresAdmin: true, permission: 'can_manage_users' },
  { id: 'inventory', label: 'إدارة المخزون', path: '/inventory', requiresAdmin: true, permission: 'can_manage_inventory' },
  { id: 'books', label: 'إدارة الكتب', path: '/books', requiresAdmin: true, permission: 'can_manage_products' },
  { id: 'catalog', label: 'السلاسل والتصنيفات', path: '/catalog', requiresAdmin: true, permission: 'can_manage_catalog' },
  { id: 'coupons', label: 'إدارة الكوبونات والخصم', path: '/coupons', requiresAdmin: true, permission: 'can_manage_coupons' },
  { id: 'payments', label: 'محاولات الدفع', path: '/payments', requiresAdmin: true, permission: 'can_manage_orders' },
  { id: 'reviews', label: 'تقييمات العملاء', path: '/reviews', requiresAdmin: true, permission: 'can_manage_products' },
  { id: 'hero-slides', label: 'صور الصفحة الرئيسية', path: '/hero-slides', requiresAdmin: true, permission: 'can_manage_home_media' },
  { id: 'intro-videos', label: 'فيديوهات "من الدار"', path: '/intro-videos', requiresAdmin: true, permission: 'can_manage_home_media' },
  { id: 'ads-strips', label: 'إدارة الإعلانات والأشرطة', path: '/ads-strips', requiresAdmin: true, permission: 'can_manage_appearance' },
  { id: 'links-page', label: 'إدارة الصفحة والروابط', path: '/links-page', requiresAdmin: true, permission: 'can_manage_links_page' },
  { id: 'appearance', label: 'مظهر المتجر', path: '/appearance', requiresAdmin: true, permission: 'can_manage_appearance' },
  { id: 'app-control', label: 'التحكم في التطبيق', path: '/app-control', requiresAdmin: true, permission: 'can_manage_app_control' },
  { id: 'settings', label: 'الإعدادات', path: '/settings', requiresAdmin: false, permission: 'can_manage_settings' },
  { id: 'analytics', label: 'لوحة التحليلات', path: '/analytics', requiresAdmin: true, permission: 'can_view_analytics' },
  { id: 'admins', label: 'إعدادات المشرفين', path: '/admins', requiresAdmin: true, permission: 'can_manage_admins' },
  { id: 'activity', label: 'سجل النشاط', path: '/activity', requiresAdmin: true, permission: 'can_view_activity_log' },
];

export interface NavGroup {
  id: 'my-store' | 'store-admin';
  label: string;
  ids: readonly string[];
}

/** Standing alone above the groups. */
export const NAV_TOP_IDS: readonly string[] = ['home'];

export const NAV_GROUPS: readonly NavGroup[] = [
  {
    id: 'my-store',
    label: 'متجري',
    ids: ['orders', 'shipping', 'customers', 'inventory', 'books', 'catalog', 'coupons', 'payments', 'reviews'],
  },
  {
    id: 'store-admin',
    label: 'إدارة المتجر',
    ids: ['hero-slides', 'intro-videos', 'ads-strips', 'links-page', 'appearance', 'app-control', 'settings', 'analytics', 'admins', 'activity'],
  },
];

export interface NavSection {
  /** null for the entries that stand alone at the top */
  group: NavGroup | null;
  items: NavItem[];
}

/** The menu as drawn: the top entries, then each group with its entries in order. An id with no entry is skipped, never drawn blank. */
export function navSections(items: readonly NavItem[] = NAV_ITEMS, groups: readonly NavGroup[] = NAV_GROUPS, top: readonly string[] = NAV_TOP_IDS): NavSection[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const pick = (ids: readonly string[]) => ids.map((id) => byId.get(id)).filter((i): i is NavItem => !!i);
  const sections: NavSection[] = [{ group: null, items: pick(top) }];
  for (const group of groups) sections.push({ group, items: pick(group.ids) });
  return sections.filter((s) => s.items.length > 0);
}

/** Is this entry the page being looked at? A sub-page (/orders/123) counts for its parent; «/» only for itself. */
export function isNavActive(pathname: string, path: string): boolean {
  return pathname === path || (path !== '/' && pathname.startsWith(`${path}/`));
}
