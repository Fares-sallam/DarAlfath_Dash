import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient, useIsFetching } from '@tanstack/react-query';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  AlertCircle, Archive, Banknote, BookOpen, Calendar, Clock, DollarSign, Globe2, Hourglass, Info, Package, Percent, RefreshCw, ShoppingCart, TrendingUp, Users, XCircle,
} from 'lucide-react';
import Layout from '@/components/layout/Layout';
import ReportDownloadButton from '@/components/reports/ReportDownloadButton';
import { BLUE, GREEN, Nothing, Panel, PlaceBars, PointTip, Segmented, Slices, StatCard, Waiting, type SliceRow } from '@/components/analytics/parts';
import { useCountry } from '@/contexts/CountryContext';
import { useAccounts, useAnalyticsOrders, useStock } from '@/hooks/useAnalytics';
import {
  STAGNANT_DAYS, booksOf, change, customersOf, orderTimes, paymentsOf, restockOf, stagnantOf, statusesOf, summarize, trendOf, turnoverOf, upTo, type Slice,
} from '@/lib/analytics/metrics';
import { PERIODS, defaultInputs, isoDay, resolveRange, type Period, type PeriodInputs } from '@/lib/analytics/period';
import { regionsOf } from '@/lib/analytics/regions';
import { cash, copiesWord, count, ordersWord, percent } from '@/lib/analytics/words';
import { STORE_PURCHASE_LABEL } from '@/lib/reports/data';
import { ANALYTICS_REPORT_GROUPS } from '@/lib/reports/reportColumns';
import { buildAnalyticsReport } from '@/lib/reports/builders/analytics';
import type { PeriodSelection } from '@/lib/reports/period';

const STATUS_COLORS: Record<string, string> = {
  'جديد': '#0891B2', 'قيد المراجعة': '#D97706', 'قيد المعالجة': '#CA8A04', 'تم التأكيد': '#2563EB', 'جاري الشحن': '#7C3AED', 'تم التوصيل': '#16A34A', 'ملغي': '#DC2626', 'مرتجع': '#9A3412',
};
const PAYMENT_COLORS = ['#1D4ED8', '#D97706', '#059669', '#7C3AED', '#DB2777'];
const OTHER_COLOR = '#6B7280';

/** A payment method keeps its colour whatever the period: the colour goes by the name, not by the rank. */
const colouredPayments = (slices: readonly Slice[]): SliceRow[] => {
  const names = slices.map((s) => s.name).sort((a, b) => a.localeCompare(b, 'ar'));
  return slices.map((s) => ({ ...s, color: PAYMENT_COLORS[names.indexOf(s.name)] ?? OTHER_COLOR }));
};

const axis = { tick: { fontSize: 11, fill: '#6b7280' }, axisLine: false, tickLine: false } as const;
const shortNumber = (v: number) => (Math.abs(v) >= 1000 ? `${Number((v / 1000).toFixed(1))}K` : count(v));

const Cover = ({ src }: { src: string | null }) =>
  src ? (
    <img src={src} alt="" loading="lazy" className="w-8 h-11 rounded-lg object-cover flex-shrink-0" />
  ) : (
    <span className="w-8 h-11 rounded-lg bg-gray-100 flex items-center justify-center flex-shrink-0"><BookOpen size={12} className="text-gray-300" /></span>
  );

