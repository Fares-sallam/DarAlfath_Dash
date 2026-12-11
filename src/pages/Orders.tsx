import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import Layout from '@/components/layout/Layout';
import ReportDownloadButton from '@/components/reports/ReportDownloadButton';
import { WhatsAppButton } from '@/components/contact/ContactActions';
import { printOrderInvoice } from '@/lib/invoiceActions';
import { ROW_OPEN_CLASS, rowOpenProps } from '@/lib/rowOpen';
import { ORDERS_REPORT_GROUPS } from '@/lib/reports/reportColumns';
import { buildOrdersReport } from '@/lib/reports/builders/orders';
import { fmtDateOnlyIso } from '@/lib/reports/format';
import type { ReportOrder } from '@/lib/reports/data';
import { isEbookOrder, summarizeEbookOrders } from '@/lib/ebookOrders';
import OrderApprovals from '@/components/orders/OrderApprovals';
import OrderDetailsView from '@/components/orders/OrderDetailsView';
import { usePendingChangeRequestsCount } from '@/hooks/useOrderChangeRequests';
import {
  Search, Eye, Printer, Truck, X,
  Package, MapPin, Calendar, ChevronDown, Loader2,
  AlertCircle, RefreshCw, Hash, ChevronUp, Tablet, FileCheck2
} from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import {
  useOrders,
  type OrderFilters,
} from '@/hooks/useOrders';
import { useCountry } from '@/contexts/CountryContext';

/* ── Status config ── */
const ALL_STATUSES = ['جديد', 'قيد المراجعة', 'تم التأكيد', 'جاري الشحن', 'تم التوصيل', 'ملغي', 'مرتجع'] as const;

const statusConfig: Record<string, { cls: string; dot: string; ring: string }> = {
  'جديد':          { cls: 'bg-cyan-100 text-cyan-700',    dot: 'bg-cyan-500',    ring: 'ring-cyan-300' },
  'قيد المراجعة':  { cls: 'bg-yellow-100 text-yellow-700', dot: 'bg-yellow-500', ring: 'ring-yellow-300' },
  'تم التأكيد':    { cls: 'bg-blue-100 text-blue-700',    dot: 'bg-blue-500',    ring: 'ring-blue-300' },
  'جاري الشحن':    { cls: 'bg-indigo-100 text-indigo-700', dot: 'bg-indigo-500', ring: 'ring-indigo-300' },
  'تم التوصيل':    { cls: 'bg-green-100 text-green-700',  dot: 'bg-green-500',   ring: 'ring-green-300' },
  'ملغي':          { cls: 'bg-red-100 text-red-500',       dot: 'bg-red-500',     ring: 'ring-red-300' },
  'مرتجع':         { cls: 'bg-orange-100 text-orange-600', dot: 'bg-orange-500', ring: 'ring-orange-300' },
};

const paymentStatusConfig: Record<string, string> = {
  'مدفوع':  'bg-green-100 text-green-700',
  'معلق':   'bg-yellow-100 text-yellow-700',
  'مرتجع':  'bg-orange-100 text-orange-600',
  'فاشل':   'bg-red-100 text-red-500',
};

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('ar-EG', {
    year: 'numeric', month: 'short', day: 'numeric'
  });
}
function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString('ar-EG', {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
  });
}

