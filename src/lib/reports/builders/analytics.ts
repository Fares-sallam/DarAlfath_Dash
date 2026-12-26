import { makeSection, share, type ReportDocument } from '../types';
import { fetchReportOrders, isRealOrder, STATUS_TONE } from '../data';
import { fetchAccounts } from '@/lib/analytics/accounts';
import { booksOf, customersOf, paymentsOf, statusesOf, summarize, trendOf } from '@/lib/analytics/metrics';
import { regionsOf } from '@/lib/analytics/regions';
import { countryRef, mixedCurrencyNote, money, scopeMeta, type ReportScope } from './common';

/** The analytics page on paper: every number comes from the same functions the page uses (lib/analytics). */
export async function buildAnalyticsReport(scope: ReportScope): Promise<ReportDocument> {
  const { period } = scope;
  const [orders, accounts] = await Promise.all([fetchReportOrders(period, countryRef(scope), 'analytics'), fetchAccounts().catch(() => [])]);
  const real = orders.filter(isRealOrder);
  const sum = summarize(orders);
  const discounts = real.reduce((s, o) => s + (o.discount_amount ?? 0), 0);

  const { grain, points: trend } = trendOf(orders, period, scope.generatedAt);
  const books = booksOf(orders).map((b, i) => ({ ...b, rank: i + 1 }));
  const { governorates, cities, located, unlocated } = regionsOf(real);
  const customers = customersOf(orders, accounts);
  const guests = customers.filter((c) => c.isGuest).length;

  const grainLabel = grain === 'hour' ? 'بالساعة' : grain === 'day' ? 'باليوم' : 'بالشهر';

  return {
    title: 'تقرير التحليلات والأداء',
    fileBase: 'تقرير-التحليلات',
    period,
    generatedAt: scope.generatedAt,
    currencySymbol: scope.currencySymbol,
    meta: scopeMeta(scope, [{ label: 'عدد الطلبات المسجلة', value: orders.length.toLocaleString('en-US') }]),
    summary: [
      { label: 'إجمالي الإيرادات', value: sum.revenue, type: 'money' },
      { label: 'مبيعات الكتب (بدون الشحن)', value: sum.sales, type: 'money' },
      { label: 'صافي الربح', value: sum.profit, type: 'money', tone: sum.profit >= 0 ? 'good' : 'bad' },
      { label: 'هامش الربح', value: sum.sales > 0 ? share(sum.profit, sum.sales) : 0, type: 'percent' },
      { label: 'الطلبات الفعلية', value: sum.orders, type: 'number' },
      { label: 'متوسط قيمة الطلب', value: sum.averageOrder, type: 'money' },
      { label: 'الكتب المباعة (نسخة)', value: sum.units, type: 'number' },
      { label: 'العملاء', value: customers.length, type: 'number' },
      { label: 'منهم بدون حساب', value: guests, type: 'number' },
      { label: 'المبالغ المحصلة', value: sum.collected, type: 'money' },
      { label: 'لم يُحصّل بعد', value: sum.outstanding, type: 'money' },
      { label: 'إجمالي الخصومات', value: discounts, type: 'money' },
      { label: 'رسوم الشحن', value: sum.shipping, type: 'money' },
      { label: 'الطلبات الملغاة والمرتجعة', value: sum.voidOrders, type: 'number', tone: sum.voidOrders ? 'bad' : undefined },
    ],
    sections: [
      makeSection(`الأداء عبر الزمن (${grainLabel})`, [
        { header: 'الفترة', value: (b) => b.title, width: 26 },
        { header: 'الطلبات', type: 'number', total: 'sum', value: (b) => b.orders },
        { header: 'النسخ المباعة', type: 'number', total: 'sum', value: (b) => b.units },
        { header: money('الإيرادات', scope), type: 'money', total: 'sum', value: (b) => b.revenue },
        { header: money('مبيعات الكتب', scope), type: 'money', total: 'sum', value: (b) => b.sales },
        { header: money('التكلفة', scope), type: 'money', total: 'sum', value: (b) => b.cost },
        { header: money('صافي الربح', scope), type: 'money', total: 'sum', value: (b) => b.profit, tone: (b) => (b.profit < 0 ? 'bad' : undefined) },
        { header: 'هامش الربح', type: 'percent', value: (b) => (b.sales ? share(b.profit, b.sales) : null) },
      ], trend),
      makeSection('الكتب الأكثر مبيعًا', [
        { header: '#', type: 'number', width: 6, value: (b) => b.rank },
        { header: 'الكتاب', value: (b) => b.title, width: 36 },
        { header: 'المؤلف', value: (b) => b.author },
        { header: 'النسخ المباعة', type: 'number', total: 'sum', value: (b) => b.units },
        { header: money('الإيرادات', scope), type: 'money', total: 'sum', value: (b) => b.revenue },
        { header: money('التكلفة', scope), type: 'money', total: 'sum', value: (b) => b.cost },
        { header: money('الربح', scope), type: 'money', total: 'sum', value: (b) => b.revenue - b.cost, tone: (b) => (b.revenue - b.cost < 0 ? 'bad' : undefined) },
        { header: 'من إجمالي المبيعات', type: 'percent', value: (b) => b.revenueShare },
      ], books, { emptyText: 'لا توجد مبيعات في هذه الفترة' }),
      makeSection('الطلبات حسب الحالة', [
        { header: 'الحالة', value: (s) => s.name, tone: (s) => STATUS_TONE[s.name] },
        { header: 'عدد الطلبات', type: 'number', total: 'sum', value: (s) => s.count },
        { header: 'النسبة', type: 'percent', value: (s) => s.percentage },
        { header: money('القيمة', scope), type: 'money', total: 'sum', value: (s) => s.value },
      ], statusesOf(orders)),
      makeSection('طرق الدفع', [
        { header: 'طريقة الدفع', value: (p) => p.name },
        { header: 'عدد الطلبات', type: 'number', total: 'sum', value: (p) => p.count },
        { header: 'النسبة', type: 'percent', value: (p) => p.percentage },
        { header: money('القيمة', scope), type: 'money', total: 'sum', value: (p) => p.value },
      ], paymentsOf(orders)),
      makeSection('المحافظات', [
        { header: 'المحافظة', value: (r) => r.name },
        { header: 'عدد الطلبات', type: 'number', total: 'sum', value: (r) => r.orders },
        { header: 'النسبة', type: 'percent', value: (r) => r.percentage },
        { header: money('الإيرادات', scope), type: 'money', total: 'sum', value: (r) => r.revenue },
      ], governorates),
      makeSection('المدن', [
        { header: 'المدينة', value: (r) => r.name },
        { header: 'المحافظة', value: (r) => r.governorate },
        { header: 'عدد الطلبات', type: 'number', total: 'sum', value: (r) => r.orders },
        { header: 'النسبة', type: 'percent', value: (r) => r.percentage },
        { header: money('الإيرادات', scope), type: 'money', total: 'sum', value: (r) => r.revenue },
      ], cities),
      makeSection('العملاء الأعلى إنفاقًا', [
        { header: 'العميل', value: (c) => c.name, width: 26 },
        { header: 'الحساب', value: (c) => (c.isGuest ? 'بدون حساب' : 'له حساب') },
        { header: 'الهاتف', value: (c) => c.phone },
        { header: 'المنطقة', value: (c) => c.place },
        { header: 'عدد الطلبات', type: 'number', total: 'sum', value: (c) => c.orders },
        { header: money('إجمالي الإنفاق', scope), type: 'money', total: 'sum', value: (c) => c.spent },
        { header: money('متوسط الطلب', scope), type: 'money', value: (c) => c.spent / c.orders },
        { header: 'آخر طلب', type: 'datetime', value: (c) => c.lastAt },
      ], customers),
    ],
    notes: [
      'الإيرادات والأرباح والمتوسطات تستبعد الطلبات الملغاة والمرتجعة، وهي نفس طريقة حساب لوحة التحليلات.',
      'الإيرادات = إجمالي قيمة الطلب شاملًا الشحن ورسوم التحصيل وبعد الخصم.',
      'صافي الربح = مبيعات الكتب (الإيرادات بدون الشحن ورسوم التحصيل) ناقص التكلفة. التكلفة = سعر تكلفة النسخة المباعة نفسها × الكمية، والنسخ الإلكترونية بلا تكلفة.',
      ...(sum.unknownCostUnits
        ? [`عدد ${sum.unknownCostUnits} من النسخ المباعة بلا سعر تكلفة مسجل (قيمتها ${sum.unknownCostSales.toLocaleString('en-US')} ${scope.currencySymbol})، فالربح الظاهر أعلى من الفعلي: ${sum.unknownCostTitles.join('، ')}.`]
        : []),
      `نسب المحافظات والمدن محسوبة من الطلبات التي لها عنوان (${located} طلب).${unlocated ? ` وهناك ${unlocated} من الطلبات بلا عنوان، وهي كتب إلكترونية اشتُريت من التطبيق.` : ''}`,
      'إيرادات الكتب في جدول «الأكثر مبيعًا» محسوبة من سعر بيع الكتاب داخل الطلب، بدون الشحن.',
      ...mixedCurrencyNote(scope),
    ],
  };
}
