import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, Check, Clock, Loader2, MapPin, MessageSquareText, Package, Phone, X } from 'lucide-react';
import { Pills } from '@/components/preview/PreviewControls';
import { tabOf, useOrderChangeRequests, useResolveOrderChange, type ChangeRequestRow, type ChangeTab } from '@/hooks/useOrderChangeRequests';
import { DELIVERY_LABELS, DELIVERY_FIELDS, remainingText } from '@/lib/orderChange';
import { diffItems, itemChangeText, readRecordedItems } from '@/lib/orderItemsDiff';

type Tab = ChangeTab;

const TABS: { key: Tab; label: string }[] = [
  { key: 'pending', label: 'في الانتظار' },
  { key: 'answered', label: 'اتوافق عليها' },
  { key: 'closed', label: 'اتقفلت' },
];

const STATUS_TEXT: Record<string, { label: string; tone: string }> = {
  pending: { label: 'في الانتظار', tone: 'bg-amber-50 text-amber-700' },
  approved: { label: 'اتوافق عليه', tone: 'bg-green-50 text-green-700' },
  used: { label: 'العميل عدّل الطلب', tone: 'bg-blue-50 text-blue-700' },
  rejected: { label: 'اترفض', tone: 'bg-red-50 text-red-700' },
  expired: { label: 'انتهت المهلة', tone: 'bg-gray-100 text-gray-600' },
  cancelled: { label: 'اتقفل', tone: 'bg-gray-100 text-gray-600' },
};

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' }) : '');
const money = (n: number, symbol: string | null | undefined) => `${Number(n).toLocaleString('ar-EG', { maximumFractionDigits: 2 })} ${symbol || 'ج.م'}`;

function Changes({ row }: { row: ChangeRequestRow }) {
  const before = row.changes?.before ?? {};
  const after = row.changes?.after ?? {};
  const keys = DELIVERY_FIELDS.filter((k) => k in after);
  const ship = row.changes?.shipping;
  const books = diffItems(readRecordedItems(row.changes?.items?.before), readRecordedItems(row.changes?.items?.after));
  const totals = row.changes?.totals;
  const symbol = row.orders?.countries?.currency_symbol;
  // the shipping line already ends with the new total; otherwise a changed total is said on its own
  const showTotals = Boolean(totals && totals.before !== totals.after && (books.length > 0 || !ship));
  if (keys.length === 0 && !ship && books.length === 0) return null;
  return (
    <div className="rounded-xl bg-blue-50/60 px-3 py-2 text-sm space-y-1" data-testid="change-diff">
      <p className="font-bold text-blue-800">اللي العميل غيّره في الطلب</p>
      {books.length > 0 && (
        <ul className="space-y-0.5" data-testid="change-books">
          {books.map((c, i) => (
            <li key={i} className={c.kind === 'removed' ? 'text-red-700' : c.kind === 'added' ? 'text-green-700' : 'text-gray-700'} data-kind={c.kind}>
              {itemChangeText(c)}
            </li>
          ))}
        </ul>
      )}
      {keys.map((k) => (
        <p key={k} className="text-gray-700">
          <b>{DELIVERY_LABELS[k]}:</b> <span className="text-gray-400 line-through">{before[k] || '—'}</span> ← <span>{after[k] || '—'}</span>
        </p>
      ))}
      {ship && (
        <p className="text-gray-700">
          <b>الشحن:</b> <span className="text-gray-400 line-through">{money(ship.before, symbol)}</span> ← {money(ship.after, symbol)}، والإجمالي بقى {money(ship.total_after, symbol)}
        </p>
      )}
      {showTotals && totals && (
        <p className="text-gray-700" data-testid="change-totals">
          <b>الإجمالي:</b> <span className="text-gray-400 line-through">{money(totals.before, symbol)}</span> ← {money(totals.after, symbol)}
        </p>
      )}
    </div>
  );
}

