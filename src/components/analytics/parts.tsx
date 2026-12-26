// The building blocks of the analytics page (and of the home charts that show the same numbers).
import { useId, useState, type ReactNode } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { BarChart2, Loader2, TrendingDown, TrendingUp } from 'lucide-react';
import { cash, changeText, count, ordersWord, percent } from '@/lib/analytics/words';

export const BLUE = '#1D4ED8';
export const GREEN = '#059669';

export function Panel({ title, hint, action, children, testId, className = '' }: {
  title: ReactNode; hint?: ReactNode; action?: ReactNode; children: ReactNode; testId?: string; className?: string;
}) {
  return (
    <section data-testid={testId} className={`bg-white rounded-2xl shadow-sm p-5 sm:p-6 min-w-0 ${className}`}>
      <div className="flex items-start justify-between gap-3 flex-wrap mb-4">
        <div className="min-w-0">
          <h3 className="font-bold text-gray-800">{title}</h3>
          {hint && <p className="text-xs text-gray-500 mt-0.5">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T; options: readonly { key: T; label: string }[]; onChange: (v: T) => void; label: string;
}) {
  return (
    <div role="group" aria-label={label} className="flex items-center bg-gray-100 rounded-xl p-1">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          aria-pressed={value === o.key}
          onClick={() => onChange(o.key)}
          className={`text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors ${value === o.key ? 'bg-white shadow-sm text-blue-700' : 'text-gray-600 hover:text-gray-800'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Waiting({ height = 220 }: { height?: number }) {
  return (
    <div className="flex items-center justify-center bg-gray-50 rounded-xl animate-pulse" style={{ height }}>
      <Loader2 size={24} className="text-gray-300 animate-spin" />
    </div>
  );
}

export function Nothing({ text = 'مفيش بيانات في الفترة دي', hint }: { text?: string; hint?: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-10 text-center">
      <BarChart2 size={32} className="text-gray-200 mb-2" />
      <p className="text-sm font-medium text-gray-500">{text}</p>
      {hint && <p className="text-xs text-gray-500 mt-1 max-w-xs">{hint}</p>}
    </div>
  );
}

/* ── A number ── */

export function StatCard({ label, value, sub, icon, color, delta, better = 'up', loading, testId }: {
  label: string; value: string; sub?: ReactNode; icon: ReactNode; color: string;
  /** Change against the earlier stretch in percent; null = nothing to compare with */
  delta?: number | null;
  /** Which way is good news */
  better?: 'up' | 'down' | 'neither';
  loading?: boolean; testId?: string;
}) {
  const shown = delta === null || delta === undefined ? null : Math.round(delta);
  const tone = !shown || better === 'neither' ? 'text-gray-500' : (shown > 0) === (better === 'up') ? 'text-green-700' : 'text-red-600';
  return (
    <div data-testid={testId} className="bg-white rounded-2xl p-5 shadow-sm card-hover relative min-w-0">
      <div className="flex items-center justify-between mb-3">
        <div className={`w-11 h-11 rounded-xl flex items-center justify-center ${color}`}>{icon}</div>
        {!loading && shown !== null && (
          <span data-testid="delta" className={`flex items-center gap-1 text-xs font-bold ${tone}`} title="مقارنة بالفترة اللي قبلها">
            {shown > 0 ? <TrendingUp size={13} aria-hidden /> : shown < 0 ? <TrendingDown size={13} aria-hidden /> : null}
            <span dir="ltr">{changeText(shown)}</span>
          </span>
        )}
      </div>
      {loading ? <div className="h-8 bg-gray-100 rounded-lg animate-pulse w-24 mb-1" /> : <p className="text-2xl font-black text-gray-800 break-words">{value}</p>}
      <p className="text-sm text-gray-600 mt-0.5">{label}</p>
      {sub && !loading && <p className="text-xs text-gray-500 mt-1">{sub}</p>}
    </div>
  );
}

/* ── Places, ranked ── */

export interface PlaceRow { key: string; name: string; note?: string; orders: number; revenue: number; percentage: number; inside?: { name: string; orders: number }[] }

/**
 * The places orders go to, most orders first. Pointing at a place (or reaching it with the keyboard, or tapping it on a phone) opens its
 * details: how many orders, what share of them, how much they are worth, and the cities inside a governorate.
 */
export function PlaceBars({ rows, currency, first = 8, shareOf }: { rows: readonly PlaceRow[]; currency: string; first?: number; shareOf: string }) {
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const id = useId();
  const shown = all ? rows : rows.slice(0, first);

  return (
    <>
      <ul className="space-y-1">
        {shown.map((r) => (
          <li key={r.key} className="relative" onMouseEnter={() => setOpen(r.key)} onMouseLeave={() => setOpen(null)}>
            <button
              type="button"
              data-testid="place-row"
              onFocus={() => setOpen(r.key)}
              onBlur={() => setOpen(null)}
              onClick={() => setOpen(r.key)}
              onKeyDown={(e) => { if (e.key === 'Escape') setOpen(null); }}
              aria-describedby={open === r.key ? `${id}-tip` : undefined}
              className={`w-full text-right rounded-xl px-2 py-2 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${open === r.key ? 'bg-blue-50' : ''}`}
            >
              <span className="flex items-baseline justify-between gap-3 text-sm mb-1.5">
                <span className="min-w-0 flex items-baseline flex-wrap gap-x-2">
                  <span className="font-semibold text-gray-800">{r.name}</span>
                  {r.note && <span className="text-xs text-gray-500">{r.note}</span>}
                </span>
                <span className="flex items-baseline gap-3 flex-shrink-0">
                  <span className="text-gray-600">{ordersWord(r.orders)}</span>
                  <span className="font-bold text-gray-800 min-w-[3rem] text-left">{percent(r.percentage)}</span>
                </span>
              </span>
              <span className="block w-full h-2 bg-gray-100 rounded-full overflow-hidden">
                <span className="block h-full rounded-full" style={{ width: `${r.percentage}%`, background: BLUE }} />
              </span>
            </button>

            {open === r.key && (
              <div
                id={`${id}-tip`}
                role="tooltip"
                data-testid="place-tip"
                className="absolute z-20 bottom-full inset-x-0 mx-auto mb-1 w-max max-w-full bg-white rounded-xl shadow-lg border border-gray-200 px-4 py-3 text-xs text-gray-600 pointer-events-none space-y-1"
              >
                <p className="font-bold text-sm text-gray-800">{r.name}{r.note ? ` (${r.note})` : ''}</p>
                <p>عدد الطلبات: <b className="text-gray-800">{ordersWord(r.orders)}</b></p>
                <p>النسبة: <b className="text-gray-800">{percent(r.percentage)}</b> {shareOf}</p>
                <p>قيمة الطلبات: <b className="text-gray-800">{cash(r.revenue, currency, true)}</b></p>
                {r.inside && r.inside.length > 0 && (
                  <p>
                    المدن: {r.inside.slice(0, 4).map((c) => `${c.name} (${count(c.orders)})`).join('، ')}
                    {r.inside.length > 4 ? ` و${count(r.inside.length - 4)} كمان` : ''}
                  </p>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      {rows.length > first && (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-3 text-xs font-semibold text-blue-700 hover:underline">
          {all ? 'اعرض أقل' : `اعرض الكل (${count(rows.length)})`}
        </button>
      )}
    </>
  );
}

/* ── Shares of a whole ── */

export interface SliceRow { name: string; count: number; value: number; percentage: number; color: string }

const SliceTip = ({ active, payload, currency }: { active?: boolean; payload?: { payload: SliceRow }[]; currency: string }) => {
  const s = active ? payload?.[0]?.payload : undefined;
  if (!s) return null;
  return (
    <div dir="rtl" className="bg-white rounded-xl shadow-lg border border-gray-200 px-3 py-2 text-xs text-gray-600 space-y-0.5">
      <p className="font-bold text-gray-800">{s.name}</p>
      <p>{ordersWord(s.count)} ({percent(s.percentage)})</p>
      <p>{cash(s.value, currency, true)}</p>
    </div>
  );
};

export function Slices({ rows, currency }: { rows: readonly SliceRow[]; currency: string }) {
  return (
    <div className="flex flex-col sm:flex-row items-center gap-5">
      <div className="w-[180px] h-[180px] flex-shrink-0" aria-hidden>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={[...rows]} cx="50%" cy="50%" innerRadius={50} outerRadius={80} paddingAngle={rows.length > 1 ? 2 : 0} dataKey="count" nameKey="name" isAnimationActive={false}>
              {rows.map((r) => <Cell key={r.name} fill={r.color} stroke="#fff" />)}
            </Pie>
            <Tooltip content={<SliceTip currency={currency} />} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <ul className="flex-1 w-full space-y-2.5">
        {rows.map((r) => (
          <li key={r.name} data-testid="slice-row" className="flex items-center justify-between gap-3 text-sm">
            <span className="flex items-center gap-2 min-w-0">
              <span className="w-3 h-3 rounded-full flex-shrink-0" style={{ background: r.color }} />
              <span className="text-gray-700">{r.name}</span>
            </span>
            <span className="flex items-baseline gap-3 flex-shrink-0">
              <span className="text-gray-600">{ordersWord(r.count)}</span>
              <span className="font-bold text-gray-800 min-w-[3rem] text-left">{percent(r.percentage)}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ── What a point of a chart says ── */

export interface TipLine { key: string; name: string; color?: string; text: (v: number) => string }

export const PointTip = ({ active, payload, lines }: { active?: boolean; payload?: { payload: Record<string, unknown> }[]; lines: readonly TipLine[] }) => {
  const p = active ? payload?.[0]?.payload : undefined;
  if (!p) return null;
  return (
    <div dir="rtl" className="bg-white rounded-xl shadow-lg border border-gray-200 px-3 py-2 text-xs text-gray-600 space-y-1">
      <p className="font-bold text-gray-800">{String(p.title ?? p.label ?? '')}</p>
      {lines.map((l) => (
        <p key={l.key} className="flex items-center gap-1.5">
          {l.color && <span className="w-2 h-2 rounded-full" style={{ background: l.color }} />}
          {l.name}: <b className="text-gray-800">{l.text(Number(p[l.key] ?? 0))}</b>
        </p>
      ))}
    </div>
  );
};
