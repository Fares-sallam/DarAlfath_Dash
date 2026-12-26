import { describe, expect, it } from 'vitest';
import { accountsByEmail, customerKey, isGuestKey, normPhone } from './customerIdentity';

const accounts = accountsByEmail([{ id: 'acc-1', email: ' Reader@Example.com ' }, { id: 'acc-2', email: null }, { id: 'acc-3', email: '' }]);

describe('who the buyer is', () => {
  it('one mobile, whatever way it was typed', () => {
    for (const v of ['01012345678', '+20 101 234 5678', '0020-101-234-5678', '201012345678', '1012345678', '٠١٠١٢٣٤٥٦٧٨', '۰۱۰۱۲۳۴۵۶۷۸']) expect(normPhone(v), v).toBe('01012345678');
  });
  it('a number that is not an Egyptian mobile stays as its digits', () => {
    expect(normPhone('+966 50 123 4567')).toBe('966501234567');
    expect(normPhone('0212345678')).toBe('0212345678');
    expect(normPhone('01312345678')).toBe('01312345678'); // 013 is not a mobile prefix
    expect(normPhone(null)).toBe('');
  });
  it('account first, then an e-mail that has an account, then the guest e-mail, then the phone', () => {
    expect(customerKey({ user_id: 'acc-9', shipping_address: { email: 'reader@example.com' } }, accounts)).toBe('acc-9');
    expect(customerKey({ user_id: null, shipping_address: { email: 'READER@example.com', phone: '01012345678' } }, accounts)).toBe('acc-1');
    expect(customerKey({ shipping_address: { email: 'new@example.com', phone: '01012345678' } }, accounts)).toBe('guest:new@example.com');
    expect(customerKey({ shipping_address: { email: '  ', phone: '+201012345678' } }, accounts)).toBe('guest:tel:01012345678');
    expect(customerKey({ shipping_address: { email: '', phone: ' - ' } }, accounts)).toBeNull();
    expect(customerKey({ shipping_address: null }, accounts)).toBeNull();
  });
  it('accounts with no e-mail are never matched by an empty e-mail', () => {
    expect(accounts.size).toBe(1);
    expect(isGuestKey('guest:tel:01012345678')).toBe(true);
    expect(isGuestKey('acc-1')).toBe(false);
  });
});