function RequestCard({ row }: { row: ChangeRequestRow }) {
  const resolve = useResolveOrderChange();
  const [note, setNote] = useState('');
  const order = row.orders;
  const address = order?.shipping_address ?? null;
  const symbol = order?.countries?.currency_symbol;
  const state = STATUS_TEXT[row.status] ?? STATUS_TEXT.cancelled;
  const live = row.status === 'approved' && row.expires_at ? remainingText(row.expires_at) : null;
  const shown = row.status === 'approved' && !live ? STATUS_TEXT.expired : state;

  const decide = (approve: boolean) => {
    const sure = approve
      ? 'الموافقة هتفتح للعميل ٢٤ ساعة يعدّل فيها طلبه. تأكيد؟'
      : 'الرفض هيوصل للعميل (والطلب يفضل زي ما هو). تأكيد؟';
    if (!window.confirm(sure)) return;
    resolve.mutate({ id: row.id, approve, note });
  };

  return (
    <article className="bg-white rounded-2xl shadow-sm p-4 space-y-3" data-testid="change-request" data-status={row.status} data-order={row.order_id}>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-bold text-gray-800 text-base" dir="ltr">{row.order_id}</p>
          <p className="text-sm text-gray-600">{address?.name || 'عميل'}</p>
          {address?.phone && (
            <p className="text-xs text-gray-500 flex items-center gap-1" dir="ltr"><Phone size={12} /> {address.phone}</p>
          )}
        </div>
        <div className="flex flex-col items-end gap-1">
          <span className={`text-xs font-bold px-2 py-0.5 rounded-lg ${shown.tone}`} data-testid="change-status">{shown.label}</span>
          <span className="text-[11px] text-gray-400 flex items-center gap-1"><Clock size={11} /> {when(row.requested_at)}</span>
          {order && <span className="text-[11px] text-gray-500">حالة الطلب: <b>{order.status}</b></span>}
        </div>
      </header>

      <div className="rounded-xl bg-amber-50/70 px-3 py-2 text-sm text-gray-800 flex gap-2" data-testid="change-message">
        <MessageSquareText size={16} className="text-amber-600 shrink-0 mt-0.5" />
        <p className="whitespace-pre-wrap break-words">{row.message}</p>
      </div>

      {order && (
        <div className="text-xs text-gray-600 space-y-1">
          <p className="flex items-start gap-1.5">
            <Package size={13} className="mt-0.5 shrink-0" />
            <span>{order.order_items.map((i) => `${i.products?.title ?? 'كتاب'} × ${i.quantity}`).join('، ')} — الإجمالي <b>{money(order.total_price, symbol)}</b></span>
          </p>
          {address && (
            <p className="flex items-start gap-1.5">
              <MapPin size={13} className="mt-0.5 shrink-0" />
              <span>{[address.governorate, address.city, address.street].filter(Boolean).join(' - ')}</span>
            </p>
          )}
        </div>
      )}

      {row.status === 'pending' && (
        <div className="space-y-2 pt-1">
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={300}
            placeholder="ملاحظة للعميل (اختياري)، مثلًا سبب الرفض"
            className="input-field"
            data-testid="change-note"
            aria-label="ملاحظة للعميل"
          />
          <div className="flex gap-2 flex-wrap">
            <button type="button" onClick={() => decide(true)} disabled={resolve.isPending} className="btn-primary flex items-center gap-1.5" data-testid="change-approve">
              {resolve.isPending ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} موافقة
            </button>
            <button type="button" onClick={() => decide(false)} disabled={resolve.isPending} className="px-4 py-2 rounded-xl border border-red-200 text-sm font-semibold text-red-600 hover:bg-red-50 flex items-center gap-1.5 disabled:opacity-50" data-testid="change-reject">
              <X size={14} /> رفض
            </button>
          </div>
        </div>
      )}

      {live && <p className="text-xs font-semibold text-green-700" data-testid="change-live">العميل يقدر يعدّل طلبه، متبقي {live} على المهلة.</p>}
      {row.decision_note && row.status !== 'pending' && (
        <p className="text-xs text-gray-600" data-testid="change-decision-note">ملاحظة: {row.decision_note}</p>
      )}
      {row.status === 'used' && <Changes row={row} />}
    </article>
  );
}

/**
 * «موافقات الطلبات»: what customers ask to change in an order that is confirmed. It lives inside «إدارة الطلبات» (the button of that page
 * opens it, /orders?view=approvals). Approving opens 24 hours in which the customer edits the SAME order himself (same number); refusing
 * tells him, and the order stays as it is. Cancelling is not here: the customer reaches us on WhatsApp for that.
 */
export default function OrderApprovals({ onBack }: { onBack: () => void }) {
  const { data: rows = [], isLoading, isError } = useOrderChangeRequests();
  const [tab, setTab] = useState<Tab | null>(null);

  const grouped = useMemo(() => {
    const out: Record<Tab, ChangeRequestRow[]> = { pending: [], answered: [], closed: [] };
    for (const row of rows) out[tabOf(row)].push(row);
    return out;
  }, [rows]);
  // open on what needs an answer; once nothing waits, on what was answered
  const active: Tab = tab ?? (grouped.pending.length > 0 ? 'pending' : grouped.answered.length > 0 ? 'answered' : 'pending');

  return (
    <div className="fade-in space-y-5" dir="rtl" data-testid="order-approvals">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="section-title">موافقات الطلبات</h1>
          <p className="section-subtitle">طلبات العملاء لتعديل طلب اتأكد. لما توافق، العميل بيعدّل نفس الطلب بنفسه خلال ٢٤ ساعة.</p>
        </div>
        <button
          type="button"
          onClick={onBack}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-gray-200 bg-white text-sm font-semibold text-gray-700 hover:bg-gray-50 transition-colors"
          data-testid="approvals-back"
        >
          <ArrowRight size={16} /> كل الطلبات
        </button>
      </div>

      <Pills<Tab>
        label="النوع"
        value={active}
        onChange={setTab}
        options={TABS.map((t) => ({ key: t.key, label: `${t.label} (${grouped[t.key].length})`, testId: `change-tab-${t.key}` }))}
      />

      {isLoading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-gray-500" data-testid="change-loading"><Loader2 className="animate-spin" size={18} /> جاري التحميل…</div>
      ) : isError ? (
        <p className="bg-red-50 text-red-700 rounded-2xl px-4 py-6 text-sm flex items-center gap-2 justify-center" data-testid="change-error">
          <AlertTriangle size={16} /> ما قدرناش نقرأ الطلبات. لو لسه محدّثتش قاعدة البيانات لـ«موافقات الطلبات» لازم تتحدّث الأول.
        </p>
      ) : grouped[active].length === 0 ? (
        <p className="text-sm text-gray-500 bg-white rounded-2xl shadow-sm px-4 py-10 text-center" data-testid="change-empty">
          {active === 'pending' ? 'مفيش طلبات تعديل مستنية ردّك.' : 'مفيش طلبات هنا.'}
        </p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2" data-testid="change-list">
          {grouped[active].map((row) => <RequestCard key={row.id} row={row} />)}
        </div>
      )}
    </div>
  );
}
