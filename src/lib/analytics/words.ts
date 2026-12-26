// How the analytics page writes its numbers. Pure.

const plain = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const exact = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

export const count = (n: number) => plain.format(n);
/** Whole pounds on the cards, piastres in the details */
export const cash = (n: number, symbol: string, detailed = false) => `${(detailed ? exact : plain).format(Math.abs(n) < 0.005 ? 0 : n)} ${symbol}`;
/** 33.3٪, 25٪; something that is there is never written as 0٪ */
export const percent = (n: number) => (n > 0 && n < 0.1 ? 'أقل من 0.1٪' : `${Number(n.toFixed(1)).toLocaleString('en-US')}٪`);

/** «طلب واحد، طلبين، 3 طلبات، 11 طلب» */
function counted(n: number, one: string, two: string, few: string, many: string) {
  if (n === 1) return one;
  if (n === 2) return two;
  const tail = n % 100;
  return `${count(n)} ${tail >= 3 && tail <= 10 ? few : many}`;
}
export const ordersWord = (n: number) => counted(n, 'طلب واحد', 'طلبين', 'طلبات', 'طلب');
export const copiesWord = (n: number) => counted(n, 'نسخة واحدة', 'نسختين', 'نسخ', 'نسخة');

/** «+12%», «-30%»; from ten times on it is said as times («×31»), a percentage in the thousands tells nobody anything. */
export const changeText = (delta: number) => (delta >= 900 ? `×${count(delta / 100 + 1)}` : `${delta > 0 ? '+' : ''}${count(delta)}%`);
