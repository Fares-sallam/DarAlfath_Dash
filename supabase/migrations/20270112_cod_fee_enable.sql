-- تشغيل «رسوم تحصيل» ١٪ على الدفع عند الاستلام (بعد ما الموقع والدوال تبقى منشورة).
-- للإيقاف: update public.payment_methods set config = config - 'fee_percent' where provider = 'Cash on Delivery';
update public.payment_methods
   set config = coalesce(config, '{}'::jsonb) || '{"fee_percent": 1}'::jsonb
 where provider = 'Cash on Delivery';
