// What the book form's «مكان الكتاب» picker offers: the categories grouped under the section they sit in (a group for what sits in no
// section), and the series on their own. Pure helpers: no React, no Supabase.
//
// The form still saves through the old tables (products.category_id, product_categories, product_series) whose ids are the tree's ids,
// so only ids that exist there can be chosen. A section has no row in those tables: a book is under a section through its category.
import type { CatalogNode, NodeType } from './catalogTree';

export interface PickerItem {
  id: string;
  name: string;
  /** names of the nodes it sits inside, outermost first, the section left out (e.g. «الكتابة» for a category inside «الكتابة») */
  parents: string[];
  type: NodeType | null;
  /** false for a series that is switched off (shown only while the book is still in it) */
  active: boolean;
}

export interface PickerGroup {
  /** the section's id, or 'none' for what sits in no section */
  key: string;
  title: string;
  items: PickerItem[];
}

export interface PlacementPickerData {
  groups: PickerGroup[];
  series: PickerItem[];
}

export const NO_SECTION_KEY = 'none';
export const NO_SECTION_TITLE = 'خارج الأقسام';

interface Named { id: string; name: string }

const byOrder = (a: CatalogNode, b: CatalogNode) => a.sort_web - b.sort_web || a.name_ar.localeCompare(b.name_ar, 'ar');

/** Every node's position in a walk of the tree (siblings in website order), so items keep the order the owner sees in the tree. */
function walkOrder(nodes: readonly CatalogNode[]): Map<string, number> {
  const children = new Map<string | null, CatalogNode[]>();
  const ids = new Set(nodes.map((n) => n.id));
  for (const n of nodes) {
    const parent = n.parent_id && ids.has(n.parent_id) ? n.parent_id : null;
    children.set(parent, [...(children.get(parent) ?? []), n]);
  }
  const order = new Map<string, number>();
  const visit = (parent: string | null) => {
    for (const n of [...(children.get(parent) ?? [])].sort(byOrder)) {
      if (order.has(n.id)) continue; // a loop in bad data stops here
      order.set(n.id, order.size);
      visit(n.id);
    }
  };
  visit(null);
  return order;
}

/** From the root down to (not including) the node; bad data stops the walk. */
function chainOf(byId: ReadonlyMap<string, CatalogNode>, node: CatalogNode): CatalogNode[] {
  const out: CatalogNode[] = [];
  const seen = new Set<string>([node.id]);
  let cursor = node.parent_id;
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const parent = byId.get(cursor);
    if (!parent) break;
    out.unshift(parent);
    cursor = parent.parent_id;
  }
  return out;
}

/**
 * @param nodes       the catalog tree
 * @param categories  the categories the old table offers (what can be a book's primary or extra category)
 * @param series      the series the old table offers
 * @param keepSeries  series the book is already in (kept in the list even when switched off)
 */
export function buildPlacementPicker(
  nodes: readonly CatalogNode[],
  categories: readonly Named[],
  series: readonly Named[],
  keepSeries: readonly string[] = [],
): PlacementPickerData {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const order = walkOrder(nodes);
  const position = (id: string) => order.get(id) ?? Number.MAX_SAFE_INTEGER;

  const sectionGroups = new Map<string, PickerItem[]>();
  const loose: PickerItem[] = [];
  const sorted = [...categories].sort((a, b) => position(a.id) - position(b.id) || a.name.localeCompare(b.name, 'ar'));
  for (const category of sorted) {
    const node = byId.get(category.id);
    const chain = node ? chainOf(byId, node) : [];
    const section = chain.find((n) => n.type === 'section');
    const afterSection = section ? chain.slice(chain.indexOf(section) + 1) : chain;
    const item: PickerItem = {
      id: category.id,
      name: node?.name_ar ?? category.name,
      parents: afterSection.map((n) => n.name_ar),
      type: node?.type ?? null,
      active: node ? node.is_active : true,
    };
    if (section) sectionGroups.set(section.id, [...(sectionGroups.get(section.id) ?? []), item]);
    else loose.push(item);
  }

  const groups: PickerGroup[] = nodes
    .filter((n) => n.type === 'section' && sectionGroups.has(n.id))
    .sort((a, b) => position(a.id) - position(b.id))
    .map((n) => ({ key: n.id, title: n.name_ar, items: sectionGroups.get(n.id)! }));
  if (loose.length > 0) groups.push({ key: NO_SECTION_KEY, title: NO_SECTION_TITLE, items: loose });

  const seriesItems: PickerItem[] = [...series]
    .map((s): PickerItem => {
      const node = byId.get(s.id);
      return { id: s.id, name: node?.name_ar ?? s.name, parents: [], type: node?.type ?? 'series', active: node ? node.is_active : true };
    })
    .filter((s) => s.active || keepSeries.includes(s.id))
    .sort((a, b) => position(a.id) - position(b.id) || a.name.localeCompare(b.name, 'ar'));

  return { groups, series: seriesItems };
}

/** Strips the marks and the spaces that differ between how people type a name and how it is saved, for matching a search. */
export function normalizeSearch(text: string): string {
  return text
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** True when the item (its name or the names it sits inside) contains what was typed. */
export function itemMatches(item: PickerItem, query: string): boolean {
  const q = normalizeSearch(query);
  if (!q) return true;
  return normalizeSearch([item.name, ...item.parents].join(' ')).includes(q);
}
