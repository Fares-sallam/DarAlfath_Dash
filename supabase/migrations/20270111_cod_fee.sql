-- «رسوم تحصيل»: نسبة تُضاف على الدفع عند الاستلام من إجمالي الطلب (بعد الخصم وشامل الشحن).
-- الملف ده لوحده مبيغيرش أي طلب ولا أي سعر: الرسوم بتشتغل بس لما النسبة تتكتب على وسيلة الدفع
-- (20270112_cod_fee_enable.sql)، وللطلبات الجديدة بعدها.

alter table public.orders
  add column if not exists cod_fee numeric not null default 0,
  add column if not exists cod_fee_percent numeric not null default 0;

alter table public.orders drop constraint if exists orders_cod_fee_range;
alter table public.orders add constraint orders_cod_fee_range
  check (cod_fee >= 0 and cod_fee_percent >= 0 and cod_fee_percent <= 20);

comment on column public.orders.cod_fee is 'رسوم تحصيل (الدفع عند الاستلام)؛ داخلة في total_price';
comment on column public.orders.cod_fee_percent is 'النسبة اللي اتعمل بيها الطلب (0 = من غير رسوم)';

-- مكان واحد للحساب: أي كتابة على total_price (إنشاء، كوبون، تعديل العميل) بتتحسب من سطور الطلب نفسه.
create or replace function public.apply_cod_fee() returns trigger
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_base numeric;
begin
  if new.cod_fee_percent > 0 then
    select coalesce(sum(oi.price_per_item * oi.quantity), 0) into v_base
      from public.order_items oi where oi.order_id = new.id;
    v_base := greatest(v_base - coalesce(new.discount_amount, 0) + coalesce(new.shipping_cost, 0), 0);
    new.cod_fee := round(v_base * new.cod_fee_percent / 100, 2);
    new.total_price := v_base + new.cod_fee;
  end if;
  return new;
end $$;

drop trigger if exists trg_orders_cod_fee on public.orders;
create trigger trg_orders_cod_fee
  before update of total_price, cod_fee_percent on public.orders
  for each row execute function public.apply_cod_fee();

-- تعديل العميل لطلبه: الرد وسجل التغيير لازم يقولوا الإجمالي بعد الرسوم، مش قبلها.
do $patch$
declare
  v_name text;
  v_def  text;
  v_from constant text := 'WHERE id = p_order_id;';
  v_to   constant text := 'WHERE id = p_order_id RETURNING total_price INTO v_total;';
begin
  foreach v_name in array array['apply_order_edit', 'customer_edit_order'] loop
    select pg_get_functiondef(p.oid) into strict v_def
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = v_name;
    if position(v_to in v_def) > 0 then continue; end if;
    if (length(v_def) - length(replace(v_def, v_from, ''))) / length(v_from) <> 1 then
      raise exception '%: expected exactly one order update to patch', v_name;
    end if;
    execute replace(v_def, v_from, v_to);
  end loop;
end $patch$;

-- «الإجمالي بعد تغيير المحافظة» (قبل ما العميل يحفظ): نفس حساب الرسوم.
create or replace function public.customer_order_shipping_quote(p_order_id text, p_governorate text)
returns jsonb
language plpgsql stable security definer set search_path to 'public'
as $function$
DECLARE
  v_order public.orders;
  v_ship  numeric;
  v_total numeric;
  v_base  numeric;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_SIGNED_IN' USING ERRCODE = '28000'; END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id AND user_id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  v_ship := public._order_shipping_for(v_order, p_governorate);
  v_total := v_order.total_price - coalesce(v_order.shipping_cost, 0) + v_ship;
  IF v_order.cod_fee_percent > 0 THEN
    SELECT coalesce(sum(oi.price_per_item * oi.quantity), 0) INTO v_base FROM public.order_items oi WHERE oi.order_id = p_order_id;
    v_base := greatest(v_base - coalesce(v_order.discount_amount, 0) + v_ship, 0);
    v_total := v_base + round(v_base * v_order.cod_fee_percent / 100, 2);
  END IF;
  RETURN jsonb_build_object('shipping_cost', v_ship, 'total_price', v_total);
END;
$function$;
