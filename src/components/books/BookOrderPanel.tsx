import { useEffect, useMemo, useState } from 'react';
import { BookOpen, Info, Loader2, Save, Search, Trash2, Undo2 } from 'lucide-react';
import LiveFrame from '@/components/preview/LiveFrame';
import { Pills, PreviewShell } from '@/components/preview/PreviewControls';
import PreviewDock from '@/components/preview/PreviewDock';
import { Grip, gripButtonClass, useDragRows } from '@/components/catalog/useDragRows';
import { useCatalogNodes, useCatalogProducts, type CatalogProduct } from '@/hooks/useCatalog';
import { useBookOrder, useSaveBookOrder } from '@/hooks/useBookOrder';
import { fullOrder, moveToPosition, parsePosition, ranksOfOrder, sameAsSaved, unnumberedCount } from '@/lib/bookOrder';
import { NODE_TYPE_LABELS } from '@/lib/catalogTree';
import { reorderRelative, stepInList } from '@/lib/dragSort';
import { SITE_PREVIEW_READY, buildBookOrderMessage, siteOrigin, sitePreviewUrl } from '@/lib/livePreview';
import { newBooksText } from '@/lib/bookOrderText';
import { normalizeSearch } from '@/lib/placementPicker';

const SIZE = { mobile: { width: 390, height: 640 }, desktop: { width: 1100, height: 640 } } as const;

type Show = 'all' | 'unnumbered' | 'changed';

/** The number a book stands at: typed and confirmed with Enter (or by leaving the box), it moves the book there and pushes the others down. */
function RankBox({ position, title, onCommit }: { position: number; title: string; onCommit: (position: number) => void }) {
  const [text, setText] = useState(String(position));
  useEffect(() => setText(String(position)), [position]);
  const commit = () => {
    const wanted = parsePosition(text);
    if (wanted === null) {
      setText(String(position));
      return;
    }
    onCommit(wanted);
  };
  return (
    <input
      value={text}
      inputMode="numeric"
      dir="ltr"
      aria-label={`رقم الكتاب ${title}`}
      data-testid="rank-input"
      onChange={(e) => setText(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          setText(String(position));
          e.currentTarget.blur();
        }
      }}
      className="w-16 text-center font-bold text-gray-800 border border-gray-200 rounded-lg py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
    />
  );
}

/**
 * «ترتيب الكتب»: every book with its number. The number is the book's place wherever books are listed (a section, a series, a category,
 * the books page): the books of a category show in the order of their numbers, gaps and all. The unsaved order is drawn on the real
 * website next to the list.
 */
