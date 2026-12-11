import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { useLogo } from '@/contexts/LogoContext';
import { toast } from 'sonner';
import { STOREFRONT_URL } from '@/lib/storefront';
import { usePendingReviewsCount } from '@/hooks/useReviews';
import { useUnreadExperienceCount } from '@/hooks/useExperienceSurvey';
import { usePendingChangeRequestsCount } from '@/hooks/useOrderChangeRequests';
import { useUnconfirmedOrdersCount } from '@/hooks/useOrders';
import { ordersBadge } from '@/lib/ordersAttention';
import { isNavActive, navSections } from '@/lib/sidebarNav';
import type { LucideIcon } from 'lucide-react';
import {
  LayoutDashboard, Settings, BookOpen, ShoppingCart, Users, BookMarked,
  Tag, Package, BarChart3, Truck, ShieldCheck, ActivitySquare, LogOut, X, CreditCard,
  Image as ImageIcon, Youtube, Star, Megaphone, Link2, Lock, LockOpen,
  BookOpen as BookIcon, Palette, Smartphone } from 'lucide-react';

interface SidebarProps {
  isOpen: boolean;
  onClose: () => void;
}

/** The icon of each entry, by id (what is in the menu and where lives in lib/sidebarNav). */
const NAV_ICONS: Record<string, LucideIcon> = {
  home: LayoutDashboard,
  orders: ShoppingCart,
  shipping: Truck,
  customers: Users,
  inventory: Package,
  books: BookOpen,
  catalog: BookMarked,
  coupons: Tag,
  payments: CreditCard,
  reviews: Star,
  'hero-slides': ImageIcon,
  'intro-videos': Youtube,
  'ads-strips': Megaphone,
  'links-page': Link2,
  appearance: Palette,
  'app-control': Smartphone,
  settings: Settings,
  analytics: BarChart3,
  admins: ShieldCheck,
  activity: ActivitySquare,
};

const SECTIONS = navSections();

export default function Sidebar({ isOpen, onClose }: SidebarProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const { data: pendingBookReviews = 0 } = usePendingReviewsCount();
  const { data: unreadExperience = 0 } = useUnreadExperienceCount();
  // The number beside «تقييمات العملاء»: comments waiting for approval plus survey answers not opened yet.
  const pendingReviews = pendingBookReviews + unreadExperience;
  const { data: pendingChanges = 0 } = usePendingChangeRequestsCount();
  const { data: unconfirmedOrders = 0 } = useUnconfirmedOrdersCount();
  // The number beside «إدارة الطلبات»: orders not confirmed yet plus edit requests nobody answered. Each leaves it on its own.
  const ordersAttention = ordersBadge(unconfirmedOrders, pendingChanges);
  const { logoUrl } = useLogo();

  const handleLogout = async () => {
    await logout();
    toast.success('تم تسجيل الخروج');
    navigate('/login');
  };

  return (
    <>
      {/* Mobile Overlay */}
      {isOpen && (
        <div 
          className="fixed inset-0 bg-black/50 z-40 lg:hidden"
          onClick={onClose}
        />
      )}

      {/* Sidebar */}
      <aside className={`
        fixed top-0 right-0 h-full w-72 sidebar-gradient z-50 flex flex-col
        transition-transform duration-300 ease-in-out
        ${isOpen ? 'translate-x-0' : 'translate-x-full lg:translate-x-0'}
      `}>
        {/* Logo — opens the live storefront (where books are actually sold
            to customers) in a new tab, so the admin doesn't lose their
            place in the dashboard. */}
        <div className="flex items-center justify-between px-5 py-5 border-b border-white/10">
          <a
            href={STOREFRONT_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-3 hover:opacity-80 transition-opacity"
            title="فتح متجر دار الفتح"
          >
            <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center overflow-hidden flex-shrink-0">
              {logoUrl
                ? <img src={logoUrl} alt="شعار دار الفتح" className="w-full h-full object-cover" />
                : <BookIcon size={22} className="text-[#D4AF37]" />
              }
            </div>
            <div>
              <h1 className="text-white font-bold text-base leading-tight">دار الفتح</h1>
              <p className="text-blue-200 text-xs">لوحة التحكم</p>
            </div>
          </a>
          <button onClick={onClose} className="lg:hidden text-white/60 hover:text-white">
            <X size={20} />
          </button>
        </div>

        {/* Navigation: «الرئيسية» alone, then «متجري» (running the shop) and «إدارة المتجر» (everything else) */}
        <nav className="flex-1 overflow-y-auto px-3 py-4" aria-label="القائمة الرئيسية">
          {SECTIONS.map(({ group, items }) => (
            <div
              key={group?.id ?? 'top'}
              className={group ? 'mt-4 border-t border-white/10 pt-4' : ''}
              data-testid={group ? `nav-group-${group.id}` : 'nav-top'}
              role={group ? 'group' : undefined}
              aria-labelledby={group ? `nav-group-title-${group.id}` : undefined}
            >
              {group && (
                <p id={`nav-group-title-${group.id}`} className="mb-2 px-4 text-xs font-bold tracking-wider text-blue-100/70" data-testid="nav-group-title">
                  {group.label}
                </p>
              )}
              <ul className="space-y-0.5">
                {items.map((item) => {
                  const Icon = NAV_ICONS[item.id] ?? LayoutDashboard;
                  const isActive = isNavActive(location.pathname, item.path);
                  const needed = item.permission;
                  const unlocked = !needed || !!user?.isSystemOwner || !!user?.permissions?.[needed];
                  return (
                    <li key={item.id}>
                      <Link
                        to={item.path}
                        onClick={onClose}
                        className={`nav-item ${isActive ? 'nav-item-active' : 'nav-item-inactive'}`}
                      >
                        <Icon size={18} className={isActive ? 'text-white' : 'text-blue-200/70'} />
                        <span className="flex-1 text-sm">{item.label}</span>
                        {item.id === 'orders' && ordersAttention.total > 0 && (
                          <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-amber-400 text-[11px] font-bold text-gray-900 flex items-center justify-center" title={ordersAttention.title} data-testid="orders-badge">
                            {ordersAttention.total}
                          </span>
                        )}
                        {item.id === 'reviews' && pendingReviews > 0 && (
                          <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-amber-400 text-[11px] font-bold text-gray-900 flex items-center justify-center" title={[pendingBookReviews > 0 && `${pendingBookReviews} تعليق بانتظار المراجعة`, unreadExperience > 0 && `${unreadExperience} رد جديد على استبيان تقييم التجربة`].filter(Boolean).join(' · ')} data-testid="pending-reviews-badge">
                            {pendingReviews}
                          </span>
                        )}
                        <span
                          data-testid={`nav-lock-${item.id}`}
                          data-locked={unlocked ? 'false' : 'true'}
                          title={unlocked ? 'مفتوحة لحسابك' : 'مغلقة: لا تملك صلاحية دخولها'}
                          className={unlocked ? 'text-emerald-300' : 'text-red-300'}
                        >
                          {unlocked ? <LockOpen size={14} /> : <Lock size={14} />}
                        </span>
                        {item.requiresAdmin && (
                          <span className="badge-admin text-[10px] px-1.5 py-0.5">مشرف</span>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        {/* Logout */}
        <div className="px-3 py-4 border-t border-white/10">
          <button onClick={handleLogout} className="nav-item nav-item-inactive w-full text-red-400 hover:text-red-300 hover:bg-red-500/10">
            <LogOut size={18} />
            <span className="text-sm">تسجيل خروج</span>
          </button>
        </div>
      </aside>
    </>
  );
}