/* ════════════════════════════════════════════════════════════ */
/* Main Page */
/* ════════════════════════════════════════════════════════════ */
export default function Orders() {
  const qc = useQueryClient();
  const { selectedCountry, currencySymbol } = useCountry();

  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState('الكل');
  const [filterPayStatus, setFilterPayStatus] = useState('الكل');
  // The e-book counter doubles as a filter (like the counters of the customers and coupons pages); the home's e-book card opens it on.
  const [searchParams, setSearchParams] = useSearchParams();
  // «موافقات الطلبات» (what customers ask to change in a confirmed order) is a view of this page: ?view=approvals
  const approvalsOpen = searchParams.get('view') === 'approvals';
  const { data: pendingApprovals = 0 } = usePendingChangeRequestsCount();
  const showApprovals = (open: boolean) => setSearchParams((prev) => {
    const next = new URLSearchParams(prev);
    if (open) next.set('view', 'approvals'); else next.delete('view');
    return next;
  });
  const [onlyEbooks, setOnlyEbooks] = useState(() => searchParams.get('ebook') === '1');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  // The order page is a view of this page, like the approvals: ?order=<id> (a link works, and Back closes it).
  const selectedOrderId = searchParams.get('order');
  const openOrder = (id: string) => setSearchParams((prev) => {
    const next = new URLSearchParams(prev);
    next.set('order', id);
    return next;
  });
  const closeOrder = () => setSearchParams((prev) => {
    const next = new URLSearchParams(prev);
    next.delete('order');
    return next;
  }, { replace: true });

  const [showFilters, setShowFilters] = useState(false);

  /* ── Quick period helpers ── */
  const applyPeriod = (p: 'اليوم' | 'أمس' | 'هذا الأسبوع' | 'هذا الشهر' | 'يوم محدد', specificDay?: string) => {
    const now = new Date();
    const fmt = (d: Date) => d.toISOString().slice(0, 10);
    if (p === 'اليوم') { setDateFrom(fmt(now)); setDateTo(fmt(now)); }
    else if (p === 'أمس') { const y = new Date(now); y.setDate(y.getDate() - 1); setDateFrom(fmt(y)); setDateTo(fmt(y)); }
    else if (p === 'هذا الأسبوع') {
      const start = new Date(now); start.setDate(now.getDate() - now.getDay());
      setDateFrom(fmt(start)); setDateTo(fmt(now));
    }
    else if (p === 'هذا الشهر') {
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      setDateFrom(fmt(start)); setDateTo(fmt(now));
    }
    else if (p === 'يوم محدد' && specificDay) { setDateFrom(specificDay); setDateTo(specificDay); }
  };
  const [specificDay, setSpecificDay] = useState('');
  const [showDayPicker, setShowDayPicker] = useState(false);

  const filters: OrderFilters = {
    status: filterStatus,
    paymentStatus: filterPayStatus,
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
  };

  const { data: orders = [], isLoading, isError } = useOrders(filters);

  const filtered = orders.filter((o) => {
    if (onlyEbooks && !isEbookOrder(o)) return false;
    if (!search) return true;
    const q = search.toLowerCase();

    return (
      o.id.toLowerCase().includes(q) ||
      (o.profiles?.full_name ?? '').toLowerCase().includes(q) ||
      (o.profiles?.phone ?? '').includes(q) ||
      (o.shipping_address?.phone ?? '').includes(q) ||
      (o.shipping_address?.city ?? '').toLowerCase().includes(q) ||
      (o.shipping_address?.governorate ?? '').toLowerCase().includes(q)
    );
  });

  // Cancelled/returned orders generated no real revenue — every other
  // revenue figure in the dashboard (Analytics, Home) already excludes
  // them; this card was the one place still summing every visible row,
  // so selecting "الكل" counted a voided order's price as a sale.
  const totalRevenue = filtered
    .filter((o) => o.status !== 'ملغي' && o.status !== 'مرتجع')
    .reduce((s, o) => s + o.total_price, 0);
  const delivered = filtered.filter((o) => o.status === 'تم التوصيل').length;
  const pending = filtered.filter((o) => ['جديد', 'قيد المراجعة', 'تم التأكيد'].includes(o.status)).length;
  const inTransit = filtered.filter((o) => o.status === 'جاري الشحن').length;

  const statusCounts = ALL_STATUSES.reduce((acc, s) => {
    acc[s] = orders.filter((o) => o.status === s).length;
    return acc;
  }, {} as Record<string, number>);

  const currency = orders[0]?.countries?.currency_symbol ?? currencySymbol ?? 'ج.م';

  // E-book orders among the loaded ones (any status, so the click shows exactly this many rows); the money leaves out cancelled/returned.
  const ebookOrdersCount = orders.filter(isEbookOrder).length;
  const ebookRevenue = summarizeEbookOrders(orders).revenueTotal;

  // The report takes its dates from its own period picker; these are the rest of the page's filters.
  const ordersFiltersActive = filterStatus !== 'الكل' || filterPayStatus !== 'الكل' || !!search || onlyEbooks;
  const ordersFiltersLabel = [
    filterStatus !== 'الكل' && `الحالة: ${filterStatus}`,
    filterPayStatus !== 'الكل' && `الدفع: ${filterPayStatus}`,
    onlyEbooks && 'كتب إلكترونية فقط',
    search && `بحث: ${search}`,
  ].filter(Boolean).join(' · ');
  const matchesOrderFilters = (o: ReportOrder) => {
    if (filterStatus !== 'الكل' && o.status !== filterStatus) return false;
    if (filterPayStatus !== 'الكل' && o.payment_status !== filterPayStatus) return false;
    if (onlyEbooks && !isEbookOrder(o)) return false;
    if (!search) return true;
    const q = search.toLowerCase();
    return (
      o.id.toLowerCase().includes(q) ||
      (o.profiles?.full_name ?? '').toLowerCase().includes(q) ||
      (o.profiles?.phone ?? '').includes(q) ||
      (o.shipping_address?.phone ?? '').includes(q) ||
      (o.shipping_address?.city ?? '').toLowerCase().includes(q) ||
      (o.shipping_address?.governorate ?? '').toLowerCase().includes(q)
    );
  };

  if (approvalsOpen) {
    return (
      <Layout>
        <OrderApprovals onBack={() => showApprovals(false)} />
      </Layout>
    );
  }

  if (selectedOrderId) {
    return (
      <Layout>
        <OrderDetailsView key={selectedOrderId} orderId={selectedOrderId} onClose={closeOrder} />
      </Layout>
    );
  }

  return (
    <Layout>
      <div className="fade-in">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
          <div>
            <h1 className="section-title">إدارة الطلبات</h1>
            <p className="section-subtitle">
              متابعة الطلبات وحالاتها وتفاصيلها — {selectedCountry?.name ? `طلبات ${selectedCountry.name}` : 'بيانات حقيقية من Supabase'}
            </p>
            <div className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1 rounded-xl bg-blue-50 text-blue-700">
              <MapPin size={12} />
              {selectedCountry?.name ?? 'كل الدول'} · {currency}
            </div>
          </div>

          <div className="flex gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => showApprovals(true)}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-xl border text-sm font-semibold transition-colors ${
                pendingApprovals > 0
                  ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                  : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
              }`}
              data-testid="approvals-button"
            >
              <FileCheck2 size={16} />
              موافقات الطلبات
              {pendingApprovals > 0 && (
                <span
                  className="min-w-[20px] h-5 px-1.5 rounded-full bg-amber-400 text-[11px] font-bold text-gray-900 flex items-center justify-center"
                  title={`${pendingApprovals} طلب تعديل بانتظار ردّك`}
                  data-testid="approvals-button-badge"
                >
                  {pendingApprovals}
                </span>
              )}
            </button>

            <button
              onClick={() => { qc.invalidateQueries({ queryKey: ['orders'] }); toast.info('جارٍ التحديث...'); }}
              className="p-2.5 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-gray-500 transition-colors"
              title="تحديث"
            >
              <RefreshCw size={16} />
            </button>

            <ReportDownloadButton
              title="تقرير الطلبات"
              columnGroups={ORDERS_REPORT_GROUPS}
              columnsKey="orders"
              periodHint="كل الطلبات المسجلة خلال الفترة بتفاصيلها، مع ملخص الحالات وطرق الدفع."
              defaultPeriod={
                dateFrom
                  ? { preset: 'custom', from: dateFrom, to: dateTo || fmtDateOnlyIso(new Date()) }
                  : { preset: 'thisMonth' }
              }
              filters={{ active: ordersFiltersActive, label: ordersFiltersLabel }}
              build={({ period, generatedAt, applyFilters }) =>
                buildOrdersReport(
                  { period, generatedAt, country: selectedCountry, currencySymbol: currency },
                  applyFilters ? { predicate: matchesOrderFilters, filtersLabel: ordersFiltersLabel } : {}
                )
              }
            />
          </div>
        </div>

        <div className="flex gap-2 overflow-x-auto pb-2 mb-5 flex-nowrap">
          <button
            onClick={() => setFilterStatus('الكل')}
            className={`flex-shrink-0 px-4 py-2 rounded-xl text-sm font-semibold transition-colors ${
              filterStatus === 'الكل'
                ? 'bg-blue-700 text-white'
                : 'bg-white text-gray-600 hover:bg-gray-100 shadow-sm'
            }`}
          >
            الكل ({orders.length})
          </button>

          {ALL_STATUSES.map((s) => {
            const cfg = statusConfig[s];
            const count = statusCounts[s] || 0;

            return (
              <button
                key={s}
                onClick={() => setFilterStatus(s)}
                className={`flex-shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold transition-all ${
                  filterStatus === s
                    ? `${cfg.cls} ring-2 ${cfg.ring}`
                    : 'bg-white text-gray-600 hover:bg-gray-100 shadow-sm'
                }`}
              >
                <span className={`w-2 h-2 rounded-full ${cfg.dot}`} />
                {s}
                {count > 0 && <span className="font-bold">({count})</span>}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-2 md:grid-cols-5 gap-4 mb-6">
          {[
            { label: 'إجمالي الطلبات', value: isLoading ? '—' : filtered.length.toLocaleString(), color: 'text-blue-700', bg: 'bg-blue-50' },
            { label: 'تم التوصيل', value: isLoading ? '—' : delivered.toLocaleString(), color: 'text-green-700', bg: 'bg-green-50' },
            { label: 'قيد الانتظار', value: isLoading ? '—' : pending.toLocaleString(), color: 'text-amber-700', bg: 'bg-amber-50' },
            { label: 'إجمالي المبيعات', value: isLoading ? '—' : `${totalRevenue.toLocaleString()} ${currency}`, color: 'text-indigo-700', bg: 'bg-indigo-50' },
          ].map((s, i) => (
            <div key={i} className={`${s.bg} rounded-2xl p-4 text-center`}>
              {isLoading ? (
                <div className="h-7 bg-white/50 rounded-lg animate-pulse mx-auto w-16 mb-1" />
              ) : (
                <p className={`text-xl font-bold ${s.color}`}>{s.value}</p>
              )}
              <p className="text-xs text-gray-500 mt-1">{s.label}</p>
            </div>
          ))}

          <button
            type="button"
            aria-pressed={onlyEbooks}
            onClick={() => setOnlyEbooks((on) => !on)}
            data-testid="ebook-orders-card"
            className={`col-span-2 md:col-span-1 bg-teal-50 rounded-2xl p-4 text-center transition-all hover:shadow-md ${onlyEbooks ? 'ring-2 ring-teal-400' : ''}`}
          >
            {isLoading ? (
              <div className="h-7 bg-white/50 rounded-lg animate-pulse mx-auto w-16 mb-1" />
            ) : (
              <p className="text-xl font-bold text-teal-700" data-testid="ebook-orders-count" data-value={ebookOrdersCount}>
                {ebookOrdersCount.toLocaleString()}
              </p>
            )}
            <p className="text-xs text-gray-500 mt-1 flex items-center justify-center gap-1">
              <Tablet size={12} className="text-teal-600" /> طلبات الكتب الإلكترونية
            </p>
            {!isLoading && ebookOrdersCount > 0 && (
              <p className="text-[11px] text-teal-700/80 mt-0.5" data-testid="ebook-orders-revenue">
                {ebookRevenue.toLocaleString()} {currency}
              </p>
            )}
          </button>
        </div>

        <div className="bg-white rounded-2xl p-4 shadow-sm mb-4">
          <div className="flex flex-col md:flex-row gap-3">
            <div className="relative flex-1">
              <input
                type="text"
                placeholder="ابحث برقم الطلب، اسم العميل، الهاتف، المحافظة..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="input-field pr-10"
              />
              <Search size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400" />
            </div>

            <select
              value={filterPayStatus}
              onChange={(e) => setFilterPayStatus(e.target.value)}
              className="input-field md:w-40"
            >
              <option value="الكل">كل حالات الدفع</option>
              <option>مدفوع</option>
              <option>معلق</option>
              <option>مرتجع</option>
              <option>فاشل</option>
            </select>

            <button
              onClick={() => setShowFilters((f) => !f)}
              className="btn-secondary flex items-center gap-1.5 text-sm flex-shrink-0"
            >
              <Calendar size={14} />
              فلتر التاريخ
              {showFilters ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>
          </div>

          {showFilters && (
            <div className="mt-3 pt-3 border-t border-gray-100 space-y-3">
              {/* Quick period buttons */}
              <div className="flex flex-wrap gap-2">
                {(['اليوم', 'أمس', 'هذا الأسبوع', 'هذا الشهر'] as const).map((p) => (
                  <button
                    key={p}
                    onClick={() => applyPeriod(p)}
                    className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-gray-100 text-gray-700 hover:bg-blue-50 hover:text-blue-700 transition-colors"
                  >
                    {p}
                  </button>
                ))}
                <button
                  onClick={() => setShowDayPicker((v) => !v)}
                  className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-gray-100 text-gray-700 hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center gap-1"
                >
                  <Calendar size={11} /> يوم محدد
                </button>
                {showDayPicker && (
                  <input
                    type="date"
                    value={specificDay}
                    onChange={(e) => { setSpecificDay(e.target.value); applyPeriod('يوم محدد', e.target.value); }}
                    className="input-field text-xs py-1 h-auto w-36"
                  />
                )}
              </div>

              {/* Date range inputs */}
              <div className="flex flex-col md:flex-row gap-3">
                <div className="flex-1">
                  <label className="block text-xs font-semibold text-gray-600 mb-1">من تاريخ</label>
                  <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="input-field" />
                </div>
                <div className="flex-1">
                  <label className="block text-xs font-semibold text-gray-600 mb-1">إلى تاريخ</label>
                  <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="input-field" />
                </div>
                <button
                  onClick={() => { setDateFrom(''); setDateTo(''); setSpecificDay(''); setShowDayPicker(false); }}
                  className="btn-secondary text-sm self-end flex-shrink-0 flex items-center gap-1.5"
                >
                  <X size={13} /> إعادة تعيين
                </button>
              </div>
            </div>
          )}
        </div>

        {isLoading && (
          <div className="flex items-center justify-center py-20 gap-3 text-gray-400">
            <Loader2 size={26} className="animate-spin" />
            <span>جارٍ تحميل الطلبات...</span>
          </div>
        )}

        {isError && (
          <div className="flex flex-col items-center justify-center py-20 gap-3 text-red-400">
            <AlertCircle size={32} />
            <span>تعذّر تحميل الطلبات</span>
          </div>
        )}

        {!isLoading && !isError && (
          <div className="bg-white rounded-2xl shadow-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between flex-wrap gap-2">
              <p className="text-sm text-gray-500">{filtered.length} طلب</p>
              {inTransit > 0 && (
                <span className="flex items-center gap-1.5 text-xs font-semibold text-indigo-600 bg-indigo-50 px-3 py-1.5 rounded-xl">
                  <Truck size={12} />
                  {inTransit} طلب جاري الشحن
                </span>
              )}
            </div>

            {filtered.length === 0 ? (
              <div className="text-center py-16 text-gray-400">
                <Package size={40} className="text-gray-200 mx-auto mb-3" />
                <p className="font-semibold text-gray-500">لا توجد طلبات</p>
                <p className="text-sm mt-1">لم يسجل أي طلب لهذه الدولة بعد</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="table-header">
                      <th className="text-right px-4 py-3 font-semibold">رقم الطلب</th>
                      <th className="text-right px-4 py-3 font-semibold">العميل</th>
                      <th className="text-right px-4 py-3 font-semibold">العنوان</th>
                      <th className="text-right px-4 py-3 font-semibold">المنتجات</th>
                      <th className="text-right px-4 py-3 font-semibold">الإجمالي</th>
                      <th className="text-right px-4 py-3 font-semibold">الدفع</th>
                      <th className="text-right px-4 py-3 font-semibold">الشحن</th>
                      <th className="text-right px-4 py-3 font-semibold">الحالة</th>
                      <th className="text-right px-4 py-3 font-semibold">التاريخ</th>
                      <th className="text-right px-4 py-3 font-semibold">إجراء</th>
                    </tr>
                  </thead>

                  <tbody>
                    {filtered.map((order) => {
                      const sc = statusConfig[order.status] ?? statusConfig['جديد'];
                      const psc = paymentStatusConfig[order.payment_status] ?? 'bg-gray-100 text-gray-500';
                      const customerName = order.profiles?.full_name ?? order.shipping_address?.name ?? 'زائر';
                      const customerPhone = order.shipping_address?.phone ?? order.profiles?.phone ?? '';
                      const location = [order.shipping_address?.governorate, order.shipping_address?.city]
                        .filter(Boolean)
                        .join(' — ');

                      return (
                        <tr
                          key={order.id}
                          className={`table-row ${ROW_OPEN_CLASS}`}
                          {...rowOpenProps(() => openOrder(order.id))}
                          data-testid="order-row"
                        >
                          <td className="px-4 py-3">
                            <span className="text-sm font-bold text-blue-700 font-mono">{order.id}</span>
                            {isEbookOrder(order) && (
                              <span
                                className="ms-2 text-[10px] font-bold px-1.5 py-0.5 rounded bg-teal-50 text-teal-700 align-middle"
                                data-testid="ebook-chip"
                                title={order.notes?.startsWith('شراء عبر') ? order.notes : 'يحتوي على كتاب إلكتروني'}
                              >
                                إلكتروني
                              </span>
                            )}
                            {order.customer_edited_at && (
                              <span
                                className="ms-2 text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 align-middle"
                                data-testid="edited-chip"
                                title={`العميل عدّل الطلب بنفسه ${formatDateTime(order.customer_edited_at)}`}
                              >
                                عدّله العميل
                              </span>
                            )}
                          </td>

                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              {order.profiles?.avatar_url ? (
                                <img
                                  src={order.profiles.avatar_url}
                                  alt={customerName}
                                  className="w-8 h-8 rounded-full flex-shrink-0 object-cover"
                                />
                              ) : (
                                <div className="w-8 h-8 rounded-full bg-blue-100 flex items-center justify-center flex-shrink-0">
                                  <span className="text-blue-700 text-xs font-bold">{customerName.charAt(0)}</span>
                                </div>
                              )}

                              <div className="min-w-0">
                                <p className="text-sm font-semibold text-gray-800 truncate flex items-center gap-1.5">
                                  {customerName}
                                  {!order.user_id && (
                                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 flex-shrink-0" title="طلب من غير حساب">زائر</span>
                                  )}
                                </p>
                                {customerPhone && (
                                  <p className="text-xs text-gray-400" dir="ltr">{customerPhone}</p>
                                )}
                              </div>
                            </div>
                          </td>

                          <td className="px-4 py-3 text-sm text-gray-500">
                            {location ? (
                              <span className="flex items-center gap-1">
                                <MapPin size={11} className="flex-shrink-0 text-gray-400" />
                                {location}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>

                          <td className="px-4 py-3 text-sm text-gray-500 max-w-[240px]">
                            {(() => {
                              const items = order.order_items ?? [];
                              if (items.length === 0) {
                                return <span className="text-xs text-gray-300">—</span>;
                              }
                              const units = items.reduce((s, it) => s + (it.quantity ?? 0), 0);
                              return (
                                <button
                                  onClick={() => openOrder(order.id)}
                                  className="text-right w-full group"
                                  title="عرض تفاصيل الطلب"
                                >
                                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-700 bg-indigo-50 rounded-lg px-1.5 py-0.5 mb-1">
                                    <Package size={10} />
                                    {items.length} كتاب · {units} نسخة
                                  </span>
                                  <ul className="space-y-0.5">
                                    {items.slice(0, 3).map((it) => (
                                      <li
                                        key={it.id}
                                        className="text-xs text-gray-600 truncate group-hover:text-blue-700"
                                      >
                                        {it.products?.title ?? 'كتاب محذوف'}
                                        {it.quantity > 1 && (
                                          <span className="text-gray-400"> ×{it.quantity}</span>
                                        )}
                                      </li>
                                    ))}
                                    {items.length > 3 && (
                                      <li className="text-[11px] text-blue-600 font-semibold">
                                        + {items.length - 3} أخرى
                                      </li>
                                    )}
                                  </ul>
                                </button>
                              );
                            })()}
                          </td>

                          <td className="px-4 py-3">
                            <p className="text-sm font-bold text-gray-800">
                              {order.total_price.toLocaleString()} {order.countries?.currency_symbol ?? currency}
                            </p>
                            {order.discount_amount > 0 && (
                              <p className="text-xs text-red-400">خصم: {order.discount_amount.toLocaleString()}</p>
                            )}
                          </td>

                          <td className="px-4 py-3">
                            <div className="space-y-1">
                              <span className="text-xs text-gray-500 block truncate max-w-[100px]">
                                {order.payment_methods?.method_name ?? '—'}
                              </span>
                              <span className={`status-badge text-xs ${psc}`}>
                                {order.payment_status}
                              </span>
                            </div>
                          </td>

                          <td className="px-4 py-3">
                            <div className="text-xs">
                              <p className="text-gray-600 font-semibold">{order.shipping_companies?.company_name ?? '—'}</p>
                              {order.tracking_number && (
                                <p className="text-indigo-600 font-mono flex items-center gap-0.5 mt-0.5">
                                  <Hash size={9} />
                                  {order.tracking_number}
                                </p>
                              )}
                            </div>
                          </td>

                          <td className="px-4 py-3">
                            <div className="flex items-center gap-1.5">
                              <span className={`w-2 h-2 rounded-full flex-shrink-0 ${sc.dot}`} />
                              <span className={`status-badge text-xs ${sc.cls}`}>{order.status}</span>
                            </div>
                          </td>

                          <td className="px-4 py-3 text-xs text-gray-400">{formatDate(order.created_at)}</td>

                          <td className="px-4 py-3">
                            <div className="flex items-center gap-1">
                              <button
                                onClick={() => openOrder(order.id)}
                                className="p-1.5 rounded-lg hover:bg-blue-50 text-blue-600"
                                title="عرض التفاصيل"
                              >
                                <Eye size={14} />
                              </button>

                              <WhatsAppButton
                                phone={order.shipping_address?.phone ?? order.profiles?.phone}
                                name={customerName}
                                countryName={order.countries?.name}
                                text={`مرحبًا ${customerName}، معاك دار الفتح بخصوص طلبك رقم ${order.id}.`}
                              />

                              <button
                                onClick={() => void printOrderInvoice(order.id)}
                                className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-500"
                                title="طباعة الفاتورة"
                                aria-label={`طباعة فاتورة الطلب ${order.id}`}
                                data-testid="order-row-print"
                              >
                                <Printer size={14} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

    </Layout>
  );
}