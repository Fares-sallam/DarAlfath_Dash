/** «كتاب جديد» in the right Arabic number form: one, two, a few (3–10), many (11 and up). */
export function newBooksText(count: number): string {
  if (count === 1) return 'كتاب جديد';
  if (count === 2) return 'كتابين جديدين';
  return count <= 10 ? `${count} كتب جديدة` : `${count} كتابًا جديدًا`;
}
