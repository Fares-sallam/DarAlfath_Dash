import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle, Ban, BookOpen, Check, ChevronDown, ChevronLeft, Copy, CreditCard, FileText, Loader2, MapPin,
  MoreHorizontal, Package, Printer, Scale, Truck, Undo2, User,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { PhoneActions, WhatsAppButton } from '@/components/contact/ContactActions';
import { printInvoice } from '@/lib/invoice';
import { copyText } from '@/lib/contact';
import {
  ALL_ORDER_STATUSES, STATUS_FLOW, customerLink, moneySummary, needsConfirm, nextStep, relativeAgo, stepIndex, weightSummary,
} from '@/lib/orderDetails';
import { useCountry } from '@/contexts/CountryContext';
import { useCustomerOrderCount } from '@/hooks/useCustomers';
import { useOrderDetail, useShippingCompanies, useUpdateOrder, type UpdateOrderInput } from '@/hooks/useOrders';
import { EMPTY_DISCOUNT_CONTEXT, useOrderDiscounts } from '@/hooks/useOrderDiscounts';
import { explainOrderDiscounts, subtotalExplanation } from '@/lib/orderDiscounts';

/* ── look of the statuses (the same colours the list uses) ── */
const STATUS_LOOK: Record<string, { chip: string; dot: string }> = {
  'جديد':         { chip: 'bg-cyan-100 text-cyan-700',      dot: 'bg-cyan-500' },
  'قيد المراجعة': { chip: 'bg-yellow-100 text-yellow-700',  dot: 'bg-yellow-500' },
  'تم التأكيد':   { chip: 'bg-blue-100 text-blue-700',      dot: 'bg-blue-500' },
  'جاري الشحن':   { chip: 'bg-indigo-100 text-indigo-700',  dot: 'bg-indigo-500' },
  'تم التوصيل':   { chip: 'bg-green-100 text-green-700',    dot: 'bg-green-500' },
  'ملغي':         { chip: 'bg-red-100 text-red-600',        dot: 'bg-red-500' },
  'مرتجع':        { chip: 'bg-orange-100 text-orange-600',  dot: 'bg-orange-500' },
};
const PAY_LOOK: Record<string, string> = {
  'مدفوع': 'bg-green-100 text-green-700',
  'معلق':  'bg-yellow-100 text-yellow-700',
  'مرتجع': 'bg-orange-100 text-orange-600',
  'فاشل':  'bg-red-100 text-red-600',
};
const PAY_STATUSES = ['مدفوع', 'معلق', 'مرتجع', 'فاشل'] as const;

