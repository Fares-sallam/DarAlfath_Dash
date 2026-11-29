import { describe, expect, it } from 'vitest';
import type { CatalogNode } from './catalogTree';
import { NO_SECTION_KEY, buildPlacementPicker, itemMatches, normalizeSearch } from './placementPicker';

function node(id: string, over: Partial<CatalogNode> = {}): CatalogNode {
  return {
    id, parent_id: null, type: 'category', name_ar: id, name_en: null, slug: id, description_ar: null, description_en: null,
    image_url: null, icon: null, color: null, is_active: true, featured: false, show_web: true, show_app: true,
    sort_web: 0, sort_app: 0, show_in_menu_web: false, show_in_bar_web: true, show_in_bar_app: true, hide_when_empty: true,
    books_sort_web: 'manual', books_sort_app: 'manual', starts_at: null, ends_at: null, seo_title: null, seo_description: null, intro_ar: null, intro_en: null, video_url: null, intro_media: 'auto', intro_image_url: null, intro_align: 'right', intro_font_px: 16, intro_pad_right: 0, intro_pad_left: 0, intro_text_pos: 'side', page_layout: 'auto',
    strips_limit: 12, show_as_strip: true, legacy_table: null, legacy_id: null, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', ...over,
  };
}
const named = (...nodes: CatalogNode[]) => nodes.map((n) => ({ id: n.id, name: n.name_ar }));

// قسمين، تصنيفات جواهم (واحد جواه تصنيف تاني)، مجموعة وسلسلة من غير قسم، وسلسلة مطفية
const sec1 = node('قسم أول', { type: 'section', sort_web: 0 });
const sec2 = node('قسم تاني', { type: 'section', sort_web: 1 });
const writing = node('الكتابة', { parent_id: sec1.id, sort_web: 0 });
const pen = node('علم بالقلم', { parent_id: writing.id });
const math = node('الحساب', { parent_id: sec1.id, sort_web: 1 });
const stories = node('قصص', { parent_id: sec2.id });
const free = node('مجموعة حرة', { type: 'collection', sort_web: 5 });
const seriesOn = node('سلسلة شغالة', { type: 'series', sort_web: 6 });
const seriesOff = node('سلسلة مطفية', { type: 'series', is_active: false, sort_web: 7 });
const nodes = [sec1, sec2, writing, pen, math, stories, free, seriesOn, seriesOff];
const categories = named(writing, pen, math, stories, free);
const series = named(seriesOn, seriesOff);

describe('buildPlacementPicker', () => {
  it('groups the categories under their section, in the tree order, and puts the rest in «خارج الأقسام»', () => {
    const { groups } = buildPlacementPicker(nodes, categories, series);
    expect(groups.map((g) => g.title)).toEqual(['قسم أول', 'قسم تاني', 'خارج الأقسام']);
    expect(groups[0].items.map((i) => i.id)).toEqual(['الكتابة', 'علم بالقلم', 'الحساب']);
    expect(groups[1].items.map((i) => i.id)).toEqual(['قصص']);
    expect(groups[2].key).toBe(NO_SECTION_KEY);
    expect(groups[2].items.map((i) => i.id)).toEqual(['مجموعة حرة']);
  });

  it('says what a category sits inside (the section itself is the group, so it is left out)', () => {
    const { groups } = buildPlacementPicker(nodes, categories, series);
    const pick = (id: string) => groups.flatMap((g) => g.items).find((i) => i.id === id)!;
    expect(pick('علم بالقلم').parents).toEqual(['الكتابة']);
    expect(pick('الكتابة').parents).toEqual([]);
    expect(pick('مجموعة حرة').type).toBe('collection');
  });

  it('leaves out a section with nothing to choose in it, and never offers a section itself', () => {
    const empty = node('قسم فاضي', { type: 'section' });
    const { groups } = buildPlacementPicker([...nodes, empty], categories, series);
    expect(groups.map((g) => g.title)).not.toContain('قسم فاضي');
    expect(groups.flatMap((g) => g.items).some((i) => i.type === 'section')).toBe(false);
  });

  it('keeps a category the tree does not know in «خارج الأقسام» (nothing disappears)', () => {
    const { groups } = buildPlacementPicker(nodes, [...categories, { id: 'ghost', name: 'تصنيف شبح' }], series);
    expect(groups.at(-1)!.items.map((i) => i.id)).toEqual(['مجموعة حرة', 'ghost']);
  });

  it('lists series that are on, and a switched-off one only while the book is still in it', () => {
    expect(buildPlacementPicker(nodes, categories, series).series.map((s) => s.id)).toEqual(['سلسلة شغالة']);
    const kept = buildPlacementPicker(nodes, categories, series, ['سلسلة مطفية']).series;
    expect(kept.map((s) => [s.id, s.active])).toEqual([['سلسلة شغالة', true], ['سلسلة مطفية', false]]);
  });

  it('survives a loop in the tree', () => {
    const a = node('a', { parent_id: 'b' });
    const b = node('b', { parent_id: 'a' });
    const out = buildPlacementPicker([a, b], named(a, b), []);
    expect(out.groups.flatMap((g) => g.items).map((i) => i.id).sort()).toEqual(['a', 'b']);
  });
});

describe('search', () => {
  const item = { id: 'x', name: 'الأنشطة والمتابعة', parents: ['الكتابة'], type: 'category' as const, active: true };
  it('matches a name or the names it sits inside, ignoring marks and look-alike letters', () => {
    expect(itemMatches(item, '')).toBe(true);
    expect(itemMatches(item, 'انشطه')).toBe(true);
    expect(itemMatches(item, 'الكتابه')).toBe(true);
    expect(itemMatches(item, 'نحو')).toBe(false);
  });
  it('normalises', () => {
    expect(normalizeSearch('  إملاء  ')).toBe('املاء');
  });
});
