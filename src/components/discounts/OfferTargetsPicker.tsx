import { useMemo, useState } from 'react';
import { BookOpen, Check, FolderTree, Plus, Search, X } from 'lucide-react';
import { useCatalogCounts, useCatalogNodes, useCatalogProducts } from '@/hooks/useCatalog';
import { buildTree, formatBookCount, NODE_TYPE_LABELS } from '@/lib/catalogTree';

/** What an offer covers: hand-picked books and/or catalog items (a section, a series or a category: everything under it counts). */
export default function OfferTargetsPicker({
  productIds,
  nodeIds,
  onChange,
}: {
  productIds: string[];
  nodeIds: string[];
  onChange: (next: { productIds: string[]; nodeIds: string[] }) => void;
}) {
  const { data: products = [] } = useCatalogProducts();
  const { data: nodes = [] } = useCatalogNodes();
  const { data: counts } = useCatalogCounts();
  const [bookQuery, setBookQuery] = useState('');
  const [nodeQuery, setNodeQuery] = useState('');

  const activeBooks = useMemo(() => products.filter((p) => p.is_active), [products]);
  const bookById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const pickedBooks = useMemo(() => new Set(productIds), [productIds]);
  const pickedNodes = useMemo(() => new Set(nodeIds), [nodeIds]);

  const q = bookQuery.trim().toLowerCase();
  const results = useMemo(
    () => (q ? activeBooks.filter((p) => `${p.title} ${p.author ?? ''}`.toLowerCase().includes(q)) : activeBooks),
    [activeBooks, q],
  );
  const shown = results.slice(0, 40);

  const rows = useMemo(
    () => buildTree(nodes, 'web', new Set(nodes.map((n) => n.id)), nodeQuery),
    [nodes, nodeQuery],
  );

  const toggleBook = (id: string) =>
    onChange({ nodeIds, productIds: pickedBooks.has(id) ? productIds.filter((x) => x !== id) : [...productIds, id] });
  const toggleNode = (id: string) =>
    onChange({ productIds, nodeIds: pickedNodes.has(id) ? nodeIds.filter((x) => x !== id) : [...nodeIds, id] });
  const addAllResults = () => onChange({ nodeIds, productIds: [...new Set([...productIds, ...results.map((p) => p.id)])] });

  return (
    <div className="space-y-5" data-testid="offer-targets">
      {/* ── hand-picked books ─────────────────────────────────────────────────────── */}
      <section>
        <div className="flex items-center gap-2 mb-1.5">
          <BookOpen size={15} className="text-indigo-600" />
          <h4 className="text-sm font-bold text-gray-700">كتب بعينها</h4>
          <span className="text-xs text-gray-400">{productIds.length ? `${productIds.length} مختار` : 'اختياري'}</span>
        </div>

        {productIds.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mb-2" data-testid="offer-book-chips">
            {productIds.map((id) => (
              <span
                key={id}
                data-testid="offer-book-chip"
                className="inline-flex items-center gap-1 rounded-full bg-indigo-50 text-indigo-700 text-xs font-semibold ps-3 pe-1.5 py-1 max-w-full"
              >
                <span className="truncate max-w-[14rem]">{bookById.get(id)?.title ?? 'كتاب'}</span>
                <button type="button" onClick={() => toggleBook(id)} aria-label={`إزالة ${bookById.get(id)?.title ?? 'الكتاب'}`} className="p-0.5 rounded-full hover:bg-indigo-100">
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="relative">
          <input
            data-testid="offer-book-search"
            value={bookQuery}
            onChange={(e) => setBookQuery(e.target.value)}
            placeholder="ابحث باسم الكتاب أو المؤلف…"
            className="input-field pr-10"
          />
          <Search size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400" />
        </div>
        <div className="mt-2 max-h-52 overflow-y-auto rounded-xl border border-gray-100 divide-y divide-gray-50">
          {shown.map((p) => {
            const on = pickedBooks.has(p.id);
            return (
              <button
                key={p.id}
                type="button"
                data-testid="offer-book-result"
                aria-pressed={on}
                onClick={() => toggleBook(p.id)}
                className={`w-full flex items-center gap-3 px-3 py-2 text-start text-sm transition-colors ${on ? 'bg-indigo-50' : 'hover:bg-gray-50'}`}
              >
                <span className="w-7 h-9 rounded bg-gray-100 overflow-hidden flex-shrink-0">
                  {p.cover_url && <img src={p.cover_url} alt="" className="w-full h-full object-cover" loading="lazy" />}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block truncate font-medium text-gray-800">{p.title}</span>
                  {p.author && <span className="block truncate text-xs text-gray-400">{p.author}</span>}
                </span>
                {on ? <Check size={16} className="text-indigo-600 flex-shrink-0" /> : <Plus size={16} className="text-gray-300 flex-shrink-0" />}
              </button>
            );
          })}
          {shown.length === 0 && <p className="px-3 py-4 text-sm text-gray-400 text-center">لا توجد كتب بهذا الاسم.</p>}
        </div>
        <div className="flex items-center justify-between mt-1.5 text-xs text-gray-400">
          <span>{results.length > shown.length ? `عرض ${shown.length} من ${results.length}، اكتب أكتر لتضييق النتائج` : `${results.length} كتاب`}</span>
          {q && results.length > 0 && results.length <= 200 && (
            <button type="button" data-testid="offer-add-all-results" onClick={addAllResults} className="text-indigo-600 font-semibold hover:underline">
              إضافة كل النتائج ({results.length})
            </button>
          )}
        </div>
      </section>

      {/* ── catalog items ─────────────────────────────────────────────────────────── */}
      <section>
        <div className="flex items-center gap-2 mb-1.5">
          <FolderTree size={15} className="text-amber-600" />
          <h4 className="text-sm font-bold text-gray-700">قسم أو سلسلة أو تصنيف</h4>
          <span className="text-xs text-gray-400">{nodeIds.length ? `${nodeIds.length} مختار` : 'اختياري'}</span>
        </div>
        <p className="text-xs text-gray-400 mb-2">اختيار عنصر يشمل كل الكتب اللي فيه وفي كل ما تحته، وأي كتاب يُضاف له لاحقًا.</p>

        {nodeIds.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mb-2" data-testid="offer-node-chips">
            {nodeIds.map((id) => {
              const n = nodeById.get(id);
              return (
                <span key={id} data-testid="offer-node-chip" className="inline-flex items-center gap-1 rounded-full bg-amber-50 text-amber-800 text-xs font-semibold ps-3 pe-1.5 py-1">
                  <span className="text-[10px] opacity-70">{n ? NODE_TYPE_LABELS[n.type] : ''}</span>
                  <span className="truncate max-w-[12rem]">{n?.name_ar ?? 'عنصر'}</span>
                  <button type="button" onClick={() => toggleNode(id)} aria-label={`إزالة ${n?.name_ar ?? 'العنصر'}`} className="p-0.5 rounded-full hover:bg-amber-100">
                    <X size={12} />
                  </button>
                </span>
              );
            })}
          </div>
        )}

        <div className="relative">
          <input
            data-testid="offer-node-search"
            value={nodeQuery}
            onChange={(e) => setNodeQuery(e.target.value)}
            placeholder="ابحث في الأقسام والسلاسل والتصنيفات…"
            className="input-field pr-10"
          />
          <Search size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400" />
        </div>
        <div className="mt-2 max-h-52 overflow-y-auto rounded-xl border border-gray-100 divide-y divide-gray-50">
          {rows.map(({ node, depth }) => {
            const on = pickedNodes.has(node.id);
            return (
              <button
                key={node.id}
                type="button"
                data-testid="offer-node-row"
                aria-pressed={on}
                onClick={() => toggleNode(node.id)}
                style={{ paddingInlineStart: `${12 + depth * 18}px` }}
                className={`w-full flex items-center gap-2 pe-3 py-2 text-start text-sm transition-colors ${on ? 'bg-amber-50' : 'hover:bg-gray-50'}`}
              >
                <span className="text-[10px] font-bold rounded bg-gray-100 text-gray-500 px-1.5 py-0.5 flex-shrink-0">{NODE_TYPE_LABELS[node.type]}</span>
                <span className="flex-1 min-w-0 truncate font-medium text-gray-800">{node.name_ar}</span>
                <span className="text-xs text-gray-400 flex-shrink-0">{formatBookCount(counts?.get(node.id))}</span>
                {on ? <Check size={16} className="text-amber-600 flex-shrink-0" /> : <Plus size={16} className="text-gray-300 flex-shrink-0" />}
              </button>
            );
          })}
          {rows.length === 0 && <p className="px-3 py-4 text-sm text-gray-400 text-center">لا توجد عناصر بهذا الاسم.</p>}
        </div>
      </section>
    </div>
  );
}