export default function Analytics() {
  const qc = useQueryClient();
  const { selectedCountry, currencySymbol } = useCountry();
  const currency = currencySymbol || 'ج.م';

  const [now, setNow] = useState(() => new Date());
  const [period, setPeriod] = useState<Period>('هذا الشهر');
  const [inputs, setInputs] = useState<PeriodInputs>(() => defaultInputs(new Date()));
  const [booksBy, setBooksBy] = useState<'units' | 'revenue'>('units');
  const [timesBy, setTimesBy] = useState<'days' | 'hours'>('days');

  // a page left open overnight must not keep calling yesterday «اليوم»
  useEffect(() => {
    const check = () => setNow((old) => (document.visibilityState === 'visible' && isoDay(old) !== isoDay(new Date()) ? new Date() : old));
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, []);

  const range = useMemo(() => resolveRange(period, inputs, now), [period, inputs, now]);
  const { orders, isLoading, isError, isFetched } = useAnalyticsOrders(range.from, range.to, !range.error);
  const before = useAnalyticsOrders(range.previous?.from ?? null, range.previous?.to ?? null, !range.error && !!range.previous);
  const accounts = useAccounts();
  const stock = useStock(now);
  const refreshing = useIsFetching({ queryKey: ['analytics'] }) + useIsFetching({ queryKey: ['inventory'] }) > 0;

  const loading = !range.error && !isError && (isLoading || !isFetched);
  const customersLoading = loading || accounts.isLoading;

  const summary = useMemo(() => summarize(orders), [orders]);
  const earlier = useMemo(
    () => (range.previous && before.isSuccess ? summarize(upTo(before.orders, range.previous.cutoff)) : null),
    [range.previous, before.isSuccess, before.orders],
  );
  const trend = useMemo(() => trendOf(orders, range, now), [orders, range, now]);
  const books = useMemo(() => booksOf(orders, booksBy).slice(0, 10), [orders, booksBy]);
  const statuses = useMemo(() => statusesOf(orders).map((s) => ({ ...s, color: STATUS_COLORS[s.name] ?? OTHER_COLOR })), [orders]);
  const payments = useMemo(() => colouredPayments(paymentsOf(orders)), [orders]);
  const regions = useMemo(() => regionsOf(orders.filter((o) => o.status !== 'ملغي' && o.status !== 'مرتجع')), [orders]);
  const customers = useMemo(() => customersOf(orders, accounts.data ?? []), [orders, accounts.data]);
  const times = useMemo(() => orderTimes(orders), [orders]);
  const moved = useMemo(() => turnoverOf(orders, stock.rows).slice(0, 8), [orders, stock.rows]);
  const restock = useMemo(() => restockOf(stock.rows), [stock.rows]);
  const stagnant = useMemo(() => stagnantOf(stock.rows, stock.recentOrders, now), [stock.rows, stock.recentOrders, now]);

  const guests = customers.filter((c) => c.isGuest).length;
  const vs = (current: number, key: 'revenue' | 'profit' | 'orders' | 'averageOrder' | 'units' | 'collected' | 'voidOrders') => change(current, earlier?.[key]);

  const refresh = () => {
    setNow(new Date());
    void qc.invalidateQueries({ queryKey: ['analytics'] });
    void qc.invalidateQueries({ queryKey: ['inventory'] });
  };

  // The download panel opens on the same period the page is showing.
  const reportPeriod = useMemo<PeriodSelection>(() => {
    if (range.error) return { preset: 'thisMonth' };
    switch (period) {
      case 'اليوم': return { preset: 'today' };
      case 'أمس': return { preset: 'yesterday' };
      case 'هذا الشهر': return { preset: 'thisMonth' };
      case 'الشهر الماضي': return { preset: 'lastMonth' };
      case 'هذا العام': return { preset: 'thisYear' };
      case 'كل الفترات': return { preset: 'all' };
      default: return { preset: 'custom', from: isoDay(range.from!), to: isoDay(range.to!) };
    }
  }, [period, range]);

  const set = (key: keyof PeriodInputs) => (e: React.ChangeEvent<HTMLInputElement>) => setInputs((v) => ({ ...v, [key]: e.target.value }));
  const picker = 'input-field text-sm py-1.5 h-auto w-40';

  /** Every card of the period: waiting, empty, or its content */
  const body = (empty: boolean, height: number, content: () => React.ReactNode, text?: string, hint?: string) =>
    loading ? <Waiting height={height} /> : empty ? <Nothing text={text} hint={hint} /> : content();

  return (
    <Layout>
      <div className="fade-in">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 mb-6">
          <div>
            <h1 className="section-title">لوحة التحليلات الكاملة</h1>
            <p className="section-subtitle">كل الأرقام من الطلبات الفعلية، وبتتغير مع الفترة اللي تختارها</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1 rounded-xl bg-blue-50 text-blue-700">
                <Globe2 size={12} /> {selectedCountry?.name ?? 'كل الدول'}
              </span>
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1 rounded-xl bg-gray-100 text-gray-600">العملة الحالية: {currency}</span>
            </div>
            {!selectedCountry && <p className="text-xs text-gray-500 mt-2">المبالغ هنا مجموعة من كل الدول زي ما هي، كل دولة بعملتها. اختار دولة واحدة عشان الأرقام المالية تبقى دقيقة.</p>}
          </div>

          <div className="flex gap-2 flex-wrap items-center">
            <button type="button" onClick={refresh} disabled={refreshing} className="btn-secondary flex items-center gap-1.5 text-sm disabled:opacity-60">
              <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} /> {refreshing ? 'بيتحدّث...' : 'تحديث'}
            </button>
            <ReportDownloadButton
              title="تقرير التحليلات والأداء"
              columnGroups={ANALYTICS_REPORT_GROUPS}
              columnsKey="analytics"
              periodHint="الإيرادات والأرباح والكتب الأكثر مبيعًا والمحافظات والمدن والعملاء وطرق الدفع خلال الفترة المختارة."
              defaultPeriod={reportPeriod}
              build={({ period: chosen, generatedAt }) => buildAnalyticsReport({ period: chosen, generatedAt, country: selectedCountry, currencySymbol: currency })}
            />
          </div>
        </div>

        {/* ── Period ── */}
        <div className="bg-white rounded-2xl p-4 shadow-sm mb-6">
          <div className="flex flex-wrap gap-2 items-center">
            <Calendar size={16} className="text-gray-400 ml-1" aria-hidden />
            {PERIODS.map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={period === p}
                onClick={() => setPeriod(p)}
                className={`px-4 py-2 rounded-xl text-sm font-semibold transition-colors ${period === p ? 'bg-blue-700 text-white' : 'text-gray-600 hover:bg-gray-100'}`}
              >
                {p}
              </button>
            ))}
            {period === 'يوم محدد' && <input type="date" aria-label="اليوم" value={inputs.day} max={isoDay(now)} onChange={set('day')} className={picker} />}
            {period === 'شهر محدد' && <input type="month" aria-label="الشهر" value={inputs.month} max={isoDay(now).slice(0, 7)} onChange={set('month')} className={picker} />}
            {period === 'مخصص' && (
              <span className="flex items-center gap-2 flex-wrap">
                <input type="date" aria-label="من تاريخ" value={inputs.from} onChange={set('from')} className={picker} />
                <span className="text-gray-500 text-sm">إلى</span>
                <input type="date" aria-label="إلى تاريخ" value={inputs.to} onChange={set('to')} className={picker} />
              </span>
            )}
          </div>
          {range.error ? (
            <p role="alert" data-testid="period-error" className="mt-3 text-sm font-semibold text-red-600 flex items-center gap-1.5"><AlertCircle size={14} /> {range.error}</p>
          ) : (
            <p data-testid="period-label" className="mt-3 text-xs text-gray-500">
              الفترة: <b className="text-gray-700">{range.label}</b>
              {range.previous && <> · النسب اللي جنب الأرقام مقارنة بـ {range.previous.label}</>}
            </p>
          )}
        </div>

        {isError && (
          <div role="alert" className="bg-red-50 text-red-700 rounded-2xl p-4 mb-6 text-sm flex items-center justify-between gap-3 flex-wrap">
            <span className="flex items-center gap-2"><AlertCircle size={16} /> الطلبات ماتحمّلتش، فالأرقام تحت مش صحيحة. اتأكد من الإنترنت وجرّب تاني.</span>
            <button type="button" onClick={refresh} className="font-bold underline">جرّب تاني</button>
          </div>
        )}

        {!range.error && !isError && (
          <>
            {/* ── Numbers ── */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-4 mb-6">
              <StatCard testId="stat-revenue" label="إجمالي الإيرادات" value={cash(summary.revenue, currency)} loading={loading} delta={vs(summary.revenue, 'revenue')}
                sub={summary.revenue > summary.sales ? `كتب ${cash(summary.sales, currency)}، شحن ورسوم ${cash(summary.revenue - summary.sales, currency)}` : 'اللي العملاء دفعوه أو هيدفعوه'}
                icon={<DollarSign size={20} className="text-blue-700" />} color="bg-blue-50" />
              <StatCard testId="stat-profit" label="صافي الربح" value={cash(summary.profit, currency)} loading={loading} delta={vs(summary.profit, 'profit')}
                sub={`بعد تكلفة الكتب ${cash(summary.cost, currency)}، ومن غير الشحن`}
                icon={<TrendingUp size={20} className="text-green-700" />} color="bg-green-50" />
              <StatCard testId="stat-margin" label="هامش الربح" value={percent(summary.margin)} loading={loading} sub="الربح من مبيعات الكتب"
                icon={<Percent size={20} className="text-amber-600" />} color="bg-amber-50" />
              <StatCard testId="stat-orders" label="إجمالي الطلبات" value={count(summary.orders)} loading={loading} delta={vs(summary.orders, 'orders')}
                sub="من غير الملغي والمرتجع" icon={<ShoppingCart size={20} className="text-indigo-600" />} color="bg-indigo-50" />
              <StatCard testId="stat-average" label="متوسط قيمة الطلب" value={cash(summary.averageOrder, currency)} loading={loading} delta={vs(summary.averageOrder, 'averageOrder')}
                icon={<Package size={20} className="text-purple-600" />} color="bg-purple-50" />
              <StatCard testId="stat-units" label="النسخ المباعة" value={count(summary.units)} loading={loading} delta={vs(summary.units, 'units')}
                icon={<BookOpen size={20} className="text-blue-700" />} color="bg-blue-50" />
              <StatCard testId="stat-collected" label="اتحصّل فعلًا" value={cash(summary.collected, currency)} loading={loading} delta={vs(summary.collected, 'collected')}
                sub={summary.revenue > 0 ? `${percent((summary.collected / summary.revenue) * 100)} من الإيرادات` : undefined}
                icon={<Banknote size={20} className="text-green-700" />} color="bg-green-50" />
              <StatCard testId="stat-outstanding" label="لسه ماتحصّلش" value={cash(summary.outstanding, currency)} loading={loading}
                sub="طلبات دفعها لسه معلق" icon={<Hourglass size={20} className="text-amber-600" />} color="bg-amber-50" />
              <StatCard testId="stat-customers" label="المشترين" value={count(customers.length)} loading={customersLoading}
                sub={guests > 0 ? `منهم من غير حساب: ${count(guests)}` : 'كلهم عندهم حساب'}
                icon={<Users size={20} className="text-indigo-600" />} color="bg-indigo-50" />
              <StatCard testId="stat-void" label="ملغي ومرتجع" value={count(summary.voidOrders)} loading={loading} delta={vs(summary.voidOrders, 'voidOrders')} better="down"
                sub={summary.voidOrders > 0 ? `${percent(summary.voidRate)} من كل الطلبات، بقيمة ${cash(summary.voidValue, currency)}` : undefined}
                icon={<XCircle size={20} className="text-red-600" />} color="bg-red-50" />
            </div>

            {!loading && summary.unknownCostUnits > 0 && (
              <div data-testid="unknown-cost" className="bg-amber-50 text-amber-900 rounded-2xl p-4 mb-6 text-sm flex items-start gap-2">
                <Info size={16} className="mt-0.5 flex-shrink-0" />
                <p>
                  الربح الظاهر أعلى من الحقيقي: اتباع {copiesWord(summary.unknownCostUnits)} بقيمة {cash(summary.unknownCostSales, currency)} وتكلفتهم مش متسجلة
                  {summary.unknownCostTitles.length > 0 && <> ({summary.unknownCostTitles.slice(0, 3).join('، ')}{summary.unknownCostTitles.length > 3 ? ` و${count(summary.unknownCostTitles.length - 3)} كمان` : ''})</>}.{' '}
                  <Link to="/books" className="font-bold underline">سجّل سعر التكلفة من إدارة الكتب</Link>
                </p>
              </div>
            )}

            {/* ── Over time ── */}
            <Panel title="الإيرادات والأرباح" hint={`${range.label} · ${currency}`} className="mb-6" testId="trend">
              {body(summary.orders === 0, 260, () => (
                <div dir="ltr">
                  <ResponsiveContainer width="100%" height={260}>
                    <AreaChart data={trend.points} margin={{ top: 5, right: 10, bottom: 0, left: 0 }}>
                      <CartesianGrid stroke="#f0f0f0" vertical={false} />
                      <XAxis dataKey="label" {...axis} minTickGap={16} />
                      <YAxis {...axis} width={48} tickFormatter={shortNumber} />
                      <Tooltip content={<PointTip lines={[
                        { key: 'revenue', name: 'الإيرادات', color: BLUE, text: (v) => cash(v, currency, true) },
                        { key: 'profit', name: 'صافي الربح', color: GREEN, text: (v) => cash(v, currency, true) },
                        { key: 'orders', name: 'الطلبات', text: count },
                      ]} />} />
                      <Legend wrapperStyle={{ fontSize: 13 }} formatter={(v) => <span style={{ color: '#374151' }}>{v}</span>} />
                      <Area type="linear" dataKey="revenue" name="الإيرادات" stroke={BLUE} fill={BLUE} fillOpacity={0.1} strokeWidth={2} dot={trend.points.length === 1} isAnimationActive={false} />
                      <Area type="linear" dataKey="profit" name="صافي الربح" stroke={GREEN} fill={GREEN} fillOpacity={0.1} strokeWidth={2} dot={trend.points.length === 1} isAnimationActive={false} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              ), 'مفيش مبيعات في الفترة دي')}
            </Panel>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
              <Panel title="عدد الطلبات" hint={range.label}>
                {body(summary.orders === 0, 220, () => (
                  <div dir="ltr">
                    <ResponsiveContainer width="100%" height={220}>
                      <BarChart data={trend.points} margin={{ top: 5, right: 5, bottom: 0, left: 0 }}>
                        <CartesianGrid stroke="#f0f0f0" vertical={false} />
                        <XAxis dataKey="label" {...axis} minTickGap={16} />
                        <YAxis {...axis} width={32} allowDecimals={false} />
                        <Tooltip cursor={{ fill: '#f3f4f6' }} content={<PointTip lines={[
                          { key: 'orders', name: 'الطلبات', color: BLUE, text: count }, { key: 'units', name: 'النسخ', text: count }, { key: 'revenue', name: 'الإيرادات', text: (v) => cash(v, currency, true) },
                        ]} />} />
                        <Bar dataKey="orders" fill={BLUE} radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ))}
              </Panel>

              <Panel
                title={<span className="flex items-center gap-2"><Clock size={16} className="text-gray-500" /> الناس بتطلب إمتى</span>}
                hint="بيساعدك تختار ميعاد العروض والإشعارات"
                action={<Segmented<'days' | 'hours'> label="توقيت الطلبات" value={timesBy} onChange={setTimesBy} options={[{ key: 'days', label: 'أيام الأسبوع' }, { key: 'hours', label: 'ساعات اليوم' }]} />}
              >
                {body(summary.orders === 0, 220, () => (
                  <div dir="ltr">
                    <ResponsiveContainer width="100%" height={220}>
                      <BarChart data={times[timesBy]} margin={{ top: 5, right: 5, bottom: 0, left: 0 }}>
                        <CartesianGrid stroke="#f0f0f0" vertical={false} />
                        <XAxis dataKey="label" {...axis} tick={{ fontSize: 10, fill: '#6b7280' }} interval={timesBy === 'days' ? 0 : 'preserveStartEnd'} minTickGap={4} />
                        <YAxis {...axis} width={32} allowDecimals={false} />
                        <Tooltip cursor={{ fill: '#f3f4f6' }} content={<PointTip lines={[{ key: 'orders', name: 'الطلبات', color: BLUE, text: count }]} />} />
                        <Bar dataKey="orders" fill={BLUE} radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ))}
              </Panel>
            </div>

            {/* ── Places ── */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6 items-start">
              <Panel title="المحافظات الأعلى طلبًا" hint="قف على أي محافظة تشوف تفاصيلها" testId="governorates">
                {body(regions.governorates.length === 0, 260, () => (
                  <PlaceBars
                    key={range.label}
                    currency={currency}
                    shareOf="من الطلبات اللي ليها عنوان"
                    rows={regions.governorates.map((g) => ({ ...g, inside: g.cities }))}
                  />
                ), 'مفيش طلبات ليها عنوان في الفترة دي')}
                {!loading && regions.unlocated > 0 && (
                  <p data-testid="unlocated" className="text-xs text-gray-500 mt-4 pt-3 border-t border-gray-100">
                    غير كده فيه {ordersWord(regions.unlocated)} من غير عنوان (كتب إلكترونية اتشرت من التطبيق)، ومش داخلة في النسب.
                  </p>
                )}
              </Panel>

              <Panel title="المدن الأعلى طلبًا" hint="كل مدينة وجنبها محافظتها" testId="cities">
                {body(regions.cities.length === 0, 260, () => (
                  <PlaceBars
                    key={range.label}
                    currency={currency}
                    shareOf="من الطلبات اللي ليها مدينة"
                    rows={regions.cities.map((c) => ({ ...c, note: c.governorate && c.governorate !== c.name ? c.governorate : undefined }))}
                  />
                ), 'مفيش طلبات ليها مدينة في الفترة دي')}
              </Panel>
            </div>

            {/* ── Customers ── */}
            <Panel title="أفضل العملاء إنفاقًا" hint="كل اللي اشتروا، بحساب أو من غير حساب" testId="top-customers" className="mb-6"
              action={<Link to="/customers" className="text-xs font-semibold text-blue-700 hover:underline">كل العملاء</Link>}>
              {customersLoading ? <Waiting height={260} /> : customers.length === 0 ? <Nothing text="محدش اشترى في الفترة دي" /> : (
                <ol className="grid grid-cols-1 lg:grid-cols-2 lg:gap-x-8">
                  {customers.slice(0, 10).map((c, i) => (
                    <li key={c.key} data-testid="customer-row">
                      <Link
                        to={c.key.startsWith('order:') ? `/orders?order=${c.lastOrderId}` : `/customers?${new URLSearchParams({ customer: c.key, order: c.lastOrderId })}`}
                        className="flex items-center gap-3 px-2 py-3 rounded-xl hover:bg-gray-50"
                      >
                        <span className={`w-6 h-6 rounded-lg flex items-center justify-center text-xs font-bold flex-shrink-0 ${i === 0 ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-gray-600'}`}>{i + 1}</span>
                        {c.avatar ? (
                          <img src={c.avatar} alt="" className="w-9 h-9 rounded-full object-cover flex-shrink-0" />
                        ) : (
                          <span className="w-9 h-9 rounded-full bg-blue-100 text-blue-700 font-bold text-sm flex items-center justify-center flex-shrink-0">{c.name.charAt(0)}</span>
                        )}
                        <span className="flex-1 min-w-0">
                          <span className="flex items-center gap-2">
                            <span className="text-sm font-semibold text-gray-800 truncate">{c.name}</span>
                            {c.isGuest && <span className="text-[11px] font-semibold px-2 py-0.5 rounded-lg bg-gray-100 text-gray-600 flex-shrink-0">من غير حساب</span>}
                          </span>
                          <span className="block text-xs text-gray-500 truncate">{[c.place, ordersWord(c.orders)].filter(Boolean).join(' · ')}</span>
                        </span>
                        <span className="text-left flex-shrink-0">
                          <span className="block text-sm font-bold text-gray-800">{cash(c.spent, currency)}</span>
                          <span className="block text-xs text-gray-500">{percent(summary.revenue > 0 ? (c.spent / summary.revenue) * 100 : 0)} من الإيرادات</span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ol>
              )}
            </Panel>

            {/* ── Books ── */}
            <Panel title="أكثر الكتب مبيعًا (Top 10)" hint="النسبة من كل اللي اتباع في الفترة" testId="top-books" className="mb-6"
              action={<Segmented<'units' | 'revenue'> label="ترتيب الكتب" value={booksBy} onChange={setBooksBy} options={[{ key: 'units', label: 'بعدد النسخ' }, { key: 'revenue', label: 'بالمبيعات' }]} />}>
              {body(books.length === 0, 300, () => (
                <ol className="space-y-3">
                  {books.map((b, i) => {
                    const part = booksBy === 'units' ? b.unitShare : b.revenueShare;
                    return (
                      <li key={b.productId} data-testid="book-row" className="flex items-center gap-3">
                        <span className="w-6 text-center text-xs font-bold text-gray-500 flex-shrink-0">{i + 1}</span>
                        <Cover src={b.cover} />
                        <div className="flex-1 min-w-0">
                          <div className="flex justify-between text-sm mb-1 gap-3">
                            <p className="min-w-0 flex items-baseline flex-wrap gap-x-2">
                              <span className="font-semibold text-gray-800">{b.title}</span>
                              {b.author && <span className="text-xs text-gray-500 max-sm:hidden">{b.author}</span>}
                            </p>
                            <p className="text-left flex-shrink-0 text-xs text-gray-600">
                              <b className="text-sm text-gray-800">{booksBy === 'units' ? copiesWord(b.units) : cash(b.revenue, currency)}</b>
                              <span className="block">{booksBy === 'units' ? cash(b.revenue, currency) : copiesWord(b.units)}</span>
                            </p>
                          </div>
                          <div className="w-full h-2 bg-gray-100 rounded-full overflow-hidden"><div className="h-full rounded-full" style={{ width: `${part}%`, background: BLUE }} /></div>
                        </div>
                        <span className="text-xs font-bold text-gray-700 w-12 text-left flex-shrink-0">{percent(part)}</span>
                      </li>
                    );
                  })}
                </ol>
              ), 'مفيش كتب اتباعت في الفترة دي')}
            </Panel>

            {/* ── Statuses, payments ── */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6 items-start">
              <Panel title="توزيع حالات الطلبات" hint="كل الطلبات، بما فيها الملغي والمرتجع" testId="statuses">
                {body(statuses.length === 0, 180, () => <Slices rows={statuses} currency={currency} />, 'مفيش طلبات في الفترة دي')}
              </Panel>
              <Panel title="طرق الدفع" hint="من غير الملغي والمرتجع" testId="payments">
                {body(payments.length === 0, 180, () => <Slices rows={payments} currency={currency} />, 'مفيش طلبات في الفترة دي')}
                {payments.some((p) => p.name === STORE_PURCHASE_LABEL) && (
                  <p className="text-xs text-gray-500 mt-4 pt-3 border-t border-gray-100">مشتريات متجر التطبيقات محسوبة بسعر الكتاب المسجل عندنا. اللي بيوصلك من آبل وجوجل بيكون أقل، بعد عمولتهم.</p>
                )}
              </Panel>
            </div>
          </>
        )}

        {/* ── Stock ── */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-6 items-start">
          <Panel title="أكثر الكتب خروجًا من المخزن" hint={range.error ? undefined : `${range.label} · ورقي بس، وكتب المجموعات محسوبة`} testId="turnover">
            {range.error || isError ? <Nothing /> : body(moved.length === 0, 220, () => (
              <ol className="space-y-2.5">
                {moved.map((m) => (
                  <li key={m.key} className="text-sm">
                    <p className="flex justify-between gap-3 mb-1">
                      <span className="min-w-0 truncate font-semibold text-gray-800" title={m.copy ? `${m.title} (${m.copy})` : m.title}>{m.title}</span>
                      <span className="flex-shrink-0 text-gray-600">{copiesWord(m.moved)}</span>
                    </p>
                    <div className="w-full h-2 bg-gray-100 rounded-full overflow-hidden"><div className="h-full rounded-full" style={{ width: `${(m.moved / moved[0].moved) * 100}%`, background: BLUE }} /></div>
                    {m.available !== null && <p className="text-xs text-gray-500 mt-1">الباقي في المخزن: {count(m.available)}</p>}
                  </li>
                ))}
              </ol>
            ), 'مفيش كتب ورقية اتباعت في الفترة دي')}
          </Panel>

          <Panel title={`محتاج توريد${restock.length ? ` (${count(restock.length)})` : ''}`} hint="حالة المخزن دلوقتي، مش مرتبطة بالفترة" testId="restock"
            action={<Link to="/inventory" className="text-xs font-semibold text-blue-700 hover:underline">إدارة المخزون</Link>}>
            <StockList loading={stock.isLoading} failed={stock.isError} empty="كل الكتب رصيدها كفاية"
              rows={restock.map((r) => ({ key: r.variant_id ?? r.product_id, title: r.title, copy: r.copy, side: r.available <= 0 ? 'خلص' : `باقي ${count(r.available)}`, bad: r.level === 'حرج' }))} />
          </Panel>

          <Panel title={`راكد من ${STAGNANT_DAYS} يوم${stagnant.length ? ` (${count(stagnant.length)})` : ''}`} hint="موجود في المخزن وماتباعش منه حاجة" testId="stagnant"
            action={<Archive size={16} className="text-gray-400" aria-hidden />}>
            <StockList loading={stock.isLoading} failed={stock.isError} empty="مفيش كتب راكدة"
              rows={stagnant.map((r) => ({ key: r.variant_id ?? r.product_id, title: r.title, copy: r.copy, side: copiesWord(r.available), note: r.tied > 0 ? `تكلفتهم ${cash(r.tied, currency)}` : undefined }))} />
          </Panel>
        </div>
      </div>
    </Layout>
  );
}

function StockList({ rows, loading, failed, empty }: {
  rows: { key: string; title: string; copy: string; side: string; note?: string; bad?: boolean }[]; loading: boolean; failed: boolean; empty: string;
}) {
  if (loading) return <Waiting height={220} />;
  if (failed) return <p role="alert" className="text-sm text-red-600 py-6 text-center">المخزون ماتحمّلش. دوس تحديث فوق.</p>;
  if (rows.length === 0) return <Nothing text={empty} />;
  return (
    <ul className="divide-y divide-gray-100 max-h-80 overflow-y-auto" tabIndex={0}>
      {rows.map((r) => (
        <li key={r.key} data-testid="stock-row" className="flex items-center justify-between gap-3 py-2.5 pl-1">
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-gray-800 truncate" title={r.title}>{r.title}</span>
            <span className="block text-xs text-gray-500 truncate">{[r.copy, r.note].filter(Boolean).join(' · ')}</span>
          </span>
          <span className={`text-xs font-semibold flex-shrink-0 px-2.5 py-1 rounded-lg ${r.bad ? 'bg-red-50 text-red-700' : 'bg-gray-100 text-gray-700'}`}>{r.side}</span>
        </li>
      ))}
    </ul>
  );
}
