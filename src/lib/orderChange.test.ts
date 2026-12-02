import { describe, expect, it } from 'vitest';
import {
  CANCEL_CONTACT_LABEL,
  cancelMessage,
  changeErrorCode,
  changeErrorText,
  deliveryFromAddress,
  deliveryPatch,
  normalizePhone,
  readCaps,
  readCapsMap,
  remainingText,
  requestNotice,
  validateDelivery,
  whatsappLink,
  type ChangeRequestView,
} from './orderChange';

const NOW = Date.parse('2026-12-02T12:00:00Z');
const req = (status: ChangeRequestView['status'], over: Partial<ChangeRequestView> = {}): ChangeRequestView => ({
  id: 'r', status, message: 'm', decision_note: null, requested_at: '', decided_at: null, expires_at: '2026-12-02T14:00:00Z', ...over,
});

describe('readCaps', () => {
  it('closes an order the server said something odd about', () => {
    expect(readCaps({ stage: 'weird', can_edit_now: 'yes', request: { status: 'nope', id: 'a' } })).toMatchObject({
      stage: 'closed', can_edit_now: false, can_request: false, cancel_by_contact: false, request: null,
    });
    expect(readCaps(null).stage).toBe('closed');
  });
  it('reads what the server sent', () => {
    const caps = readCaps({ stage: 'approval', cancel_by_contact: true, can_request: true, requests_left: 2, request: { id: 'r1', status: 'rejected', message: 'm', decision_note: 'سبب' } });
    expect(caps).toMatchObject({ stage: 'approval', cancel_by_contact: true, can_request: true, requests_left: 2 });
    expect(caps.request).toMatchObject({ id: 'r1', status: 'rejected', decision_note: 'سبب' });
  });
  it('reads a map of orders', () => {
    const map = readCapsMap({ A: { stage: 'open', can_edit_now: true }, B: { stage: 'locked' } });
    expect(map.A.can_edit_now).toBe(true);
    expect(map.B.stage).toBe('locked');
    expect(readCapsMap(undefined)).toEqual({});
  });
});

describe('the server refusals in Arabic', () => {
  it('finds the code in a message or an Error', () => {
    expect(changeErrorCode('ONLINE_LOCKED')).toBe('ONLINE_LOCKED');
    expect(changeErrorCode(new Error('x NEEDS_APPROVAL y'))).toBe('NEEDS_APPROVAL');
    expect(changeErrorCode('boom')).toBeNull();
  });
  it('has a sentence for each, and a general one', () => {
    expect(changeErrorText('SHIPPING_STARTED')).toBe('الطلب خرج للشحن ومينفعش يتعدّل.');
    expect(changeErrorText('boom')).toBe('حصلت مشكلة. جرّب تاني بعد شوية.');
  });
});

describe('the delivery form', () => {
  const before = deliveryFromAddress({ name: 'أحمد', phone: '01000000001', governorate: 'القاهرة', city: 'مدينة نصر', street: 'شارع ١', notes: 'x' }, null);
  it('normalises a phone typed with Arabic or Persian digits, spaces and dashes', () => {
    expect(normalizePhone(' ٠١٠٠-١٢٣ ٤٥٦٧٨ ')).toBe('010012345678');
    expect(normalizePhone('۰۱۰۰۱۲۳۴۵۶۷۸')).toBe('010012345678');
  });
  it('accepts the order as it is and refuses what the server would refuse', () => {
    expect(validateDelivery(before)).toEqual({});
    expect(Object.keys(validateDelivery({ name: 'ا', phone: '12', governorate: '', city: '', street: 'ab', notes: 'ن'.repeat(501) })).sort())
      .toEqual(['city', 'governorate', 'name', 'notes', 'phone', 'street']);
  });
  it('sends only what changed', () => {
    expect(deliveryPatch(before, { ...before })).toEqual({});
    expect(deliveryPatch(before, { ...before, name: '  أحمد علي ', phone: '٠١٠٠١٢٣٤٥٦٧٨' })).toEqual({ name: 'أحمد علي', phone: '010012345678' });
  });
  it('takes the notes from the order, else from the address', () => {
    expect(deliveryFromAddress({ notes: 'من العنوان' }, 'من الطلب').notes).toBe('من الطلب');
    expect(deliveryFromAddress({ notes: 'من العنوان' }, null).notes).toBe('من العنوان');
  });
});

describe('the request notice', () => {
  it('counts what is left of an approval in Arabic', () => {
    expect(remainingText('2026-12-02T12:00:00Z', NOW)).toBeNull();
    expect(remainingText('2026-12-02T12:01:00Z', NOW)).toBe('دقيقة');
    expect(remainingText('2026-12-02T12:30:00Z', NOW)).toBe('30 دقيقة');
    expect(remainingText('2026-12-02T13:00:00Z', NOW)).toBe('ساعة');
    expect(remainingText('2026-12-02T14:10:00Z', NOW)).toBe('ساعتين');
    expect(remainingText('2026-12-03T10:00:00Z', NOW)).toBe('22 ساعة');
    expect(remainingText(null, NOW)).toBeNull();
  });
  it('says the right thing for each state', () => {
    expect(requestNotice(null, NOW)).toBeNull();
    expect(requestNotice(req('pending'), NOW)?.title).toBe('طلب التعديل قيد المراجعة');
    expect(requestNotice(req('approved'), NOW)?.title).toBe('تمت الموافقة على التعديل');
    expect(requestNotice(req('approved', { expires_at: '2026-12-02T11:00:00Z' }), NOW)?.title).toBe('انتهت مهلة التعديل');
    expect(requestNotice(req('rejected', { decision_note: 'سبب' }), NOW)?.detail).toBe('سبب');
    expect(requestNotice(req('used'), NOW)?.title).toBe('تم تعديل طلبك');
    expect(requestNotice(req('cancelled'), NOW)).toBeNull();
  });
});

describe('«للإلغاء تواصل معنا»', () => {
  it('has the words the owner chose and the order number in the message', () => {
    expect(CANCEL_CONTACT_LABEL).toBe('🎧 للإلغاء تواصل معنا');
    expect(cancelMessage('ORD-1')).toContain('ORD-1');
  });
  it('adds the message to the shop link, or builds one from the phone, or gives nothing', () => {
    expect(decodeURIComponent(whatsappLink('https://wa.me/201010848033', null, 'مرحبا ORD-1')!)).toBe('https://wa.me/201010848033?text=مرحبا ORD-1');
    expect(decodeURIComponent(whatsappLink('https://wa.me/201010848033?text=old', null, 'جديد')!)).toBe('https://wa.me/201010848033?text=جديد');
    expect(decodeURIComponent(whatsappLink('https://api.whatsapp.com/send?phone=201010848033', null, 'x y')!)).toBe('https://api.whatsapp.com/send?phone=201010848033&text=x y');
    expect(decodeURIComponent(whatsappLink(null, '01010848033', 'ORD-2')!)).toBe('https://wa.me/201010848033?text=ORD-2');
    expect(whatsappLink('javascript:alert(1)', null, 'x')).toBeNull();
    expect(whatsappLink('http://evil.example/wa', '', 'x')).toBeNull();
    expect(whatsappLink(null, null, 'x')).toBeNull();
  });
});
