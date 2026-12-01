import { describe, expect, it } from 'vitest';
import { newBooksText } from './bookOrderText';

describe('newBooksText', () => {
  it('uses the Arabic form of the number', () => {
    expect(newBooksText(1)).toBe('كتاب جديد');
    expect(newBooksText(2)).toBe('كتابين جديدين');
    expect(newBooksText(3)).toBe('3 كتب جديدة');
    expect(newBooksText(10)).toBe('10 كتب جديدة');
    expect(newBooksText(11)).toBe('11 كتابًا جديدًا');
  });
});