const fmtKg = (n: number) => `${n.toLocaleString('ar-EG', { maximumFractionDigits: 3 })} كجم`;
const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString('ar-EG', { day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const fmtShort = (iso: string) =>
  new Date(iso).toLocaleString('ar-EG', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

const CARD = 'bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden';
const CARD_HEAD = 'flex items-center justify-between gap-3 px-5 py-3.5 border-b border-gray-100';

interface Props {
  orderId: string;
  /** back to the list */
  onClose: () => void;
}

/** What the staff typed and has not saved yet: a key that is missing here shows what is saved. */
type Draft = Partial<{
  payment_status: string;
  tracking_number: string;
  shipping_company_id: string;
  notes: string;
  invoice_number: string;
}>;

export default function OrderDetailsView({ orderId, onClose }: Props) {
  const { currencySymbol: selectedCurrencySymbol } = useCountry();
  const { data: order, isLoading } = useOrderDetail(orderId);
  const { data: shippingCos = [] } = useShippingCompanies();
  const updateMutation = useUpdateOrder();
  const qc = useQueryClient();
  const { data: orderCount } = useCustomerOrderCount(order?.user_id);

  const [draft, setDraft] = useState<Draft>({});
  const [askStatus, setAskStatus] = useState<string | null>(null);

  const saved = {
    payment_status: order?.payment_status ?? '',
    tracking_number: order?.tracking_number ?? '',
    shipping_company_id: order?.shipping_company_id ?? '',
    notes: order?.notes ?? '',
    invoice_number: order?.invoice_number ?? '',
  };
  const value = <K extends keyof Draft>(k: K): string => (draft[k] ?? saved[k]) as string;
  const set = (k: keyof Draft, v: string) => setDraft((d) => ({ ...d, [k]: v }));
  const dirtyKeys = (Object.keys(draft) as (keyof Draft)[]).filter((k) => {
    const a = (draft[k] ?? '').toString();
    const b = saved[k].toString();
    return k === 'payment_status' || k === 'shipping_company_id' ? a !== b : a.trim() !== b.trim();
  });
  const dirty = dirtyKeys.length > 0;
  const invoiceChanged = dirtyKeys.includes('invoice_number');

  const currency = order?.countries?.currency_symbol ?? selectedCurrencySymbol ?? 'ج.م';

  /** Everything the staff changed, as one update; `status` joins it when a status button was pressed. */
  const buildPatch = (status?: string) => {
    const patch: Record<string, string | null> = {};
    if (status !== undefined) patch.status = status;
    for (const k of dirtyKeys) {
      const v = (draft[k] ?? '').toString();
      if (k === 'payment_status') patch.payment_status = v;
      else if (k === 'shipping_company_id') patch.shipping_company_id = v || null;
      else patch[k] = v.trim() || null;
    }
    return patch;
  };

  const save = async (status?: string) => {
    if (!order) return;
    try {
      await updateMutation.mutateAsync({ id: order.id, ...(buildPatch(status) as Omit<UpdateOrderInput, 'id'>) });
      // keep what was typed on screen until the saved order is read back, so the fields never flash their old values
      await qc.invalidateQueries({ queryKey: ['order-detail', order.id] });
      setDraft({});
    } catch {
      // the mutation already told the staff why; what was typed stays on the page
    }
  };

  /** A status button saves at once (with whatever else was typed, so a tracking number goes out with «جاري الشحن»). */
  const changeStatus = async (to: string) => {
    if (!order || to === order.status || updateMutation.isPending) return;
    if (needsConfirm(to)) { setAskStatus(to); return; }     // cancel / return ask first (the customer is told)
    await save(to);
  };

  // Printing prints what is typed: a changed invoice number is saved first (so the same number comes out on every later print),
  // and nothing prints if it cannot be saved (a number already used on another invoice).
  const handlePrint = async () => {
    if (!order) return;
    const typed = value('invoice_number').trim();
    if (invoiceChanged) {
      try {
        await updateMutation.mutateAsync({ id: order.id, invoice_number: typed || null });
        setDraft((d) => { const { invoice_number: _gone, ...rest } = d; return rest; });
      } catch {
        return;
      }
    }
    await printInvoice({ ...order, invoice_number: typed || null });
  };

  const addr = order?.shipping_address;
  const customerName = order?.profiles?.full_name ?? addr?.name ?? 'زائر';
  const customerPhone = addr?.phone ?? order?.profiles?.phone ?? '';
  const money = order ? moneySummary({ ...order, payment_status: value('payment_status') || order.payment_status }) : null;
  const weight = order ? weightSummary(order.order_items) : null;
  // which offers the prices came from, and what the subtotal is before them (see lib/orderDiscounts: inferred on strong evidence only)
  const { data: discountCtx } = useOrderDiscounts(order);
  const disc = useMemo(() => {
    if (!order) return null;
    const ctx = discountCtx ?? EMPTY_DISCOUNT_CONTEXT;
    return explainOrderDiscounts({
      items: order.order_items ?? [],
      createdAt: order.created_at,
      prices: ctx.prices,
      offers: ctx.offers,
      coupon: order.coupons ?? null,
      discountAmount: order.discount_amount,
      currency,
    });
  }, [order, discountCtx, currency]);
  const fmtMoney = (n: number) => n.toLocaleString();
  const status = order?.status ?? '';
  const next = nextStep(status);
  const statusIdx = stepIndex(status);
  const exited = status === 'ملغي' || status === 'مرتجع';
  const look = STATUS_LOOK[status] ?? { chip: 'bg-gray-100 text-gray-600', dot: 'bg-gray-400' };
  const busy = updateMutation.isPending;

  const addressLines = (() => {
    if (!order || !addr) return [];
    const lines = [
      addr.name,
      [addr.governorate, addr.city].filter(Boolean).join(' — '),
      addr.street,
      [addr.building ? `عمارة ${addr.building}` : '', addr.floor ? `طابق ${addr.floor}` : '', addr.apartment ? `شقة ${addr.apartment}` : ''].filter(Boolean).join('، '),
    ].filter((l): l is string => !!l && l.trim().length > 0);
    // the country alone is not an address: it is added only when there is something else to put it under
    if (lines.length === 0) return [];
    const country = addr.country ?? order.countries?.name;
    return country ? [...lines, country] : lines;
  })();

  const [idCopied, setIdCopied] = useState(false);
  const copyOrderId = async () => {
    if (await copyText(order?.id ?? orderId)) {
      setIdCopied(true);
      toast.success('تم نسخ رقم الطلب');
      window.setTimeout(() => setIdCopied(false), 1800);
    } else {
      toast.error('تعذّر النسخ');
    }
  };

  const copyAddress = async () => {
    const text = [...addressLines, customerPhone].filter(Boolean).join('\n');
    if (await copyText(text)) toast.success('تم نسخ العنوان');
    else toast.error('تعذّر النسخ. انسخ العنوان يدويًا.');
  };

  return (
    <>
    {/* ── unsaved changes: outside the page box, because that box animates with a transform and a transformed parent makes «fixed» follow it instead of the screen ── */}
    {dirty && (
      // fixed to the screen (not sticky): the layout's <main> is overflow-auto, which stops a sticky bar from following the page scroll
      <div
        className="fixed bottom-5 left-1/2 z-40 flex w-[min(44rem,calc(100vw-2rem))] -translate-x-1/2 items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2.5 shadow-lg"
        data-testid="order-unsaved-bar"
      >
        <span className="flex items-center gap-2 text-sm font-bold text-amber-800">
          <AlertCircle size={16} />
          في تغييرات لسه ما اتحفظتش
        </span>
        <span className="flex items-center gap-2">
          <button type="button" onClick={() => setDraft({})} disabled={busy} className="btn-secondary text-sm disabled:opacity-50" data-testid="order-discard">
            تجاهل
          </button>
          <button type="button" onClick={() => void save()} disabled={busy} className="btn-primary flex items-center gap-2 text-sm disabled:opacity-60" data-testid="order-save">
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
            {busy ? 'جارٍ الحفظ...' : 'حفظ التغييرات'}
          </button>
        </span>
      </div>
    )}

      <div className={`fade-in ${dirty ? 'pb-20' : ''}`} dir="rtl" data-testid="order-details-page">
        {/* ── header ── */}
        <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-1 text-xs text-gray-500">
              <button type="button" onClick={onClose} className="font-semibold text-blue-700 hover:underline" data-testid="order-back">الطلبات</button>
              <ChevronLeft size={12} />
              <span>تفاصيل الطلب</span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <h1 className="font-mono text-xl font-black text-gray-800" dir="ltr" data-testid="order-title">{order?.id ?? orderId}</h1>
              <button
                type="button"
                onClick={() => void copyOrderId()}
                className="rounded-md p-1 text-gray-400 hover:bg-blue-50 hover:text-blue-600"
                title="نسخ رقم الطلب"
                aria-label="نسخ رقم الطلب"
                data-testid="order-id-copy"
              >
                {idCopied ? <Check size={15} className="text-green-600" /> : <Copy size={15} />}
              </button>
              {order && (
                <>
                  <DropdownMenu dir="rtl">
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        disabled={busy}
                        className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${look.chip} disabled:opacity-60`}
                        data-testid="order-status-menu"
                        aria-label="تغيير حالة الطلب"
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${look.dot}`} />
                        {status}
                        <ChevronDown size={12} />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="min-w-[10rem]">
                      {ALL_ORDER_STATUSES.map((s) => (
                        <DropdownMenuItem key={s} onSelect={() => void changeStatus(s)} data-testid={`status-option-${s}`} className="gap-2">
                          <span className={`h-2 w-2 rounded-full ${STATUS_LOOK[s]?.dot ?? 'bg-gray-400'}`} />
                          <span className="flex-1">{s}</span>
                          {s === status && <Check size={14} />}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <span className={`rounded-full px-3 py-1 text-xs font-bold ${PAY_LOOK[order.payment_status] ?? 'bg-gray-100 text-gray-600'}`} data-testid="order-pay-chip">
                    {order.payment_status === 'مدفوع' ? 'مدفوع' : `الدفع: ${order.payment_status}`}
                  </span>
                  {order.payment_methods?.method_name && (
                    <span className="rounded-full bg-gray-100 px-3 py-1 text-xs font-semibold text-gray-600">{order.payment_methods.method_name}</span>
                  )}
                </>
              )}
            </div>
            {order && (
              <p className="mt-1.5 text-xs text-gray-500" data-testid="order-date">
                {fmtDateTime(order.created_at)}
                {relativeAgo(order.created_at) && <span className="text-gray-400"> · {relativeAgo(order.created_at)}</span>}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handlePrint()}
              disabled={!order || busy}
              className="btn-secondary flex items-center gap-1.5 text-sm disabled:opacity-50"
              data-testid="order-print"
            >
              <Printer size={14} />
              طباعة الفاتورة
            </button>
            <DropdownMenu dir="rtl">
              <DropdownMenuTrigger asChild>
                <button type="button" disabled={!order} className="btn-secondary flex items-center gap-1.5 text-sm disabled:opacity-50" data-testid="order-more">
                  <MoreHorizontal size={14} />
                  خيارات أكثر
                  <ChevronDown size={12} />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-[11rem]">
                <DropdownMenuItem onSelect={() => { void copyText(order?.id ?? orderId).then((ok) => ok ? toast.success('تم نسخ رقم الطلب') : toast.error('تعذّر النسخ')); }} className="gap-2">
                  <Copy size={14} /> نسخ رقم الطلب
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => void changeStatus('مرتجع')} disabled={!order || status === 'مرتجع'} className="gap-2" data-testid="more-return">
                  <Undo2 size={14} /> إرجاع الطلب
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void changeStatus('ملغي')} disabled={!order || status === 'ملغي'} className="gap-2 text-red-600 focus:text-red-600" data-testid="more-cancel">
                  <Ban size={14} /> إلغاء الطلب
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {order?.customer_edited_at && (
          <p className="mb-4 rounded-2xl bg-blue-50 px-4 py-2.5 text-sm font-bold text-blue-700" data-testid="order-edited-note">
            العميل عدّل الطلب بنفسه ({fmtShort(order.customer_edited_at)})، راجع الكتب والعنوان قبل التجهيز
          </p>
        )}

        {isLoading && (
          <div className={`${CARD} flex items-center justify-center gap-3 py-20 text-gray-400`}>
            <Loader2 size={24} className="animate-spin" />
            <span>جارٍ تحميل التفاصيل...</span>
          </div>
        )}

        {!isLoading && !order && (
          <div className={`${CARD} p-10 text-center`} data-testid="order-missing">
            <Package size={28} className="mx-auto mb-2 text-gray-300" />
            <p className="font-bold text-gray-700">مش لاقيين الطلب ده</p>
            <p className="mt-1 text-sm text-gray-400">ممكن يكون في دولة تانية غير المختارة، أو اتحذف.</p>
            <button type="button" onClick={onClose} className="btn-secondary mt-4 text-sm">رجوع للطلبات</button>
          </div>
        )}

        {order && money && weight && (
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
            {/* ═══════════ main column ═══════════ */}
            <div className="space-y-4">
              {/* items + status */}
              <section className={CARD} data-testid="order-items-card">
                <div className={CARD_HEAD}>
                  <h2 className="flex items-center gap-2 text-sm font-bold text-gray-800">
                    <Package size={15} className="text-indigo-600" />
                    الأصناف ({order.order_items?.length ?? 0})
                  </h2>
                  <span className="text-xs text-gray-400">{money.units.toLocaleString()} نسخة</span>
                </div>

                <div className="border-b border-gray-100 px-5 py-4" data-testid="order-stepper">
                  {exited ? (
                    <p className={`flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-bold ${look.chip}`}>
                      {status === 'ملغي' ? <Ban size={15} /> : <Undo2 size={15} />}
                      {status === 'ملغي' ? 'الطلب ده اتلغى' : 'الطلب ده مرتجع'}
                    </p>
                  ) : (
                    <ol className="flex items-start">
                      {STATUS_FLOW.map((s, i) => {
                        const done = i < statusIdx;
                        const current = i === statusIdx;
                        return (
                          <li key={s} className="relative flex-1">
                            {i > 0 && (
                              <span className={`absolute left-1/2 top-3 z-0 h-0.5 w-full ${i <= statusIdx ? 'bg-blue-500' : 'bg-gray-200'}`} aria-hidden />
                            )}
                            <button
                              type="button"
                              onClick={() => void changeStatus(s)}
                              disabled={busy}
                              className="relative z-10 mx-auto flex w-full flex-col items-center gap-1 disabled:opacity-60"
                              data-testid="order-step"
                              data-status={s}
                              data-state={current ? 'current' : done ? 'done' : 'todo'}
                              aria-current={current ? 'step' : undefined}
                              aria-label={`تغيير الحالة إلى ${s}`}
                            >
                              <span className={`flex h-6 w-6 items-center justify-center rounded-full border-2 text-[10px] font-bold ${
                                current ? 'border-blue-600 bg-blue-600 text-white' : done ? 'border-blue-500 bg-blue-500 text-white' : 'border-gray-300 bg-white text-gray-400'
                              }`}
                              >
                                {done || current ? <Check size={12} /> : i + 1}
                              </span>
                              <span className={`text-[11px] ${current ? 'font-bold text-blue-700' : 'text-gray-500'}`}>{s}</span>
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                  )}
                </div>

                <div>
                  {(order.order_items ?? []).map((item) => {
                    const subtotal = (item.price_per_item - item.discount_per_item) * item.quantity;
                    const offerLine = disc?.lines.get(item.id);
                    // a click on the book (cover or title) opens that book's window in «إدارة الكتب»; a deleted book has nowhere to go
                    const bookTo = item.products && item.product_id ? `/books?book=${encodeURIComponent(item.product_id)}` : null;
                    const cover = item.products?.cover_url ? (
                      <img src={item.products.cover_url} alt={item.products?.title} className="h-14 w-10 flex-shrink-0 rounded-lg object-cover shadow-sm" />
                    ) : (
                      <div className="flex h-14 w-10 flex-shrink-0 items-center justify-center rounded-lg bg-gray-100">
                        <BookOpen size={13} className="text-gray-400" />
                      </div>
                    );
                    return (
                      <div key={item.id} className="flex items-start gap-3 border-b border-gray-50 px-5 py-3 last:border-b-0" data-testid="order-item">
                        {bookTo ? (
                          <Link to={bookTo} className="flex-shrink-0 rounded-lg transition-opacity hover:opacity-80" tabIndex={-1} aria-hidden="true" data-testid="order-item-cover-link">
                            {cover}
                          </Link>
                        ) : cover}

                        <div className="min-w-0 flex-1">
                          {bookTo ? (
                            <Link
                              to={bookTo}
                              title="افتح الكتاب في إدارة الكتب"
                              className="text-sm font-semibold text-gray-800 transition-colors hover:text-blue-700 hover:underline"
                              data-testid="order-item-link"
                              data-product-id={item.product_id}
                            >
                              {item.products?.title}
                            </Link>
                          ) : (
                            <p className="text-sm font-semibold text-gray-800">{item.products?.title ?? 'منتج محذوف'}</p>
                          )}
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            {item.product_variants?.variant_name && (
                              <span className="text-xs font-semibold text-blue-600">{item.product_variants.variant_name}</span>
                            )}
                            <span className="text-xs text-gray-400" data-testid="order-item-price">
                              {item.price_per_item === 0
                                ? `الكمية: ${item.quantity} — مجانًا (عرض)`
                                : `الكمية: ${item.quantity} × ${item.price_per_item.toLocaleString()} ${currency}`}
                            </span>
                            {offerLine && offerLine.offerDetails.length > 0 && (
                              <span className="inline-flex flex-wrap items-center gap-1 text-xs" data-exact={offerLine.exact ? 'true' : 'false'}>
                                {(offerLine.paidUnit > 0 || offerLine.exact) && (
                                  <span className="text-gray-400 line-through" data-testid="order-item-list-price" title="سعر الكتاب قبل العرض">{fmtMoney(offerLine.listUnit)} {currency}</span>
                                )}
                                {offerLine.offerDetails.map((d, i) => (
                                  <span key={i} className="rounded bg-rose-50 px-1.5 py-0.5 font-bold text-rose-600" data-testid="order-item-offer" title={d.title}>عرض: {d.detail}</span>
                                ))}
                              </span>
                            )}
                            {item.is_digital && <span className="rounded bg-violet-50 px-1.5 py-0.5 text-[11px] font-bold text-violet-700">إلكتروني</span>}
                            {item.discount_per_item > 0 && (
                              <span className="text-xs text-red-500">خصم: {item.discount_per_item.toLocaleString()} {currency}</span>
                            )}
                          </div>

                          {(item.order_item_components ?? []).length > 0 && (
                            <div className="mt-1.5 rounded-lg border border-gray-100 bg-gray-50 px-2.5 py-1.5">
                              <p className="mb-0.5 text-[11px] font-bold text-gray-500">محتوى المجموعة للتجهيز:</p>
                              <ul className="space-y-0.5">
                                {item.order_item_components!.map((c, i) => (
                                  <li key={i} className="flex items-center gap-1.5 text-xs text-gray-700">
                                    <span className="h-1 w-1 flex-shrink-0 rounded-full bg-gray-400" />
                                    <span className="truncate">{c.title}</span>
                                    {c.variant_name && <span className="flex-shrink-0 text-gray-400">({c.variant_name})</span>}
                                    <span className="flex-shrink-0 font-bold text-gray-800">× {c.quantity}</span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </div>

                        <div className="flex flex-shrink-0 flex-col items-end gap-1">
                          <span className="text-sm font-bold text-gray-800">{subtotal.toLocaleString()} {currency}</span>
                          {/* The quantity under the price, the same size as the price: easy to see when packing. More than one is highlighted. */}
                          <span
                            className={`inline-flex items-baseline gap-1.5 rounded-lg px-2 py-0.5 ${item.quantity > 1 ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-gray-600'}`}
                            data-testid="order-item-quantity"
                            data-quantity={item.quantity}
                            aria-label={`الكمية ${item.quantity}`}
                          >
                            <span className="text-xs font-semibold">الكمية</span>
                            <span className="text-sm font-bold leading-none">{item.quantity.toLocaleString()}</span>
                          </span>
                        </div>
                      </div>
                    );
                  })}
                  {(!order.order_items || order.order_items.length === 0) && (
                    <div className="py-8 text-center text-gray-400">
                      <Package size={24} className="mx-auto mb-1 text-gray-200" />
                      <p className="text-sm">لا توجد عناصر</p>
                    </div>
                  )}
                </div>

                {next && (
                  <div className="flex items-center justify-between gap-3 border-t border-gray-100 bg-gray-50/70 px-5 py-3">
                    <span className="text-xs text-gray-500">الخطوة الجاية</span>
                    <button
                      type="button"
                      onClick={() => void changeStatus(next.to)}
                      disabled={busy}
                      className="btn-primary flex items-center gap-2 text-sm disabled:opacity-60"
                      data-testid="order-next-step"
                      data-to={next.to}
                    >
                      {busy ? <Loader2 size={14} className="animate-spin" /> : <Truck size={14} />}
                      {next.label}
                    </button>
                  </div>
                )}
              </section>

              {/* payment */}
              <section className={CARD} data-testid="order-payment-card">
                <div className={CARD_HEAD}>
                  <h2 className="flex items-center gap-2 text-sm font-bold text-gray-800">
                    <CreditCard size={15} className="text-emerald-600" />
                    الدفع
                  </h2>
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${PAY_LOOK[value('payment_status')] ?? 'bg-gray-100 text-gray-600'}`}>{value('payment_status')}</span>
                </div>
                <dl className="space-y-1.5 px-5 py-4 text-sm">
                  <div className="flex justify-between gap-3">
                    <dt>المجموع الجزئي <span className="text-xs text-gray-400" data-testid="money-subtotal-terms">({disc ? subtotalExplanation(disc, currency, fmtMoney) : `${money.units.toLocaleString()} نسخة`})</span></dt>
                    <dd className="flex-shrink-0" data-testid="money-subtotal">{fmtMoney(disc?.subtotal ?? money.subtotal)} {currency}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt>الخصم {order.coupons?.code && !disc?.groups.some((g) => g.kind === 'coupon') && <span className="font-mono text-xs text-amber-600">({order.coupons.code})</span>}</dt>
                    <dd className={(disc?.totalDiscount ?? money.discount) > 0 ? 'text-red-500' : 'text-gray-400'} data-testid="money-discount">
                      {(disc?.totalDiscount ?? money.discount) > 0 ? `- ${fmtMoney(disc?.totalDiscount ?? money.discount)} ${currency}` : '—'}
                    </dd>
                  </div>
                  {disc?.groups.map((g) => (
                    <div key={g.key} className="flex justify-between gap-3 pe-3 text-xs text-gray-600" data-testid="money-discount-row" data-kind={g.kind}>
                      <dt className="min-w-0 break-words">
                        <span className="font-semibold text-gray-700" data-testid="money-discount-title">{g.title}</span>
                        <span className="text-gray-400"> — {g.detail}{g.copies > 0 ? ` · ${g.copies.toLocaleString()} نسخة` : ''}</span>
                      </dt>
                      <dd className="flex-shrink-0 text-red-500" data-testid="money-discount-amount">- {fmtMoney(g.amount)} {currency}</dd>
                    </div>
                  ))}
                  <div className="flex justify-between border-t border-dashed border-gray-100 pt-1.5 font-semibold text-gray-800">
                    <dt>الإجمالي بدون الشحن</dt>
                    <dd data-testid="money-total-before-shipping">{fmtMoney(money.beforeShipping)} {currency}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt>الشحن {addr?.governorate && <span className="text-xs text-gray-400">({addr.governorate})</span>}{disc?.freeShippingCoupon && <span className="text-xs text-emerald-600" data-testid="money-free-shipping"> — شحن مجاني بكوبون{order.coupons?.code ? ` «${order.coupons.code}»` : ''}</span>}</dt>
                    <dd data-testid="money-shipping">{money.shipping.toLocaleString()} {currency}</dd>
                  </div>
                  {money.codFee > 0 && (
                    <div className="flex justify-between">
                      <dt>رسوم تحصيل <span className="text-xs text-gray-400">({Number(order.cod_fee_percent).toLocaleString()}% من إجمالي الطلب)</span></dt>
                      <dd data-testid="money-cod-fee">{fmtMoney(money.codFee)} {currency}</dd>
                    </div>
                  )}
                  <div className="flex justify-between border-t border-gray-100 pt-2 text-base font-black text-gray-900"><dt>الإجمالي</dt><dd className="text-blue-700" data-testid="money-total">{money.total.toLocaleString()} {currency}</dd></div>
                  <div className="flex justify-between pt-1 text-gray-500"><dt>المدفوع</dt><dd data-testid="money-paid">{money.paid.toLocaleString()} {currency}</dd></div>
                  <div className="flex justify-between text-gray-500"><dt>المتبقي</dt><dd data-testid="money-remaining">{money.remaining.toLocaleString()} {currency}</dd></div>
                </dl>
                {disc?.inferred && (
                  <p className="border-t border-gray-50 px-5 py-2.5 text-[11px] leading-5 text-gray-400" data-testid="money-inferred-note">
                    اسم العرض مستنتج من العروض اللي كانت شغالة وقت الطلب وأسعار الكتب، لأن الطلب بيحفظ السعر بعد الخصم بس.
                  </p>
                )}
                <div className="border-t border-gray-100 px-5 py-3.5">
                  <p className="mb-2 text-xs font-bold text-gray-500">حالة الدفع</p>
                  <div className="flex flex-wrap gap-2" role="group" aria-label="حالة الدفع">
                    {PAY_STATUSES.map((ps) => (
                      <button
                        key={ps}
                        type="button"
                        onClick={() => set('payment_status', ps)}
                        aria-pressed={value('payment_status') === ps}
                        className={`rounded-xl border-2 px-3 py-1.5 text-xs font-semibold transition-all ${
                          value('payment_status') === ps ? `${PAY_LOOK[ps]} border-current` : 'border-gray-100 bg-white text-gray-500 hover:border-gray-200'
                        }`}
                      >
                        {ps}
                      </button>
                    ))}
                  </div>
                </div>
              </section>

              {/* shipping, invoice, notes */}
              <section className={CARD}>
                <div className={CARD_HEAD}>
                  <h2 className="flex items-center gap-2 text-sm font-bold text-gray-800">
                    <Truck size={15} className="text-indigo-600" />
                    الشحن والفاتورة
                  </h2>
                </div>
                <div className="grid gap-4 px-5 py-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="order-shipping-company" className="mb-1.5 block text-xs font-semibold text-gray-600">شركة الشحن</label>
                    <select
                      id="order-shipping-company"
                      value={value('shipping_company_id')}
                      onChange={(e) => set('shipping_company_id', e.target.value)}
                      className="input-field h-auto py-2 text-sm"
                    >
                      <option value="">اختر شركة الشحن</option>
                      {shippingCos.map((c) => (<option key={c.id} value={c.id}>{c.company_name}</option>))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="order-tracking" className="mb-1.5 block text-xs font-semibold text-gray-600">رقم التتبع</label>
                    <input
                      id="order-tracking"
                      value={value('tracking_number')}
                      onChange={(e) => set('tracking_number', e.target.value)}
                      className="input-field h-auto py-2 text-sm"
                      placeholder="EG123456789"
                      dir="ltr"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="order-invoice-number" className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-gray-600">
                      <FileText size={13} />
                      رقم الفاتورة (اختياري)
                    </label>
                    <input
                      id="order-invoice-number"
                      value={value('invoice_number')}
                      onChange={(e) => set('invoice_number', e.target.value)}
                      className="input-field h-auto py-2 text-sm"
                      placeholder={order.id}
                      dir="ltr"
                      maxLength={40}
                      data-testid="order-invoice-number"
                    />
                    <p className="mt-1.5 text-xs text-gray-500">
                      لو سبته فاضي، الفاتورة بتطلع برقم الطلب ({order.id}). رقم الطلب بيظهر في الفاتورة دايمًا في خانة لوحده.
                    </p>
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="order-notes" className="mb-1.5 block text-xs font-semibold text-gray-600">ملاحظات</label>
                    <textarea
                      id="order-notes"
                      value={value('notes')}
                      onChange={(e) => set('notes', e.target.value)}
                      className="input-field resize-none"
                      rows={2}
                      placeholder="ملاحظات إضافية على الطلب..."
                    />
                  </div>
                </div>
              </section>
            </div>

            {/* ═══════════ side column ═══════════ */}
            <div className="space-y-4">
              {/* customer */}
              <section className={CARD} data-testid="order-customer-card">
                <div className={CARD_HEAD}>
                  <h2 className="flex items-center gap-2 text-sm font-bold text-gray-800">
                    <User size={15} className="text-blue-600" />
                    العميل
                  </h2>
                  {!order.user_id && <span className="rounded bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-700">زائر (من غير حساب)</span>}
                </div>
                <div className="space-y-3 px-5 py-4">
                  <Link
                    to={customerLink(order)}
                    className="group flex items-center gap-3"
                    title="افتح ملف العميل وسجله الشرائي"
                    data-testid="order-customer-link"
                  >
                    {order.profiles?.avatar_url ? (
                      <img src={order.profiles.avatar_url} alt={customerName} className="h-11 w-11 flex-shrink-0 rounded-full border-2 border-white object-cover shadow-sm" />
                    ) : (
                      <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-blue-100 text-base font-black text-blue-800 group-hover:bg-blue-200">
                        {customerName.charAt(0)}
                      </span>
                    )}
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-bold text-blue-700 group-hover:underline">{customerName}</span>
                      <span className="block text-xs text-gray-500" data-testid="order-customer-count">
                        {order.user_id
                          ? orderCount == null ? 'عميل بحساب' : `${orderCount.toLocaleString()} ${orderCount === 1 ? 'طلب' : 'طلبات'}`
                          : 'اشترى من غير حساب'}
                      </span>
                    </span>
                  </Link>

                  <div>
                    <p className="mb-1 text-xs text-gray-400">بيانات التواصل</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <PhoneActions phone={customerPhone} name={customerName} countryName={order.countries?.name} />
                      <WhatsAppButton
                        phone={customerPhone}
                        name={customerName}
                        countryName={order.countries?.name}
                        text={`مرحبًا ${customerName}، معاك دار الفتح بخصوص طلبك رقم ${order.id}.`}
                        variant="pill"
                      />
                    </div>
                    {addr?.email && <p className="mt-1.5 break-all text-xs text-gray-500" dir="ltr">{addr.email}</p>}
                  </div>

                  <Link to={customerLink(order)} className="inline-flex items-center gap-1 text-xs font-bold text-blue-700 hover:underline" data-testid="order-customer-history">
                    سجل مشتريات العميل
                    <ChevronLeft size={12} />
                  </Link>
                </div>
              </section>

              {/* address */}
              <section className={CARD} data-testid="order-address-card">
                <div className={CARD_HEAD}>
                  <h2 className="flex items-center gap-2 text-sm font-bold text-gray-800">
                    <MapPin size={15} className="text-rose-500" />
                    عنوان الشحن
                  </h2>
                  <button type="button" onClick={() => void copyAddress()} className="rounded-md p-1 text-gray-400 hover:bg-blue-50 hover:text-blue-600" title="نسخ العنوان" aria-label="نسخ العنوان" data-testid="address-copy">
                    <Copy size={14} />
                  </button>
                </div>
                <div className="space-y-0.5 px-5 py-4 text-sm leading-7 text-gray-600">
                  {addressLines.length > 0 ? addressLines.map((l, i) => <p key={i}>{l}</p>) : <p className="text-gray-400">مفيش عنوان مسجّل</p>}
                  {addr?.notes && <p className="mt-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800">ملاحظة العميل: {addr.notes}</p>}
                </div>
              </section>

              {/* weight */}
              <section className={CARD} data-testid="order-weight-card">
                <div className={CARD_HEAD}>
                  <h2 className="flex items-center gap-2 text-sm font-bold text-gray-800">
                    <Scale size={15} className="text-amber-600" />
                    تفاصيل الوزن
                  </h2>
                  <span className="text-xs font-bold text-gray-700" data-testid="weight-total">{fmtKg(weight.knownKg)}</span>
                </div>
                <div className="px-5 py-4">
                  {weight.lines.length === 0 ? (
                    <p className="text-sm text-gray-400" data-testid="weight-none">
                      {weight.digitalCount > 0 ? 'الطلب كله كتب إلكترونية: مفيش وزن ولا شحن.' : 'مفيش أصناف ورقية في الطلب.'}
                    </p>
                  ) : (
                    <ul className="divide-y divide-gray-50 text-sm" data-testid="weight-lines">
                      {weight.lines.map((l) => (
                        <li key={l.id} className="flex items-start justify-between gap-3 py-2 first:pt-0 last:pb-0" data-testid="weight-line">
                          <span className="min-w-0">
                            <span className="block text-gray-800">{l.title}</span>
                            {l.variant && <span className="block text-xs text-blue-600">{l.variant}</span>}
                            <span className="block text-xs text-gray-400">
                              {l.unitKg === null ? 'الوزن غير مسجّل' : `${fmtKg(l.unitKg)} × ${l.quantity.toLocaleString()}`}
                            </span>
                          </span>
                          <span className={`flex-shrink-0 text-sm font-bold ${l.totalKg === null ? 'text-amber-600' : 'text-gray-800'}`}>
                            {l.totalKg === null ? '—' : fmtKg(l.totalKg)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}

                  <dl className="mt-3 space-y-1 border-t border-gray-100 pt-3 text-xs">
                    <div className="flex justify-between text-gray-500"><dt>عدد النسخ الورقية</dt><dd className="font-bold text-gray-800" data-testid="weight-copies">{weight.copies.toLocaleString()}</dd></div>
                    <div className="flex justify-between text-gray-500"><dt>الشحن المحصّل</dt><dd className="font-bold text-gray-800">{money.shipping.toLocaleString()} {currency}</dd></div>
                  </dl>

                  {weight.unknownCount > 0 && (
                    <p className="mt-3 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800" data-testid="weight-unknown-note">
                      {weight.unknownCount === 1 ? 'صنف واحد' : `${weight.unknownCount.toLocaleString()} أصناف`} من غير وزن مسجّل، فالإجمالي أقل من الوزن الحقيقي.
                    </p>
                  )}
                  {weight.digitalCount > 0 && weight.lines.length > 0 && (
                    <p className="mt-2 text-xs text-gray-400">{weight.digitalCount.toLocaleString()} إلكتروني (من غير وزن) غير محسوب.</p>
                  )}
                </div>
              </section>
            </div>
          </div>
        )}

        <AlertDialog open={askStatus !== null} onOpenChange={(open) => { if (!open) setAskStatus(null); }}>
          <AlertDialogContent dir="rtl" data-testid="order-status-confirm">
            <AlertDialogHeader className="text-right">
              <AlertDialogTitle>تغيير حالة الطلب إلى «{askStatus}»؟</AlertDialogTitle>
              <AlertDialogDescription>
                العميل هيتبلّغ بالتغيير{askStatus === 'ملغي' ? '، والطلب هيتقفل ومش هيتجهّز.' : '.'}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter className="gap-2 sm:flex-row-reverse sm:justify-start">
              <AlertDialogAction
                onClick={() => { const to = askStatus; setAskStatus(null); if (to) void save(to); }}
                className={askStatus === 'ملغي' ? 'bg-red-600 hover:bg-red-700' : undefined}
                data-testid="order-status-confirm-yes"
              >
                أيوه، غيّر الحالة
              </AlertDialogAction>
              <AlertDialogCancel data-testid="order-status-confirm-no">لأ، سيبها</AlertDialogCancel>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </>
  );
}
