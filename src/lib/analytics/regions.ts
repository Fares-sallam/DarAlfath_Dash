// Where the orders go: the governorates on their own and the cities on their own. Pure.

export const GOVERNORATES = [
  'القاهرة', 'الجيزة', 'الإسكندرية', 'بورسعيد', 'السويس', 'دمياط', 'الدقهلية', 'الشرقية', 'القليوبية', 'كفر الشيخ', 'الغربية', 'المنوفية',
  'البحيرة', 'الإسماعيلية', 'بني سويف', 'الفيوم', 'المنيا', 'أسيوط', 'سوهاج', 'قنا', 'أسوان', 'الأقصر', 'البحر الأحمر', 'الوادي الجديد',
  'مطروح', 'شمال سيناء', 'جنوب سيناء',
] as const;

/** The same place written another way: hamzas, ة/ه, ى/ي, tashkeel, spaces and letter case are ignored. */
export function normPlace(value?: string | null): string {
  return (value ?? '')
    .normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const bare = (value: string) => normPlace(value).replace(/^محافظه /, '').replace(/ governorate$/, '').replace(/^ال/, '').replace(/ /g, '');

const ALIASES: Record<string, (typeof GOVERNORATES)[number]> = {
  cairo: 'القاهرة', giza: 'الجيزة', alexandria: 'الإسكندرية', 'port said': 'بورسعيد', suez: 'السويس', damietta: 'دمياط', dakahlia: 'الدقهلية',
  sharqia: 'الشرقية', 'al sharqia': 'الشرقية', qalyubia: 'القليوبية', 'kafr el sheikh': 'كفر الشيخ', gharbia: 'الغربية', monufia: 'المنوفية', menoufia: 'المنوفية',
  beheira: 'البحيرة', ismailia: 'الإسماعيلية', 'beni suef': 'بني سويف', faiyum: 'الفيوم', fayoum: 'الفيوم', minya: 'المنيا', asyut: 'أسيوط', assiut: 'أسيوط',
  sohag: 'سوهاج', qena: 'قنا', aswan: 'أسوان', luxor: 'الأقصر', 'red sea': 'البحر الأحمر', 'new valley': 'الوادي الجديد', matrouh: 'مطروح', 'مرسي مطروح': 'مطروح',
  'north sinai': 'شمال سيناء', 'south sinai': 'جنوب سيناء',
};

const byName = new Map<string, string>([
  ...GOVERNORATES.map((g): [string, string] => [bare(g), g]),
  ...Object.entries(ALIASES).map(([alias, g]): [string, string] => [bare(alias), g]),
]);

const tidy = (value?: string | null) => (value ?? '').replace(/\s+/g, ' ').trim();

export interface RegionOrder {
  total_price: number | string | null;
  shipping_address?: { governorate?: string | null; city?: string | null } | null;
}

/**
 * The governorate of an order. A name written another way is brought back to its one spelling; a name that is not an Egyptian
 * governorate stays as written. With no governorate, the city says it only when it is itself a governorate's name. null = no address.
 */
export function governorateOf(order: RegionOrder): string | null {
  const written = tidy(order.shipping_address?.governorate);
  if (written) return byName.get(bare(written)) ?? written;
  const city = tidy(order.shipping_address?.city);
  return city ? byName.get(bare(city)) ?? null : null;
}

export interface RegionStat {
  key: string;
  name: string;
  orders: number;
  revenue: number;
  /** Of the orders that have a governorate (or, for the cities, a city), 0..100 */
  percentage: number;
}
export interface GovernorateStat extends RegionStat { cities: { name: string; orders: number }[] }
export interface CityStat extends RegionStat { governorate: string }

export interface Regions {
  governorates: GovernorateStat[];
  cities: CityStat[];
  /** Orders counted in the governorates' percentages */
  located: number;
  /** Orders counted in the cities' percentages */
  withCity: number;
  /** Orders with no address at all: an e-book bought inside the app */
  unlocated: number;
}

const byOrders = (a: RegionStat, b: RegionStat) => b.orders - a.orders || b.revenue - a.revenue || a.name.localeCompare(b.name, 'ar');

/** A city written in more than one way is shown the way most orders write it (the newer one when they are even). */
class Spellings {
  private seen = new Map<string, Map<string, number>>();
  add(city: string) {
    const ways = this.seen.get(normPlace(city)) ?? new Map<string, number>();
    const times = (ways.get(city) ?? 0) + 1;
    ways.delete(city); // back to the end: the newest one is last
    ways.set(city, times);
    this.seen.set(normPlace(city), ways);
  }
  best(city: string): string {
    let best = city;
    let most = 0;
    for (const [way, times] of this.seen.get(normPlace(city)) ?? []) if (times >= most) { best = way; most = times; }
    return best;
  }
}

export function regionsOf(orders: readonly RegionOrder[]): Regions {
  const govs = new Map<string, { orders: number; revenue: number; cities: Map<string, { name: string; orders: number }> }>();
  const cities = new Map<string, { name: string; governorate: string; orders: number; revenue: number }>();
  const spellings = new Spellings();
  let located = 0;
  let withCity = 0;

  for (const order of orders) {
    const price = Number(order.total_price) || 0;
    const gov = governorateOf(order);
    const city = tidy(order.shipping_address?.city);
    if (city) spellings.add(city);
    if (gov) {
      located += 1;
      const g = govs.get(gov) ?? { orders: 0, revenue: 0, cities: new Map() };
      g.orders += 1;
      g.revenue += price;
      if (city) {
        const inside = g.cities.get(normPlace(city)) ?? { name: city, orders: 0 };
        inside.orders += 1;
        g.cities.set(normPlace(city), inside);
      }
      govs.set(gov, g);
    }
    if (city) {
      withCity += 1;
      // the same city name exists in more than one governorate (الجمالية, دار السلام…): each is its own
      const key = `${gov ?? ''}|${normPlace(city)}`;
      const c = cities.get(key) ?? { name: city, governorate: gov ?? '', orders: 0, revenue: 0 };
      c.orders += 1;
      c.revenue += price;
      cities.set(key, c);
    }
  }

  return {
    located,
    withCity,
    unlocated: orders.filter((o) => !governorateOf(o) && !tidy(o.shipping_address?.city)).length,
    governorates: [...govs.entries()]
      .map(([name, g]) => ({
        key: name, name, orders: g.orders, revenue: g.revenue, percentage: (g.orders / located) * 100,
        cities: [...g.cities.values()].map((c) => ({ ...c, name: spellings.best(c.name) })).sort((a, b) => b.orders - a.orders || a.name.localeCompare(b.name, 'ar')),
      }))
      .sort(byOrders),
    cities: [...cities.entries()].map(([key, c]) => ({ key, ...c, name: spellings.best(c.name), percentage: (c.orders / withCity) * 100 })).sort(byOrders),
  };
}
