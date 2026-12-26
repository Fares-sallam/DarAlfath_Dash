// Who a buyer is: the ONE rule the customers page, the analytics and the reports share, so the same person never has two totals.
//   1. an order made with an account belongs to that account;
//   2. an order made without one, with an account's e-mail, belongs to that account too;
//   3. any other guest is known by the e-mail they left, or by their mobile number when they left none.
// Someone who bought without an account is a customer like any other. Pure: no React, no Supabase.

export const GUEST_PREFIX = 'guest:';
export const isGuestKey = (key: string) => key.startsWith(GUEST_PREFIX);

export interface BuyerOrder {
  user_id?: string | null;
  shipping_address?: { email?: string | null; phone?: string | null } | null;
}

export const normEmail = (value?: string | null) => (value ?? '').trim().toLowerCase();

/** Digits only (Arabic digits read as digits), an Egyptian mobile always as 01xxxxxxxxx whatever way its country code was typed. */
export function normPhone(value?: string | null): string {
  const digits = (value ?? '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/\D/g, '');
  const local = /^(?:0020|20)?0?(1[0125]\d{8})$/.exec(digits);
  return local ? `0${local[1]}` : digits;
}

export function accountsByEmail(accounts: readonly { id: string; email?: string | null }[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const a of accounts) {
    const email = normEmail(a.email);
    if (email) map.set(email, a.id);
  }
  return map;
}

/** The buyer's key: an account id, `guest:<e-mail>` or `guest:tel:<phone>`. null = the order says nothing about who bought. */
export function customerKey(order: BuyerOrder, idByEmail: ReadonlyMap<string, string>): string | null {
  if (order.user_id) return order.user_id;
  const email = normEmail(order.shipping_address?.email);
  if (email) return idByEmail.get(email) ?? `${GUEST_PREFIX}${email}`;
  const phone = normPhone(order.shipping_address?.phone);
  return phone ? `${GUEST_PREFIX}tel:${phone}` : null;
}