export default function BookOrderPanel() {
  const productsQuery = useCatalogProducts();
  const savedQuery = useBookOrder();
  const nodesQuery = useCatalogNodes();
  const save = useSaveBookOrder();

  const products = useMemo(() => productsQuery.data ?? [], [productsQuery.data]);
  const saved = useMemo(() => savedQuery.data ?? new Map<string, number>(), [savedQuery.data]);
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  // the books in the order the website shows them when nothing is numbered: alphabetical
  const alphabetical = useMemo(() => [...products].sort((a, b) => a.title.localeCompare(b.title, 'ar')).map((p) => p.id), [products]);
  // the unsaved list (null = no edit yet, so the list is what is saved)
  const [draft, setDraft] = useState<string[] | null>(null);
  const order = useMemo(() => {
    if (!draft) return fullOrder(alphabetical, saved);
    const known = draft.filter((id) => byId.has(id));
    const placed = new Set(known);
    return [...known, ...alphabetical.filter((id) => !placed.has(id))];
  }, [draft, alphabetical, saved, byId]);

  const dirty = draft !== null && !sameAsSaved(order, saved);
  const unnumbered = unnumberedCount(order, saved);
  const nothingSavedYet = saved.size === 0;

  const [query, setQuery] = useState('');
  const [show, setShow] = useState<Show>('all');
  const [device, setDevice] = useState<'mobile' | 'desktop'>('desktop');
  const [targetId, setTargetId] = useState('');
  const [lastMoved, setLastMoved] = useState<string | null>(null);
  // a book moved by its number (or the keyboard) can land far from where it was: bring it into view. A drag needs no scroll, the book is under the hand.
  const [scrollTo, setScrollTo] = useState<{ id: string } | null>(null);
  useEffect(() => {
    if (scrollTo) document.querySelector(`[data-book-id="${scrollTo.id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [scrollTo]);

  const positionOf = useMemo(() => ranksOfOrder(order), [order]);
  const rows = useMemo(() => {
    const q = normalizeSearch(query);
    return order
      .map((id) => byId.get(id))
      .filter((p): p is CatalogProduct => Boolean(p))
      .filter((p) => !q || normalizeSearch(`${p.title} ${p.author ?? ''}`).includes(q))
      .filter((p) => show === 'all' || (show === 'unnumbered' ? !saved.has(p.id) : saved.get(p.id) !== positionOf.get(p.id)));
  }, [order, byId, query, show, saved, positionOf]);
  const changedCount = useMemo(() => order.filter((id) => saved.has(id) && saved.get(id) !== positionOf.get(id)).length, [order, saved, positionOf]);

  const apply = (next: string[] | null, id: string, scroll: boolean) => {
    if (!next) return;
    setDraft(next);
    setLastMoved(id);
    if (scroll) setScrollTo({ id });
  };
  const move = (id: string, position: number) => apply(moveToPosition(order, id, position), id, true);
  const dnd = useDragRows({
    onDrop: (dragId, targetId, zone) => apply(reorderRelative(order, dragId, targetId, zone === 'after' ? 'after' : 'before'), dragId, false),
  });

  const onSave = async () => {
    await save.mutateAsync(order);
    setDraft(null);
    setLastMoved(null);
  };
  const onClear = async () => {
    if (!window.confirm('إلغاء كل الأرقام؟ الموقع هيرجع يعرض الكتب أبجديًا في كل مكان.')) return;
    await save.mutateAsync([]);
    setDraft(null);
    setLastMoved(null);
  };

  const nodes = useMemo(() => (nodesQuery.data ?? []).filter((n) => n.is_active), [nodesQuery.data]);
  const target = nodes.find((n) => n.id === targetId) ?? null;
  const message = useMemo(
    () => buildBookOrderMessage(dirty ? Object.fromEntries(ranksOfOrder(order)) : null, target ? { id: target.id, type: target.type } : null),
    [dirty, order, target],
  );

  if (productsQuery.isLoading || savedQuery.isLoading) {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-gray-500" data-testid="order-loading">
        <Loader2 className="animate-spin" size={18} /> جاري تحميل الكتب…
      </div>
    );
  }
  if (savedQuery.isError || productsQuery.isError) {
    return (
      <p className="bg-red-50 text-red-700 rounded-2xl px-4 py-6 text-sm text-center" data-testid="order-error">
        ما قدرناش نقرأ ترتيب الكتب. لو لسه محدّثتش قاعدة البيانات لـ«ترتيب الكتب» لازم تتحدّث الأول.
      </p>
    );
  }

  return (
    <div className="space-y-5 xl:space-y-0 xl:grid xl:grid-cols-[minmax(0,1fr)_520px] xl:gap-5 xl:items-start" data-testid="book-order">
      <PreviewDock>
        <PreviewShell
          testId="order-live-preview"
          title="معاينة حية"
          hint="الموقع الحقيقي بالترتيب اللي بتعدّله قبل ما تحفظ. اختار صفحة تشوف الكتب فيها."
          controls={
            <>
              <Pills<'mobile' | 'desktop'>
                label="حجم الشاشة"
                value={device}
                onChange={setDevice}
                options={[{ key: 'desktop', label: 'كمبيوتر', testId: 'order-device-desktop' }, { key: 'mobile', label: 'موبايل', testId: 'order-device-mobile' }]}
              />
              <select value={targetId} onChange={(e) => setTargetId(e.target.value)} aria-label="الصفحة اللي تظهر في المعاينة" className="input-field !w-auto text-xs" data-testid="order-target">
                <option value="">كل الكتب</option>
                {nodes.map((n) => (
                  <option key={n.id} value={n.id}>{NODE_TYPE_LABELS[n.type]} · {n.name_ar}</option>
                ))}
              </select>
            </>
          }
        >
          <LiveFrame
            key={`order-${device}`}
            testId="order-frame"
            title="معاينة ترتيب الكتب"
            src={sitePreviewUrl('/books')}
            origin={siteOrigin}
            readyType={SITE_PREVIEW_READY}
            message={message}
            phone={device === 'mobile'}
            {...SIZE[device]}
          />
        </PreviewShell>
      </PreviewDock>

      <div className="xl:col-start-1 xl:row-start-1 min-w-0 space-y-4">
        <section className="bg-white rounded-2xl shadow-sm p-4 space-y-3">
          <div className="flex gap-2 text-sm text-gray-600 leading-relaxed">
            <Info size={16} className="text-blue-600 shrink-0 mt-1" />
            <p>
              رقم الكتاب هو مكانه في أي تصنيف أو سلسلة أو قسم بيظهر فيه: الكتاب رقم ١ بيظهر أول كتاب في كل مكان هو فيه. مش لازم يكون في كل تصنيف كتب من أول ١٠:
              لو التصنيف فيه الكتب ١١ و٢٠ و٢١ و٤٥ بيظهروا بالترتيب ده. اسحب الكتاب من المقبض (⋮⋮) لمكانه، أو اكتب رقمه واضغط Enter، وباقي الكتب بتتزحزح مكانها.
            </p>
          </div>
          {nothingSavedYet && (
            <p className="text-xs bg-amber-50 text-amber-800 rounded-xl px-3 py-2" data-testid="order-fresh">
              لسه ما رقّمتش الكتب، فالموقع والتطبيق بيعرضوها أبجديًا. غيّر رقم أي كتاب، وأول ما تحفظ كل الكتب بتاخد أرقامها الحالية.
            </p>
          )}
          {!nothingSavedYet && unnumbered > 0 && (
            <p className="text-xs bg-amber-50 text-amber-800 rounded-xl px-3 py-2" data-testid="order-new-books">
              فيه {newBooksText(unnumbered)} بدون رقم، بيظهروا بعد كل الكتب المرقّمة. اضغط «حفظ الترتيب» عشان ياخدوا أرقامهم.
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <label className="relative flex-1 min-w-[200px]">
              <Search size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="ابحث باسم الكتاب أو المؤلف" className="input-field !pr-9" data-testid="order-search" />
            </label>
            <Pills<Show>
              label="اعرض"
              value={show}
              onChange={setShow}
              options={[
                { key: 'all', label: `الكل (${order.length})`, testId: 'order-show-all' },
                { key: 'unnumbered', label: `بدون رقم (${unnumbered})`, testId: 'order-show-unnumbered' },
                { key: 'changed', label: `اتغيّر (${changedCount})`, testId: 'order-show-changed' },
              ]}
            />
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <button type="button" onClick={() => void onSave()} disabled={(!dirty && unnumbered === 0) || save.isPending} className="btn-primary flex items-center gap-2 disabled:opacity-50" data-testid="order-save">
              {save.isPending ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} حفظ الترتيب
            </button>
            <button type="button" onClick={() => { setDraft(null); setLastMoved(null); }} disabled={!dirty || save.isPending} className="px-4 py-2 rounded-xl border border-gray-200 text-sm font-semibold text-gray-600 hover:bg-gray-50 disabled:opacity-40 flex items-center gap-1.5" data-testid="order-undo">
              <Undo2 size={14} /> تراجع
            </button>
            {saved.size > 0 && (
              <button type="button" onClick={() => void onClear()} disabled={save.isPending} className="px-3 py-2 rounded-xl text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-40 flex items-center gap-1.5 mr-auto" data-testid="order-clear">
                <Trash2 size={13} /> إلغاء كل الأرقام
              </button>
            )}
            {dirty && <span className="text-xs text-amber-700 font-semibold" data-testid="order-dirty">فيه تعديلات مش محفوظة (شايفها في المعاينة)</span>}
          </div>
        </section>

        {rows.length === 0 ? (
          <p className="text-sm text-gray-500 bg-white rounded-2xl shadow-sm px-4 py-8 text-center" data-testid="order-empty">مفيش كتب مطابقة.</p>
        ) : (
          <ol className="bg-white rounded-2xl shadow-sm divide-y divide-gray-100" data-testid="order-list">
            {rows.map((p) => {
              const position = positionOf.get(p.id) ?? 0;
              const was = saved.get(p.id);
              const moved = was !== undefined && was !== position;
              return (
                <li
                  key={p.id}
                  data-testid="order-row"
                  data-book-id={p.id}
                  className={`flex items-center gap-3 px-3 py-2.5 ${p.id === lastMoved ? 'bg-blue-50' : ''} ${dnd.rowClass(p.id)}`}
                  {...dnd.rowProps(p.id)}
                >
                  <button
                    type="button"
                    className={gripButtonClass}
                    data-testid="drag-handle"
                    {...dnd.handleProps(p.id, p.title, (dir) => apply(stepInList(order, p.id, dir), p.id, true))}
                  >
                    <Grip />
                  </button>
                  <RankBox position={position} title={p.title} onCommit={(n) => move(p.id, n)} />
                  <div className="w-9 h-12 rounded-md bg-gray-100 overflow-hidden shrink-0 flex items-center justify-center">
                    {p.cover_url ? <img src={p.cover_url} alt="" loading="lazy" className="w-full h-full object-cover" /> : <BookOpen size={16} className="text-gray-300" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-gray-800 truncate">{p.title}</p>
                    <p className="text-xs text-gray-500 truncate">{p.author ?? ''}</p>
                    {(!p.is_active || (!nothingSavedYet && was === undefined) || moved) && (
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        {!p.is_active && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-gray-100 text-gray-500">غير مفعّل</span>}
                        {!nothingSavedYet && was === undefined && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-700" data-testid="chip-unnumbered">بدون رقم</span>}
                        {moved && <span className="text-[10px] font-semibold text-gray-400" data-testid="chip-was">كان {was}</span>}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
}
